import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PublicContent, PublicLive } from "@/components/public/PublicView";
import { SiteHeader } from "@/components/SiteHeader";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("pages.public"), description: t("description") };
}

/**
 * Open to everyone. The page shell is static: the heading, the explanation and "How it
 * works" are in the first HTML, and the figures arrive with the first answer from the API.
 */
export default function PublicPage() {
  return (
    <>
      <SiteHeader role="public" />
      {/* The month comes from the address, which only the browser knows. */}
      <Suspense fallback={<PublicContent data={null} error={null} />}>
        <PublicLive />
      </Suspense>
    </>
  );
}
