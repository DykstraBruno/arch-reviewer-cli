/**
 * @file src/integrations/gemini.ts
 * @description GeminiProvider — bridges this CLI with the Gemini CLI subprocess.
 *
 * The prompt is written to the child process's stdin so that:
 *   1. No shell injection is possible (spawn without shell: true).
 *   2. No OS command-line length limits are hit by long prompts.
 *   3. The approach works with any Gemini CLI version that reads stdin.
 *
 * Expected CLI: `gemini` (Google Gemini CLI — https://github.com/google-gemini/gemini-cli)
 * Install:      npm install -g @google/generative-ai-cli
 *               OR follow the official installation guide.
 */

import { spawn } from "node:child_process";
import type {
  CodeContext,
  GeminiReviewResponse,
  ArchitecturalViolation,
  StaticAnalysisResult,
} from "../types/index.js";

// ---------------------------------------------------------------------------
// Prompt builder
// ---------------------------------------------------------------------------

function buildPrompt(
  slimmedDiff: string,
  context: CodeContext,
  staticResult?: StaticAnalysisResult,
): string {
  const fileList = context.files
    .map((f) => `  - ${f.relativePath} (${f.language}, ${f.lineCount} lines)`)
    .join("\n");

  const symbolBlock =
    staticResult !== undefined && staticResult.symbols.length > 0
      ? staticResult.symbols
          .filter((s) => s.kind !== "import")
          .slice(0, 50)
          .map((s) => `  [${s.kind}] ${s.name} @ ${s.filePath}:${s.startLine}`)
          .join("\n")
      : "  (no symbols extracted)";

  const depBlock =
    staticResult !== undefined && staticResult.dependencies.length > 0
      ? staticResult.dependencies
          .slice(0, 40)
          .map((d) => `  ${d.from} --[${d.kind}]--> ${d.to}`)
          .join("\n")
      : "  (no dependencies)";

  const layerLine =
    staticResult !== undefined && staticResult.detectedLayers.length > 0
      ? `Detected layers: ${staticResult.detectedLayers.join(", ")}`
      : "";

  // JSON schema the model must return — no markdown fences, no extra text.
  const schema = JSON.stringify(
    {
      violations: [
        {
          filePath: "<relative-path>",
          line: 0,
          message: "<description>",
          severity: "info | warning | error | critical",
          ruleId: "<rule-id>",
          suggestion: "<optional-fix>",
        },
      ],
      impactScore: "0-100",
      impactSummary: "<one-paragraph summary>",
      suggestedRefactors: ["<refactor>"],
      tokensUsed: 0,
    },
    null,
    2,
  );

  return `You are a senior Software Architect conducting a code review.

TASK
Analyse the git diff below and predict its architectural impact.
Focus EXCLUSIVELY on:
  • Architectural layer boundary violations
  • Dependency direction inversions (e.g. domain importing from infrastructure)
  • Ripple effects — which other files or modules are at risk of breaking
  • Anti-patterns that violate Clean Architecture / Hexagonal Architecture principles

DO NOT comment on: code style, naming, formatting, test coverage, or micro-optimisations.

REPOSITORY CONTEXT
Root:   ${context.repositoryRoot}
Branch: ${context.branch ?? "unknown"}
Commit: ${context.headCommit ?? "unknown"}
${layerLine}

FILES IN SCOPE
${fileList || "  (none)"}

SYMBOL MAP (tree-sitter extracted — token-free local analysis)
${symbolBlock}

DEPENDENCY EDGES
${depBlock}

OPTIMISED GIT DIFF (noise stripped — comments, blanks, unchanged imports removed)
\`\`\`diff
${slimmedDiff}
\`\`\`

RESPONSE FORMAT
Reply with a single, valid JSON object that EXACTLY matches the schema below.
No markdown code fences. No explanation text. No trailing comma. Only the JSON object.

${schema}

If there are zero violations, return an empty array for "violations" and 0 for "impactScore".`;
}

// ---------------------------------------------------------------------------
// Response parser — handles JSON and graceful plain-text fallback
// ---------------------------------------------------------------------------

interface RawGeminiPayload {
  violations?: unknown;
  impactScore?: unknown;
  impactSummary?: unknown;
  suggestedRefactors?: unknown;
  tokensUsed?: unknown;
}

function coerceViolation(v: unknown): ArchitecturalViolation | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;

  const severity = ["info", "warning", "error", "critical"].includes(String(o["severity"]))
    ? (o["severity"] as ArchitecturalViolation["severity"])
    : "warning";

  const violation: ArchitecturalViolation = {
    filePath: String(o["filePath"] ?? "<unknown>"),
    line: Math.max(0, Number(o["line"] ?? 0)),
    message: String(o["message"] ?? ""),
    severity,
    ruleId: String(o["ruleId"] ?? "gemini-arch-review"),
  };

  if (typeof o["suggestion"] === "string" && o["suggestion"].length > 0) {
    return { ...violation, suggestion: o["suggestion"] };
  }

  return violation;
}

