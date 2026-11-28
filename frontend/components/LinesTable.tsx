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
          <tr className="border-b border-ink/10 text-left text-xs font-semibold text-silent">
            <th className="py-2 pl-5 pr-3 font-semibold">Device</th>
            <th className="px-3 py-2 font-semibold">Work</th>
            <th className="py-2 pl-3 pr-5 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/10">
          {lines.map((line) => (
            <tr key={line.id}>
              <td className="py-2.5 pl-5 pr-3 text-xs font-semibold text-ink">{line.device_id}</td>
              <td className="px-3 py-2.5 text-ink/70">{line.description}</td>
              <td className="py-2.5 pl-3 pr-5 text-right tabular-nums text-ink">{formatEUR(line.amount)}</td>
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
            <tr className="border-b border-ink/10 text-left text-xs font-semibold text-silent">
              <th className="py-2 pl-5 pr-3 font-semibold">Device</th>
              <th className="px-3 py-2 font-semibold">Work</th>
              <th className="px-3 py-2 text-right font-semibold">Amount</th>
              <th className="px-3 py-2 font-semibold">Sensor check</th>
              <th className="py-2 pl-3 pr-5 font-semibold">Evidence</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/10">
            {sorted.map((line) => (
              <tr key={line.id} className={line.verdict === "confirmed" ? "" : "bg-limestone"}>
                <td className="py-3 pl-5 pr-3 align-top text-xs font-semibold text-ink">
                  {line.device_id}
                </td>
                <td className="whitespace-nowrap px-3 py-3 align-top text-ink/70">{line.description}</td>
                <td
                  className={`px-3 py-3 text-right align-top tabular-nums ${
                    line.verdict === "confirmed" ? "text-ink" : "text-silent line-through"
                  }`}
                >
                  {formatEUR(line.amount)}
                </td>
                <td className="px-3 py-3 align-top">
                  <VerdictBadge verdict={line.verdict} />
                </td>
                <td className="py-3 pl-3 pr-5 align-top">
                  {line.evidence.kind !== "bin" ? (
                    <MiniTimeline kind="light" nights={line.evidence.nights} cutoff={line.evidence.cutoff} />
                  ) : (
                    <MiniTimeline
                      kind="bin"
                      readings={line.evidence.readings}
                      pickups={line.evidence.pickups}
                      cutoff={line.evidence.cutoff}
                    />
                  )}
                  <p className="mt-1 text-xs text-ink/70" title={rawEvidence(line)}>
                    {describeEvidence(line)}
                  </p>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="border-t border-ink/10 px-5 py-3">
        <TimelineLegend kind={kind === "bin" ? "bin" : "light"} />
      </div>
    </div>
  );
}
