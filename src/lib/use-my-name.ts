"use client";

import { useAuthSession } from "@/lib/use-auth-session";

/**
 * The signed-in person's name as it appears in a list of page owners or task
 * assignees (the display name set in ผู้ใช้และสิทธิ์), or null when it isn't there.
 * Pages use it to open on "my" pages and tasks; anyone can still pick ทุกคน.
 */
export function useMyName(people: string[]): string | null {
  const { user } = useAuthSession();
  if (!user?.username) return null;
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "");
  const me = norm(user.username);
  return people.find(p => norm(p) === me) ?? null;
}
