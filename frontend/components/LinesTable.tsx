import type { InvoiceLine } from "@/lib/api/types";
import { describeEvidence, rawEvidence, sortLines } from "@/lib/evidence";
import { formatEUR } from "@/lib/format";
import { VerdictBadge } from "./badges";
import { MiniTimeline, TimelineLegend } from "./MiniTimeline";

/** Plain list of lines without verdicts: used while the decision is still pending. */
export function PlainLinesTable({ lines }: { lines: InvoiceLine[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
            <th className="py-2 pl-5 pr-3 font-medium">Device</th>
            <th className="px-3 py-2 font-medium">Work</th>
            <th className="py-2 pl-3 pr-5 text-right font-medium">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {lines.map((line) => (
            <tr key={line.id}>
              <td className="py-2.5 pl-5 pr-3 font-mono text-[13px] font-medium text-slate-900">{line.device_id}</td>
              <td className="px-3 py-2.5 text-slate-600">{line.description}</td>
              <td className="py-2.5 pl-3 pr-5 text-right tabular-nums text-slate-900">{formatEUR(line.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Invoice lines with sensor evidence, unconfirmed lines first. Read-only. */
export function LinesTable({ lines }: { lines: InvoiceLine[] }) {
  const sorted = sortLines(lines);
  const kind = sorted[0]?.evidence.kind ?? "light";
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
              <th className="py-2 pl-5 pr-3 font-medium">Device</th>
              <th className="px-3 py-2 font-medium">Work</th>
              <th className="px-3 py-2 text-right font-medium">Amount</th>
              <th className="px-3 py-2 font-medium">Sensor check</th>
              <th className="py-2 pl-3 pr-5 font-medium">Evidence</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sorted.map((line) => (
              <tr key={line.id} className={line.verdict === "confirmed" ? "" : "bg-slate-50/70"}>
                <td className="py-3 pl-5 pr-3 align-top font-mono text-[13px] font-medium text-slate-900">
                  {line.device_id}
                </td>
                <td className="whitespace-nowrap px-3 py-3 align-top text-slate-600">{line.description}</td>
                <td
                  className={`px-3 py-3 text-right align-top tabular-nums ${
                    line.verdict === "confirmed" ? "text-slate-900" : "text-slate-400 line-through"
                  }`}
                >
                  {formatEUR(line.amount)}
                </td>
                <td className="px-3 py-3 align-top">
                  <VerdictBadge verdict={line.verdict} />
                </td>
                <td className="py-3 pl-3 pr-5 align-top">
                  {line.evidence.kind === "light" ? (
                    <MiniTimeline kind="light" nights={line.evidence.nights} cutoff={line.evidence.cutoff} />
                  ) : (
                    <MiniTimeline
                      kind="bin"
                      readings={line.evidence.readings}
                      pickups={line.evidence.pickups}
                      cutoff={line.evidence.cutoff}
                    />
                  )}
                  <p className="mt-1 text-xs text-slate-600" title={rawEvidence(line)}>
                    {describeEvidence(line)}
                  </p>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="border-t border-slate-100 px-5 py-3">
        <TimelineLegend kind={kind} />
      </div>
    </div>
  );
}
