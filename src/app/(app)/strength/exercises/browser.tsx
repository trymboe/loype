"use client";

import Link from "@/components/link";
import { ChevronRight } from "lucide-react";
import { ExerciseLine, FilterBar, useExerciseFilter } from "@/components/strength/exercise-picker";
import type { Exercise } from "@/lib/strength/types";

/** The exercise library: search, body-part chips and an equipment filter over built-in and your own exercises. */
export function ExerciseBrowser({ custom, recent, counts }: { custom: Exercise[]; recent: string[]; counts: Record<string, number> }) {
  const f = useExerciseFilter(custom, recent);
  const shown = f.list.slice(0, 250);
  return (
    <>
      <div className="sticky top-0 z-20 -mx-4 bg-bg/85 px-4 pt-1 pb-3 backdrop-blur-xl md:-mx-10 md:px-10">
        <FilterBar f={f} hasHistory={recent.length > 0} />
      </div>
      <p className="mb-2 px-1 text-xs text-muted">{f.list.length} exercises</p>
      <ul className="card divide-hairline overflow-hidden">
        {shown.map((x) => (
          <li key={x.id}>
            <Link href={`/strength/exercises/${x.id}`} className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-surface-2/50">
              <ExerciseLine
                x={x}
                right={
                  <>
                    {counts[x.id] ? <span className="tabular shrink-0 text-xs text-muted">{counts[x.id]}×</span> : null}
                    <ChevronRight size={16} className="shrink-0 text-subtle" />
                  </>
                }
              />
            </Link>
          </li>
        ))}
        {f.list.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted">Nothing matches. Try fewer words or clear a filter.</li>}
      </ul>
      {f.list.length > shown.length && <p className="mt-3 text-center text-xs text-muted">Showing {shown.length} of {f.list.length}. Search or filter to see the rest.</p>}
    </>
  );
}
