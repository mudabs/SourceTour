import { cn } from "~/lib/utils";

/**
 * The SourceTour mark and name; `compact` is the workspace's, which keeps only
 * the mark on narrow screens. The branch icon matches app/icon.svg.
 */
export function BrandLogo({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={cn(
        "flex items-center gap-2.5 font-[family-name:var(--font-display)] leading-none font-bold tracking-[-0.06em] text-[hsl(var(--foreground))]",
        compact
          ? "px-[5px] text-xl max-[825px]:px-0.5"
          : "text-[23px] max-sm:gap-2 max-sm:text-[21px]",
      )}
    >
      <span
        className={cn(
          "grid shrink-0 place-items-center bg-[hsl(var(--neo-button))] text-[hsl(var(--neo-button-text))]",
          compact
            ? "size-[31px] rounded-[9px]"
            : "size-9 rounded-[10px] max-sm:size-8",
        )}
      >
        <svg
          viewBox="0 0 24 24"
          className={compact ? "size-6" : "size-[27px] max-sm:size-6"}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="5" cy="6" r="3" />
          <circle cx="19" cy="6" r="3" />
          <circle cx="5" cy="18" r="3" />
          <path d="M5 9v6M19 9v.25A2.75 2.75 0 0 1 16.25 12H5" />
        </svg>
      </span>
      <span className={compact ? "max-[825px]:hidden" : undefined}>
        SourceTour
      </span>
    </span>
  );
}
