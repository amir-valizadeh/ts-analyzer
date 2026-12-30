# ts-analyzer

Static analysis CLI and CI quality gate for TypeScript and JavaScript projects.

[![npm](https://img.shields.io/npm/v/ts-analyzer)](https://www.npmjs.com/package/ts-analyzer)
[![CI](https://github.com/amir-valizadeh/ts-analyzer/actions/workflows/ci.yml/badge.svg)](https://github.com/amir-valizadeh/ts-analyzer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/npm/l/ts-analyzer)](https://github.com/amir-valizadeh/ts-analyzer/blob/main/LICENSE)

[Documentation](https://amir-valizadeh.github.io/ts-analyzer/) · [llms.txt](https://amir-valizadeh.github.io/ts-analyzer/llms.txt) · [llms-full.txt](https://amir-valizadeh.github.io/ts-analyzer/llms-full.txt)

## Quick start

```bash
npx ts-analyzer .
npx ts-analyzer . --check                # fail CI on quality gate violations
npx ts-analyzer . --hotspots             # list complex functions, low-safety files, clones
npx ts-analyzer . -f html --save-history # write ts-analyzer-report.html with trend charts
```

Example terminal output:

```text
TypeScript Safety:
┌─────────────────────┬────────────────────────┐
│ metric              │ value                  │
├─────────────────────┼────────────────────────┤
│ TypeScript Files    │ 26 (81.3% of codebase) │
│ Type Coverage       │ 85.9% (Good)           │
│ Any Type Usage      │ 0                      │
│ Type Assertions     │ 13                     │
│ Non-Null Assertions │ 0                      │
│ Type Safety Score   │ 78/100 (Moderate ⚠)    │
│ Type Safety Rating  │ Medium                 │
└─────────────────────┴────────────────────────┘

Dependency Analysis & Module Graph:
┌───────────────────────┬─────────────────────┐
│ metric                │ value               │
├───────────────────────┼─────────────────────┤
│ Analyzed Modules      │ 27                  │
│ Circular Dependencies │ Passed ✓ (0 cycles) │
│ Unused / Dead Exports │ Clean ✓ (0 unused)  │
└───────────────────────┴─────────────────────┘
```

## What it checks

- **Type coverage & safety score** — inspects TypeScript Compiler AST nodes to measure type coverage and compute a 0–100 safety score, factoring in `tsconfig.json` strictness and penalizing `any`, `as` assertions, and non-null assertions (`!`).
- **Cyclomatic complexity & hotspots** — scores functions, methods, and closures by branch count and nesting depth; `--hotspots` (or `--top <n>`) prints exact `file:line` locations.
- **Circular dependencies** — runs Johnson's cycle-finding algorithm with upfront SCC decomposition, resolves `tsconfig.json` `baseUrl` and `paths` aliases, and separates runtime cycles from `import type` cycles (`--ignore-type-cycles`).
- **Unused exports** — finds unreferenced exports across the module graph while respecting `package.json` entry points (`main`, `module`, `bin`, `exports`) and custom `--entry` globs.
- **Duplicate clones & code smells** — flags structural code clones, deep nesting (>3 levels), functions with >4 parameters, magic numbers, and large files (>500 lines).
- **Quality gates, reports & LLM context** — enforces thresholds in CI (`--check`), diffs against baseline JSON snapshots (`--compare`), writes standalone HTML reports with an interactive SVG dependency graph and `--save-history` trend charts, and outputs compact LLM outlines (`-f context`) or editor rules (`--init-rules`).

## GitHub Action

```yaml
permissions:
  contents: read
  pull-requests: write

jobs:
  analyze:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: amir-valizadeh/ts-analyzer@v2
        with:
          check: true
          comment-on-pr: true
```

Publishes a `$GITHUB_STEP_SUMMARY` scorecard and maintains a sticky PR comment (skips commenting gracefully on fork PRs without write permission).

- **Inputs:** `path` (`.`), `check` (`false`), `min-safety`, `min-coverage`, `max-complexity`, `fail-on-circular`, `fail-on-dead-code`, `max-clones`, `exclude`, `entry`, `ignore-type-cycles`, `compare`, `comment-on-pr` (`true`), `fail-on-error` (`true`), `version` (`latest`), `node-version` (`20`), `github-token`.
- **Outputs:** `passed`, `type-safety-score`, `type-coverage`, `avg-complexity`, `circular-dependencies`, `unused-exports`, `report-path`.

## CLI options

Usage: `ts-analyzer [dir] [options]` (`dir` defaults to `.`).

| Flag | Description |
| :--- | :--- |
| `-f, --format <type>` | Output format: `text` (default), `json`, `html`, or `context` |
| `-e, --exclude <patterns>` | Extra comma-separated directory names to ignore (`node_modules`, `dist`, `build`, `.next`, `out`, `coverage`, `.git` ignored by default) |
| `-i, --include <extensions>` | Extra comma-separated file extensions to analyze |
| `--entry <patterns>` | Comma-separated entry point paths/globs excluded from unused-export checks |
| `--ignore-type-cycles` | Ignore type-only (`import type` / `export type`) circular dependencies |
| `--hotspots` | Print per-function and per-file hotspot tables |
| `--top <number>` | Max rows per hotspot table (default `10`; implies `--hotspots`) |
| `--check` | Run default quality gate (`min-safety` 70, `min-coverage` 75, `max-complexity` 10, `fail-on-circular`) |
| `--min-safety <number>` | Minimum Type Safety Score (`0`–`100`) |
| `--min-coverage <number>` | Minimum Type Coverage percentage (`0`–`100`) |
| `--max-complexity <number>` | Maximum average cyclomatic complexity |
| `--fail-on-circular` | Exit `1` if circular dependencies exist |
| `--fail-on-dead-code` | Exit `1` if unused exports exist |
| `--max-clones <number>` | Maximum duplicate code clones allowed |
| `--compare <path>` | Diff metrics and regressions against a baseline `-f json` file |
| `--save-history` | Append snapshot to `.ts-analyzer/history.json` for HTML trend charts |
| `--github-summary` | Write scorecard to `$GITHUB_STEP_SUMMARY` and emit workflow annotations |
| `--init-rules [type]` | Generate `.cursorrules` / `.claudeprompt` (`cursorrules`, `claudeprompt`, or `both`) |
| `--no-safety` | Skip TypeScript type safety analysis |
| `--no-complexity` | Skip complexity and code smell analysis |
| `--no-dependencies` | Skip circular dependency and unused export analysis |
| `--no-color` | Disable colored terminal output |

## Configuration

Place an optional `ts-analyzer.config.json` in the analyzed directory (CLI flags override file settings):

```json
{
  "format": "text",
  "color": true,
  "exclude": ["tests", "scripts"],
  "include": [".mts", ".cts"],
  "safety": true,
  "complexity": true,
  "dependencies": true,
  "entryPoints": ["src/index.ts", "src/pages/**"],
  "ignoreTypeCycles": true,
  "qualityGate": {
    "minTypeSafetyScore": 80,
    "minTypeCoverage": 85,
    "maxAvgComplexity": 8,
    "maxFunctionComplexity": 20,
    "failOnCircular": true,
    "failOnDeadCode": true,
    "maxDuplicateClones": 2,
    "maxDuplicateLines": 50,
    "maxGodFiles": 0,
    "maxCallbackHell": 0
  }
}
```

## Programmatic API

```ts
import { analyzeProject } from 'ts-analyzer';

const stats = await analyzeProject('./my-app', {
  ignoreTypeCycles: true,
  qualityGate: { minTypeSafetyScore: 80, failOnCircular: true },
});
```

Also exports `analyzeDependencies`, `evaluateQualityGate`, `compareWithBaseline`, `generateContextOutline`, and `generateRules`.

## Development

```bash
npm install
npm run build
npm test
```

## License

[MIT](https://github.com/amir-valizadeh/ts-analyzer/blob/main/LICENSE)
