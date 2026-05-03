/**
 * @file src/core/rules-engine.ts
 * @description RulesEngine — loads and validates .arch-rules.json with Zod,
 * then applies each rule category against static analysis results and raw diffs.
 *
 * Rule categories evaluated locally (zero LLM tokens):
 *   1. forbiddenPatterns — regex matches on added diff lines.
 *   2. layerRules        — cross-layer import direction violations.
 *   3. fileBudgets       — lines-of-code limits per glob pattern.
 *   4. namingRules       — filename regex conventions per glob.
 */

import { readFileSync, existsSync, statSync } from "node:fs";
import { join, basename } from "node:path";
import { ZodError } from "zod";
import { architectureRulesSchema } from "../schemas/index.js";
import type {
  ArchitectureRules,
  ArchitecturalViolation,
  CodeSymbol,
  StaticAnalysisResult,
} from "../types/index.js";

// ---------------------------------------------------------------------------
// Default rules returned when no rules file is present
// ---------------------------------------------------------------------------

const DEFAULT_RULES: ArchitectureRules = architectureRulesSchema.parse({});

// ---------------------------------------------------------------------------
// RulesEngine
// ---------------------------------------------------------------------------

export class RulesEngine {
  /**
   * Loads and validates the architecture rules file.
   *
   * @param rulesPath - Explicit path to a `.arch-rules.json` file.
   *                    Defaults to `.arch-rules.json` in the current working directory.
   * @returns Validated {@link ArchitectureRules}, or empty defaults if the file
   *          does not exist.
   * @throws {Error} If the file exists but cannot be parsed or fails Zod validation.
   */
  public loadRules(rulesPath?: string): ArchitectureRules {
    const resolved = rulesPath ?? join(process.cwd(), ".arch-rules.json");

    if (!existsSync(resolved)) {
      return DEFAULT_RULES;
    }

    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(resolved, "utf-8"));
    } catch (err) {
      throw new Error(`Failed to parse rules file '${resolved}': ${String(err)}`);
    }

    try {
      return architectureRulesSchema.parse(raw);
    } catch (err) {
      if (err instanceof ZodError) {
        const issues = err.issues
          .map((i) => `  ${i.path.join(".")}: ${i.message}`)
          .join("\n");
        throw new Error(`Invalid architecture rules in '${resolved}':\n${issues}`);
      }
      throw err;
    }
  }

  /**
   * Runs all rule categories against the diff and static analysis results.
   * Returns every violation found without calling any external API.
   */
  public applyRules(
    rawDiff: string,
    staticResult: StaticAnalysisResult,
    rules: ArchitectureRules,
    repoRoot: string,
  ): ArchitecturalViolation[] {
    return [
      ...this.checkForbiddenPatterns(rawDiff, rules),
      ...this.checkLayerRules(staticResult, rules),
      ...this.checkFileBudgets(staticResult, rules, repoRoot),
      ...this.checkNamingRules(staticResult, rules),
    ];
  }

  // ---------------------------------------------------------------------------
  // Rule checkers (public so they can be unit-tested individually)
  // ---------------------------------------------------------------------------

  /**
   * Scans added diff lines (+…) for forbidden regex patterns.
   */
  public checkForbiddenPatterns(
    rawDiff: string,
    rules: ArchitectureRules,
  ): ArchitecturalViolation[] {
    if (rules.forbiddenPatterns.length === 0) return [];

    const addedLines = rawDiff
      .split("\n")
      .map((line, idx) => ({ line, idx }))
      .filter(({ line }) => line.startsWith("+") && !line.startsWith("+++"));

    const violations: ArchitecturalViolation[] = [];

    for (const rule of rules.forbiddenPatterns) {
      let regex: RegExp;
      try {
        regex = new RegExp(rule.regex, "i");
      } catch {
        // Skip rules with invalid regex rather than crashing
        continue;
      }

      for (const { line, idx } of addedLines) {
        if (regex.test(line)) {
          violations.push({
            filePath: "<diff>",
            line: idx,
            message: rule.message,
            severity: rule.severity,
            ruleId: `forbidden-pattern:${rule.regex.slice(0, 40)}`,
          });
        }
      }
    }

    return violations;
  }

  /**
   * Checks import dependency edges against layer boundary rules.
   * A violation occurs when a file in layer X imports from a forbidden layer Y.
   */
  public checkLayerRules(
    staticResult: StaticAnalysisResult,
    rules: ArchitectureRules,
  ): ArchitecturalViolation[] {
    if (rules.layerRules.length === 0) return [];

    const violations: ArchitecturalViolation[] = [];

    for (const dep of staticResult.dependencies) {
      if (dep.kind !== "import") continue;

      const fromLayer = layerOf(dep.from);
      if (fromLayer === null) continue;

      const rule = rules.layerRules.find((r) => r.layer === fromLayer);
      if (rule === undefined) continue;

      const toLayer = layerOf(dep.to);
      if (toLayer === null) continue;

      if (rule.forbiddenDependencies.includes(toLayer)) {
        const importSymbol = staticResult.symbols.find(
          (s) => s.kind === "import" && s.name === dep.to && s.filePath === dep.from,
        );
        violations.push({
          filePath: dep.from,
          line: importSymbol?.startLine ?? 0,
          message:
            `Layer boundary violation: '${fromLayer}' must not import from '${toLayer}'. ` +
            `Found import of '${dep.to}'.`,
          severity: "error",
          ruleId: `layer:${fromLayer}->!${toLayer}`,
          suggestion: `Introduce an abstraction (port/interface) in '${fromLayer}' ` +
            `and inject the '${toLayer}' dependency instead.`,
        });
      }
    }

    return violations;
  }

  /**
   * Checks whether any analysed file exceeds its line-count budget.
   */
  public checkFileBudgets(
    staticResult: StaticAnalysisResult,
    rules: ArchitectureRules,
    repoRoot: string,
  ): ArchitecturalViolation[] {
    if (rules.fileBudgets.length === 0) return [];

    const violations: ArchitecturalViolation[] = [];
    const seenFiles = new Set(staticResult.symbols.map((s) => s.filePath));

    for (const filePath of seenFiles) {
      for (const budget of rules.fileBudgets) {
        if (!matchesGlob(filePath, budget.pattern)) continue;

        let lineCount: number;
        try {
          const abs = join(repoRoot, filePath);
          const content = readFileSync(abs, "utf-8");
          lineCount = content.split("\n").length;
        } catch {
          continue;
        }

        if (lineCount > budget.maxLines) {
          violations.push({
            filePath,
            line: budget.maxLines,
            message:
              `File exceeds budget: ${lineCount} lines (max ${budget.maxLines}) ` +
              `for pattern '${budget.pattern}'.`,
            severity: "warning",
            ruleId: `file-budget:${budget.pattern}`,
            suggestion: `Split '${filePath}' into smaller modules.`,
          });
        }
      }
    }

    return violations;
  }

  /**
   * Checks file basenames against naming convention rules.
   */
  public checkNamingRules(
    staticResult: StaticAnalysisResult,
    rules: ArchitectureRules,
  ): ArchitecturalViolation[] {
    if (rules.namingRules.length === 0) return [];

    const violations: ArchitecturalViolation[] = [];
    const seenFiles = new Set(staticResult.symbols.map((s) => s.filePath));

    for (const filePath of seenFiles) {
      for (const namingRule of rules.namingRules) {
        if (!matchesGlob(filePath, namingRule.pattern)) continue;

        let regex: RegExp;
        try {
          regex = new RegExp(namingRule.regex);
        } catch {
          continue;
        }

        const name = basename(filePath);
        if (!regex.test(name)) {
          violations.push({
            filePath,
            line: 0,
            message: namingRule.message,
            severity: "warning",
            ruleId: `naming:${namingRule.pattern}`,
            suggestion: `Rename '${name}' to match the pattern: ${namingRule.regex}`,
          });
        }
      }
    }

    return violations;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const LAYER_KEYWORDS_RE = new RegExp(
  [
    "domain",
    "application",
    "infrastructure",
    "presentation",
    "core",
    "utils",
    "shared",
    "api",
    "services",
    "repositories",
    "controllers",
    "handlers",
    "middleware",
    "models",
    "entities",
    "usecases",
    "ports",
    "adapters",
  ]
    .map((k) => `(?:^|[/\\\\])${k}(?:[/\\\\]|$)`)
    .join("|"),
  "i",
);

function layerOf(filePath: string): string | null {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  const m = LAYER_KEYWORDS_RE.exec(normalized);
  if (m === null || m[0] === undefined) return null;
  return m[0].replace(/[/\\]/g, "").trim();
}

/**
 * Minimal glob matcher — supports `*` (within segment) and `**` (any depth).
 * Covers the common cases in arch rules without pulling in a glob library.
 */
function matchesGlob(filePath: string, pattern: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  // Convert glob to regex
  const regexStr = pattern
    .replace(/\\/g, "/")
    .replace(/[.+^${}()|[\]]/g, "\\$&") // escape regex specials except * ?
    .replace(/\*\*/g, "\u0001") // placeholder for **
    .replace(/\*/g, "[^/]*") // * = any within segment
    .replace(/\u0001/g, ".*"); // ** = anything

  try {
    return new RegExp(`^${regexStr}$`).test(normalized);
  } catch {
    return false;
  }
}
