const STORAGE_KEY = "riffbase_practice_log";

export interface PracticeSession {
  id: string;
  date: string;         // ISO date string (YYYY-MM-DD)
  startedAt: string;    // ISO timestamp
  durationSeconds: number;
  songIds: string[];
  notes: string;
}

export function loadPracticeLog(): PracticeSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PracticeSession[]) : [];
  } catch {
    return [];
  }
}

export function savePracticeSession(session: Omit<PracticeSession, "id">): PracticeSession {
  const sessions = loadPracticeLog();
  const entry: PracticeSession = { ...session, id: `${Date.now()}-${Math.random().toString(36).slice(2)}` };
  sessions.push(entry);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
  return entry;
}

export function deletePracticeSession(id: string): void {
  const sessions = loadPracticeLog().filter((s) => s.id !== id);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
}

export function getStreakDays(): number {
  const sessions = loadPracticeLog();
  if (sessions.length === 0) return 0;
  const dates = new Set(sessions.map((s) => s.date));
  let streak = 0;
  const today = new Date();
  for (let i = 0; i < 365; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    if (dates.has(key)) {
      streak++;
    } else if (i > 0) {
      break;
    }
  }
  return streak;
}

export function getWeekTotalSeconds(): number {
  const sessions = loadPracticeLog();
  const now = new Date();
  const weekAgo = new Date(now);
  weekAgo.setDate(weekAgo.getDate() - 7);
  return sessions
    .filter((s) => new Date(s.startedAt) >= weekAgo)
    .reduce((sum, s) => sum + s.durationSeconds, 0);
}
