/**
 * @file src/schemas/index.ts
 * @description Zod schemas — single source of truth for runtime validation.
 * All exported types in src/types/index.ts are inferred from these schemas.
 */

import { z } from "zod";

// ---------------------------------------------------------------------------
// ArchitectureRules
// ---------------------------------------------------------------------------

/** A single layer-dependency rule: "layer X must not import from layer Y". */
const layerRuleSchema = z.object({
  layer: z.string().min(1),
  forbiddenDependencies: z.array(z.string()),
  allowedDependencies: z.array(z.string()).optional(),
});

/** Naming convention rule applied to a glob pattern. */
const namingRuleSchema = z.object({
  pattern: z.string().min(1).describe("Glob pattern, e.g. 'src/domain/**'"),
  regex: z.string().min(1).describe("RegExp string the filename must match"),
  message: z.string().min(1),
});

/** File-size budget rule. */
const fileBudgetSchema = z.object({
  pattern: z.string().min(1),
  maxLines: z.number().int().positive(),
  maxTokensEstimate: z.number().int().positive().optional(),
});

export const architectureRulesSchema = z.object({
  version: z.string().default("1.0.0"),
  /** Forbidden cross-layer imports. */
  layerRules: z.array(layerRuleSchema).default([]),
  /** Naming conventions per path glob. */
  namingRules: z.array(namingRuleSchema).default([]),
  /** File size budgets. */
  fileBudgets: z.array(fileBudgetSchema).default([]),
  /** Patterns that must never appear in any diff (e.g. console.log in prod). */
  forbiddenPatterns: z
    .array(
      z.object({
        regex: z.string().min(1),
        message: z.string().min(1),
        severity: z.enum(["info", "warning", "error", "critical"]).default("warning"),
      }),
    )
    .default([]),
});

// ---------------------------------------------------------------------------
// SlimmedDiff
// ---------------------------------------------------------------------------

/** A single hunk produced by the TokenOptimizer. */
const diffHunkSchema = z.object({
  filePath: z.string().min(1),
  /** Original diff hunk header, e.g. "@@ -10,7 +10,9 @@". */
  header: z.string(),
  addedLines: z.array(z.string()),
  removedLines: z.array(z.string()),
  /** Estimated token count for this hunk (characters / 4). */
  estimatedTokens: z.number().int().nonnegative(),
});

export const slimmedDiffSchema = z.object({
  originalCharCount: z.number().int().nonnegative(),
  slimmedCharCount: z.number().int().nonnegative(),
  /** Percentage of tokens saved vs original. */
  savingsPercent: z.number().min(0).max(100),
  hunks: z.array(diffHunkSchema),
});

// ---------------------------------------------------------------------------
// CodeContext
// ---------------------------------------------------------------------------

export const codeContextSchema = z.object({
  /** Absolute path to the repository root. */
  repositoryRoot: z.string().min(1),
  /** Files included in this review context. */
  files: z.array(
    z.object({
      relativePath: z.string().min(1),
      language: z.enum(["typescript", "javascript", "json", "yaml", "other"]),
      /** Estimated line count. */
      lineCount: z.number().int().nonnegative(),
    }),
  ),
  /** Active git branch. */
  branch: z.string().optional(),
  /** Short commit SHA of the HEAD. */
  headCommit: z.string().optional(),
});

// ---------------------------------------------------------------------------
// ReviewResult
// ---------------------------------------------------------------------------

const violationSchema = z.object({
  filePath: z.string().min(1),
  line: z.number().int().nonnegative(),
  message: z.string().min(1),
  severity: z.enum(["info", "warning", "error", "critical"]),
  ruleId: z.string().min(1),
  suggestion: z.string().optional(),
});

export const reviewResultSchema = z.object({
  /** Unique review run identifier (UUID v4). */
  reviewId: z.string().uuid(),
  /** ISO-8601 timestamp. */
  timestamp: z.string().datetime(),
  /** Whether the diff passed all architectural gates. */
  passed: z.boolean(),
  /** 0–100 architectural impact score (higher = riskier). */
  impactScore: z.number().min(0).max(100),
  /** One-paragraph summary for the engineer. */
  summary: z.string(),
  violations: z.array(violationSchema),
  /** Token usage stats for observability. */
  tokenStats: z.object({
    originalDiffTokens: z.number().int().nonnegative(),
    slimmedDiffTokens: z.number().int().nonnegative(),
    geminiInputTokens: z.number().int().nonnegative().optional(),
    geminiOutputTokens: z.number().int().nonnegative().optional(),
  }),
});

// ---------------------------------------------------------------------------
// ReviewRequest (input envelope validated at CLI entry-point)
// ---------------------------------------------------------------------------

export const reviewRequestSchema = z.object({
  rawDiff: z.string().min(1),
  repositoryRoot: z.string().min(1),
  changedFiles: z.array(z.string()).optional(),
  offlineMode: z.boolean().default(false),
  rulesPath: z.string().optional().describe("Path to arch-rules.json; defaults to .arch-rules.json"),
});
