import content from "@/content/laura.json";
import type { DispatchRoundup } from "./laura-dispatch";

export interface WrittenChallenge {
  name: string;
  description: string;
  metric: "miles" | "elevationFt" | "rides" | "movingTimeHours" | "calories";
  metricLabel: string;
  goal: number;
}

interface LauraContent {
  /** Strava ride id → roast text */
  roasts: Record<string, string>;
  dispatch: DispatchRoundup | null;
  /** "2027-01" → that month's challenge */
  challenges: Record<string, WrittenChallenge>;
}

export const lauraContent = content as LauraContent;
