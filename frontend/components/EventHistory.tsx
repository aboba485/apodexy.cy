import { ChevronDown } from "lucide-react";
import type { Invoice, InvoiceEvent } from "@/lib/api/types";
import { formatDateTime, formatEUR } from "@/lib/format";

function describe(event: InvoiceEvent, invoice: Invoice): { title: string; detail: string | null } {
  switch (event.type) {
    case "received":
      return { title: "Received from Jinius", detail: `Invoice for ${formatEUR(invoice.amount)}` };
    case "verified":
      return {
        title: "Verified by agent",
        detail: `${formatEUR(invoice.verified_amount)} of ${formatEUR(invoice.amount)} confirmed by sensors`,
      };
    case "approved": {
      const amount = event.amount ?? 0;
      const withheld = invoice.amount - amount;
      const parts = [`${formatEUR(amount)} approved by ${event.actor}`];
      if (withheld > 0) parts.push(`${formatEUR(withheld)} withheld: not confirmed by sensors`);
      if (event.note) parts.push(`Note: ${event.note}`);
      return { title: "Approved", detail: parts.join(" · ") };
    }
    case "rejected":
      return { title: "Rejected", detail: `By ${event.actor}${event.note ? ` · Reason: ${event.note}` : ""}` };
    case "advance_paid":
      return {
        title: "Advance paid by Bank of Cyprus",
        detail: event.amount !== null ? `${formatEUR(event.amount)} paid to the contractor` : null,
      };
    case "paid":
      return {
        title: "Paid",
        detail: [event.amount !== null ? formatEUR(event.amount) : null, event.note].filter(Boolean).join(" · "),
      };
  }
}

/** Collapsed by default. */
export function EventHistory({ invoice }: { invoice: Invoice }) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-sm font-medium text-slate-900 [&::-webkit-details-marker]:hidden">
        <span>
          Event history <span className="font-normal text-slate-500">({invoice.events.length})</span>
        </span>
        <ChevronDown className="h-4 w-4 text-slate-500 transition group-open:rotate-180" aria-hidden />
      </summary>
      <ol className="border-t border-slate-100 px-5 py-4">
        {invoice.events.map((event, i) => {
          const { title, detail } = describe(event, invoice);
          const last = i === invoice.events.length - 1;
          return (
            <li key={`${event.ts}-${event.type}`} className="relative flex gap-3 pb-4 last:pb-0">
              {!last && <span className="absolute left-[5px] top-4 h-full w-px bg-slate-200" aria-hidden />}
              <span className="relative mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full border-2 border-teal-600 bg-white" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">{title}</p>
                {detail && <p className="text-sm text-slate-600">{detail}</p>}
                <p className="text-xs text-slate-400">{formatDateTime(event.ts)}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </details>
  );
}
