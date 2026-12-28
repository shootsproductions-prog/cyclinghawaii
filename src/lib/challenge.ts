import { put, list } from "@vercel/blob";
import { MonthlyStats } from "@/types/strava";
import { lauraContent, type WrittenChallenge } from "./laura-content";

export interface Challenge {
  month: string; // "2026-04"
  monthLabel: string; // "April 2026"
  name: string; // "Fly April"
  description: string; // witty description
  metric: string; // "miles" | "elevationFt" | "rides" | "movingTimeHours" | "calories"
  metricLabel: string; // "Miles" | "Elevation (ft)" etc.
  goal: number;
  current: number;
  progressPct: number;
  coachNote: string; // witty progress commentary
  generatedAt: string;
}

const BLOB_KEY = "challenge-current.json";

function getCurrentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function getMonthLabel(): string {
  return new Date().toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
}

async function loadChallenge(): Promise<Challenge | null> {
  try {
    const blobs = await list({ prefix: BLOB_KEY });
    if (blobs.blobs.length === 0) return null;
    const res = await fetch(blobs.blobs[0].url);
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

async function saveChallenge(challenge: Challenge): Promise<void> {
  try {
    await put(BLOB_KEY, JSON.stringify(challenge), {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
    });
  } catch (error) {
    console.error("Failed to save challenge:", error);
  }
}

const DEFAULT_CHALLENGE: WrittenChallenge = {
  name: "The 400 Club",
  description: "400 miles this month. No excuses, no shortcuts, no mercy.",
  metric: "miles",
  metricLabel: "Miles",
  goal: 400,
};

export async function getChallenge(
  monthlyStats: MonthlyStats
): Promise<Challenge> {
  const month = getCurrentMonth();
  const existing = await loadChallenge();
  const stored = existing?.month === month ? existing : null;

  // Different month — finalize the old challenge as a badge first
  // (so we capture last month's win or miss in the Trophy Case).
  if (existing && !stored) {
    try {
      const { finalizeMonthlyBadge } = await import("./badges");
      await finalizeMonthlyBadge(existing);
    } catch (error) {
      console.error("Failed to finalize previous month's badge:", error);
    }
  }

  const { name, description, metric, metricLabel, goal } =
    lauraContent.challenges[month] ?? stored ?? DEFAULT_CHALLENGE;
  const current = getMetricValue(monthlyStats, metric);
  const progressPct = Math.min(Math.round((current / goal) * 100), 100);

  const challenge: Challenge = {
    month,
    monthLabel: getMonthLabel(),
    name,
    description,
    metric,
    metricLabel,
    goal,
    current,
    progressPct,
    coachNote: coachNote(current, goal, metricLabel, progressPct),
    generatedAt: stored?.generatedAt ?? new Date().toISOString(),
  };

  // Month-end finalization reads `current` from the stored copy.
  await saveChallenge(challenge);
  return challenge;
}

function getMetricValue(stats: MonthlyStats, metric: string): number {
  switch (metric) {
    case "miles": return stats.miles;
    case "elevationFt": return stats.elevationFt;
    case "rides": return stats.rides;
    case "movingTimeHours": return stats.movingTimeHours;
    case "calories": return stats.calories;
    default: return stats.miles;
  }
}

function coachNote(
  current: number,
  goal: number,
  metricLabel: string,
  progressPct: number
): string {
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const day = now.getDate();
  const daysLeft = daysInMonth - day;
  const left = daysLeft === 1 ? "1 day left" : `${daysLeft} days left`;
  const pace = progressPct - Math.round((day / daysInMonth) * 100);
  const done = `${Math.round(current).toLocaleString("en-US")} of ${goal.toLocaleString("en-US")} ${metricLabel.toLowerCase()}`;

  if (progressPct >= 100) return `${done}. He did what he said he would. I've noted it.`;
  if (pace >= 10) return `${done}, ${left}. Ahead of pace. I'll clap when it's finished.`;
  if (pace >= -5) return `${done}, ${left}. On pace, which is the minimum, not a brag.`;
  if (pace >= -20) return `${done}, ${left}. Behind pace. The bike hasn't moved itself yet.`;
  return `${done}, ${left}. He used to do 500 miles a month. I kept the records.`;
}
