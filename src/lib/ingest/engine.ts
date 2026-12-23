import { createHash } from "node:crypto";
import { findDuplicate } from "../analytics/dedupe";
import { deriveActivity } from "../analytics/summarize";
import { FitParseError, parseFitActivity } from "../fit/parse";
import {
  GarminAuthError,
  GarminError,
  GarminNotFoundError,
  GarminTokenServerError,
  NotFitError,
  type GarminPersonalApiClient,
} from "../integrations/garmin/client";
import { isRunningType, isStrengthType, parseActivityRef } from "../integrations/garmin/summary";
import type { DiscoveredItem, IngestRepo, JobCounters, RawSourceRow, SyncJob } from "./types";
import type { NormalizedActivity } from "../fit/types";

/**
 * Durable, resumable activity ingestion (Garmin, Strava).
 *
 * A tick does a bounded amount of work and returns before `deadline`:
 *   1. discovery: page through the activity list for the job's date range and
 *      record every activity in raw_activity_sources (idempotent);
 *   2. processing: download → store original → parse → derive → save.
 * State lives entirely in the database, so a crashed or timed-out tick is
 * simply continued by the next one.
 */

export const PAGE_SIZE = 50;
export const MAX_ATTEMPTS = 6;
export const INCREMENTAL_OVERLAP_DAYS = 3;
export const INCREMENTAL_DEFAULT_LOOKBACK_DAYS = 30;
export const RUN_SPORTS = new Set(["running", "walking", "hiking", "training", "generic", "unknown"]);

/** A strength workout recorded on the watch: goes to the strength log, never into the runs. */
export const isStrengthActivity = (a: Pick<NormalizedActivity, "sport" | "subSport">) => a.subSport === "strengthTraining";

export type GarminLike = Pick<GarminPersonalApiClient, "listActivities" | "downloadOriginalFit">;

/** What the engine does with an error from a source. */
export type ErrorClass =
  | "auth" // credentials rejected: stop the tick, surface "reconnect"
  | "stop" // e.g. rate limited: stop the tick quietly, next tick continues
  | "unavailable" // the activity is gone / has no file: never retry
  | "permanent" // the file can't be parsed: fail without further retries
  | "retry";

/**
 * A provider of recorded activities (Garmin, Strava). The engine owns the
 * job/queue bookkeeping; a source only lists, downloads and parses.
 */
export interface ActivitySource {
  /** Storage prefix and file extension for the stored original. */
  name: string;
  fileExt: string;
  listPage(args: { offset: number; limit: number; rangeStart: string | null; rangeEnd: string | null }): Promise<{
    items: DiscoveredItem[];
    /** entries returned by the provider (before filtering) */
    count: number;
    /** the provider returned entries older than the range: discovery is complete */
    reachedOlder: boolean;
    /** set when the normal list call failed and a fallback listing was used */
    fallback?: string;
    /** offsets the provider could not list at all (counted in `count`) */
    unlisted?: number[];
  }>;
  download(externalId: string): Promise<Uint8Array>;
  parse(bytes: Uint8Array): NormalizedActivity;
  classifyError(e: unknown): ErrorClass;
}

export class SourceAuthError extends Error {}
class StopTick extends Error {}

/** Garmin answered with a 5xx (after the client's own retries). */
const isGarminServerError = (e: unknown) =>
  e instanceof GarminError && !(e instanceof GarminTokenServerError) && e.status != null && e.status >= 500;

/** Entries probed one at a time per page when Garmin can't return a whole page. */
export const SINGLE_PROBE_PAGE = 20;

