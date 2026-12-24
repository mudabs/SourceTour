import type { ReactNode } from "react";
import Link from "next/link";

const times = (count: number, draw: (index: number) => ReactNode) =>
  Array.from({ length: count }, (_, index) => draw(index));

// Each opens a view that is already stored. When changing one, first check on
// the live site that the repository has it.
const EXAMPLES = [
  {
    href: "/ollama/ollama#map",
    label: "Architecture",
    repository: "Ollama",
    title: ["System", "overview"],
    tone: "#ffa281",
    art: times(10, (i) => (
      <path
        key={i}
        d={`M3 ${83 - i * 6}l65-30 65 30-65 30z`}
        fill="#ffa281"
        strokeWidth="3"
      />
    )),
  },
  {
    href: "/ollama/ollama#tour",
    label: "Guided tour",
    repository: "Ollama",
    title: ["Trace a", "request"],
    tone: "#b9acff",
    art: times(9, (i) => (
      <path
        key={i}
        d={`M${8 + 7 * i} 131V93A${66 - 7 * i} ${66 - 7 * i} 0 0 1 74 ${27 + 7 * i}H142`}
        strokeWidth="4.5"
      />
    )),
  },
  {
    href: "/mudabs/proctor#class",
    label: "Class diagram",
    repository: "Proctor",
    title: ["Exam", "types"],
    tone: "#88ddcd",
    art: times(14, (i) => (
      <ellipse
        key={i}
        cx="69"
        cy="65"
        rx="23"
        ry="61"
        transform={`rotate(${i * 12.85} 69 65)`}
        strokeWidth="2"
      />
    )),
  },
];

/** The home page's three examples, each one click from a finished view. */
export function ExampleCards() {
  return (
    <section
      aria-labelledby="examples-title"
      className="mx-auto max-w-[1440px] px-[clamp(20px,4.6vw,50px)]"
    >
      <h2
        id="examples-title"
        className="mb-[15px] text-[22px] leading-[1.2] max-[700px]:text-xl max-[570px]:mb-3"
      >
        Explore SourceTour
      </h2>
      <div className="poster-deck">
        {EXAMPLES.map(({ href, label, repository, title, tone, art }) => (
          <Link
            key={href}
            href={href}
            prefetch={false}
            className="poster"
            style={{ backgroundColor: tone }}
          >
            <span className="poster-label">
              <span>
                {label} · {repository}
              </span>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M5 19 19 5M5 5h14v14" />
              </svg>
            </span>
            <strong>
              {title[0]} <br />
              {title[1]}
            </strong>
            <svg
              viewBox="0 0 140 130"
              fill="none"
              stroke="currentColor"
              className="poster-art"
              aria-hidden="true"
              focusable="false"
            >
              {art}
            </svg>
          </Link>
        ))}
      </div>
    </section>
  );
}
