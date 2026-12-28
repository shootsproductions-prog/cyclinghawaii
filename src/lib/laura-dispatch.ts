import { list } from "@vercel/blob";
import { lauraContent } from "./laura-content";

const BLOB_KEY = "laura-dispatch-solo.json";

export interface DispatchRoundup {
  title: string;
  body: string;
  /** ISO timestamp, shown as the posted date. */
  generatedAt: string;
  rideIds: number[];
}

/** The Dispatch in laura.json, or the last one stored before writing moved there. */
export async function getDispatch(): Promise<DispatchRoundup | null> {
  if (lauraContent.dispatch) return lauraContent.dispatch;
  try {
    const { blobs } = await list({ prefix: BLOB_KEY });
    if (blobs.length === 0) return null;
    const res = await fetch(blobs[0].url);
    if (!res.ok) return null;
    return (await res.json()) as DispatchRoundup;
  } catch (err) {
    console.warn("[laura-dispatch] load failed:", err);
    return null;
  }
}
