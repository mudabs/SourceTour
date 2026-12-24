// @vitest-environment node
import { describe, expect, it } from "vitest";
import { GET, dynamic } from "./route";

describe("/llms.txt", () => {
  it("is static Markdown", async () => {
    expect(dynamic).toBe("force-static");
    const response = GET();
    expect(response.headers.get("content-type")).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(await response.text()).toMatch(/^# SourceTour\n/);
  });
});
