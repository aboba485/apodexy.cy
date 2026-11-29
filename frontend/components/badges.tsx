import { Check, Minus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { InvoiceCore, InvoiceStatus, Verdict, VerdictCounts, VerificationStatus } from "@/lib/api/types";
import { usePartyName } from "@/lib/usePartyName";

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

const VERDICTS: Record<Verdict, { className: string; chip: string; glyph: typeof Check }> = {
  confirmed: { className: "bg-confirmed/10 text-confirmed", chip: "bg-confirmed", glyph: Check },
  not_confirmed: { className: "bg-withheld/10 text-withheld", chip: "bg-withheld", glyph: X },
  no_data: { className: "bg-silent/15 text-muted", chip: "bg-silent", glyph: Minus },
};

/** Round icon for a verdict: readable on both paper and night. Icon shape, not colour alone. */
export function VerdictIcon({ verdict, size = 16 }: { verdict: Verdict; size?: number }) {
  const t = useTranslations("verdict");
  const v = VERDICTS[verdict];
  return (
    <span
      role="img"
      aria-label={t(verdict)}
      title={t(verdict)}
      className={`inline-flex shrink-0 items-center justify-center rounded-full text-paper ${v.chip}`}
      style={{ width: size, height: size }}
    >
      <v.glyph strokeWidth={3.5} style={{ width: size * 0.62, height: size * 0.62 }} aria-hidden />
    </span>
  );
}

export function VerdictBadge({ verdict }: { verdict: Verdict }) {
  const t = useTranslations("verdict");
  const v = VERDICTS[verdict];
  return (
    <Badge className={v.className} title={`verdict: ${verdict}`}>
      <v.glyph className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
      {t(verdict)}
    </Badge>
  );
}

const STATUS_CLASS: Record<InvoiceStatus, string> = {
  received: "bg-night text-paper",
  verified: "bg-night text-paper",
  approved: "bg-confirmed/10 text-confirmed",
  financed: "bg-ink/10 text-ink",
  paid: "bg-confirmed text-paper",
  rejected: "bg-silent/15 text-muted",
  blocked: "bg-silent/15 text-muted",
};

/** The state of an invoice in one badge. A financed invoice names the bank that paid the advance. */
export function StatusBadge({
  status,
  financing,
  payment_pending: paymentPending = false,
}: Pick<InvoiceCore, "status" | "financing"> & Partial<Pick<InvoiceCore, "payment_pending">>) {
  const t = useTranslations("status");
  const nameOf = usePartyName();
  // A payment in flight is the most important thing to know about an approved invoice.
  if (paymentPending && status !== "paid") {
    return (
      <Badge className="bg-lamp/20 text-ink" title={`status: ${status}, payment unconfirmed`}>
        {t("paymentPending")}
      </Badge>
    );
  }
  return (
    <Badge className={STATUS_CLASS[status]} title={`status: ${status}`}>
      {status === "financed" && financing ? t("financedBy", { bank: nameOf(financing.bank) }) : t(status)}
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
  const t = useTranslations("badges");
  const total = counts.confirmed + counts.not_confirmed + counts.no_data;
  const title = `verification: ${verification}`;
  // Not checked yet: neither a result nor a call to review.
  if (verification === "pending") {
    return (
      <Badge className="bg-silent/15 text-muted" title={title}>
        {t("checking")}
      </Badge>
    );
  }
  if (verification === "fully_verified") {
    return (
      <Badge className="bg-confirmed/10 text-confirmed" title={title}>
        {isOpen(status) ? t("fullyVerified") : t("allConfirmed")}
      </Badge>
    );
  }
  if (isOpen(status)) {
    return (
      <Badge className="bg-withheld/10 text-withheld" title={title}>
        {t("needsReview")}
      </Badge>
    );
  }
  return (
    <Badge className="bg-silent/15 text-muted" title={title}>
      {t("someConfirmed", { confirmed: counts.confirmed, total })}
    </Badge>
  );
}

export function AdvanceAvailableBadge({ amount }: { amount: string }) {
  const t = useTranslations("badges");
  return (
    <Badge className="bg-night text-paper">
      {t.rich("advanceAvailable", { amount, lamp: (chunks) => <span className="text-lamp">{chunks}</span> })}
    </Badge>
  );
}
