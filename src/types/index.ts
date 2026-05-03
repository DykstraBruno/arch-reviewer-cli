/**
 * @file src/types/index.ts
 * @description Core type contracts for the Arch-Reviewer CLI.
 * Defines strict interfaces for ReviewResult, ArchitectureRules, and CodeContext.
 */

import type { z } from "zod";
import type {
  architectureRulesSchema,
  reviewResultSchema,
  codeContextSchema,
  slimmedDiffSchema,
  reviewRequestSchema,
} from "../schemas/index.js";

// ---------------------------------------------------------------------------
// Inferred Zod types (single source of truth — schema drives the type)
// ---------------------------------------------------------------------------

export type ArchitectureRules = z.infer<typeof architectureRulesSchema>;
export type ReviewResult = z.infer<typeof reviewResultSchema>;
export type CodeContext = z.infer<typeof codeContextSchema>;
export type SlimmedDiff = z.infer<typeof slimmedDiffSchema>;
export type ReviewRequest = z.infer<typeof reviewRequestSchema>;

// ---------------------------------------------------------------------------
// Severity levels
// ---------------------------------------------------------------------------

export type Severity = "info" | "warning" | "error" | "critical";

// ---------------------------------------------------------------------------
// Architectural violation found during static analysis or LLM review
// ---------------------------------------------------------------------------

export interface ArchitecturalViolation {
  /** File path relative to the repository root. */
  readonly filePath: string;
  /** Zero-based line number of the violation. */
  readonly line: number;
  /** Human-readable description of the violation. */
  readonly message: string;
  /** Severity classification of the violation. */
  readonly severity: Severity;
  /** Which rule was violated (maps to ArchitectureRules key). */
  readonly ruleId: string;
  /** Optional suggested fix or guidance. */
  readonly suggestion?: string;
}

// ---------------------------------------------------------------------------
// Code symbol extracted by tree-sitter static analysis
// ---------------------------------------------------------------------------

export interface CodeSymbol {
  /** Symbol kind: class, function, method, interface, type, variable, etc. */
  readonly kind: "class" | "function" | "method" | "interface" | "type" | "variable" | "import";
  /** Fully-qualified symbol name. */
  readonly name: string;
  /** File path relative to repository root. */
  readonly filePath: string;
  /** Zero-based start line. */
  readonly startLine: number;
  /** Zero-based end line. */
  readonly endLine: number;
}

// ---------------------------------------------------------------------------
// Dependency edge between two code symbols
// ---------------------------------------------------------------------------

export interface DependencyEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: "import" | "extends" | "implements" | "calls" | "uses";
}

// ---------------------------------------------------------------------------
// Output of the tree-sitter static analyser
// ---------------------------------------------------------------------------

export interface StaticAnalysisResult {
  readonly symbols: ReadonlyArray<CodeSymbol>;
  readonly dependencies: ReadonlyArray<DependencyEdge>;
  /** Detected layers — e.g. "domain", "application", "infrastructure". */
  readonly detectedLayers: ReadonlyArray<string>;
}

// ---------------------------------------------------------------------------
// Repository map sent to Gemini for long-context architectural reasoning
// ---------------------------------------------------------------------------

export interface RepositoryMap {
  /** Root directory of the repository. */
  readonly rootPath: string;
  /** ISO-8601 timestamp at map generation time. */
  readonly generatedAt: string;
  /** Total number of TypeScript/JavaScript source files analysed. */
  readonly totalSourceFiles: number;
  /** High-level architecture layers present in the repo. */
  readonly layers: ReadonlyArray<string>;
  readonly symbols: ReadonlyArray<CodeSymbol>;
  readonly dependencies: ReadonlyArray<DependencyEdge>;
  /** Token-budget estimate for this map (characters / 4). */
  readonly estimatedTokens: number;
}

// ---------------------------------------------------------------------------
// Request envelope sent to the Gemini CLI subprocess
// ---------------------------------------------------------------------------

export interface GeminiReviewRequest {
  readonly repositoryMap: RepositoryMap;
  readonly slimmedDiff: SlimmedDiff;
  readonly rules: ArchitectureRules;
  /** Gemini model identifier. Default: "gemini-1.5-pro". */
  readonly model: string;
}

// ---------------------------------------------------------------------------
// Raw response returned by the Gemini CLI subprocess
// ---------------------------------------------------------------------------

export interface GeminiReviewResponse {
  readonly violations: ReadonlyArray<ArchitecturalViolation>;
  readonly impactScore: number;
  readonly impactSummary: string;
  readonly suggestedRefactors: ReadonlyArray<string>;
  readonly tokensUsed: number;
}

// ---------------------------------------------------------------------------
// Claude Code hook payload (input sent from Claude to this CLI)
// ---------------------------------------------------------------------------

export interface ClaudeHookPayload {
  /** The raw git diff string produced by Claude's code generation. */
  readonly rawDiff: string;
  /** Absolute path to the repository root. */
  readonly repositoryRoot: string;
  /** Optional list of files Claude explicitly changed. */
  readonly changedFiles?: ReadonlyArray<string>;
  /** Whether to skip the Gemini API call and run static analysis only. */
  readonly offlineMode?: boolean;
}

// ---------------------------------------------------------------------------
// Final exit contract returned to the calling process (stdout JSON)
// ---------------------------------------------------------------------------

export interface CLIOutput {
  readonly success: boolean;
  readonly reviewResult: ReviewResult;
  readonly staticAnalysis: StaticAnalysisResult;
  /** Null when offlineMode is true or Gemini call fails gracefully. */
  readonly geminiResponse: GeminiReviewResponse | null;
  /** Wall-clock time in milliseconds. */
  readonly durationMs: number;
}
