import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Invoice, InvoiceEvent } from "@/lib/api/types";
import { sub, ZERO } from "@/lib/money";
import { useFormat } from "@/lib/useFormat";

type T = ReturnType<typeof useTranslations<"history">>;
type F = ReturnType<typeof useFormat>;

/**
 * Title and detail of one event, built from its fields. Notes written by people
 * (approval note, rejection reason) are shown as they are; system notes are not.
 */
function describe(event: InvoiceEvent, invoice: Invoice, t: T, f: F, bank: string): { title: string; detail: string | null } {
  switch (event.type) {
    case "received":
      return { title: t("received", { actor: event.actor }), detail: t("receivedDetail", { amount: f.eur(invoice.amount) }) };
    case "verified":
      return {
        title: t("verified"),
        detail: t("verifiedDetail", { confirmed: f.eur(invoice.verified_amount), total: f.eur(invoice.amount) }),
      };
    case "approved": {
      const amount = event.amount ?? ZERO;
      const withheld = sub(invoice.amount, amount);
      const parts = [t("approvedBy", { amount: f.eur(amount), actor: event.actor })];
      if (withheld > 0) parts.push(t("withheld", { amount: f.eur(withheld) }));
      if (event.note) parts.push(t("note", { note: event.note }));
      return { title: t("approved"), detail: parts.join(" · ") };
    }
    case "rejected": {
      const parts = [t("rejectedBy", { actor: event.actor })];
      if (event.note) parts.push(t("reason", { reason: event.note }));
      return { title: t("rejected"), detail: parts.join(" · ") };
    }
    case "advance_paid":
      return {
        title: t("advancePaid", { bank }),
        detail: event.amount !== null ? t("advancePaidDetail", { amount: f.eur(event.amount) }) : null,
      };
    case "remainder_paid":
      return {
        title: t("remainderPaid", { bank }),
        detail: event.amount !== null ? t("advancePaidDetail", { amount: f.eur(event.amount) }) : null,
      };
    case "paid": {
      const payment = invoice.payment;
      if (event.amount === null) return { title: t("paid"), detail: null };
      const payee = payment ? (payment.payee === "bank" ? bank : payment.payee_name) : null;
      return {
        title: t("paid"),
        detail: payee ? t("paidTo", { amount: f.eur(event.amount), payee }) : f.eur(event.amount),
      };
    }
  }
}

/** Collapsed by default. */
export function EventHistory({ invoice }: { invoice: Invoice }) {
  const t = useTranslations("history");
  const tc = useTranslations("common");
  const f = useFormat();
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden">
        <span>
          {t.rich("title", {
            count: invoice.events.length,
            muted: (chunks) => <span className="font-normal text-silent">{chunks}</span>,
          })}
        </span>
        <ChevronDown className="h-4 w-4 text-silent transition group-open:rotate-180" aria-hidden />
      </summary>
      <ol className="border-t border-ink/10 px-5 py-4">
        {invoice.events.map((event, i) => {
          const { title, detail } = describe(event, invoice, t, f, tc("bank"));
          const last = i === invoice.events.length - 1;
          return (
            <li key={`${event.ts}-${event.type}`} className="relative flex gap-3 pb-4 last:pb-0">
              {!last && <span className="absolute left-[5px] top-4 h-full w-px bg-ink/10" aria-hidden />}
              <span className="relative mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full border-2 border-night bg-paper" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{title}</p>
                {detail && <p className="text-sm text-ink/70">{detail}</p>}
                <p className="text-xs text-silent">{f.dateTime(event.ts)}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </details>
  );
}
