"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Dumbbell } from "lucide-react";
import Link from "@/components/link";
import { readDraft, resumeHref, type Draft } from "./logger";

/** "Workout in progress" link, shown wherever you might look for it after leaving the logger. */
export function ResumeBanner() {
  const [d, setD] = useState<Draft | null>(null);
  useEffect(() => setD(readDraft()), []);
  if (!d) return null;
  const done = d.exercises.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0);
  return (
    <Link href={resumeHref(d)} className="card relative flex items-center gap-3.5 overflow-hidden p-4 hover:bg-surface-2/40">
      <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-strength" />
      <span className="flex size-9 shrink-0 animate-pulse items-center justify-center rounded-[0.625rem] bg-strength/15 text-strength">
        <Dumbbell size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[0.9375rem] font-semibold">Workout in progress</span>
        <span className="block truncate text-xs text-muted">
          {d.title} · {done} sets logged · tap to resume
        </span>
      </span>
      <ChevronRight size={18} className="shrink-0 text-subtle" />
    </Link>
  );
}
