import Link from "next/link";

import { GITHUB_REPO_URL, SITE_NAME } from "~/lib/site";

export function Footer() {
  return (
    <footer className="mt-auto border-[hsl(var(--border))] pt-4 pb-9 sm:border-t sm:py-4 lg:px-8">
      <div className="container mx-auto flex h-8 max-w-4xl items-center justify-center">
        <span className="text-base font-medium sm:text-sm">
          {SITE_NAME}
          <span className="mx-2">/</span>
          <Link href="/self-host" className="neo-link hover:underline">
            Self-host
          </Link>
          <span className="mx-2">/</span>
          <a
            href={`${GITHUB_REPO_URL}/discussions`}
            className="neo-link hover:underline"
          >
            Community
          </a>
        </span>
      </div>
    </footer>
  );
}
