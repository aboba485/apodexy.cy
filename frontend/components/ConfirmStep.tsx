"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

export interface ConfirmRow {
  label: string;
  value: ReactNode;
  /** The figure the action is about. */
  strong?: boolean;
}

const TONES = {
  paper: {
    label: "text-ink/70",
    value: "text-ink",
    divide: "divide-ink/10",
    confirm: "bg-night text-paper hover:bg-night/90 disabled:bg-silent",
    cancel: "border border-ink/20 bg-paper text-ink hover:bg-limestone",
  },
  night: {
    label: "text-paper/75",
    value: "text-paper",
    divide: "divide-paper/15",
    confirm: "bg-paper text-night hover:bg-paper/90 disabled:opacity-60",
    cancel: "border border-paper/30 text-paper hover:bg-paper/10",
  },
} as const;

/**
 * The step before money moves: what will happen, to whom, and that it cannot be undone.
 * Focus lands on its title when it opens, so keyboard and screen-reader users are told.
 */
export function ConfirmStep({
  tone = "paper",
  title,
  rows,
  warning,
  confirm,
  confirming,
  cancel,
  busy,
  onConfirm,
  onCancel,
}: {
  tone?: keyof typeof TONES;
  title: string;
  rows: ConfirmRow[];
  warning: string;
  confirm: string;
  /** Label of the confirm button while the request runs. */
  confirming: string;
  cancel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const c = TONES[tone];
  return (
    <div role="group" aria-labelledby={id}>
      <h3 id={id} ref={heading} tabIndex={-1} className={`text-base font-semibold outline-none ${c.value}`}>
        {title}
      </h3>
      <dl className={`mt-2 divide-y ${c.divide}`}>
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-4 py-2 text-sm">
            <dt className={c.label}>{row.label}</dt>
            <dd className={`text-right ${c.value} ${row.strong ? "text-base font-extrabold" : "font-semibold"}`}>{row.value}</dd>
          </div>
        ))}
      </dl>
      <p className={`mt-2 text-sm font-semibold ${c.value}`}>{warning}</p>
      <div className="mt-3 grid gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          className={`inline-flex w-full items-center justify-center rounded-md px-4 py-3 text-sm font-semibold disabled:cursor-not-allowed ${c.confirm}`}
        >
          {busy ? confirming : confirm}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className={`inline-flex w-full items-center justify-center rounded-md px-4 py-2.5 text-sm font-semibold disabled:opacity-50 ${c.cancel}`}
        >
          {cancel}
        </button>
      </div>
    </div>
  );
}
