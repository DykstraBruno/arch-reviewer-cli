/**
 * @file src/core/analyzer.ts
 * @description CodeAnalyzer — static code analysis using tree-sitter.
 * Degrades gracefully to regex-based extraction when native bindings are unavailable.
 */

import { createRequire } from "node:module";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, extname } from "node:path";
import { execSync } from "node:child_process";
import type { StaticAnalysisResult, CodeContext, CodeSymbol, DependencyEdge } from "../types/index.js";

// ---------------------------------------------------------------------------
// Minimal tree-sitter type shims (tree-sitter ships its own index.d.ts but
// createRequire bypasses the TypeScript module system, so we redeclare here)
// ---------------------------------------------------------------------------

interface TSNode {
  type: string;
  text: string;
  startPosition: { row: number; column: number };
  endPosition: { row: number; column: number };
  children: TSNode[];
  namedChildren: TSNode[];
  childForFieldName(name: string): TSNode | null;
}

interface TSParser {
  setLanguage(lang: unknown): void;
  parse(source: string): { rootNode: TSNode };
}

// ---------------------------------------------------------------------------
// Lazy-load tree-sitter native addons via createRequire.
// Wrapped in try/catch so the tool stays functional on systems where the
// native bindings have not been compiled (CI, Docker, etc.).
// ---------------------------------------------------------------------------

const _require = createRequire(import.meta.url);

let TSParserCtor: (new () => TSParser) | null = null;
let tsLang: unknown = null;
let jsLang: unknown = null;

try {
  TSParserCtor = _require("tree-sitter") as new () => TSParser;
  const tsGrammar = _require("tree-sitter-typescript") as { typescript: unknown };
  const jsGrammar = _require("tree-sitter-javascript") as unknown;
  tsLang = tsGrammar.typescript;
  jsLang = jsGrammar;
} catch {
  // Native bindings unavailable — regex fallback will be used.
}

const TREE_SITTER_AVAILABLE = TSParserCtor !== null;

// ---------------------------------------------------------------------------
// AST traversal
// ---------------------------------------------------------------------------

function walkNode(node: TSNode, visitor: (n: TSNode) => void): void {
  visitor(node);
  for (const child of node.children) {
    walkNode(child, visitor);
  }
}

function resolveIdentifier(node: TSNode | null): string {
  if (node === null) return "<anonymous>";
  if (node.type === "identifier" || node.type === "type_identifier" || node.type === "property_identifier") {
    return node.text;
  }
  const id =
    node.children.find(
      (c) => c.type === "identifier" || c.type === "type_identifier",
    ) ?? null;
  return id !== null ? id.text : node.text.split(/\s/)[0] ?? "<anonymous>";
}

// ---------------------------------------------------------------------------
// Architecture layer detection from file path
// ---------------------------------------------------------------------------

const LAYER_KEYWORDS = [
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
] as const;

function detectLayerFromPath(filePath: string): string | null {
  const normalized = filePath.toLowerCase().replace(/\\/g, "/");
  for (const seg of LAYER_KEYWORDS) {
    if (normalized.includes(`/${seg}/`) || normalized.includes(`/${seg}.`)) return seg;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Regex fallback — minimal symbol extraction without tree-sitter
// ---------------------------------------------------------------------------

const RX_IMPORT = /^import\s+.*?from\s+['"]([^'"]+)['"]/gm;
const RX_CLASS = /^(?:export\s+)?(?:abstract\s+)?class\s+(\w+)/gm;
const RX_FUNCTION = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)/gm;
const RX_INTERFACE = /^(?:export\s+)?interface\s+(\w+)/gm;
const RX_TYPE = /^(?:export\s+)?type\s+(\w+)\s*=/gm;

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split("\n").length - 1;
}

