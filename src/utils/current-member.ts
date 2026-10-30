import { API_BASE } from "../config";
import { fetchJson } from "./http";

export type CurrentMemberRow = {
  id: number;
  email?: string;
  name?: string | null;
  alt_email?: string;
  alt_emails?: string[];
  active?: number;
  role?: string | null;
};

async function resolveCurrentEmail(): Promise<string> {
  const match = document.cookie.match(/(?:^|; )CF_Authorization=([^;]*)/);
  if (match) {
    try {
      const token = decodeURIComponent(match[1]);
      const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      const email = String((payload as { email?: string }).email || "").toLowerCase();
      if (email) return email;
    } catch {
      /* ignore */
    }
  }
  try {
    const res = await fetch(`${API_BASE}/auth/me`, { credentials: "include" });
    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as { email?: string };
      return String(data.email || "").toLowerCase();
    }
  } catch {
    /* ignore */
  }
  return "";
}

function memberMatchesEmail(member: CurrentMemberRow, email: string): boolean {
  if (!email) return false;
  if (String(member.email || "").toLowerCase() === email) return true;
  const alts: string[] = Array.isArray(member.alt_emails)
    ? member.alt_emails
    : member.alt_email
      ? [String(member.alt_email)]
      : [];
  return alts.some((a) => String(a || "").toLowerCase() === email);
}

/** Logged-in band member row, if identifiable. */
export async function fetchCurrentMember(): Promise<CurrentMemberRow | null> {
  const currentEmail = await resolveCurrentEmail();
  if (!currentEmail) return null;
  const members = await fetchJson<CurrentMemberRow[]>("/api/members", { credentials: "include" }).catch(
    () => [],
  );
  return (members || []).find((m) => memberMatchesEmail(m, currentEmail)) ?? null;
}
