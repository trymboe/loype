"use client";

import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtClock, toUnit, type WeightUnit } from "@/lib/strength/math";

export interface ExercisePoint {
  date: string;
  e1rm: number | null;
  top: number | null;
  volume: number | null;
  reps: number | null;
  duration: number | null;
  distance: number | null;
}

type Metric = "e1rm" | "top" | "volume" | "reps" | "duration" | "distance";
const LABEL: Record<Metric, string> = { e1rm: "Est. 1RM", top: "Top weight", volume: "Volume", reps: "Best reps", duration: "Longest", distance: "Distance" };
const monthYear = (v: string) => new Date(`${v}T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const fullDate = (v: string) => new Date(`${v}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const shortDate = (v: string) => new Date(`${v}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** Per-session progress line for one exercise, with a switch between the metrics that apply. */
export function ExerciseChart({ points, metrics, unit }: { points: ExercisePoint[]; metrics: Metric[]; unit: WeightUnit }) {
  const [m, setM] = useState<Metric>(metrics[0]);
  const weighty = m === "e1rm" || m === "top" || m === "volume";
  const data = points.filter((p) => p[m] != null).map((p) => ({ date: p.date, v: weighty ? Math.round(toUnit(p[m]!, unit) * 10) / 10 : p[m] }));
  // over more than one year a day and month alone don't say when
  const years = data.length > 0 && data[0].date.slice(0, 4) !== data[data.length - 1].date.slice(0, 4);
  const fmt = (v: number) => (m === "duration" ? fmtClock(v) : m === "distance" ? `${v} m` : weighty ? `${v} ${unit}` : `${v}`);
  return (
    <div>
      {metrics.length > 1 && (
        <div className="mb-3 flex gap-1.5 overflow-x-auto">
          {metrics.map((k) => (
            <button key={k} type="button" className="chip shrink-0" aria-pressed={m === k} onClick={() => setM(k)}>
              {LABEL[k]}
            </button>
          ))}
        </div>
      )}
      {data.length < 2 ? (
        <p className="py-6 text-center text-sm text-muted">Log this exercise twice to see a trend.</p>
      ) : (
        <div className="h-48">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 6, right: 6, left: -14, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--grid)" />
              <XAxis dataKey="date" tickFormatter={years ? monthYear : shortDate} tick={{ fontSize: 11, fill: "var(--subtle)" }} tickLine={false} axisLine={false} minTickGap={20} />
              <YAxis domain={["auto", "auto"]} tick={{ fontSize: 11, fill: "var(--subtle)" }} tickLine={false} axisLine={false} tickFormatter={(v) => (m === "duration" ? fmtClock(v) : String(v))} />
              <Tooltip
                content={({ active, payload }) => {
                  const p = payload?.[0]?.payload as { date: string; v: number } | undefined;
                  if (!active || !p) return null;
                  return (
                    <div className="chart-tip">
                      <p className="font-semibold">{years ? fullDate(p.date) : shortDate(p.date)}</p>
                      <p>
                        {LABEL[m]}: {fmt(p.v)}
                      </p>
                    </div>
                  );
                }}
              />
              <Line type="monotone" dataKey="v" stroke="var(--strength)" strokeWidth={2.25} dot={{ r: 2.5, fill: "var(--strength)" }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
