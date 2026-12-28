import { put, list } from "@vercel/blob";
import {
  FormattedFeaturedRide,
  FormattedRide,
} from "@/types/strava";
import {
  getAccessToken,
  getActivityPhotos,
} from "./strava";
import { generateAndSaveAudio } from "./voice";
import { lauraContent } from "./laura-content";

/**
 * Strip a leading date marker from a Laura entry. Handles:
 *   "May 3, 2026"            (plain)
 *   "**May 3, 2026**"        (markdown bold)
 *   "*May 3*"                (markdown italic)
 *   "# May 3, 2026"          (markdown heading)
 *   With or without trailing comma, year, newlines.
 *
 * Older generated entries sometimes have these. The site already shows the ride date elsewhere — this is just
 * noise in the body.
 */
export function stripLeadingDate(body: string): string {
  return body
    .trim()
    .replace(
      /^[*#\s]*[A-Za-z]+\s+\d{1,2},?\s*\d{0,4}[*\s]*\n+/,
      ""
    )
    .trim();
}

const BLOB_KEY = "blog-entries.json";

export interface BlogEntry {
  rideId: number;
  title: string;
  date: string;
  body: string;
  rideName: string;
  stravaUrl: string;
  mapImageUrl: string;
  photoUrl?: string;
  audioUrl?: string;
  distance: string;
  elevation: string;
  time: string;
  generatedAt: string;
  /** True until Laura has written about this ride. */
  statsOnly?: boolean;
}

// Load all existing entries from blob storage
async function loadEntries(): Promise<BlogEntry[]> {
  try {
    const blobs = await list({ prefix: BLOB_KEY });
    if (blobs.blobs.length === 0) return [];

    const latest = blobs.blobs[0];
    const res = await fetch(latest.url);
    if (!res.ok) return [];
    const raw: BlogEntry[] = await res.json();
    // Clean any legacy entries that have a leading date marker. Keeps the
    // stored copy as-is until the next regeneration; this just sanitizes
    // what's served at read time.
    return raw.map((entry) => ({
      ...entry,
      body: stripLeadingDate(entry.body),
    }));
  } catch (error) {
    console.log("No existing blog entries found:", error);
    return [];
  }
}

// Save all entries to blob storage
async function saveEntries(entries: BlogEntry[]): Promise<void> {
  try {
    await put(BLOB_KEY, JSON.stringify(entries), {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
    });
  } catch (error) {
    console.error("Failed to save blog entries:", error);
  }
}

async function fetchFirstPhotoUrl(
  token: string,
  rideId: number,
  existingPhotos?: FormattedFeaturedRide["photos"]
): Promise<string | undefined> {
  // Use featured ride's already-fetched photos if available
  if (existingPhotos && existingPhotos.length > 0) {
    const first = existingPhotos[0];
    return first.urls?.["600"] || Object.values(first.urls)[0];
  }

  try {
    const photos = await getActivityPhotos(token, rideId);
    if (photos.length === 0) return undefined;
    const first = photos[0];
    return first.urls?.["600"] || Object.values(first.urls)[0];
  } catch {
    return undefined;
  }
}

// How many entries get audio per render. Keeps builds under the timeout.
const AUDIO_BATCH = 5;

export async function getBlogEntries(
  featured: FormattedFeaturedRide,
  rides: FormattedRide[]
): Promise<BlogEntry[]> {
  // Load existing archive
  const existingEntries = await loadEntries();
  const existingIds = new Set(existingEntries.map((e) => e.rideId));

  // Check EVERY ride in the feed, not just top 3 — so rides don't slip
  // through before being blogged. The archive should accumulate forever.
  const ridesToCheck = [featured, ...rides];
  const newRides = ridesToCheck.filter((r) => !existingIds.has(r.id));

  let dirty = false;

  if (newRides.length > 0) {
    console.log(`Adding ${newRides.length} new rides to the log`);

    // Get Strava token once for photo fetching
    let stravaToken: string | null = null;
    try {
      stravaToken = await getAccessToken();
    } catch {
      // Photo fetching will be skipped
    }

    for (const ride of newRides) {
      // Fetch one photo for this ride
      let photoUrl: string | undefined;
      if (stravaToken) {
        const isFeaturedRide = ride.id === featured.id;
        photoUrl = await fetchFirstPhotoUrl(
          stravaToken,
          ride.id,
          isFeaturedRide ? featured.photos : undefined
        );
      }

      existingEntries.push(makeStatsEntry(ride, photoUrl));
      dirty = true;
    }
  }

  // A roast can be written after its ride was first listed, so apply any
  // that differ from the stored text.
  for (const entry of existingEntries) {
    const written = lauraContent.roasts[String(entry.rideId)];
    if (!written) continue;
    const roast = stripLeadingDate(written);
    if (roast === entry.body) continue;

    entry.body = roast;
    entry.statsOnly = undefined;
    entry.audioUrl = undefined;
    dirty = true;
  }

  const needingAudio = existingEntries.filter((e) => !e.audioUrl && !e.statsOnly);
  for (const entry of needingAudio.slice(0, AUDIO_BATCH)) {
    const url = await generateAndSaveAudio(entry.rideId, entry.body);
    if (url) {
      entry.audioUrl = url;
      dirty = true;
    }
  }

  if (dirty) {
    await saveEntries(existingEntries);
  }

  // Sort by rideId descending (Strava assigns IDs sequentially, so higher = newer)
  return [...existingEntries].sort((a, b) => b.rideId - a.rideId);
}

function makeStatsEntry(ride: FormattedRide, photoUrl?: string): BlogEntry {
  return {
    rideId: ride.id,
    title: ride.name,
    date: ride.date,
    body: `${ride.distance} miles. ${ride.elevation} feet of climbing. ${ride.time} in the saddle.`,
    rideName: ride.name,
    stravaUrl: ride.stravaUrl,
    mapImageUrl: ride.mapImageUrl,
    photoUrl,
    distance: ride.distance,
    elevation: ride.elevation,
    time: ride.time,
    generatedAt: new Date().toISOString(),
    statsOnly: true,
  };
}
