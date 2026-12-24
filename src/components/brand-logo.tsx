/** The SourceTour mark and name. The branch icon matches app/icon.svg. */
export function BrandLogo() {
  return (
    <span className="flex items-center gap-2.5 font-[family-name:var(--font-display)] text-xl leading-none font-bold tracking-[-0.06em] text-[hsl(var(--foreground))]">
      <span className="grid size-[31px] shrink-0 place-items-center rounded-[9px] bg-[hsl(var(--neo-button))] text-[hsl(var(--neo-button-text))]">
        <svg
          viewBox="0 0 24 24"
          className="size-6"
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
      SourceTour
    </span>
  );
}
