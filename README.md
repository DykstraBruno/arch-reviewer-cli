# arch-reviewer-cli

[![npm version](https://img.shields.io/npm/v/arch-reviewer-cli.svg)](https://www.npmjs.com/package/arch-reviewer-cli)
[![CI](https://github.com/DykstraBruno/vibecodingfriendly/actions/workflows/ci.yml/badge.svg)](https://github.com/DykstraBruno/vibecodingfriendly/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org)
[![npm downloads](https://img.shields.io/npm/dm/arch-reviewer-cli.svg)](https://www.npmjs.com/package/arch-reviewer-cli)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-blue.svg)](./CONTRIBUTING.md)

> Automated architectural code review for AI agents — Claude Code, Codex, Copilot and Cursor.

Every time an AI generates or modifies code, `arch-reviewer` intercepts the diff, analyses the repository context, validates the output against your team's architectural rules and delivers precise feedback — **without wasting tokens**.

---

## The Problem

AI agents like Claude Code, GitHub Copilot, Cursor and Codex generate code fast, but they have no visibility into your project's architecture. The result is silent layer violations, inverted dependencies and files that break naming conventions — discovered late, when the cost of correction is high.

## The Solution

`arch-reviewer` acts as an **architectural guardian** between code generation and commit. It runs a two-layer pipeline:

1. **Local analysis (zero tokens)** — deterministic rules applied offline: forbidden patterns, layer violations, file-size budgets and naming conventions.
2. **AI review (controlled tokens)** — the already-optimised diff is sent to the Gemini CLI, which returns an `impactScore`, a summary and refactor suggestions focused exclusively on architecture.

The result: fast, objective, token-efficient feedback before every commit.

---

## Features

- **TokenOptimizer** — strips noise from the diff (comments, blank lines, unchanged imports, metadata) before sending to the LLM, significantly reducing token consumption
- **AST analysis** — extracts symbols (classes, functions, interfaces, types) and dependency edges via [tree-sitter](https://tree-sitter.github.io/), with automatic regex fallback
- **Local RulesEngine** — four rule categories applied with zero LLM tokens:
  - `forbiddenPatterns` — regex on lines added to the diff
  - `layerRules` — import direction between architectural layers
  - `fileBudgets` — line count limit per glob pattern
  - `namingRules` — filename convention per path pattern
- **Gemini CLI integration** — structured prompt sent via stdin (no shell injection), validated JSON response
- **Interactive onboarding** — `arch-review init` sets up the project in seconds

---

## Installation

```bash
npm install -g arch-reviewer-cli
```

**Requirements:** Node.js >= 20

To use AI-powered review, also install the [Gemini CLI](https://github.com/google-gemini/gemini-cli):

```bash
npm install -g @google/generative-ai-cli
```

---

## Quick Start

### 1. Initialise the project

```bash
cd my-project
arch-review init
```

This creates:
- `.arch-rules.json` — Clean Architecture rules ready to customise
- `.git/hooks/pre-commit` — hook that runs the review on every commit
- `CLAUDE_GUIDE.md` — integration guide for Claude Code

### 2. Review a diff

```bash
# Export staged changes
git diff --cached > /tmp/changes.diff

# Offline review (fast, zero LLM tokens)
arch-review review /tmp/changes.diff --offline

# Full review with Gemini
arch-review review /tmp/changes.diff --repo .
```

### 3. Integration with Claude Code / Copilot / Cursor / Codex

Add this workflow to your agent's system instruction:

```
After generating or modifying TypeScript/JavaScript files:
1. git add -A
2. git diff --cached > /tmp/arch-review.diff
3. arch-review review /tmp/arch-review.diff --offline --repo .
4. If exit code is 1 -> fix the violations and repeat
5. Only commit when exit code is 0
```

---

## Rules Configuration (`.arch-rules.json`)

```json
{
  "version": "1.0.0",
  "layerRules": [
    {
      "layer": "domain",
      "forbiddenDependencies": ["infrastructure", "presentation"],
      "allowedDependencies": []
    }
  ],
  "namingRules": [
    {
      "pattern": "src/domain/**",
      "regex": "^[A-Z][a-zA-Z0-9]+(Entity|Service|Repository)\\.ts$",
      "message": "Domain files must follow the naming convention."
    }
  ],
  "fileBudgets": [
    {
      "pattern": "src/**/*.ts",
      "maxLines": 350
    }
  ],
  "forbiddenPatterns": [
    {
      "regex": "console\\.log\\(",
      "message": "Use a structured logger instead of console.log.",
      "severity": "warning"
    }
  ]
}
```

---

## CLI Options

### `arch-review review <diff_file>`

| Option | Description | Default |
|---|---|---|
| `--offline` | Skip Gemini call — local analysis only | `false` |
| `--json` | Raw JSON output (`CLIOutput`) instead of visual report | `false` |
| `--rules <path>` | Path to an alternative `.arch-rules.json` | `.arch-rules.json` |
| `--repo <path>` | Repository root for path resolution | `cwd` |
| `--gemini-cmd <cmd>` | Gemini CLI executable | `gemini` |

### `arch-review init`

| Option | Description |
|---|---|
| `--force` | Overwrite existing files without prompting |
| `--cwd <path>` | Project root directory |

---

## Exit Codes

| Code | Meaning |
|---|---|
| `0` | All checks passed (warnings are non-blocking) |
| `1` | One or more `error` or `critical` violations found |

---

## Project Architecture

```
src/
+-- cli.ts                  # Commander entrypoint -- orchestrates the pipeline
+-- schemas/
|   +-- index.ts            # Zod schemas (single source of truth)
+-- types/
|   +-- index.ts            # TypeScript interfaces inferred from schemas
+-- core/
|   +-- optimizer.ts        # TokenOptimizer -- reduces diff tokens
|   +-- analyzer.ts         # CodeAnalyzer -- AST analysis with tree-sitter
|   +-- rules-engine.ts     # RulesEngine -- local validation without LLM
+-- integrations/
|   +-- gemini.ts           # GeminiProvider -- subprocess bridge
+-- init/
    +-- index.ts            # Interactive onboarding
```

### Review pipeline

```
raw diff
    |
    v
TokenOptimizer.slimmer()        <- strips noise, computes savings %
    |
    v
CodeAnalyzer.analyzeFiles()     <- extracts symbols and dependencies (AST)
    |
    v
RulesEngine.applyRules()        <- 4 rule categories -- ZERO LLM tokens
    |
    v
GeminiProvider.analyzeImpact()  <- AI review with optimised diff (--offline skips)
    |
    v
ReviewResult -> terminal report or JSON
    |
    v
exit 0 (passed) | exit 1 (error/critical violations)
```

---

## Development

```bash
# Install dependencies
npm install

# Watch mode (tsx)
npm run dev

# Type check
npm run lint

# Production bundle (~33 kb)
npm run bundle
```

---

## License

MIT

---
---

# arch-reviewer-cli

> Code review arquitetural automático para agentes de IA — Claude Code, Codex, Copilot e Cursor.

Toda vez que uma IA gera ou modifica código, o `arch-reviewer` intercepta o diff, analisa o contexto do repositório, verifica o resultado contra as regras arquiteturais definidas pelo time e entrega um feedback preciso — **sem desperdiçar tokens**.

---

## O Problema

Agentes de IA como Claude Code, GitHub Copilot, Cursor e Codex geram código rapidamente, mas não têm visibilidade da arquitetura do seu projeto. O resultado são violações silenciosas de camada, dependências invertidas e arquivos fora das convenções — descobertos tarde, quando o custo de correção é alto.

## A Solução

O `arch-reviewer` atua como um **guardião arquitetural** entre a geração de código e o commit. Ele executa uma pipeline de duas camadas:

1. **Análise local (zero tokens)** — regras determinísticas aplicadas offline: padrões proibidos, violações de camada, orçamentos de tamanho de arquivo e convenções de nomenclatura.
2. **Revisão IA (tokens controlados)** — o diff já otimizado é enviado ao Gemini CLI, que entrega um `impactScore`, resumo e sugestões de refatoração focados exclusivamente em arquitetura.

O resultado: feedback rápido, objetivo e econômico antes de cada commit.

---

## Funcionalidades

- **TokenOptimizer** — remove ruído do diff (comentários, linhas em branco, imports inalterados, metadados) antes de enviar ao LLM, reduzindo o consumo de tokens significativamente
- **Análise AST** — extrai símbolos (classes, funções, interfaces, tipos) e arestas de dependência via [tree-sitter](https://tree-sitter.github.io/), com fallback automático para regex
- **RulesEngine local** — quatro categorias de regras aplicadas sem nenhum token LLM:
  - `forbiddenPatterns` — regex nas linhas adicionadas ao diff
  - `layerRules` — direção de importação entre camadas arquiteturais
  - `fileBudgets` — limite de linhas por glob pattern
  - `namingRules` — convenção de nomes de arquivo por padrão
- **Integração Gemini CLI** — prompt estruturado enviado via stdin (sem injeção de shell), resposta JSON validada
- **Onboarding interativo** — `arch-review init` configura o projeto em segundos

---

## Instalação

```bash
npm install -g arch-reviewer-cli
```

**Requisitos:** Node.js >= 20

Para usar a revisão com IA, instale também o [Gemini CLI](https://github.com/google-gemini/gemini-cli):

```bash
npm install -g @google/generative-ai-cli
```

---

## Início Rápido

### 1. Inicializar o projeto

```bash
cd meu-projeto
arch-review init
```

Isso cria:
- `.arch-rules.json` — regras de Clean Architecture prontas para customizar
- `.git/hooks/pre-commit` — hook que executa a revisão a cada commit
- `CLAUDE_GUIDE.md` — guia de integração para o Claude Code

### 2. Revisar um diff

```bash
# Exportar as mudanças staged
git diff --cached > /tmp/changes.diff

# Revisão offline (rápida, zero tokens LLM)
arch-review review /tmp/changes.diff --offline

# Revisão completa com Gemini
arch-review review /tmp/changes.diff --repo .
```

### 3. Integração com Claude Code / Copilot / Cursor / Codex

Adicione este workflow à instrução de sistema do agente:

```
Após gerar ou modificar arquivos TypeScript/JavaScript:
1. git add -A
2. git diff --cached > /tmp/arch-review.diff
3. arch-review review /tmp/arch-review.diff --offline --repo .
4. Se exit code 1 -> corrija as violações e repita
5. Só faça commit quando exit code for 0
```

---

## Configuração das Regras (`.arch-rules.json`)

```json
{
  "version": "1.0.0",
  "layerRules": [
    {
      "layer": "domain",
      "forbiddenDependencies": ["infrastructure", "presentation"],
      "allowedDependencies": []
    }
  ],
  "namingRules": [
    {
      "pattern": "src/domain/**",
      "regex": "^[A-Z][a-zA-Z0-9]+(Entity|Service|Repository)\\.ts$",
      "message": "Arquivos de domain devem seguir a convenção de nomenclatura."
    }
  ],
  "fileBudgets": [
    {
      "pattern": "src/**/*.ts",
      "maxLines": 350
    }
  ],
  "forbiddenPatterns": [
    {
      "regex": "console\\.log\\(",
      "message": "Use um logger estruturado em vez de console.log.",
      "severity": "warning"
    }
  ]
}
```

---

## Opções da CLI

### `arch-review review <diff_file>`

| Opção | Descrição | Padrão |
|---|---|---|
| `--offline` | Pula a chamada ao Gemini — só análise local | `false` |
| `--json` | Saída JSON bruto (`CLIOutput`) em vez do relatório visual | `false` |
| `--rules <path>` | Caminho para um `.arch-rules.json` alternativo | `.arch-rules.json` |
| `--repo <path>` | Raiz do repositório para resolver caminhos | `cwd` |
| `--gemini-cmd <cmd>` | Executável do Gemini CLI | `gemini` |

### `arch-review init`

| Opção | Descrição |
|---|---|
| `--force` | Sobrescreve arquivos existentes sem confirmar |
| `--cwd <path>` | Diretório raiz do projeto |

---

## Exit Codes

| Código | Significado |
|---|---|
| `0` | Todas as verificações passaram (warnings não bloqueiam) |
| `1` | Uma ou mais violações `error` ou `critical` encontradas |

---

## Arquitetura do Projeto

```
src/
+-- cli.ts                  # Entrypoint Commander — orquestra a pipeline
+-- schemas/
|   +-- index.ts            # Schemas Zod (fonte única de verdade)
+-- types/
|   +-- index.ts            # Interfaces TypeScript inferidas dos schemas
+-- core/
|   +-- optimizer.ts        # TokenOptimizer — reduz tokens do diff
|   +-- analyzer.ts         # CodeAnalyzer — análise AST com tree-sitter
|   +-- rules-engine.ts     # RulesEngine — validação local sem LLM
+-- integrations/
|   +-- gemini.ts           # GeminiProvider — subprocess bridge
+-- init/
    +-- index.ts            # Onboarding interativo
```

### Pipeline de revisão

```
diff bruto
    |
    v
TokenOptimizer.slimmer()        <- remove ruído, calcula savings %
    |
    v
CodeAnalyzer.analyzeFiles()     <- extrai símbolos e dependências (AST)
    |
    v
RulesEngine.applyRules()        <- 4 categorias de regras — ZERO tokens LLM
    |
    v
GeminiProvider.analyzeImpact()  <- revisão IA com diff otimizado (--offline pula)
    |
    v
ReviewResult -> relatório no terminal ou JSON
    |
    v
exit 0 (passou) | exit 1 (violações error/critical)
```

---

## Desenvolvimento

```bash
# Instalar dependências
npm install

# Modo watch (tsx)
npm run dev

# Verificação de tipos
npm run lint

# Bundle de produção (~33 kb)
npm run bundle
```

---

## Licença

MIT
