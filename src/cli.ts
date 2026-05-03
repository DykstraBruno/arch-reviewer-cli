#!/usr/bin/env node
/**
 * @file src/cli.ts
 * @description Arch-Reviewer CLI — Commander entrypoint.
 *
 * Orchestration pipeline for `arch-reviewer review <diff_file>`:
 *   1. Read & validate the diff file
 *   2. TokenOptimizer.slimmer()       → reduce token payload
 *   3. CodeAnalyzer.analyzeFiles()    → tree-sitter static analysis (zero API tokens)
 *   4. RulesEngine.applyRules()       → local architectural gate
 *   5. GeminiProvider.analyzeImpact() → long-context AI audit (skipped in --offline)
 *   6. Build ReviewResult + CLIOutput → display formatted report or JSON
 *
 * Claude Code integration:
 *   After Claude generates a file, run:
 *     arch-reviewer review <path-to.diff>
 *   The process exits 0 (passed) or 1 (violations found).
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve, isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
import { program } from "commander";
import pc from "picocolors";

import { TokenOptimizer } from "./core/optimizer.js";
import { CodeAnalyzer } from "./core/analyzer.js";
import { RulesEngine } from "./core/rules-engine.js";
import { GeminiProvider } from "./integrations/gemini.js";
import { runInit } from "./init/index.js";
import type { ReviewResult, ArchitecturalViolation, CLIOutput } from "./types/index.js";

function severityColor(sev: ArchitecturalViolation["severity"]): (s: string) => string {
  switch (sev) {
    case "critical":
    case "error":
      return pc.red;
    case "warning":
      return pc.yellow;
    case "info":
      return pc.cyan;
  }
}

// ---------------------------------------------------------------------------
// Terminal report renderer
// ---------------------------------------------------------------------------

function renderReport(output: CLIOutput): void {
  const { reviewResult: r, staticAnalysis, geminiResponse } = output;
  const HR = "━".repeat(50);

  console.log(`\n${pc.bold(HR)}`);
  console.log(`${pc.bold("  ARCH-REVIEWER")}  ${pc.dim(`id: ${r.reviewId}`)}`);
  console.log(pc.bold(HR));

  // Status + impact score
  const badge = r.passed ? pc.green("  ✔ PASSED  ") : pc.red("  ✘ FAILED  ");
  const scoreLabel =
    r.impactScore >= 70
      ? pc.red(`Impact: ${String(r.impactScore)}/100`)
      : r.impactScore >= 40
        ? pc.yellow(`Impact: ${String(r.impactScore)}/100`)
        : pc.green(`Impact: ${String(r.impactScore)}/100`);

  console.log(`\n  ${pc.bold(badge)}  ${scoreLabel}`);
  console.log(pc.dim(`  ${new Date(r.timestamp).toLocaleString()}`));

  // Summary
  if (r.summary.length > 0) {
    console.log(`\n${pc.bold("Summary")}`);
    console.log(`  ${r.summary}`);
  }

  // Token savings
  const saved =
    r.tokenStats.originalDiffTokens > 0
      ? Math.round(
          (1 - r.tokenStats.slimmedDiffTokens / r.tokenStats.originalDiffTokens) * 100,
        )
      : 0;
  console.log(
    pc.dim(
      `\nToken optimisation: ${String(r.tokenStats.originalDiffTokens)} → ` +
        `${String(r.tokenStats.slimmedDiffTokens)} tokens (−${String(saved)}% saved)`,
    ),
  );

  // Static analysis summary
  if (staticAnalysis.symbols.length > 0) {
    const nonImport = staticAnalysis.symbols.filter((s) => s.kind !== "import");
    console.log(`\n${pc.bold("Static Analysis")} ${pc.dim(`(${String(nonImport.length)} symbols)`)}`);

    for (const kind of ["class", "interface", "type", "function", "method"] as const) {
      const group = nonImport.filter((s) => s.kind === kind);
      if (group.length > 0) {
        console.log(`  ${pc.dim(`[${kind}]`)} ${group.map((s) => s.name).join(", ")}`);
      }
    }
    if (staticAnalysis.detectedLayers.length > 0) {
      console.log(`  ${pc.dim("Layers:")} ${staticAnalysis.detectedLayers.join(", ")}`);
    }
  }

  // Violations
  if (r.violations.length === 0) {
    console.log(pc.green("\n  No violations found."));
  } else {
    console.log(`\n${pc.bold(`Violations (${String(r.violations.length)})`)}`);
    for (const v of r.violations) {
      const col = severityColor(v.severity);
      console.log(`\n  ${col(`[${v.severity.toUpperCase()}]`)} ${pc.bold(v.filePath)}:${String(v.line)}`);
      console.log(`  ${v.message}`);
      if (v.suggestion !== undefined) {
        console.log(`  ${pc.dim("→ " + v.suggestion)}`);
      }
    }
  }

  // Gemini refactor suggestions
  if (geminiResponse !== null && geminiResponse.suggestedRefactors.length > 0) {
    console.log(`\n${pc.bold("Suggested Refactors")} ${pc.dim("(Gemini)")}`);
    for (const ref of geminiResponse.suggestedRefactors) {
      console.log(`  ${pc.cyan("•")} ${ref}`);
    }
  }

  // Duration
  console.log(pc.dim(`\n  Completed in ${String(output.durationMs)}ms`));
  console.log(`\n${pc.bold(HR)}\n`);
}

// ---------------------------------------------------------------------------
// Diff utility — extract changed file paths from a standard unified diff
// ---------------------------------------------------------------------------

function changedFilesFromDiff(diff: string): string[] {
  const files = new Set<string>();
  const RE = /^\+\+\+ b\/(.+)$/gm;
  let m: RegExpExecArray | null;
  while ((m = RE.exec(diff)) !== null) {
    const f = m[1];
    if (f !== undefined) files.add(f);
  }
  return [...files];
}

// ---------------------------------------------------------------------------
// Core orchestration
// ---------------------------------------------------------------------------

async function runReview(
  diffFile: string,
  opts: {
    rules?: string;
    offline: boolean;
    json: boolean;
    repo?: string;
    geminiCmd: string;
  },
): Promise<void> {
  const startMs = Date.now();

  // ── 0. Resolve paths ──────────────────────────────────────────────────────
  const diffPath = isAbsolute(diffFile) ? diffFile : resolve(process.cwd(), diffFile);
  if (!existsSync(diffPath)) {
    process.stderr.write(pc.red(`Error: diff file not found: ${diffPath}\n`));
    process.exit(1);
  }

  const rawDiff = readFileSync(diffPath, "utf-8");
  const repoRoot = opts.repo !== undefined ? resolve(opts.repo) : process.cwd();

  // ── 1. Optimize diff ──────────────────────────────────────────────────────
  const optimizer = new TokenOptimizer();
  const slimmedDiff = optimizer.slimmer(rawDiff);
  const slimmedString = optimizer.slimToString(rawDiff);

  // ── 2. Static analysis ────────────────────────────────────────────────────
  const analyzer = new CodeAnalyzer();
  const relChanged = changedFilesFromDiff(rawDiff);
  const absChanged = relChanged.map((f) => resolve(repoRoot, f)).filter(existsSync);

  const staticResult = analyzer.analyzeFiles(absChanged, repoRoot);
  const context = analyzer.buildContext(repoRoot, relChanged);

  // ── 3. Load & apply local rules ───────────────────────────────────────────
  const rulesEngine = new RulesEngine();
  let rules;
  try {
    rules = rulesEngine.loadRules(opts.rules);
  } catch (err) {
    process.stderr.write(pc.yellow(`Warning: ${String(err)}\nContinuing without rules.\n`));
    rules = rulesEngine.loadRules(undefined); // returns safe defaults
  }

  const localViolations = rulesEngine.applyRules(rawDiff, staticResult, rules, repoRoot);

  // ── 4. Gemini review (optional) ───────────────────────────────────────────
  let geminiResponse = null;
  if (!opts.offline) {
    process.stderr.write(pc.dim("Calling Gemini CLI… (use --offline to skip)\n"));
    const gemini = new GeminiProvider({ cliCommand: opts.geminiCmd });
    try {
      geminiResponse = await gemini.analyzeImpact(slimmedString, context, staticResult);
    } catch (err) {
      process.stderr.write(
        pc.yellow(`\nGemini unavailable — proceeding with local analysis only.\nReason: ${String(err)}\n\n`),
      );
    }
  }

  // ── 5. Build ReviewResult ─────────────────────────────────────────────────
  const allViolations: ArchitecturalViolation[] = [
    ...localViolations,
    ...(geminiResponse?.violations ?? []),
  ];

  const impactScore =
    geminiResponse?.impactScore ??
    (allViolations.some((v) => v.severity === "critical")
      ? 90
      : allViolations.some((v) => v.severity === "error")
        ? 65
        : allViolations.some((v) => v.severity === "warning")
          ? 30
          : 0);

  // passed = no errors or criticals (info/warning are non-blocking)
  const passed = allViolations.every((v) => v.severity === "info" || v.severity === "warning");

  const summary =
    geminiResponse?.impactSummary.length
      ? geminiResponse.impactSummary
      : allViolations.length > 0
        ? `Found ${String(allViolations.length)} violation(s) via local analysis. Gemini review ${opts.offline ? "was skipped (--offline)." : "was unavailable."}`
        : `No violations found. ${opts.offline ? "Gemini review skipped (--offline)." : ""}`;

  const reviewResult: ReviewResult = {
    reviewId: randomUUID(),
    timestamp: new Date().toISOString(),
    passed,
    impactScore,
    summary: summary.trim(),
    violations: allViolations,
    tokenStats: {
      originalDiffTokens: Math.ceil(slimmedDiff.originalCharCount / 4),
      slimmedDiffTokens: Math.ceil(slimmedDiff.slimmedCharCount / 4),
      ...(geminiResponse?.tokensUsed
        ? {
            geminiInputTokens: Math.floor(geminiResponse.tokensUsed * 0.85),
            geminiOutputTokens: Math.floor(geminiResponse.tokensUsed * 0.15),
          }
        : {}),
    },
  };

  const output: CLIOutput = {
    success: passed,
    reviewResult,
    staticAnalysis: staticResult,
    geminiResponse,
    durationMs: Date.now() - startMs,
  };

  // ── 6. Output ─────────────────────────────────────────────────────────────
  if (opts.json) {
    process.stdout.write(JSON.stringify(output, null, 2) + "\n");
  } else {
    renderReport(output);
  }

  process.exit(passed ? 0 : 1);
}

// ---------------------------------------------------------------------------
// Commander configuration
// ---------------------------------------------------------------------------

program
  .name("arch-reviewer")
  .description(
    "Architectural code review orchestrator.\n" +
      "Intercepts code generation, applies local rules and Gemini long-context analysis.",
  )
  .version("0.1.0");

program
  .command("review <diff_file>")
  .description(
    "Review a unified diff file for architectural impact.\n" +
      "Exits 0 when all gates pass, 1 when errors or criticals are found.\n\n" +
      "Example (Claude Code hook):\n" +
      "  git diff HEAD > /tmp/changes.diff && arch-reviewer review /tmp/changes.diff",
  )
  .option("-r, --rules <path>", "Path to .arch-rules.json (default: .arch-rules.json in cwd)")
  .option(
    "--offline",
    "Skip Gemini API call — run static analysis and local rules only",
    false,
  )
  .option(
    "--json",
    "Output raw JSON (CLIOutput) instead of a formatted terminal report",
    false,
  )
  .option(
    "--repo <path>",
    "Repository root path used to resolve file paths (default: cwd)",
  )
  .option(
    "--gemini-cmd <cmd>",
    "Gemini CLI executable name or absolute path",
    "gemini",
  )
  .action(
    async (
      diffFile: string,
      opts: {
        rules?: string;
        offline: boolean;
        json: boolean;
        repo?: string;
        geminiCmd: string;
      },
    ) => {
      await runReview(diffFile, opts);
    },
  );

program
  .command("init")
  .description(
    "Initialise Arch-Reviewer in the current project.\n" +
      "Creates .arch-rules.json, an optional Git pre-commit hook,\n" +
      "and CLAUDE_GUIDE.md for Claude Code integration.",
  )
  .option("-f, --force", "Overwrite existing files without prompting", false)
  .option("--cwd <path>", "Project root directory (default: current working directory)")
  .action(async (opts: { force: boolean; cwd?: string }) => {
    const dir = opts.cwd !== undefined ? resolve(opts.cwd) : process.cwd();
    await runInit(dir, { force: opts.force });
  });

program.parse(process.argv);