export function garminSource(garmin: GarminLike): ActivitySource {
  type Page = Awaited<ReturnType<ActivitySource["listPage"]>>;

  const toPage = (entries: unknown[], rangeStart: string | null, rangeEnd: string | null) => {
    const rangeStartMs = rangeStart ? Date.parse(`${rangeStart}T00:00:00Z`) - 86400_000 : -Infinity;
    const rangeEndMs = rangeEnd ? Date.parse(`${rangeEnd}T00:00:00Z`) + 2 * 86400_000 : Infinity;
    const items: DiscoveredItem[] = [];
    let reachedOlder = false;
    for (const e of entries) {
      const ref = parseActivityRef(e);
      if (!ref) continue;
      // Defensive: if the API ignores date filters, stop once we are past the range.
      if (ref.startTime && ref.startTime.getTime() < rangeStartMs) {
        reachedOlder = true;
        continue;
      }
      if (ref.startTime && ref.startTime.getTime() > rangeEndMs) continue;
      items.push({
        externalId: ref.externalId,
        activityType: ref.type,
        startTime: ref.startTime,
        name: ref.name,
        raw: ref.raw,
        status: isRunningType(ref.type) || isStrengthType(ref.type) ? "discovered" : "skipped_type",
      });
    }
    return { items, reachedOlder };
  };

  /**
   * Garmin's list endpoint has been seen to answer HTTP 500 for every request
   * whose results include one particular activity (an indoor run), which
   * stalled all syncing for a day. When a page fails with a 5xx:
   *   1. on the first page, list without date filters and filter here;
   *   2. otherwise list one entry at a time, so a single entry Garmin can't
   *      serialise is skipped and everything around it still imports.
   */
  async function fallbackPage(offset: number, limit: number, rangeStart: string | null, rangeEnd: string | null, cause: unknown): Promise<Page> {
    if (offset === 0) {
      try {
        const page = await garmin.listActivities({ start: 0, limit }, { maxRetries: 1 });
        const entries = Array.isArray(page) ? page : [];
        const { items, reachedOlder } = toPage(entries, rangeStart, rangeEnd);
        // Only complete if this page reaches back past the range; otherwise offsets would not line up.
        if (reachedOlder || entries.length < limit) return { items, count: entries.length, reachedOlder: true, fallback: "no-date-filter" };
      } catch (e) {
        if (!isGarminServerError(e)) throw e;
      }
    }
    const items: DiscoveredItem[] = [];
    const unlisted: number[] = [];
    let count = 0;
    let reachedEnd = false;
    let failedInRow = 0;
    for (let i = 0; i < Math.min(limit, SINGLE_PROBE_PAGE); i++) {
      let entries: unknown[];
      try {
        const page = await garmin.listActivities(
          { start: offset + i, limit: 1, startDate: rangeStart ?? undefined, endDate: rangeEnd ?? undefined },
          { maxRetries: 1 },
        );
        entries = Array.isArray(page) ? page : [];
        failedInRow = 0;
      } catch (e) {
        if (!isGarminServerError(e)) throw e;
        unlisted.push(offset + i);
        count++;
        // Several failures in a row: Garmin is really down, not choking on one entry.
        if (++failedInRow >= 3) throw cause;
        continue;
      }
      if (entries.length === 0) {
        reachedEnd = true;
        break;
      }
      count += entries.length;
      const p = toPage(entries, rangeStart, rangeEnd);
      items.push(...p.items);
      if (p.reachedOlder) {
        reachedEnd = true;
        break;
      }
    }
    return { items, count, reachedOlder: reachedEnd, fallback: "one-at-a-time", unlisted };
  }

  return {
    name: "garmin",
    fileExt: "fit",
    async listPage({ offset, limit, rangeStart, rangeEnd }) {
      let page: unknown;
      try {
        page = await garmin.listActivities(
          { start: offset, limit, startDate: rangeStart ?? undefined, endDate: rangeEnd ?? undefined },
          { maxRetries: 1 },
        );
      } catch (e) {
        if (!isGarminServerError(e)) throw e;
        return fallbackPage(offset, limit, rangeStart, rangeEnd, e);
      }
      const entries = Array.isArray(page) ? page : [];
      const { items, reachedOlder } = toPage(entries, rangeStart, rangeEnd);
      return { items, count: entries.length, reachedOlder };
    },
    async download(id) {
      return (await garmin.downloadOriginalFit(id)).bytes;
    },
    parse: parseFitActivity,
    classifyError(e) {
      if (e instanceof GarminAuthError) return "auth";
      if (e instanceof GarminNotFoundError || e instanceof NotFitError) return "unavailable";
      if (e instanceof FitParseError) return "permanent";
      return "retry";
    },
  };
}

export interface TickContext {
  repo: IngestRepo;
  /** Either a source, or (legacy/tests) a Garmin client that is wrapped as one. */
  source?: ActivitySource;
  garmin?: GarminLike;
  now?: () => Date;
  /** epoch ms after which no new unit of work is started */
  deadline: number;
}

