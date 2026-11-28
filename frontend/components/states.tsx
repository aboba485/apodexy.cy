import { useTranslations } from "next-intl";

export function LoadingState() {
  const t = useTranslations("common");
  return (
    <div className="flex items-center justify-center py-24 text-sm text-silent" role="status">
      {t("loading")}
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-md border border-withheld/30 bg-withheld/10 px-4 py-3 text-sm text-withheld">
      {message}
    </div>
  );
}
