import type { InvoiceLine } from "@/lib/api/types";
import { describeEvidence, rawEvidence, sortLines } from "@/lib/evidence";
import { formatEUR } from "@/lib/format";
import { VerdictBadge } from "./badges";
import { inlineEvidence } from "./evidence/EvidenceView";

const headClass = "border-b border-ink/10 text-left text-xs text-silent";

/** Plain list of lines without verdicts: used while the decision is still pending. */
export function PlainLinesTable({ lines }: { lines: InvoiceLine[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className={headClass}>
            <th className="py-2.5 pl-5 pr-3 font-semibold">Device</th>
            <th className="px-3 py-2.5 font-semibold">Work</th>
            <th className="py-2.5 pl-3 pr-5 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/10">
          {lines.map((line) => (
            <tr key={line.id}>
              <td className="py-2.5 pl-5 pr-3 font-semibold text-ink">{line.device_id}</td>
              <td className="px-3 py-2.5 text-ink/70">{line.description}</td>
              <td className="py-2.5 pl-3 pr-5 text-right text-ink">{formatEUR(line.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Invoice lines with the verdict and one plain-English sentence of evidence, problem lines first.
 * A service whose evidence is a per-line chart (bins) shows it above the sentence.
 */
export function LinesTable({ lines }: { lines: InvoiceLine[] }) {
  const inline = inlineEvidence(lines);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className={headClass}>
            <th className="py-2.5 pl-5 pr-3 font-semibold">Device</th>
            <th className="px-3 py-2.5 font-semibold">Work</th>
            <th className="px-3 py-2.5 text-right font-semibold">Amount</th>
            <th className="px-3 py-2.5 font-semibold">Sensor check</th>
            <th className="py-2.5 pl-3 pr-5 font-semibold">Evidence</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/10">
          {sortLines(lines).map((line) => (
            <tr key={line.id}>
              <td className="whitespace-nowrap py-2.5 pl-5 pr-3 font-semibold text-ink">{line.device_id}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-ink/70">{line.description}</td>
              <td
                className={`px-3 py-2.5 text-right ${
                  line.verdict === "confirmed" ? "text-ink" : "text-withheld line-through"
                }`}
              >
                {formatEUR(line.amount)}
              </td>
              <td className="px-3 py-2.5">
                <VerdictBadge verdict={line.verdict} />
              </td>
              <td className="py-2.5 pl-3 pr-5 text-ink">
                {inline && <inline.Chart line={line} />}
                <p title={rawEvidence(line)}>{describeEvidence(line)}</p>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {inline && (
        <div className="border-t border-ink/10 px-5 py-3">
          <inline.Legend />
        </div>
      )}
    </div>
  );
}
