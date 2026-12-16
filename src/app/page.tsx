import { redirect } from "next/navigation";

// The ad report moved to /report inside the Agency OS shell. Old links and
// bookmarks ("/?pages=…&since=…") keep working by passing their query along.
// The team's plain "/" is sent to /accounts earlier, in proxy.ts.
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (key === "classic") continue;
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) params.append(key, v);
  }
  const qs = params.toString();
  redirect(qs ? `/report?${qs}` : "/report");
}
