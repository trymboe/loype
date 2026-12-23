"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";

/**
 * A number box for set entry: keeps what you type ("62." or "1,5") while focused and reports the
 * number. Opens the decimal or number pad on phones and selects its text on focus, so typing replaces it.
 */
export function NumInput({
  value,
  onChange,
  decimals = true,
  placeholder,
  className,
  label,
  min = 0,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  decimals?: boolean;
  placeholder?: string;
  className?: string;
  label: string;
  min?: number;
}) {
  const fmt = (v: number | null) => (v == null ? "" : String(Math.round(v * 100) / 100));
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(fmt(value));
  }, [value]);
  return (
    <input
      inputMode={decimals ? "decimal" : "numeric"}
      enterKeyHint="next"
      aria-label={label}
      value={text}
      placeholder={placeholder}
      onFocus={(e) => {
        focused.current = true;
        e.currentTarget.select();
      }}
      onBlur={() => {
        focused.current = false;
        setText(fmt(value));
      }}
      onChange={(e) => {
        const t = e.target.value.replace(",", ".").replace(decimals ? /[^0-9.\-]/g : /[^0-9]/g, "");
        setText(t);
        if (t === "" || t === "." || t === "-") return onChange(null);
        const n = Number(t);
        if (Number.isFinite(n)) onChange(n < min ? min : n);
      }}
      className={clsx("tabular h-9 w-full min-w-0 rounded-lg bg-surface-2 px-1 text-center text-[0.9375rem] font-semibold outline-none placeholder:font-normal placeholder:text-subtle focus:ring-2 focus:ring-strength", className)}
    />
  );
}

/** "m:ss" or seconds → seconds. */
export function DurationInput({ value, onChange, label }: { value: number | null; onChange: (v: number | null) => void; label: string }) {
  const fmt = (s: number | null) => (s == null ? "" : s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : String(s));
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(fmt(value));
  }, [value]);
  return (
    <input
      inputMode="numeric"
      aria-label={label}
      value={text}
      placeholder="sec"
      onFocus={(e) => {
        focused.current = true;
        e.currentTarget.select();
      }}
      onBlur={() => {
        focused.current = false;
        setText(fmt(value));
      }}
      onChange={(e) => {
        const t = e.target.value.replace(/[^0-9:]/g, "");
        setText(t);
        if (!t) return onChange(null);
        const parts = t.split(":").map(Number);
        const s = parts.length === 2 ? parts[0] * 60 + (parts[1] || 0) : parts[0];
        if (Number.isFinite(s)) onChange(s);
      }}
      className="tabular h-9 w-full min-w-0 rounded-lg bg-surface-2 px-1 text-center text-[0.9375rem] font-semibold outline-none placeholder:font-normal placeholder:text-subtle focus:ring-2 focus:ring-strength"
    />
  );
}
