import type { ReactNode } from "react";

/** Where each marker stands on the terrain, how tall it is, and its icon. */
const MARKERS = [
  { at: "187.5 134.2", height: 48, icon: "M3 5h7l2 2h9v12H3zM3 10h18" },
  {
    at: "344.7 74.8",
    height: 43,
    icon: "M9 3h6v5H9zm-7 13h7v5H2zm13 0h7v5h-7zM12 8v4m-7 4v-4h14v4",
  },
  {
    at: "482.2 182.1",
    height: 48,
    icon: "M3 4h18v16H3zM3 9h18m-18 5h18M10 9v11",
  },
];

/** Decoration only. The mesh is a separate file, so it stays out of the HTML. */
function Terrain() {
  return (
    <div className="terrain" aria-hidden="true">
      <svg viewBox="0 -18 600 448" focusable="false">
        <defs>
          <radialGradient id="terrain-glow">
            <stop stopColor="var(--terrain-line)" stopOpacity=".095" />
            <stop offset="1" stopColor="var(--terrain-line)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse
          cx="320"
          cy="206"
          rx="284"
          ry="217"
          fill="url(#terrain-glow)"
        />
        <g
          fill="none"
          stroke="var(--terrain-line)"
          strokeWidth=".85"
          opacity=".45"
        >
          <path
            d="M10 264 323 401 636 264M-2 284 323 422 627 295"
            strokeDasharray="3 6"
          />
          <path d="M103 91h12m-6-6v12M424 342h12m-6-6v12M492 66h12m-6-6v12M188 325h12m-6-6v12" />
        </g>
        <use href="/terrain.svg#mesh" />
        {MARKERS.map(({ at, height, icon }) => (
          <g key={at} transform={`translate(${at})`}>
            <circle
              r="7"
              fill="var(--terrain-ground)"
              stroke="var(--terrain-line)"
            />
            <circle r="3.1" fill="var(--terrain-line)" />
            <path
              d={`M0-7V-${height}`}
              stroke="var(--terrain-line)"
              strokeDasharray="3 3"
              strokeWidth="1.4"
            />
            <g
              transform={`translate(-17 -${height + 30})`}
              stroke="hsl(var(--canvas-on-lime))"
            >
              <rect
                width="34"
                height="34"
                rx="10"
                fill="hsl(var(--canvas-lime))"
                strokeWidth="1.5"
              />
              <path
                d={icon}
                transform="translate(6 6) scale(.92)"
                fill="none"
                strokeWidth="1.85"
                strokeLinejoin="round"
              />
            </g>
          </g>
        ))}
      </svg>
    </div>
  );
}

/** The home page's first screen: the headline and, as children, the entry form. */
export default function Hero({ children }: { children: ReactNode }) {
  return (
    <section className="relative isolate mx-auto min-h-[402px] max-w-[1440px] px-[clamp(20px,4.6vw,50px)] pt-[61px] pb-[26px] max-[570px]:min-h-0 max-[570px]:pt-20">
      <Terrain />
      <div className="w-[52%] max-w-[487px] max-[825px]:w-[55%] max-[700px]:w-[64%] max-[570px]:w-full max-[570px]:max-w-none">
        <h1 className="text-[clamp(38px,5.45vw,62px)] leading-[0.99] font-[650] tracking-[-0.072em] max-[570px]:text-[clamp(37px,9.5vw,49px)] max-[570px]:[text-shadow:0_0_12px_hsl(var(--background))]">
          Explore a <br />
          codebase
          <span className="text-[hsl(var(--neo-link))]">.</span>
        </h1>
        <p className="mt-[13px] mb-6 max-w-[380px] text-[clamp(14px,1.6vw,16px)] leading-normal tracking-[-0.012em] text-[hsl(var(--neo-soft-text))] max-[700px]:max-w-[300px] max-[570px]:mt-2.5 max-[570px]:mb-4 max-[570px]:max-w-[310px]">
          Open a GitHub repository to see how its files, services and data fit
          together.
        </p>
        {children}
      </div>
    </section>
  );
}
