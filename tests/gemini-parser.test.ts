import { describe, expect, it } from "vitest";
import { parseResponse } from "../src/integrations/gemini.js";

describe("parseResponse — Gemini CLI output parser", () => {
  it("parses a clean JSON response", () => {
    const raw = JSON.stringify({
      violations: [
        {
          filePath: "src/domain/User.ts",
          line: 12,
          message: "Domain importing from infrastructure",
          severity: "error",
          ruleId: "layer:domain->infrastructure",
        },
      ],
      impactScore: 70,
      impactSummary: "Cross-layer import detected.",
      suggestedRefactors: ["Introduce a port interface."],
      tokensUsed: 1200,
    });

    const result = parseResponse(raw);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.severity).toBe("error");
    expect(result.impactScore).toBe(70);
    expect(result.suggestedRefactors).toEqual(["Introduce a port interface."]);
    expect(result.tokensUsed).toBe(1200);
  });

  it("strips leading and trailing markdown fences", () => {
    const raw = [
      "```json",
      JSON.stringify({
        violations: [],
        impactScore: 0,
        impactSummary: "All good.",
        suggestedRefactors: [],
        tokensUsed: 50,
      }),
      "```",
    ].join("\n");

    const result = parseResponse(raw);
    expect(result.violations).toHaveLength(0);
    expect(result.impactScore).toBe(0);
    expect(result.impactSummary).toBe("All good.");
  });

  it("falls back to a neutral summary when output is plain text", () => {
    const raw = "Sorry, I could not analyse this diff right now.";
    const result = parseResponse(raw);
    expect(result.violations).toHaveLength(0);
    expect(result.impactScore).toBe(50);
    expect(result.impactSummary).toContain("could not analyse");
  });

  it("clamps impactScore into the [0, 100] range", () => {
    const overshoot = parseResponse(
      JSON.stringify({
        violations: [],
        impactScore: 9999,
        impactSummary: "",
        suggestedRefactors: [],
        tokensUsed: 0,
      }),
    );
    expect(overshoot.impactScore).toBe(100);

    const undershoot = parseResponse(
      JSON.stringify({
        violations: [],
        impactScore: -42,
        impactSummary: "",
        suggestedRefactors: [],
        tokensUsed: 0,
      }),
    );
    expect(undershoot.impactScore).toBe(0);
  });

  it("coerces an invalid severity to 'warning'", () => {
    const raw = JSON.stringify({
      violations: [
        {
          filePath: "src/foo.ts",
          line: 1,
          message: "Something",
          severity: "catastrophic",
          ruleId: "x",
        },
      ],
      impactScore: 10,
      impactSummary: "",
      suggestedRefactors: [],
      tokensUsed: 0,
    });

    const result = parseResponse(raw);
    expect(result.violations[0]?.severity).toBe("warning");
  });

  it("ignores non-array violations gracefully", () => {
    const raw = JSON.stringify({
      violations: "not an array",
      impactScore: 0,
      impactSummary: "",
      suggestedRefactors: [],
      tokensUsed: 0,
    });

    const result = parseResponse(raw);
    expect(result.violations).toEqual([]);
  });

  it("returns the suggestion field when present and non-empty", () => {
    const raw = JSON.stringify({
      violations: [
        {
          filePath: "src/foo.ts",
          line: 5,
          message: "Use a port",
          severity: "error",
          ruleId: "layer",
          suggestion: "Inject the dependency via constructor.",
        },
      ],
      impactScore: 60,
      impactSummary: "",
      suggestedRefactors: [],
      tokensUsed: 0,
    });

    const result = parseResponse(raw);
    expect(result.violations[0]?.suggestion).toBe(
      "Inject the dependency via constructor.",
    );
  });
});
