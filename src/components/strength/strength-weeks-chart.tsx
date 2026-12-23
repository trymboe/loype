"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { StrengthWeek } from "@/lib/strength/progress";
import { toUnit, type WeightUnit } from "@/lib/strength/math";

const shortDate = (v: string) => new Date(`${v}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** Weekly strength training: hard sets, volume or sessions. */
export function StrengthWeeksChart({ weeks, unit }: { weeks: StrengthWeek[]; unit: WeightUnit }) {
  const [m, setM] = useState<"sets" | "volume" | "sessions">("sets");
  const data = weeks.map((w) => ({ ...w, v: m === "sets" ? w.sets : m === "sessions" ? w.sessions : Math.round(toUnit(w.volumeKg, unit)) }));
  return (
    <div>
      <div className="mb-3 flex gap-1.5">
        {(["sets", "volume", "sessions"] as const).map((k) => (
          <button key={k} type="button" className="chip" aria-pressed={m === k} onClick={() => setM(k)}>
            {k === "sets" ? "Hard sets" : k === "volume" ? `Volume (${unit})` : "Sessions"}
          </button>
        ))}
      </div>
      <div className="h-44">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 0, left: -14, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--grid)" />
            <XAxis dataKey="weekStart" tickFormatter={shortDate} tick={{ fontSize: 11, fill: "var(--subtle)" }} tickLine={false} axisLine={false} minTickGap={16} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--subtle)" }} tickLine={false} axisLine={false} />
            <Tooltip
              cursor={{ fill: "var(--grid)" }}
              content={({ active, payload }) => {
                const p = payload?.[0]?.payload as (StrengthWeek & { v: number }) | undefined;
                if (!active || !p) return null;
                return (
                  <div className="chart-tip">
                    <p className="mb-0.5 font-semibold">Week of {shortDate(p.weekStart)}</p>
                    <p>
                      {p.sessions} sessions · {p.sets} hard sets
                    </p>
                    <p className="text-muted">
                      {Math.round(toUnit(p.volumeKg, unit)).toLocaleString("en-GB")} {unit}
                      {p.minutes ? ` · ${p.minutes} min` : ""}
                    </p>
                  </div>
                );
              }}
            />
            <Bar dataKey="v" radius={[4, 4, 1, 1]} maxBarSize={28} isAnimationActive={false}>
              {data.map((d, i) => (
                <Cell key={d.weekStart} fill="var(--strength)" fillOpacity={i === data.length - 1 ? 0.45 : 0.9} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
