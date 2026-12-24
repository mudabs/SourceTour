import type { Metadata } from "next";
import Link from "next/link";
import MainCard from "~/components/main-card";
import { ExampleCards } from "~/components/example-cards";
import Hero from "~/components/hero";
import { JsonLd } from "~/components/json-ld";
import { NewBadge } from "~/components/new-badge";
import { GITHUB_REPO_URL, SITE_URL } from "~/lib/site";
import { VIDEOS_ENABLED } from "~/lib/video-flag";

// The server-rendered parts (the header's star count) refresh every five
// minutes instead of freezing at build time.
export const revalidate = 300;

const HOME_DESCRIPTION = VIDEOS_ENABLED
  ? "Turn any GitHub repository into an interactive architecture diagram or a one-minute explainer video for quick codebase understanding."
  : "Turn any GitHub repository into an interactive architecture diagram for quick codebase understanding.";

export const metadata: Metadata = {
  title: "SourceTour",
  description: HOME_DESCRIPTION,
  alternates: {
    canonical: "/",
  },
};

/** schema.org: the site as a free web application, and how to use it. */
const applicationJsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebApplication",
      "@id": `${SITE_URL}/#app`,
      name: "SourceTour",
      url: SITE_URL,
      description: `${HOME_DESCRIPTION}`,
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Any (web browser)",
      browserRequirements: "Requires JavaScript.",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      featureList: [
        "Interactive architecture diagram of any GitHub repository",
        "Components link to their source files on GitHub",
        "Export as PNG or Mermaid",
        "Private repositories with your own GitHub token",
        ...(VIDEOS_ENABLED ? ["Narrated one-minute explainer videos"] : []),
        "Markdown for AI agents at /owner/repo.md",
      ],
      sameAs: [GITHUB_REPO_URL],
      creator: {
        "@type": "Person",
        name: "mudabs",
        url: GITHUB_REPO_URL,
      },
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: "SourceTour",
      url: SITE_URL,
    },
  ],
};

export default function HomePage() {
  return (
    // Clipped sideways: the terrain reaches past the screen's edge.
    <main className="overflow-x-clip pb-8">
      <JsonLd data={applicationJsonLd} />
      <Hero>
        <MainCard />
        {VIDEOS_ENABLED && (
          <Link
            href="/videos"
            className="browse-muted-button mt-5 inline-flex min-h-11 max-w-full items-center gap-2.5 rounded-full py-1.5 pr-4 pl-2 text-sm font-semibold"
          >
            <NewBadge />
            Watch any repo explained in a minute
            <span aria-hidden="true">→</span>
          </Link>
        )}
      </Hero>
      <ExampleCards />
    </main>
  );
}
