# Security Policy

## Supported Versions

`arch-reviewer-cli` is in early development. Only the latest published version on npm receives security fixes.

| Version | Supported          |
| ------- | ------------------ |
| 0.1.x   | :white_check_mark: |
| < 0.1   | :x:                |

## Reporting a Vulnerability

**Please do not open a public GitHub issue for security problems.**

If you believe you have found a security vulnerability, report it privately:

- **Email:** brunodykstra@gmail.com
- **Subject line:** `[SECURITY] arch-reviewer-cli — <short description>`

Please include:

1. A description of the issue and its potential impact
2. Steps to reproduce (a minimal diff or `.arch-rules.json` is ideal)
3. The version of `arch-reviewer-cli` and Node.js you tested with
4. Your name / handle if you would like to be credited in the changelog

You can expect:

- An acknowledgement within **72 hours**
- An initial assessment within **7 days**
- A coordinated disclosure timeline once severity is confirmed

## Scope

The following are in scope for security reports:

- **Command injection** in subprocess invocations (e.g. the Gemini CLI bridge)
- **Path traversal** when resolving diff files, repo roots, or rules paths
- **Prompt injection** vectors that could exfiltrate repository content via the LLM
- **Denial of service** through crafted diffs, rules files, or regex patterns (ReDoS)
- **Arbitrary code execution** via malicious `.arch-rules.json` or hooks

The following are **out of scope**:

- Vulnerabilities in transitive npm dependencies — please report those upstream
- Issues that require an attacker to already control the developer's machine
- Findings that depend on a forked/modified Gemini CLI binary
- Social-engineering attacks against maintainers

## Hardening Notes

The codebase already follows several defensive practices:

- Subprocesses are spawned **without `shell: true`** — see [src/integrations/gemini.ts](src/integrations/gemini.ts)
- Prompts are written to **stdin**, never passed as command-line arguments
- All external configuration (`.arch-rules.json`) is validated through **Zod** before use
- Subprocess execution has a **hard timeout** with `SIGTERM` cleanup

If you find a way to bypass any of these, that is a valid report.