function extractWithRegex(
  source: string,
  relPath: string,
): { symbols: CodeSymbol[]; dependencies: DependencyEdge[] } {
  const symbols: CodeSymbol[] = [];
  const dependencies: DependencyEdge[] = [];

  const push = (kind: CodeSymbol["kind"], name: string, line: number): void => {
    symbols.push({ kind, name, filePath: relPath, startLine: line, endLine: line });
  };

  const runRe = (re: RegExp, kind: CodeSymbol["kind"]): void => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      const name = m[1];
      if (name !== undefined && name.length > 0) push(kind, name, lineOf(source, m.index));
    }
  };

  runRe(RX_CLASS, "class");
  runRe(RX_FUNCTION, "function");
  runRe(RX_INTERFACE, "interface");
  runRe(RX_TYPE, "type");

  RX_IMPORT.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = RX_IMPORT.exec(source)) !== null) {
    const modulePath = m[1];
    if (modulePath === undefined) continue;
    const line = lineOf(source, m.index);
    push("import", modulePath, line);
    dependencies.push({ from: relPath, to: modulePath, kind: "import" });
  }

  return { symbols, dependencies };
}

// ---------------------------------------------------------------------------
// Tree-sitter extraction
// ---------------------------------------------------------------------------

function extractWithTreeSitter(
  source: string,
  relPath: string,
  lang: unknown,
): { symbols: CodeSymbol[]; dependencies: DependencyEdge[] } {
  if (TSParserCtor === null) return extractWithRegex(source, relPath);

  const parser = new TSParserCtor();
  parser.setLanguage(lang);
  const tree = parser.parse(source);

  const symbols: CodeSymbol[] = [];
  const dependencies: DependencyEdge[] = [];

  walkNode(tree.rootNode, (node) => {
    const start = node.startPosition.row;
    const end = node.endPosition.row;

    switch (node.type) {
      case "import_statement": {
        const sourceNode = node.childForFieldName("source");
        const modulePath = sourceNode !== null ? sourceNode.text.replace(/['"]/g, "") : "";
        symbols.push({ kind: "import", name: modulePath, filePath: relPath, startLine: start, endLine: end });
        dependencies.push({ from: relPath, to: modulePath, kind: "import" });
        break;
      }

      case "class_declaration": {
        const nameNode = node.childForFieldName("name");
        const className = resolveIdentifier(nameNode);
        symbols.push({ kind: "class", name: className, filePath: relPath, startLine: start, endLine: end });

        // Heritage: extends / implements
        for (const child of node.children) {
          if (child.type !== "class_heritage") continue;
          for (const heir of child.children) {
            if (heir.type === "extends_clause") {
              const baseNode = heir.children[1] ?? null;
              dependencies.push({ from: className, to: resolveIdentifier(baseNode), kind: "extends" });
            } else if (heir.type === "implements_clause") {
              for (const impl of heir.namedChildren) {
                dependencies.push({ from: className, to: resolveIdentifier(impl), kind: "implements" });
              }
            }
          }
        }
        break;
      }

      case "function_declaration":
      case "function": {
        const nameNode = node.childForFieldName("name");
        const fnName = resolveIdentifier(nameNode);
        if (fnName !== "<anonymous>") {
          symbols.push({ kind: "function", name: fnName, filePath: relPath, startLine: start, endLine: end });
        }
        break;
      }

      case "method_definition": {
        const nameNode = node.childForFieldName("name");
        symbols.push({
          kind: "method",
          name: resolveIdentifier(nameNode),
          filePath: relPath,
          startLine: start,
          endLine: end,
        });
        break;
      }

      case "interface_declaration": {
        const nameNode = node.childForFieldName("name");
        symbols.push({
          kind: "interface",
          name: resolveIdentifier(nameNode),
          filePath: relPath,
          startLine: start,
          endLine: end,
        });
        break;
      }

      case "type_alias_declaration": {
        const nameNode = node.childForFieldName("name");
        symbols.push({
          kind: "type",
          name: resolveIdentifier(nameNode),
          filePath: relPath,
          startLine: start,
          endLine: end,
        });
        break;
      }
    }
  });

  return { symbols, dependencies };
}

// ---------------------------------------------------------------------------
// Public class
// ---------------------------------------------------------------------------

export class CodeAnalyzer {
  /**
   * Analyses a single source file and returns structured symbol and dependency data.
   * Uses tree-sitter when available; falls back to regex otherwise.
   */
  public analyzeFile(filePath: string, repoRoot: string): StaticAnalysisResult {
    let source: string;
    try {
      source = readFileSync(filePath, "utf-8");
    } catch {
      return { symbols: [], dependencies: [], detectedLayers: [] };
    }

    const ext = extname(filePath).toLowerCase();
    const relPath = relative(repoRoot, filePath).replace(/\\/g, "/");
    const isTS = ext === ".ts" || ext === ".tsx" || ext === ".mts" || ext === ".cts";
    const isJS = ext === ".js" || ext === ".jsx" || ext === ".mjs" || ext === ".cjs";

    let result: { symbols: CodeSymbol[]; dependencies: DependencyEdge[] };

    if (TREE_SITTER_AVAILABLE && (isTS || isJS)) {
      const lang = isTS ? tsLang : jsLang;
      result = extractWithTreeSitter(source, relPath, lang);
    } else {
      result = extractWithRegex(source, relPath);
    }

    const layer = detectLayerFromPath(filePath);

    return {
      symbols: result.symbols,
      dependencies: result.dependencies,
      detectedLayers: layer !== null ? [layer] : [],
    };
  }

  /**
   * Analyses multiple files and merges their symbol/dependency data.
   */
  public analyzeFiles(filePaths: string[], repoRoot: string): StaticAnalysisResult {
    const allSymbols: CodeSymbol[] = [];
    const allDeps: DependencyEdge[] = [];
    const layerSet = new Set<string>();

    for (const fp of filePaths) {
      const r = this.analyzeFile(fp, repoRoot);
      allSymbols.push(...r.symbols);
      allDeps.push(...r.dependencies);
      r.detectedLayers.forEach((l) => layerSet.add(l));
    }

    return { symbols: allSymbols, dependencies: allDeps, detectedLayers: [...layerSet] };
  }

  /**
   * Scans the repository and builds a CodeContext with file metadata.
   * Pass `changedFiles` (repo-relative paths) to restrict the scan.
   */
  public buildContext(repoRoot: string, changedFiles?: readonly string[]): CodeContext {
    const files: CodeContext["files"] = [];
    const changed = changedFiles ? new Set(changedFiles) : null;

    const scan = (dir: string): void => {
      let entries: string[];
      try {
        entries = readdirSync(dir);
      } catch {
        return;
      }

      for (const entry of entries) {
        if (entry.startsWith(".") || entry === "node_modules" || entry === "dist") continue;

        const full = join(dir, entry);
        let st;
        try {
          st = statSync(full);
        } catch {
          continue;
        }

        if (st.isDirectory()) {
          scan(full);
          continue;
        }

        const ext = extname(entry).toLowerCase();
        const lang = this.mapLanguage(ext);
        const relPath = relative(repoRoot, full).replace(/\\/g, "/");

        // When changedFiles are provided, restrict to those files only
        if (changed !== null && !changed.has(relPath)) continue;

        // Skip 'other' files unless they are explicitly requested via changedFiles
        if (lang === "other" && changed === null) continue;

        let lineCount = 0;
        try {
          lineCount = readFileSync(full, "utf-8").split("\n").length;
        } catch {
          // best-effort
        }

        files.push({ relativePath: relPath, language: lang, lineCount });
      }
    };

    scan(repoRoot);

    return {
      repositoryRoot: repoRoot,
      files,
      ...this.gitInfo(repoRoot),
    };
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private mapLanguage(ext: string): CodeContext["files"][number]["language"] {
    switch (ext) {
      case ".ts":
      case ".tsx":
      case ".mts":
      case ".cts":
        return "typescript";
      case ".js":
      case ".jsx":
      case ".mjs":
      case ".cjs":
        return "javascript";
      case ".json":
        return "json";
      case ".yaml":
      case ".yml":
        return "yaml";
      default:
        return "other";
    }
  }

  private gitInfo(repoRoot: string): Partial<Pick<CodeContext, "branch" | "headCommit">> {
    const run = (cmd: string): string | undefined => {
      try {
        return execSync(cmd, {
          cwd: repoRoot,
          encoding: "utf-8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
      } catch {
        return undefined;
      }
    };

    const branch = run("git rev-parse --abbrev-ref HEAD");
    const headCommit = run("git rev-parse --short HEAD");

    return {
      ...(branch !== undefined ? { branch } : {}),
      ...(headCommit !== undefined ? { headCommit } : {}),
    };
  }
}
