import { describe, expect, it } from "vitest";
import { gzipSync } from "fflate";
import { runSyncTick } from "@/lib/ingest/engine";
import { MemoryIngestRepo } from "@/lib/ingest/memory-repo";
import { IntervalsNotFoundError, type IntervalsActivity } from "@/lib/integrations/intervals/client";
import { fitFromDownload, intervalsSource, type IntervalsActivityLike } from "@/lib/integrations/intervals/source";
import { buildFit } from "./fit-builder";

const NOW = new Date(Date.UTC(2026, 11, 5, 12));
const start = new Date(Date.UTC(2026, 11, 4, 13, 30));

function fakeIntervals(acts: (IntervalsActivity & { file?: "gzip" | "gpx" | "missing" })[]) {
  const calls: string[] = [];
  const fit = buildFit({ start, segments: [{ durationS: 1800, speedMs: 2.9, hr: 140 }] });
  const c: IntervalsActivityLike = {
    async listActivities(oldest, newest) {
      calls.push(`list ${oldest} ${newest}`);
      return acts;
    },
    async downloadActivityFile(id) {
      calls.push(`file ${id}`);
      const a = acts.find((x) => x.id === id)!;
      if (a.file === "missing") throw new IntervalsNotFoundError("no file", 404);
      if (a.file === "gpx") return gzipSync(new TextEncoder().encode("<?xml version='1.0'?><gpx></gpx>"));
      return gzipSync(fit);
    },
    async downloadActivityFitFile(id) {
      calls.push(`fit-file ${id}`);
      return fit;
    },
  };
  return { c, calls };
}

describe("Intervals.icu activity source", () => {
  it("imports a treadmill run from a gzipped original FIT and skips non-runs and Strava stubs", async () => {
    const repo = new MemoryIngestRepo();
    const { c, calls } = fakeIntervals([
      { id: "i1", type: "VirtualRun", name: "Treadmill", start_date: "2026-12-04T13:30:00Z", source: "GARMIN_CONNECT" },
      { id: "i2", type: "Walk", start_date: "2026-12-04T09:00:00Z" },
      { id: "i3", type: "Run", start_date: "2026-12-02T09:00:00Z", source: "STRAVA" },
    ]);
    await repo.createJob("incremental", "2026-11-30", "2026-12-06");
    const r = await runSyncTick({ repo, source: intervalsSource(c), now: () => NOW, deadline: Date.now() + 20_000 });
    expect(r.done).toBe(true);
    expect(repo.activities).toHaveLength(1);
    expect(repo.raws.find((x) => x.externalId === "i1")?.status).toBe("processed");
    expect(repo.raws.filter((x) => x.status === "skipped_type").map((x) => x.externalId).sort()).toEqual(["i2", "i3"]);
    expect(calls[0]).toBe("list 2026-11-29 2026-12-07");
    expect(calls.filter((x) => x.startsWith("list"))).toHaveLength(1);
  });

  it("falls back to Intervals.icu's FIT file when the original is GPX, and marks missing files unavailable", async () => {
    const repo = new MemoryIngestRepo();
    const { c, calls } = fakeIntervals([
      { id: "g1", type: "Run", start_date: "2026-12-04T13:30:00Z", file: "gpx" },
      { id: "m1", type: "Run", start_date: "2026-12-01T13:30:00Z", file: "missing" },
    ]);
    await repo.createJob("incremental", "2026-11-30", "2026-12-06");
    const r = await runSyncTick({ repo, source: intervalsSource(c), now: () => NOW, deadline: Date.now() + 20_000 });
    expect(r.done).toBe(true);
    expect(calls).toContain("fit-file g1");
    expect(repo.raws.find((x) => x.externalId === "g1")?.status).toBe("processed");
    expect(repo.raws.find((x) => x.externalId === "m1")?.status).toBe("unavailable");
  });

  it("unwraps plain, gzipped and non-FIT downloads", () => {
    const fit = buildFit({ start, segments: [{ durationS: 60, speedMs: 3, hr: 140 }] });
    expect(fitFromDownload(fit, "x")).toEqual(fit);
    expect(fitFromDownload(gzipSync(fit), "x")).toEqual(fit);
    expect(fitFromDownload(new TextEncoder().encode("<gpx/>"), "x")).toBeNull();
  });
});
