import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { getRoleFromSupabaseUser } from "@/lib/auth/user-role";

const CLASSIC_COOKIE = "os_classic";
const AGENCY_ROOTS = ["/accounts", "/actions", "/tasks", "/journey", "/queue-match"];

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isAuthPage = pathname.startsWith("/login") || pathname.startsWith("/auth/callback");
  const isStaticFile = pathname.match(/\.(.*)$/) || pathname.startsWith("/_next");
  const isCronOrWebhook = pathname.startsWith("/api/cron/") || pathname.startsWith("/api/webhooks/");
  // หน้าเวลาตอบแชท Pancake — สาธารณะ ไม่ต้อง login ตามที่ขอ
  // หน้า Privacy Policy — ต้องเปิดได้โดยไม่ login เพราะ Google ใช้ตรวจสอบตอนขอสิทธิ์ OAuth
  const isPublicPage =
    pathname === "/pancake" ||
    pathname.startsWith("/api/pancake") ||
    pathname === "/privacy-policy";

  // Skip auth logic for static files to save execution time
  if (isStaticFile) return NextResponse.next();

  // Defensive check for Environment Variables
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    console.error("❌ Missing Supabase Environment Variables");
    return NextResponse.json({ error: "Authentication service is unavailable" }, { status: 503 });
  }

  // Create an unmodified response for potential cookie updates
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  try {
    const supabase = createServerClient(
      supabaseUrl,
      supabaseKey,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value }) =>
              request.cookies.set(name, value)
            );
            response = NextResponse.next({
              request,
            });
            cookiesToSet.forEach(({ name, value, options }) =>
              response.cookies.set(name, value, options)
            );
          },
        },
      }
    );

    // This will refresh session if expired - required for Server Components
    const {
      data: { user },
    } = await supabase.auth.getUser();

    // Auth Protection Logic
    if (!user && !isAuthPage && !isCronOrWebhook && !isPublicPage) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      const loginUrl = new URL("/login", request.url);
      if (pathname !== "/") {
        loginUrl.searchParams.set("next", pathname);
      }
      return NextResponse.redirect(loginUrl);
    }

    if (user && isAuthPage) {
      return NextResponse.redirect(new URL("/", request.url));
    }

    // Agency OS: the team lands on the new accounts overview. Clients keep
    // the ad report at "/". "Open the old report" (/?classic=1) remembers the
    // choice for this browser session so the old report's own links keep
    // working; opening any Agency OS page brings the new home back.
    if (user && getRoleFromSupabaseUser(user) !== "client") {
      if (pathname === "/" && request.nextUrl.searchParams.has("classic")) {
        response.cookies.set(CLASSIC_COOKIE, "1", { path: "/", sameSite: "lax" });
      } else if (
        pathname === "/" &&
        request.nextUrl.search === "" &&
        request.cookies.get(CLASSIC_COOKIE)?.value !== "1"
      ) {
        return NextResponse.redirect(new URL("/accounts", request.url));
      } else if (AGENCY_ROOTS.some((root) => pathname === root || pathname.startsWith(`${root}/`))) {
        if (request.cookies.get(CLASSIC_COOKIE)) response.cookies.delete(CLASSIC_COOKIE);
      }
    }
  } catch (error) {
    console.error("🛡️ Auth Proxy Error:", error);
    if (!isAuthPage && !isCronOrWebhook && !isPublicPage) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Authentication service is unavailable" }, { status: 503 });
      }
      return NextResponse.redirect(new URL("/login", request.url));
    }
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
