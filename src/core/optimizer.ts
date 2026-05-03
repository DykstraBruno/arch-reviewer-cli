/**
 * @file src/core/optimizer.ts
 * @description TokenOptimizer — strips noise from raw git diffs before sending
 * to any LLM, reducing token expenditure without losing structural signal.
 *
 * Noise categories removed by slimmer():
 *   1. Comment-only lines (single-line // and block-comment lines)
 *   2. Blank / whitespace-only diff lines
 *   3. Unchanged import lines (context lines starting with ' import')
 *   4. Trailing whitespace on every line
 *   5. Redundant diff metadata (index lines, --- /dev/null, +++ /dev/null)
 *
 * The output is a SlimmedDiff object that carries per-hunk structure AND the
 * raw slimmed string for direct LLM injection.
 */

import type { SlimmedDiff } from "../types/index.js";

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Rough token estimator: GPT / Gemini average ≈ 4 characters per token. */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Matches diff hunk headers: @@ -a,b +c,d @@ [optional context] */
const HUNK_HEADER_RE = /^@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@.*/;

/** Matches a line that is a single-line comment on its diff prefix. */
const SINGLE_LINE_COMMENT_RE = /^[+-]?\s*\/\//;

/** Matches a line that is an opening or closing block-comment delimiter. */
const BLOCK_COMMENT_DELIM_RE = /^[+-]?\s*(?:\/\*|\*\/|\*)/;

/** Matches a blank line after stripping the diff prefix character. */
const BLANK_AFTER_PREFIX_RE = /^[+-]?\s*$/;

/** Matches a context (unchanged) import line. */
const CONTEXT_IMPORT_RE = /^ import\s+/;

/** Matches diff metadata lines we can discard entirely. */
const METADATA_RE = /^(?:index\s|diff\s--git\s|similarity\s|rename\s)/;

// ---------------------------------------------------------------------------
// TokenOptimizer
// ---------------------------------------------------------------------------

export class TokenOptimizer {
  /**
   * Removes noise from a raw `git diff` string.
   *
   * @param diff - Raw output of `git diff` or `git diff HEAD`.
   * @returns A {@link SlimmedDiff} with structured hunks and summary stats.
   */
  public slimmer(diff: string): SlimmedDiff {
    const originalCharCount = diff.length;

    const lines = diff.split("\n");
    const slimmedLines: string[] = [];

    // Per-hunk accumulation
    const hunks: SlimmedDiff["hunks"] = [];
    let currentHeader = "";
    let currentAdded: string[] = [];
    let currentRemoved: string[] = [];
    let insideBlockComment = false;
    let currentFilePath = "";

    const flushHunk = (): void => {
      if (currentHeader === "" && currentAdded.length === 0 && currentRemoved.length === 0) return;
      const hunkText = [...currentAdded, ...currentRemoved].join("\n");
      hunks.push({
        filePath: currentFilePath,
        header: currentHeader,
        addedLines: currentAdded,
        removedLines: currentRemoved,
        estimatedTokens: estimateTokens(hunkText),
      });
      currentHeader = "";
      currentAdded = [];
      currentRemoved = [];
    };

    for (const rawLine of lines) {
      // ── Detect file path from diff header ──────────────────────────────
      if (rawLine.startsWith("+++ b/")) {
        flushHunk();
        currentFilePath = rawLine.slice(6); // strip "+++ b/"
        slimmedLines.push(rawLine);
        continue;
      }

      // ── Strip metadata noise ────────────────────────────────────────────
      if (METADATA_RE.test(rawLine)) continue;
      if (rawLine.startsWith("--- a/") || rawLine.startsWith("--- /dev/null")) continue;
      if (rawLine.startsWith("+++ /dev/null")) continue;

      // ── Hunk header ─────────────────────────────────────────────────────
      if (HUNK_HEADER_RE.test(rawLine)) {
        flushHunk();
        currentHeader = rawLine;
        slimmedLines.push(rawLine);
        continue;
      }

      // ── Track block-comment state ────────────────────────────────────────
      const contentPart = rawLine.length > 0 ? rawLine.slice(1) : "";
      if (contentPart.includes("/*") && !contentPart.includes("*/")) {
        insideBlockComment = true;
      }
      if (insideBlockComment) {
        if (contentPart.includes("*/")) insideBlockComment = false;
        // Drop block-comment body lines entirely
        continue;
      }

      // ── Drop blank diff lines ────────────────────────────────────────────
      if (BLANK_AFTER_PREFIX_RE.test(rawLine)) continue;

      // ── Drop single-line comment lines ──────────────────────────────────
      if (SINGLE_LINE_COMMENT_RE.test(rawLine)) continue;

      // ── Drop block-comment delimiter lines ──────────────────────────────
      if (BLOCK_COMMENT_DELIM_RE.test(rawLine)) continue;

      // ── Drop unchanged (context) import lines ───────────────────────────
      if (CONTEXT_IMPORT_RE.test(rawLine)) continue;

      // ── Strip trailing whitespace ────────────────────────────────────────
      const trimmedLine = rawLine.trimEnd();

      // ── Accumulate into current hunk ────────────────────────────────────
      if (trimmedLine.startsWith("+")) {
        currentAdded.push(trimmedLine.slice(1));
      } else if (trimmedLine.startsWith("-")) {
        currentRemoved.push(trimmedLine.slice(1));
      }

      slimmedLines.push(trimmedLine);
    }

    flushHunk();

    const slimmedText = slimmedLines.join("\n");
    const slimmedCharCount = slimmedText.length;

    const savingsPercent =
      originalCharCount > 0
        ? Math.round(((originalCharCount - slimmedCharCount) / originalCharCount) * 100 * 100) / 100
        : 0;

    return {
      originalCharCount,
      slimmedCharCount,
      savingsPercent,
      hunks,
    };
  }

  // ---------------------------------------------------------------------------
  // Convenience: return the raw slimmed string (for direct LLM injection)
  // ---------------------------------------------------------------------------

  /**
   * Returns only the slimmed diff as a plain string.
   * Use this when you need to embed the diff in a prompt directly.
   */
  public slimToString(diff: string): string {
    const result = this.slimmer(diff);
    // Re-materialise from the structured hunks for a clean, minimal output
    const parts: string[] = [];
    for (const hunk of result.hunks) {
      parts.push(hunk.header);
      for (const line of hunk.removedLines) parts.push(`-${line}`);
      for (const line of hunk.addedLines) parts.push(`+${line}`);
    }
    return parts.join("\n");
  }
}