export interface TickResult {
  job: SyncJob | null;
  counters: JobCounters | null;
  processedThisTick: number;
  done: boolean;
  authError?: string;
  /** The source asked to stop for now (rate limit); the next tick continues. */
  paused?: string;
}

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400_000);

export function retryDelayMs(attempts: number): number {
  return Math.min(5 * 60_000 * 2 ** attempts, 24 * 3600_000);
}

/** Creates an incremental job unless one is already active. */
export async function ensureIncrementalJob(repo: IngestRepo, now: Date): Promise<SyncJob> {
  const active = await repo.getActiveJob();
  if (active) return active;
  const latest = await repo.latestActivityStart();
  const from = latest ? addDays(latest, -INCREMENTAL_OVERLAP_DAYS) : addDays(now, -INCREMENTAL_DEFAULT_LOOKBACK_DAYS);
  return repo.createJob("incremental", isoDate(from), isoDate(addDays(now, 1)));
}

export async function startHistoricalImport(repo: IngestRepo, fromDate: string, now: Date): Promise<SyncJob> {
  const active = await repo.getActiveJob();
  if (active?.kind === "historical") return active;
  if (active) await repo.updateJob(active.id, { status: "cancelled", finished: true, lastError: "Superseded by historical import" });
  return repo.createJob("historical", fromDate, isoDate(addDays(now, 1)));
}

function sourceOf(ctx: TickContext): ActivitySource {
  if (ctx.source) return ctx.source;
  if (ctx.garmin) return garminSource(ctx.garmin);
  throw new Error("TickContext needs a source");
}

async function discoverPage(ctx: TickContext, job: SyncJob): Promise<boolean> {
  const offset = job.cursor.offset ?? 0;
  const source = sourceOf(ctx);
  let page;
  try {
    page = await source.listPage({ offset, limit: PAGE_SIZE, rangeStart: job.rangeStart, rangeEnd: job.rangeEnd });
  } catch (e) {
    const cls = source.classifyError(e);
    if (cls === "auth") throw new SourceAuthError(e instanceof Error ? e.message : String(e));
    if (cls === "stop") throw new StopTick(e instanceof Error ? e.message : String(e));
    throw e;
  }
  await ctx.repo.insertDiscovered(page.items, job.id);
  const done = page.fallback ? page.reachedOlder : page.count < PAGE_SIZE || page.reachedOlder;
  const unlisted = [...(job.cursor.unlisted ?? []), ...(page.unlisted ?? [])];
  job.cursor = {
    offset: offset + page.count,
    discoveryDone: done,
    ...(page.fallback ? { listFallback: page.fallback } : {}),
    ...(unlisted.length ? { unlisted } : {}),
  };
  await ctx.repo.updateJob(job.id, { cursor: job.cursor, status: done ? "processing" : "discovering" });
  return done;
}

