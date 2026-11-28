import { useTranslations } from "next-intl";
import type { InvoiceLine, InvoiceLineItem, ServiceType } from "@/lib/api/types";
import { rawEvidence, sortLines } from "@/lib/evidence";
import { useEvidenceText } from "@/lib/useEvidenceText";
import { useFormat } from "@/lib/useFormat";
import { VerdictBadge } from "./badges";
import { inlineEvidence } from "./evidence/EvidenceView";

const headClass = "border-b border-ink/10 text-left text-xs text-muted";

function NoLines() {
  const t = useTranslations("lines");
  return <p className="px-5 pb-4 pt-2 text-sm text-muted">{t("empty")}</p>;
}

/** Plain list of lines without verdicts: used while the decision is still pending. */
export function PlainLinesTable({ lines }: { lines: InvoiceLineItem[] }) {
  const t = useTranslations("lines");
  const f = useFormat();
  if (lines.length === 0) return <NoLines />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className={headClass}>
            <th className="py-2.5 pl-5 pr-3 font-semibold">{t("device")}</th>
            <th className="px-3 py-2.5 font-semibold">{t("work")}</th>
            <th className="py-2.5 pl-3 pr-5 text-right font-semibold">{t("amount")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/10">
          {lines.map((line) => (
            <tr key={line.id}>
              <td className="py-2.5 pl-5 pr-3 font-semibold text-ink">{line.device_id}</td>
              <td className="px-3 py-2.5 text-muted">{line.description}</td>
              <td className="py-2.5 pl-3 pr-5 text-right text-ink">{f.eur(line.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Invoice lines with the verdict and one plain sentence of evidence, problem lines first.
 * A service whose evidence is a per-line chart (bins) shows it above the sentence.
 */
export function LinesTable({ service, lines }: { service: ServiceType; lines: InvoiceLine[] }) {
  const t = useTranslations("lines");
  const f = useFormat();
  const text = useEvidenceText();
  const inline = inlineEvidence(service);
  if (lines.length === 0) return <NoLines />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className={headClass}>
            <th className="py-2.5 pl-5 pr-3 font-semibold">{t("device")}</th>
            <th className="px-3 py-2.5 font-semibold">{t("work")}</th>
            <th className="px-3 py-2.5 text-right font-semibold">{t("amount")}</th>
            <th className="px-3 py-2.5 font-semibold">{t("check")}</th>
            <th className="py-2.5 pl-3 pr-5 font-semibold">{t("evidence")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/10">
          {sortLines(lines).map((line) => (
            <tr key={line.id}>
              <td className="whitespace-nowrap py-2.5 pl-5 pr-3 font-semibold text-ink">{line.device_id}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-muted">{line.description}</td>
              <td
                className={`px-3 py-2.5 text-right ${
                  line.verdict === "confirmed" ? "text-ink" : "text-withheld line-through"
                }`}
              >
                {f.eur(line.amount)}
              </td>
              <td className="px-3 py-2.5">
                <VerdictBadge verdict={line.verdict} />
              </td>
              <td className="py-2.5 pl-3 pr-5 text-ink">
                {inline && <inline.Chart line={line} />}
                <p title={rawEvidence(line)}>{text.describe(line)}</p>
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
