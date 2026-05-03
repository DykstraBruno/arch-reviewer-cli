# Contributing to arch-reviewer-cli

First off — thank you for considering a contribution. This project is an architectural guardian for AI-generated code, and feedback from real-world usage is what keeps it sharp.

> 🇧🇷 Versão em português no final deste documento.

---

## Table of Contents

- [Code of Conduct](#code-of-conduct)
- [Ways to Contribute](#ways-to-contribute)
- [Development Setup](#development-setup)
- [Project Structure](#project-structure)
- [Running the CLI Locally](#running-the-cli-locally)
- [Tests](#tests)
- [Coding Standards](#coding-standards)
- [Commit Convention](#commit-convention)
- [Pull Request Process](#pull-request-process)
- [Adding a New Rule Category](#adding-a-new-rule-category)
- [Reporting Bugs / Requesting Features](#reporting-bugs--requesting-features)

---

## Code of Conduct

This project adheres to the [Contributor Covenant](./CODE_OF_CONDUCT.md). By participating you agree to uphold it. Report unacceptable behaviour to **brunodykstra@gmail.com**.

## Ways to Contribute

- 🐛 **Bug reports** — open an issue with reproduction steps
- 💡 **Feature ideas** — open an issue tagged `enhancement` before coding
- 📚 **Docs** — README, examples, JSDoc improvements are always welcome
- 🧪 **Tests** — extra coverage on `RulesEngine` and `TokenOptimizer` is high-value
- 🔌 **New providers** — Claude, OpenAI, Ollama integrations alongside Gemini
- 📐 **New rule categories** — see [Adding a New Rule Category](#adding-a-new-rule-category)

## Development Setup

**Requirements:**

- Node.js >= 20
- npm >= 10
- Git
- (Optional, for AI review) Gemini CLI: `npm i -g @google/generative-ai-cli`

```bash
git clone https://github.com/DykstraBruno/vibecodingfriendly.git
cd vibecodingfriendly
npm install
npm run lint     # type-check
npm test         # run unit tests
npm run bundle   # produce dist/cli.js
```

## Project Structure

```
src/
├── cli.ts                  # Commander entrypoint — orchestrates the pipeline
├── schemas/index.ts        # Zod schemas (single source of truth)
├── types/index.ts          # TypeScript types inferred from schemas
├── core/
│   ├── optimizer.ts        # TokenOptimizer — strips diff noise
│   ├── analyzer.ts         # CodeAnalyzer — tree-sitter AST analysis
│   └── rules-engine.ts     # RulesEngine — local validation
├── integrations/
│   └── gemini.ts           # GeminiProvider — subprocess bridge
└── init/index.ts           # Interactive `arch-review init` command

tests/                      # Vitest unit tests (mirror src/ layout)
```

## Running the CLI Locally

```bash
# Watch mode (tsx, recompiles on save)
npm run dev -- review path/to.diff --offline

# Or run from the production bundle
npm run bundle
node dist/cli.js review path/to.diff --offline
```

## Tests

We use [Vitest](https://vitest.dev/). Tests live in `tests/` and mirror `src/`.

```bash
npm test              # run once
npm run test:watch    # watch mode
npm run test:coverage # coverage report
```

**Every PR that changes behaviour must include a test.** When fixing a bug, the test must fail before the fix and pass after — TDD-style.

## Coding Standards

- **TypeScript strict mode is non-negotiable.** `tsconfig.json` enforces `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`. Don't disable them.
- **Schemas drive types.** Do not write a TypeScript interface for something that already has a Zod schema — `z.infer` it instead.
- **No `any`.** Use `unknown` and narrow.
- **No `console.log` in production paths.** Use `process.stderr.write` for diagnostics; reserve `process.stdout` for user-facing output.
- **No shell injection.** When spawning subprocesses, never use `shell: true`. Pass arguments via `argv` or stdin.
- **Files stay under 350 lines.** This is the project's own `fileBudgets` rule — we eat our dog food.

## Commit Convention

This repo uses [Conventional Commits](https://www.conventionalcommits.org/). Examples from the existing history:

```
feat(cli): main entrypoint — orchestrate the full review pipeline
feat(integrations): GeminiProvider — subprocess bridge to Gemini CLI
feat(core): RulesEngine — local architectural gate (zero LLM tokens)
docs: add bilingual README (EN + PT-BR)
fix(rules-engine): handle invalid regex without crashing
test(optimizer): cover block-comment stripping edge case
```

**Allowed types:** `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `perf`, `ci`, `build`.

## Pull Request Process

1. **Fork** the repo and create a feature branch off `main`:
   ```bash
   git checkout -b feat/my-feature
   ```
2. **Write a test that fails first**, then make it pass.
3. **Run the full check locally** before pushing:
   ```bash
   npm run lint && npm test && npm run bundle
   ```
4. **Open a PR** against `main`. Fill the PR template. Link related issues.
5. **CI must be green.** A maintainer will review within a few days.
6. Squash-merge is preferred. Your commit message will be edited to follow Conventional Commits.

## Adding a New Rule Category

If you want to add a fifth rule category (e.g. `circularDependencyRules`):

1. Add the schema in [src/schemas/index.ts](src/schemas/index.ts) under `architectureRulesSchema`.
2. Add a `checkXxx` method on `RulesEngine` in [src/core/rules-engine.ts](src/core/rules-engine.ts).
3. Wire it into `applyRules()`.
4. Add a `tests/rules-engine.<category>.test.ts` with at least 3 cases (passing, failing, edge).
5. Update the README's "Rules Configuration" section with an example.

## Reporting Bugs / Requesting Features

Use the issue templates on GitHub. For bugs we need:

- arch-reviewer version (`arch-review --version`)
- Node version (`node --version`)
- OS
- Minimal reproducible diff + `.arch-rules.json`
- Expected vs actual behaviour

For security vulnerabilities, **do not open a public issue** — see [SECURITY.md](./SECURITY.md).

---

## 🇧🇷 Português

### Como contribuir

Obrigado pelo interesse em contribuir. As regras acima também valem aqui — abaixo um resumo dos pontos críticos:

- **Setup:** Node.js ≥ 20, `npm install`, `npm run lint`, `npm test`.
- **Padrão de commit:** Conventional Commits (`feat:`, `fix:`, `docs:`…).
- **Testes obrigatórios** em todo PR que mude comportamento — escreva o teste falhando primeiro.
- **TypeScript estrito** — `any` é proibido, schemas Zod ditam os tipos.
- **Sem `shell: true`** ao usar `spawn`. Sem `console.log` em código de produção.
- **Arquivos ≤ 350 linhas** (a própria ferramenta enforça isso).
- Issues e dúvidas em **inglês ou português** — ambos são bem-vindos.

Antes de começar uma feature grande, abra uma issue para alinhar a abordagem.