/** Process one raw source. Returns false if processing must stop (auth failure). */
export async function processOne(ctx: TickContext, raw: RawSourceRow): Promise<void> {
  const now = ctx.now?.() ?? new Date();
  const { repo } = ctx;
  const source = sourceOf(ctx);
  try {
    let bytes: Uint8Array;
    if (raw.filePath) {
      bytes = await repo.loadFile(raw.filePath);
    } else {
      bytes = await source.download(raw.externalId);
      const sha = createHash("sha256").update(bytes).digest("hex");
      const path = `${source.name}/${raw.externalId}/${sha}.${source.fileExt}`;
      await repo.storeFile(path, bytes);
      await repo.updateRaw(raw.id, { status: "downloaded", filePath: path, fileSha256: sha, fileBytes: bytes.length, fetchedAt: now });
      raw = { ...raw, filePath: path, status: "downloaded" };
    }

    const activity = source.parse(bytes);
    if (isStrengthActivity(activity)) {
      const saved = await repo.saveStrength(raw, activity);
      await repo.updateRaw(raw.id, { status: saved, lastError: saved === "duplicate" ? "Already imported from another source" : null, processedAt: now });
      return;
    }
    if (!RUN_SPORTS.has(activity.sport)) {
      await repo.updateRaw(raw.id, { status: "skipped_type", lastError: `Sport is ${activity.sport}`, processedAt: now });
      return;
    }
    const derived = deriveActivity(activity);
    const candidates = await repo.findDuplicateCandidates(activity.startTime, raw.id);
    const dup = findDuplicate(
      { startTime: activity.startTime, elapsedS: derived.summary.elapsedS, distanceM: derived.summary.distanceM },
      candidates,
    );
    if (dup) {
      await repo.updateRaw(raw.id, { status: "duplicate", lastError: `Duplicate of activity ${dup.id}`, processedAt: now });
      return;
    }
    await repo.saveActivity(raw, activity, derived);
    await repo.updateRaw(raw.id, { status: "processed", lastError: null, processedAt: now });
  } catch (e) {
    const cls = source.classifyError(e);
    if (cls === "auth") throw new SourceAuthError(e instanceof Error ? e.message : String(e));
    if (cls === "stop") throw new StopTick(e instanceof Error ? e.message : String(e));
    if (cls === "unavailable") {
      await repo.updateRaw(raw.id, { status: "unavailable", lastError: e instanceof Error ? e.message : String(e), processedAt: now });
      return;
    }
    const attempts = raw.attempts + 1;
    const permanent = cls === "permanent";
    await repo.updateRaw(raw.id, {
      status: "failed",
      attempts: permanent ? MAX_ATTEMPTS : attempts,
      nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts)),
      lastError: sanitizeError(e),
    });
  }
}

export function unlistedMessage(n: number): string {
  return `Garmin returned a server error for ${n === 1 ? "one activity" : `${n} activities`} in its activity list, so ${n === 1 ? "it was" : "they were"} skipped; everything else synced.`;
}

export function sanitizeError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  // never persist anything that looks like a credential
  return msg.replace(/(ApiKey|Bearer)\s+[^\s"']+/gi, "$1 [redacted]").slice(0, 500);
}

export async function runSyncTick(ctx: TickContext, opts: { createIncremental?: boolean } = {}): Promise<TickResult> {
  const now = () => ctx.now?.() ?? new Date();
  const { repo } = ctx;
  let job = await repo.getActiveJob();
  if (!job && opts.createIncremental) job = await ensureIncrementalJob(repo, now());
  let processedThisTick = 0;

  try {
    // strength recordings from before Løype had strength training were skipped: import them now
    if (job) await repo.requeueStrength();
    if (job && job.status === "queued") {
      await repo.updateJob(job.id, { status: "discovering", started: true });
      job.status = "discovering";
    }
    while (job && !job.cursor.discoveryDone && Date.now() < ctx.deadline) {
      await discoverPage(ctx, job);
    }
    while (Date.now() < ctx.deadline) {
      const batch = await repo.claimPending(5, now(), MAX_ATTEMPTS);
      if (batch.length === 0) break;
      for (const raw of batch) {
        if (Date.now() >= ctx.deadline) break;
        await processOne(ctx, raw);
        processedThisTick++;
      }
    }
  } catch (e) {
    if (e instanceof SourceAuthError || e instanceof GarminAuthError) {
      if (job) await repo.updateJob(job.id, { lastError: e.message });
      return { job, counters: job ? await repo.countForJob(job.id, MAX_ATTEMPTS) : null, processedThisTick, done: false, authError: e.message };
    }
    if (e instanceof StopTick) {
      if (job) await repo.updateJob(job.id, { lastError: e.message });
      return { job, counters: job ? await repo.countForJob(job.id, MAX_ATTEMPTS) : null, processedThisTick, done: false, paused: e.message };
    }
    if (job) await repo.updateJob(job.id, { lastError: sanitizeError(e) });
    throw e;
  }

  if (!job) return { job: null, counters: null, processedThisTick, done: true };
  const counters = await repo.countForJob(job.id, MAX_ATTEMPTS);
  const done = !!job.cursor.discoveryDone && counters.pending === 0;
  const unlisted = job.cursor.unlisted?.length ?? 0;
  await repo.updateJob(job.id, {
    counters,
    ...(done ? { status: "completed" as const, finished: true } : {}),
    ...(done ? { lastError: unlisted ? unlistedMessage(unlisted) : null } : {}),
  });
  return { job: { ...job, status: done ? "completed" : job.status }, counters, processedThisTick, done };
}
