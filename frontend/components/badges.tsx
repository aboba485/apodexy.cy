import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CircleCheckBig,
  CircleDashed,
  Clock,
  HelpCircle,
  Landmark,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import type { InvoiceStatus, Verdict, VerificationStatus } from "@/lib/api/types";

type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

function Pill({
  icon: IconComponent,
  className,
  title,
  children,
}: {
  icon: Icon;
  className: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${className}`}
    >
      <IconComponent className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {children}
    </span>
  );
}

const VERDICTS: Record<Verdict, { label: string; icon: Icon; className: string }> = {
  confirmed: {
    label: "Confirmed",
    icon: CheckCircle2,
    className: "bg-emerald-50 text-emerald-800 ring-emerald-600/25",
  },
  not_confirmed: {
    label: "Not confirmed",
    icon: XCircle,
    className: "bg-red-50 text-red-800 ring-red-600/25",
  },
  no_data: {
    label: "No data",
    icon: HelpCircle,
    className: "bg-slate-100 text-slate-700 ring-slate-500/25",
  },
};

export function VerdictBadge({ verdict }: { verdict: Verdict }) {
  const v = VERDICTS[verdict];
  return (
    <Pill icon={v.icon} className={v.className} title={`verdict: ${verdict}`}>
      {v.label}
    </Pill>
  );
}

const STATUSES: Record<InvoiceStatus, { label: string; icon: Icon; className: string }> = {
  received: {
    label: "Awaiting decision",
    icon: Clock,
    className: "bg-amber-50 text-amber-900 ring-amber-600/25",
  },
  verified: {
    label: "Awaiting decision",
    icon: Clock,
    className: "bg-amber-50 text-amber-900 ring-amber-600/25",
  },
  approved: {
    label: "Approved",
    icon: CircleCheckBig,
    className: "bg-sky-50 text-sky-800 ring-sky-600/25",
  },
  financed: {
    label: "Advance paid",
    icon: Landmark,
    className: "bg-indigo-50 text-indigo-800 ring-indigo-600/25",
  },
  paid: {
    label: "Paid",
    icon: Banknote,
    className: "bg-emerald-50 text-emerald-800 ring-emerald-600/25",
  },
  rejected: {
    label: "Rejected",
    icon: XCircle,
    className: "bg-slate-100 text-slate-700 ring-slate-500/25",
  },
};

export function StatusBadge({ status }: { status: InvoiceStatus }) {
  const s = STATUSES[status];
  return (
    <Pill icon={s.icon} className={s.className} title={`status: ${status}`}>
      {s.label}
    </Pill>
  );
}

export function VerificationBadge({ status }: { status: VerificationStatus }) {
  return status === "fully_verified" ? (
    <Pill
      icon={ShieldCheck}
      className="bg-emerald-50 text-emerald-800 ring-emerald-600/25"
      title={`verification: ${status}`}
    >
      Fully verified
    </Pill>
  ) : (
    <Pill
      icon={AlertTriangle}
      className="bg-orange-50 text-orange-900 ring-orange-600/25"
      title={`verification: ${status}`}
    >
      Needs review
    </Pill>
  );
}

export function FinancedBadge() {
  return (
    <Pill icon={Landmark} className="bg-indigo-600 text-white ring-indigo-700">
      Financed by BoC
    </Pill>
  );
}

export function AdvanceAvailableBadge({ amount }: { amount: string }) {
  return (
    <Pill icon={CircleDashed} className="bg-indigo-50 text-indigo-800 ring-indigo-600/30">
      Advance available: {amount}
    </Pill>
  );
}
