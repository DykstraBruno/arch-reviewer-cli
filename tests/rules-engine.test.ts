import { describe, expect, it } from "vitest";
import { RulesEngine } from "../src/core/rules-engine.js";
import type { ArchitectureRules, StaticAnalysisResult } from "../src/types/index.js";

const emptyStatic: StaticAnalysisResult = {
  symbols: [],
  dependencies: [],
  detectedLayers: [],
};

function makeRules(overrides: Partial<ArchitectureRules> = {}): ArchitectureRules {
  return {
    version: "1.0.0",
    layerRules: [],
    namingRules: [],
    fileBudgets: [],
    forbiddenPatterns: [],
    ...overrides,
  };
}

describe("RulesEngine.checkForbiddenPatterns", () => {
  const engine = new RulesEngine();

  it("returns no violations when there are no rules", () => {
    const diff = "+console.log('hi');";
    expect(engine.checkForbiddenPatterns(diff, makeRules())).toEqual([]);
  });

  it("flags a forbidden pattern on an added line", () => {
    const diff = ["+++ b/src/foo.ts", "+console.log('debug');"].join("\n");
    const rules = makeRules({
      forbiddenPatterns: [
        {
          regex: "console\\.log\\(",
          message: "Use a structured logger.",
          severity: "warning",
        },
      ],
    });

    const violations = engine.checkForbiddenPatterns(diff, rules);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.severity).toBe("warning");
    expect(violations[0]?.message).toBe("Use a structured logger.");
  });

  it("ignores removed lines and context lines", () => {
    const diff = [
      " console.log('context');",
      "-console.log('removed');",
    ].join("\n");

    const rules = makeRules({
      forbiddenPatterns: [
        { regex: "console\\.log", message: "no!", severity: "error" },
      ],
    });
    expect(engine.checkForbiddenPatterns(diff, rules)).toEqual([]);
  });

  it("skips rules with invalid regex without throwing", () => {
    const diff = "+const x = 1;";
    const rules = makeRules({
      forbiddenPatterns: [
        { regex: "[unclosed(", message: "broken", severity: "error" },
      ],
    });
    expect(() => engine.checkForbiddenPatterns(diff, rules)).not.toThrow();
    expect(engine.checkForbiddenPatterns(diff, rules)).toEqual([]);
  });
});

describe("RulesEngine.checkLayerRules", () => {
  const engine = new RulesEngine();

  it("flags a domain file importing from infrastructure", () => {
    const staticResult: StaticAnalysisResult = {
      symbols: [
        {
          kind: "import",
          name: "src/infrastructure/Db.ts",
          filePath: "src/domain/User.ts",
          startLine: 2,
          endLine: 2,
        },
      ],
      dependencies: [
        {
          from: "src/domain/User.ts",
          to: "src/infrastructure/Db.ts",
          kind: "import",
        },
      ],
      detectedLayers: ["domain", "infrastructure"],
    };

    const rules = makeRules({
      layerRules: [
        {
          layer: "domain",
          forbiddenDependencies: ["infrastructure"],
          allowedDependencies: [],
        },
      ],
    });

    const violations = engine.checkLayerRules(staticResult, rules);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.severity).toBe("error");
    expect(violations[0]?.ruleId).toContain("domain");
  });

  it("returns no violations when imports respect layer boundaries", () => {
    const staticResult: StaticAnalysisResult = {
      symbols: [],
      dependencies: [
        {
          from: "src/application/UseCase.ts",
          to: "src/domain/User.ts",
          kind: "import",
        },
      ],
      detectedLayers: ["application", "domain"],
    };

    const rules = makeRules({
      layerRules: [
        {
          layer: "application",
          forbiddenDependencies: ["infrastructure"],
          allowedDependencies: [],
        },
      ],
    });

    expect(engine.checkLayerRules(staticResult, rules)).toEqual([]);
  });
});

describe("RulesEngine.checkNamingRules", () => {
  const engine = new RulesEngine();

  it("flags a domain file that breaks the naming convention", () => {
    const staticResult: StaticAnalysisResult = {
      symbols: [
        {
          kind: "class",
          name: "Foo",
          filePath: "src/domain/random_name.ts",
          startLine: 1,
          endLine: 5,
        },
      ],
      dependencies: [],
      detectedLayers: ["domain"],
    };

    const rules = makeRules({
      namingRules: [
        {
          pattern: "src/domain/**",
          regex: "^[A-Z][a-zA-Z0-9]+(Entity|Service|Repository)\\.ts$",
          message: "Domain files must use PascalCase + suffix.",
        },
      ],
    });

    const violations = engine.checkNamingRules(staticResult, rules);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.severity).toBe("warning");
  });

  it("does not flag a file matching the naming convention", () => {
    const staticResult: StaticAnalysisResult = {
      symbols: [
        {
          kind: "class",
          name: "UserEntity",
          filePath: "src/domain/UserEntity.ts",
          startLine: 1,
          endLine: 5,
        },
      ],
      dependencies: [],
      detectedLayers: ["domain"],
    };

    const rules = makeRules({
      namingRules: [
        {
          pattern: "src/domain/**",
          regex: "^[A-Z][a-zA-Z0-9]+(Entity|Service|Repository)\\.ts$",
          message: "Domain files must use PascalCase + suffix.",
        },
      ],
    });

    expect(engine.checkNamingRules(staticResult, rules)).toEqual([]);
  });
});

describe("RulesEngine.loadRules", () => {
  const engine = new RulesEngine();

  it("returns safe defaults when the rules file does not exist", () => {
    const rules = engine.loadRules("/this/path/should/not/exist/.arch-rules.json");
    expect(rules.layerRules).toEqual([]);
    expect(rules.forbiddenPatterns).toEqual([]);
    expect(rules.namingRules).toEqual([]);
    expect(rules.fileBudgets).toEqual([]);
  });
});

describe("RulesEngine.applyRules", () => {
  const engine = new RulesEngine();

  it("aggregates violations from all categories", () => {
    const diff = ["+++ b/src/foo.ts", "+console.log('x');"].join("\n");
    const staticResult: StaticAnalysisResult = {
      symbols: [],
      dependencies: [],
      detectedLayers: [],
    };

    const rules = makeRules({
      forbiddenPatterns: [
        { regex: "console\\.log", message: "no log", severity: "warning" },
      ],
    });

    const all = engine.applyRules(diff, staticResult, rules, process.cwd());
    expect(all.length).toBeGreaterThanOrEqual(1);
    expect(all.some((v) => v.message === "no log")).toBe(true);
  });
});
