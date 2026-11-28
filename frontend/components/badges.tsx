import { Check, Minus, X } from "lucide-react";
import type { ReactNode } from "react";
import type { InvoiceStatus, Verdict, VerdictCounts, VerificationStatus } from "@/lib/api/types";

function Badge({ className, title, children }: { className: string; title?: string; children: ReactNode }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold ${className}`}
    >
      {children}
    </span>
  );
}

const VERDICTS: Record<Verdict, { label: string; className: string; chip: string; glyph: typeof Check }> = {
  confirmed: { label: "Confirmed", className: "bg-confirmed/10 text-confirmed", chip: "bg-confirmed", glyph: Check },
  not_confirmed: { label: "Not confirmed", className: "bg-withheld/10 text-withheld", chip: "bg-withheld", glyph: X },
  no_data: { label: "No data", className: "bg-silent/15 text-ink/70", chip: "bg-silent", glyph: Minus },
};

/** Round icon for a verdict: readable on both paper and night. Icon shape, not colour alone. */
export function VerdictIcon({ verdict, size = 16 }: { verdict: Verdict; size?: number }) {
  const v = VERDICTS[verdict];
  return (
    <span
      role="img"
      aria-label={v.label}
      title={v.label}
      className={`inline-flex shrink-0 items-center justify-center rounded-full text-paper ${v.chip}`}
      style={{ width: size, height: size }}
    >
      <v.glyph strokeWidth={3.5} style={{ width: size * 0.62, height: size * 0.62 }} aria-hidden />
    </span>
  );
}

export function VerdictBadge({ verdict }: { verdict: Verdict }) {
  const v = VERDICTS[verdict];
  return (
    <Badge className={v.className} title={`verdict: ${verdict}`}>
      <v.glyph className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
      {v.label}
    </Badge>
  );
}

const STATUSES: Record<InvoiceStatus, { label: string; className: string }> = {
  received: { label: "Awaiting decision", className: "bg-night text-paper" },
  verified: { label: "Awaiting decision", className: "bg-night text-paper" },
  approved: { label: "Approved", className: "bg-confirmed/10 text-confirmed" },
  financed: { label: "Advance paid", className: "bg-ink/10 text-ink" },
  paid: { label: "Paid", className: "bg-confirmed text-paper" },
  rejected: { label: "Rejected", className: "bg-silent/15 text-ink/70" },
};

export function StatusBadge({ status }: { status: InvoiceStatus }) {
  const s = STATUSES[status];
  return (
    <Badge className={s.className} title={`status: ${status}`}>
      {s.label}
    </Badge>
  );
}

function isOpen(status: InvoiceStatus): boolean {
  return status === "received" || status === "verified";
}

/**
 * Result of the sensor check. "Needs review" is a call to action, so it shows only
 * while the invoice awaits a decision; a closed invoice gets a neutral result instead.
 */
export function VerificationBadge({
  status,
  verification,
  counts,
}: {
  status: InvoiceStatus;
  verification: VerificationStatus;
  counts: VerdictCounts;
}) {
  const total = counts.confirmed + counts.not_confirmed + counts.no_data;
  const title = `verification: ${verification}`;
  if (verification === "fully_verified") {
    return (
      <Badge className="bg-confirmed/10 text-confirmed" title={title}>
        {isOpen(status) ? "Fully verified" : "All confirmed"}
      </Badge>
    );
  }
  if (isOpen(status)) {
    return (
      <Badge className="bg-withheld/10 text-withheld" title={title}>
        Needs review
      </Badge>
    );
  }
  return (
    <Badge className="bg-silent/15 text-ink/70" title={title}>
      {counts.confirmed} of {total} confirmed
    </Badge>
  );
}

export function FinancedBadge() {
  return <Badge className="bg-night text-paper">Financed by BoC</Badge>;
}

export function AdvanceAvailableBadge({ amount }: { amount: string }) {
  return (
    <Badge className="bg-night text-paper">
      Advance available: <span className="text-lamp">{amount}</span>
    </Badge>
  );
}
