import mermaid from "mermaid";
import { describe, expect, it } from "vitest";

import {
  buildMermaidConfig,
  themeDiagramTones,
  withDiagramLayout,
} from "./mermaid-config";

const chart = [
  "flowchart TD",
  'node_api["API"]',
  "classDef toneBlue fill:#dbeafe,stroke:#2563eb,stroke-width:1.5px,color:#172554",
  "classDef custom fill:#ff0000",
  "classDef toneUnknown fill:#123456",
  "class node_api toneBlue",
].join("\n");

describe("themeDiagramTones", () => {
  it("redraws stored tone classes in the light or dark palette and leaves the rest alone", () => {
    const light = themeDiagramTones(chart, false);
    const dark = themeDiagramTones(chart, true);

    expect(light).toContain(
      "classDef toneBlue fill:#e8eef5,stroke:#3d5a80,stroke-width:1.5px,color:#1f2f45",
    );
    expect(dark).toContain(
      "classDef toneBlue fill:#1d2633,stroke:#7d9cc4,stroke-width:1.5px,color:#dbe6f3",
    );
    for (const out of [light, dark]) {
      expect(out).not.toContain("#dbeafe");
      expect(out).toContain("classDef custom fill:#ff0000");
      expect(out).toContain("classDef toneUnknown fill:#123456");
      expect(out).toContain("class node_api toneBlue");
    }
  });

  it("does not touch a tone name that only appears inside a label", () => {
    const labelled = 'node_x["classDef toneBlue fill:#000"]';
    expect(themeDiagramTones(labelled, true)).toBe(labelled);
  });
});

describe("withDiagramLayout", () => {
  it("gives mind maps Mermaid's own layout and leaves flowcharts on the site layout", () => {
    expect(withDiagramLayout(chart)).toBe(chart);
    expect(withDiagramLayout("%% note\nmindmap\n  root((repo))")).toBe(
      "---\nconfig:\n  layout: cose-bilkent\n---\n%% note\nmindmap\n  root((repo))",
    );
  });
});

describe("buildMermaidConfig", () => {
  it("gives mind map sections readable colours on a dark page only", () => {
    const dark = buildMermaidConfig({ isDark: true }).themeVariables;
    const light = buildMermaidConfig({ isDark: false }).themeVariables;
    expect(dark).toMatchObject({
      cScale0: "#7d9cc4",
      cScaleLabel11: "#1b1a17",
    });
    expect(light).not.toHaveProperty("cScale0");
  });
});

describe("buildMermaidConfig", () => {
  const config = JSON.stringify({
    securityLevel: "loose",
    secure: [],
    startOnLoad: true,
    maxTextSize: 1,
    htmlLabels: true,
    themeCSS: "* { display: none }",
    flowchart: { htmlLabels: true },
  });

  it.each([
    ["a label", `flowchart TD\n  a["x %%{init: ${config}}%% y"]`],
    ["front matter", `---\nconfig: ${config}\n---\nflowchart TD\n  a["x"]`],
  ])(
    "keeps its security settings when %s tries to change them",
    async (_, source) => {
      const site = buildMermaidConfig({ isDark: false });
      mermaid.initialize(site);
      await mermaid.parse(source);

      const used = mermaid.mermaidAPI.getConfig();
      expect(used).toMatchObject({
        securityLevel: "antiscript",
        startOnLoad: false,
        maxTextSize: 50_000,
        htmlLabels: false,
        themeCSS: site.themeCSS,
      });
      expect(used.secure).toEqual(expect.arrayContaining(site.secure));
      expect(used.flowchart?.htmlLabels).not.toBe(true);
    },
  );
});
