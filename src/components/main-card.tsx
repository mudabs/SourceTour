"use client";

import React, { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, BookMarked, X } from "lucide-react";
import { Button, buttonClasses } from "~/components/ui/button";
import { exampleRepos } from "~/lib/exampleRepos";
import { parseGitHubRepoUrl } from "~/features/diagram/github-url";
import {
  clearRecentDiagrams,
  useRecentDiagrams,
} from "~/features/recent/recent-diagrams";
import { captureAnalyticsEvent } from "~/lib/analytics-client";

const CHIP_CLASS =
  "relative h-9 rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--neo-panel))] px-3.5 text-[13px] font-medium max-sm:px-2.5 text-[hsl(var(--foreground))] after:absolute after:-inset-y-1 after:inset-x-0 hover:border-[hsl(var(--neo-link))] hover:text-[hsl(var(--neo-link))]";
const ROW_LABEL_CLASS = "shrink-0 text-[13px] text-[hsl(var(--neo-soft-text))]";

/**
 * The home page's repository form, with example repositories and, once this
 * browser has opened some, its recent public diagrams.
 */
export default function MainCard() {
  const [repoUrl, setRepoUrl] = useState("");
  const recent = useRecentDiagrams();
  const [error, setError] = useState("");
  const router = useRouter();
  const [opening, startOpening] = useTransition();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (opening) return;

    const parsed = parseGitHubRepoUrl(repoUrl);
    if (!parsed) {
      setError(
        repoUrl.trim()
          ? "Please enter a valid GitHub repository URL or owner/repo"
          : "Enter a GitHub repository, such as owner/repo or its URL",
      );
      return;
    }

    const { username, repo } = parsed;
    const sanitizedUsername = encodeURIComponent(username);
    const sanitizedRepo = encodeURIComponent(repo);
    startOpening(() => {
      router.push(`/${sanitizedUsername}/${sanitizedRepo}`);
    });
  };

  // Real links, so search engines follow them to the example diagrams; a
  // plain click still navigates in the app, a new-tab click opens a tab.
  const handleExampleClick = (repoPath: string, e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    router.push(repoPath);
  };

  return (
    <div className="w-full max-w-[487px]">
      {/* noValidate: an empty box gets the message below, not the browser's. */}
      <form onSubmit={handleSubmit} noValidate>
        <div className="flex items-center rounded-[var(--canvas-radius-panel)] border border-[hsl(var(--input))] bg-[hsl(var(--neo-panel))] p-1.5 shadow-[0_3px_18px_#0001] has-[input:focus-visible]:border-[hsl(var(--ring))] has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-[hsl(var(--ring))]">
          <label
            htmlFor="repository-input"
            className="flex h-[39px] shrink-0 cursor-text items-center pr-[9px] pl-2.5 max-[825px]:pl-[5px]"
          >
            <span className="sr-only">GitHub repository</span>
            <BookMarked className="size-[18px]" aria-hidden="true" />
          </label>
          <input
            id="repository-input"
            placeholder="owner/repo or GitHub URL"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="h-[39px] min-w-0 flex-1 bg-transparent text-[15px] font-[550] tracking-[-0.01em] outline-none placeholder:font-normal placeholder:text-[hsl(var(--neo-soft-text))] max-[825px]:text-base"
            value={repoUrl}
            onChange={(e) => {
              setRepoUrl(e.target.value);
              setError("");
            }}
            aria-describedby={error ? "repository-input-error" : undefined}
            aria-invalid={Boolean(error)}
          />
          <Button
            type="submit"
            className="neo-button relative ml-1.5 h-[39px] shrink-0 gap-2 rounded-[var(--canvas-radius-control)] px-4 text-sm after:absolute after:-inset-1 max-[825px]:px-[13px]"
          >
            Open
            <ArrowRight
              className="size-4 max-[388px]:hidden"
              aria-hidden="true"
            />
          </Button>
        </div>

        {error ? (
          <p
            id="repository-input-error"
            className="status-message mt-2.5 text-sm text-red-700 dark:text-red-300"
            role="alert"
          >
            {error}
          </p>
        ) : null}

        <div className="mt-3.5 space-y-2.5">
          <div className="flex items-baseline gap-3">
            <span className={ROW_LABEL_CLASS}>Try</span>
            <div className="flex flex-wrap gap-2 max-sm:gap-1.5">
              {Object.entries(exampleRepos).map(([name, path]) => (
                <a
                  key={name}
                  href={path}
                  className={buttonClasses("outline", CHIP_CLASS)}
                  onClick={(e) => handleExampleClick(path, e)}
                >
                  {name}
                </a>
              ))}
            </div>
          </div>
          {recent.length > 0 && (
            <div className="flex items-baseline gap-3">
              <span className={ROW_LABEL_CLASS}>Recent</span>
              <div className="flex min-w-0 gap-2">
                {recent.slice(0, 4).map((entry, index) => (
                  <Button
                    key={`${entry.owner}/${entry.repo}`}
                    type="button"
                    variant="outline"
                    title={`${entry.owner}/${entry.repo}`}
                    aria-label={`${entry.owner}/${entry.repo}`}
                    // One line: two on phones and tablets, four on wider screens, long names cut short.
                    className={`${CHIP_CLASS} max-w-[6.5rem] min-w-0 ${index >= 2 ? "hidden min-[826px]:inline-flex" : ""}`}
                    onClick={() => {
                      captureAnalyticsEvent("recent_diagram_clicked", {
                        repository: `${entry.owner}/${entry.repo}`,
                        position: index,
                      });
                      router.push(`/${entry.owner}/${entry.repo}`);
                    }}
                  >
                    <span className="truncate">{entry.repo}</span>
                  </Button>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  title="Clear recent diagrams"
                  aria-label="Clear recent diagrams"
                  className="relative size-9 shrink-0 rounded-full border-0 bg-transparent p-0 text-[hsl(var(--neo-soft-text))] after:absolute after:-inset-1 hover:text-[hsl(var(--foreground))]"
                  onClick={clearRecentDiagrams}
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}
