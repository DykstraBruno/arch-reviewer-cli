import { describe, expect, it } from "vitest";
import { TokenOptimizer } from "../src/core/optimizer.js";

describe("TokenOptimizer.slimmer", () => {
  const optimizer = new TokenOptimizer();

  it("returns zero counts for an empty diff", () => {
    const result = optimizer.slimmer("");
    expect(result.originalCharCount).toBe(0);
    expect(result.slimmedCharCount).toBe(0);
    expect(result.savingsPercent).toBe(0);
    expect(result.hunks).toHaveLength(0);
  });

  it("strips single-line comments from added/removed lines", () => {
    const diff = [
      "+++ b/src/foo.ts",
      "@@ -1,3 +1,3 @@",
      "+// This is a comment",
      "+const x = 1;",
      "-// Old comment",
    ].join("\n");

    const result = optimizer.slimmer(diff);
    expect(result.hunks).toHaveLength(1);
    expect(result.hunks[0]?.addedLines).toEqual(["const x = 1;"]);
    expect(result.hunks[0]?.removedLines).toEqual([]);
  });

  it("removes block-comment bodies entirely", () => {
    const diff = [
      "+++ b/src/foo.ts",
      "@@ -1,5 +1,5 @@",
      "+/*",
      "+ * multi-line block comment",
      "+ */",
      "+const value = 42;",
    ].join("\n");

    const result = optimizer.slimmer(diff);
    expect(result.hunks[0]?.addedLines).toEqual(["const value = 42;"]);
  });

  it("drops blank diff lines and unchanged context imports", () => {
    const diff = [
      "+++ b/src/foo.ts",
      "@@ -1,4 +1,4 @@",
      " import { existing } from './bar.js';",
      "+",
      "+const x = 1;",
      "+   ",
    ].join("\n");

    const result = optimizer.slimmer(diff);
    expect(result.hunks[0]?.addedLines).toEqual(["const x = 1;"]);
  });

  it("strips git-diff metadata lines", () => {
    const diff = [
      "diff --git a/src/foo.ts b/src/foo.ts",
      "index abc1234..def5678 100644",
      "--- a/src/foo.ts",
      "+++ b/src/foo.ts",
      "@@ -1,1 +1,1 @@",
      "+const x = 1;",
    ].join("\n");

    const result = optimizer.slimmer(diff);
    expect(result.slimmedCharCount).toBeLessThan(result.originalCharCount);
    expect(result.savingsPercent).toBeGreaterThan(0);
    expect(result.hunks[0]?.filePath).toBe("src/foo.ts");
  });

  it("preserves hunk headers and computes per-hunk token estimates", () => {
    const diff = [
      "+++ b/src/foo.ts",
      "@@ -10,2 +10,2 @@",
      "+const a = 1;",
      "-const b = 2;",
    ].join("\n");

    const result = optimizer.slimmer(diff);
    expect(result.hunks[0]?.header).toMatch(/^@@ -10,2 \+10,2 @@/);
    expect(result.hunks[0]?.estimatedTokens).toBeGreaterThan(0);
  });

  it("computes savings percent within [0, 100]", () => {
    const diff = [
      "+++ b/src/foo.ts",
      "@@ -1,5 +1,5 @@",
      "+// noisy comment",
      "+",
      "+const x = 1;",
      "+// another comment",
    ].join("\n");

    const result = optimizer.slimmer(diff);
    expect(result.savingsPercent).toBeGreaterThanOrEqual(0);
    expect(result.savingsPercent).toBeLessThanOrEqual(100);
  });
});

describe("TokenOptimizer.slimToString", () => {
  const optimizer = new TokenOptimizer();

  it("rebuilds a clean diff string with hunk header followed by - then + lines", () => {
    const diff = [
      "+++ b/src/foo.ts",
      "@@ -1,2 +1,2 @@",
      "+const added = 1;",
      "-const removed = 2;",
    ].join("\n");

    const result = optimizer.slimToString(diff);
    const lines = result.split("\n");
    expect(lines[0]).toMatch(/^@@/);
    expect(lines).toContain("-const removed = 2;");
    expect(lines).toContain("+const added = 1;");
  });

  it("returns an empty string when the diff has no hunks", () => {
    expect(optimizer.slimToString("")).toBe("");
  });
});