/** Exported for unit tests — not part of the public API. */
export function parseResponse(raw: string): GeminiReviewResponse {
  // Strip markdown fences Gemini sometimes adds despite instructions
  const stripped = raw
    .replace(/^```(?:json)?\s*/m, "")
    .replace(/\s*```\s*$/m, "")
    .trim();

  let payload: RawGeminiPayload;
  try {
    payload = JSON.parse(stripped) as RawGeminiPayload;
  } catch {
    // Gemini returned plain text — wrap it as a summary with neutral score
    return {
      violations: [],
      impactScore: 50,
      impactSummary: raw.trim().slice(0, 2000),
      suggestedRefactors: [],
      tokensUsed: 0,
    };
  }

  const violations = (Array.isArray(payload.violations) ? payload.violations : [])
    .map(coerceViolation)
    .filter((v): v is ArchitecturalViolation => v !== null);

  const refactors = (Array.isArray(payload.suggestedRefactors) ? payload.suggestedRefactors : []).map(
    String,
  );

  return {
    violations,
    impactScore: Math.min(100, Math.max(0, Number(payload.impactScore ?? 0))),
    impactSummary: String(payload.impactSummary ?? ""),
    suggestedRefactors: refactors,
    tokensUsed: Number(payload.tokensUsed ?? 0),
  };
}

// ---------------------------------------------------------------------------
// GeminiProvider
// ---------------------------------------------------------------------------

export interface GeminiProviderOptions {
  /**
   * Executable name or absolute path for the Gemini CLI.
   * @default "gemini"
   */
  readonly cliCommand?: string;
  /**
   * Hard timeout in milliseconds before the child process is killed.
   * @default 120_000
   */
  readonly timeoutMs?: number;
}

export class GeminiProvider {
  private readonly cliCommand: string;
  private readonly timeoutMs: number;

  public constructor(options: GeminiProviderOptions = {}) {
    this.cliCommand = options.cliCommand ?? "gemini";
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  /**
   * Sends the slimmed diff and code context to the Gemini CLI and returns
   * a structured architectural review.
   *
   * @throws {Error} When the Gemini CLI is not installed (ENOENT),
   *                 exits with a non-zero code, or times out.
   */
  public async analyzeImpact(
    slimmedDiff: string,
    context: CodeContext,
    staticResult?: StaticAnalysisResult,
  ): Promise<GeminiReviewResponse> {
    const prompt = buildPrompt(slimmedDiff, context, staticResult);
    const rawOutput = await this.spawnGemini(prompt);
    return parseResponse(rawOutput);
  }

  // ---------------------------------------------------------------------------
  // Private — subprocess management
  // ---------------------------------------------------------------------------

  private spawnGemini(prompt: string): Promise<string> {
    return new Promise((resolve, reject) => {
      let child: ReturnType<typeof spawn>;

      // spawn without shell:true — prevents shell injection.
      // The prompt is delivered via stdin, not as a command-line argument,
      // so no OS argument-length limits apply.
      try {
        child = spawn(this.cliCommand, [], {
          stdio: ["pipe", "pipe", "pipe"],
          shell: false,
        });
      } catch (err) {
        reject(
          new Error(
            `Could not start Gemini CLI ('${this.cliCommand}'). ` +
              `Ensure it is installed: npm install -g @google/generative-ai-cli\n` +
              `Original error: ${String(err)}`,
          ),
        );
        return;
      }

      let stdout = "";
      let stderr = "";

      child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf-8");
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf-8");
      });

      // Kill the process if it exceeds the timeout
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        reject(
          new Error(
            `Gemini CLI timed out after ${this.timeoutMs}ms. ` +
              `Consider increasing the timeout or using --offline mode.`,
          ),
        );
      }, this.timeoutMs);

      child.on("error", (err: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        if (err.code === "ENOENT") {
          reject(
            new Error(
              `Gemini CLI not found: '${this.cliCommand}'.\n` +
                `Install it with: npm install -g @google/generative-ai-cli`,
            ),
          );
        } else {
          reject(new Error(`Gemini CLI process error: ${err.message}`));
        }
      });

      child.on("close", (code: number | null) => {
        clearTimeout(timer);
        if (code !== 0 && code !== null) {
          reject(
            new Error(
              `Gemini CLI exited with code ${String(code)}.\n` +
                `Stderr: ${stderr.trim().slice(0, 800)}`,
            ),
          );
        } else {
          resolve(stdout);
        }
      });

      // Write prompt to stdin and close the stream
      child.stdin?.write(prompt, "utf-8", () => {
        child.stdin?.end();
      });
    });
  }
}
