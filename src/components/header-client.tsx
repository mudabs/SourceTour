"use client";

import {
  Suspense,
  use,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { ChevronDown, ExternalLink, Menu } from "lucide-react";

import { GitHubIcon } from "~/components/icons/github-icon";
import { useGitHubConnectResult } from "~/hooks/use-github-connect-result";
import { formatCompact } from "~/lib/format";
import { isPlaceholderRepo } from "~/lib/placeholder-repo";
import { GITHUB_REPO_URL } from "~/lib/site";
import { cn } from "~/lib/utils";
import { VIDEOS_ENABLED } from "~/lib/video-flag";

import { BrandLogo } from "./brand-logo";
import { NewBadge } from "./new-badge";
import { ThemeToggle } from "./theme-toggle";

const loadApiKeyDialog = () =>
  import("./api-key-dialog").then((module) => module.ApiKeyDialog);
const loadPrivateReposDialog = () =>
  import("./private-repos-dialog").then((module) => module.PrivateReposDialog);

const ApiKeyDialog = dynamic(loadApiKeyDialog, { ssr: false });
const PrivateReposDialog = dynamic(loadPrivateReposDialog, { ssr: false });

interface HeaderClientProps {
  starCount: Promise<number | null>;
}

// 36px tall to the eye; ::after makes the target as tall as the group.
const ACTION =
  "relative inline-flex h-9 items-center justify-center gap-2 rounded-[8px] px-[11px] text-[13px] font-semibold whitespace-nowrap transition-colors duration-150 after:absolute after:-inset-x-0.5 after:-inset-y-1.5 hover:bg-[hsl(var(--neo-subtle))] aria-[current=page]:bg-[hsl(var(--neo-subtle))]";
const HOME_LINK =
  "relative shrink-0 after:absolute after:-inset-x-1 after:-inset-y-2";
const MENU_ITEM =
  "flex min-h-11 w-full items-center justify-between gap-3 rounded-[8px] px-3 text-left text-sm font-medium transition-colors duration-150 hover:bg-[hsl(var(--neo-subtle))]";
// A native popover: Escape and an outside click close it and give the focus
// back, and it opens before the page's scripts have loaded.
const MENU =
  "neo-panel absolute inset-auto m-0 max-w-[calc(100vw-1.25rem)] p-1.5";

function StarCount({ starCount }: HeaderClientProps) {
  const count = use(starCount);
  if (count === null) return null;

  return (
    <span className="flex items-center gap-1 text-[hsl(var(--neo-soft-text))]">
      <span className="text-[hsl(var(--neo-link))]">★</span>
      {formatCompact(count).toLowerCase()}
    </span>
  );
}

/** The site persists across navigation, so a chosen item closes its menu. */
function closeAfterChoice(event: MouseEvent<HTMLElement>) {
  if ((event.target as Element).closest("a, button")) {
    event.currentTarget.hidePopover();
  }
}

/**
 * The one header, in two forms: the site's, and the compact one of a
 * repository's pages, which names the repository.
 */
export function HeaderClient({ starCount }: HeaderClientProps) {
  const pathname = usePathname();
  const { username, repo } = useParams<{ username?: string; repo?: string }>();
  const repository =
    username && repo && !isPlaceholderRepo(username, repo)
      ? { owner: username, name: repo }
      : null;
  const [isPrivateReposDialogOpen, setIsPrivateReposDialogOpen] =
    useState(false);
  const [isApiKeyDialogOpen, setIsApiKeyDialogOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  // The menu item that opened a dialog is hidden again when the dialog closes.
  const focusMenuButton = () =>
    requestAnimationFrame(() => menuButtonRef.current?.focus());
  const [connectResult, dismissConnectResult] = useGitHubConnectResult("menu");
  // Back from a GitHub sign-in started here: reopen the dialog, which shows
  // the connected account or why the sign-in did not finish.
  useEffect(() => {
    if (connectResult) setIsPrivateReposDialogOpen(true);
  }, [connectResult]);

  const group = cn(
    "neo-panel flex min-h-[50px] items-center gap-[5px] p-1.5",
    repository && "max-sm:min-h-[46px] max-sm:p-[5px]",
  );
  const divider = "mx-[5px] h-5 w-px shrink-0 bg-[hsl(var(--input))]";

  return (
    <header
      className={cn(
        "flex items-center justify-between gap-3",
        repository
          ? "px-[18px] pt-[17px] max-lg:px-3 max-lg:pt-3 max-sm:gap-1.5 max-sm:px-2.5 max-sm:pt-2.5"
          : "px-[26px] pt-[22px] max-sm:px-[15px] max-sm:pt-3.5",
      )}
    >
      {repository ? (
        <div className="min-w-0">
          <div className={cn(group, "coal")}>
            <Link href="/" aria-label="SourceTour home" className={HOME_LINK}>
              <BrandLogo compact />
            </Link>
            <span aria-hidden="true" className={cn(divider, "max-sm:hidden")} />
            <button
              type="button"
              popoverTarget="repository-menu"
              aria-label={`${repository.owner}/${repository.name}, repository details`}
              className={cn(
                ACTION,
                "min-w-0 shrink gap-1.5 px-1.5 text-sm tracking-[-0.02em]",
              )}
            >
              <span className="truncate">
                <span className="font-medium text-[hsl(var(--neo-soft-text))] max-sm:hidden">
                  {repository.owner} /{" "}
                </span>
                {repository.name}
              </span>
              <ChevronDown
                className="size-[15px] shrink-0"
                aria-hidden="true"
              />
            </button>
          </div>
          <div
            key={pathname}
            id="repository-menu"
            popover="auto"
            onClick={closeAfterChoice}
            className={cn(
              MENU,
              "top-[75px] left-[18px] w-80 max-lg:top-[70px] max-lg:left-3 max-sm:top-16 max-sm:left-2.5",
            )}
          >
            <p className="px-3 py-2 text-sm font-semibold break-words">
              {repository.owner}/{repository.name}
            </p>
            <a
              href={`https://github.com/${repository.owner}/${repository.name}`}
              target="_blank"
              rel="noopener noreferrer"
              className={MENU_ITEM}
            >
              Open on GitHub
              <ExternalLink className="size-4" aria-hidden="true" />
            </a>
          </div>
        </div>
      ) : (
        <Link href="/" aria-label="SourceTour home" className={HOME_LINK}>
          <BrandLogo />
        </Link>
      )}

      <nav aria-label="Main" className="shrink-0">
        <div className={group}>
          {!repository && (
            <>
              {/* While explainer videos are new, their page carries a badge. */}
              {VIDEOS_ENABLED && (
                <Link
                  href="/videos"
                  aria-current={pathname === "/videos" ? "page" : undefined}
                  className={cn(ACTION, "max-sm:hidden")}
                >
                  Videos
                  <NewBadge />
                </Link>
              )}
              <Link
                href="/browse"
                aria-current={pathname === "/browse" ? "page" : undefined}
                className={cn(ACTION, "max-[379px]:hidden")}
              >
                Browse
              </Link>
              <span
                aria-hidden="true"
                className={cn(divider, "max-[379px]:hidden")}
              />
            </>
          )}
          <ThemeToggle />
          {/* Index (diagram-index.tsx) is put here, and Take tour will be (#63). */}
          <div id="workspace-actions" className="contents" />
          <button
            ref={menuButtonRef}
            type="button"
            popoverTarget="site-menu"
            className={cn(ACTION, "max-sm:w-9 max-sm:px-0")}
          >
            <Menu className="size-[18px]" aria-hidden="true" />
            <span className="max-sm:sr-only">Menu</span>
          </button>
        </div>
        <div
          key={pathname}
          id="site-menu"
          popover="auto"
          onClick={closeAfterChoice}
          className={cn(
            MENU,
            "w-60",
            repository
              ? "top-[75px] right-[18px] max-lg:top-[70px] max-lg:right-3 max-sm:top-16 max-sm:right-2.5"
              : "top-20 right-[26px] max-sm:top-[72px] max-sm:right-[15px]",
          )}
        >
          <Link
            href="/browse"
            prefetch={false}
            className={cn(MENU_ITEM, !repository && "min-[380px]:hidden")}
          >
            Browse
          </Link>
          {VIDEOS_ENABLED && (
            <Link
              href="/videos"
              prefetch={false}
              className={cn(MENU_ITEM, !repository && "sm:hidden")}
            >
              Videos
              <NewBadge />
            </Link>
          )}
          <button
            type="button"
            onFocus={() => void loadApiKeyDialog()}
            onPointerEnter={() => void loadApiKeyDialog()}
            onClick={() => setIsApiKeyDialogOpen(true)}
            className={MENU_ITEM}
          >
            API Key
          </button>
          <button
            type="button"
            onFocus={() => void loadPrivateReposDialog()}
            onPointerEnter={() => void loadPrivateReposDialog()}
            onClick={() => setIsPrivateReposDialogOpen(true)}
            className={MENU_ITEM}
          >
            Private Repos
          </button>
          <hr className="mx-3 my-1.5 border-[hsl(var(--border))]" />
          <Link href={GITHUB_REPO_URL} className={MENU_ITEM}>
            <span className="flex items-center gap-2">
              <GitHubIcon className="size-4" />
              GitHub
            </span>
            <Suspense fallback={null}>
              <StarCount starCount={starCount} />
            </Suspense>
          </Link>
          <Link href="/self-host" prefetch={false} className={MENU_ITEM}>
            Self-host
          </Link>
          <a href={`${GITHUB_REPO_URL}/discussions`} className={MENU_ITEM}>
            Community
          </a>
        </div>
      </nav>

      {isPrivateReposDialogOpen ? (
        <PrivateReposDialog
          isOpen
          source="menu"
          returnTo={pathname}
          connectError={
            connectResult?.status === "failed"
              ? connectResult.reason
              : undefined
          }
          onClose={() => {
            setIsPrivateReposDialogOpen(false);
            dismissConnectResult();
            focusMenuButton();
          }}
        />
      ) : null}
      {isApiKeyDialogOpen ? (
        <ApiKeyDialog
          isOpen
          onClose={() => {
            setIsApiKeyDialogOpen(false);
            focusMenuButton();
          }}
        />
      ) : null}
    </header>
  );
}
