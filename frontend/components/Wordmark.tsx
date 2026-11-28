import { useTranslations } from "next-intl";
import { Dot } from "./Dots";

/** Wordmark with the lamp-dot mark. Only on the night colour. */
export function Wordmark() {
  const t = useTranslations("common");
  return (
    <span className="inline-flex items-center gap-2 text-base font-extrabold tracking-tight text-paper">
      <Dot state="lit" size={10} />
      {t("brand")}
    </span>
  );
}
