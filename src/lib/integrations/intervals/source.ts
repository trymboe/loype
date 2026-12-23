import { gunzipSync } from "fflate";
import type { ActivitySource } from "../../ingest/engine";
import type { DiscoveredItem } from "../../ingest/types";
import { FitParseError, parseFitActivity } from "../../fit/parse";
import { extractFit, NotFitError } from "../garmin/client";
import { isStrengthType } from "../garmin/summary";
import { IntervalsAuthError, IntervalsNotFoundError, type IntervalsActivity, type IntervalsClient } from "./client";

export type IntervalsActivityLike = Pick<IntervalsClient, "listActivities" | "downloadActivityFile" | "downloadActivityFitFile">;

/** Intervals.icu activity types we treat as runs. */
export const INTERVALS_RUN_TYPES = new Set(["Run", "VirtualRun", "TrailRun"]);

const isGzip = (b: Uint8Array) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
const isFit = (b: Uint8Array) => b.length > 12 && b[8] === 0x2e && b[9] === 0x46 && b[10] === 0x49 && b[11] === 0x54;

/** Unwraps gzip/zip and returns FIT bytes, or null when the file is GPX/TCX. */
export function fitFromDownload(bytes: Uint8Array, id: string): Uint8Array | null {
  const raw = isGzip(bytes) ? gunzipSync(bytes) : bytes;
  if (isFit(raw)) return raw;
  try {
    return extractFit(raw, id).bytes;
  } catch (e) {
    if (e instanceof NotFitError) return null;
    throw e;
  }
}

function startOf(a: IntervalsActivity): Date | null {
  const utc = typeof a.start_date === "string" ? a.start_date : null;
  const d = utc ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(utc) ? utc : `${utc}Z`) : a.start_date_local ? new Date(`${a.start_date_local}Z`) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/**
 * Intervals.icu as an activity source. It receives the watch's recordings
 * from Garmin through Garmin's own push integration, so it still has new runs
 * when Garmin's Personal API is down. The whole date range comes in one call.
 */
export function intervalsSource(client: IntervalsActivityLike): ActivitySource {
  return {
    name: "intervals_icu",
    fileExt: "fit",
    async listPage({ offset, rangeStart, rangeEnd }) {
      if (offset > 0) return { items: [], count: 0, reachedOlder: true };
      const today = new Date().toISOString().slice(0, 10);
      const entries = await client.listActivities(rangeStart ? addDays(rangeStart, -1) : "2000-01-01", addDays(rangeEnd ?? today, 1));
      const items: DiscoveredItem[] = [];
      for (const a of Array.isArray(entries) ? entries : []) {
        if (a?.id == null) continue;
        const type = typeof a.type === "string" ? a.type : null;
        items.push({
          externalId: String(a.id),
          activityType: type,
          startTime: startOf(a),
          name: typeof a.name === "string" ? a.name : null,
          raw: a,
          // Strava-sourced activities are stubs without a file on Intervals.icu
          status: type && (INTERVALS_RUN_TYPES.has(type) || isStrengthType(type)) && a.source !== "STRAVA" ? "discovered" : "skipped_type",
        });
      }
      return { items, count: items.length, reachedOlder: true };
    },
    async download(id) {
      const fit = fitFromDownload(await client.downloadActivityFile(id), id);
      if (fit) return fit;
      return fitFromDownload(await client.downloadActivityFitFile(id), id) ?? Promise.reject(new NotFitError(`No FIT file for ${id}`));
    },
    parse: parseFitActivity,
    classifyError(e) {
      if (e instanceof IntervalsAuthError) return "auth";
      if (e instanceof IntervalsNotFoundError || e instanceof NotFitError) return "unavailable";
      if (e instanceof FitParseError) return "permanent";
      return "retry";
    },
  };
}
