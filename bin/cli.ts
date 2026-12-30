#!/usr/bin/env node
import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import fs from 'fs';
import path from 'path';
import {
    analyzeProject,
    generateContextOutline,
    generateRules,
    compareWithBaseline,
    loadHistory,
    saveHistorySnapshot
} from '../src/index.js';
import type {
    BaselineDiff,
    CodeComplexityMetrics,
    DependencyAnalysisResult,
    ProjectStats,
    QualityGateResult,
    QualityGateThresholds,
    RulesGeneratorOptions,
    TypeScriptSafetyMetrics
} from '../src/index.js';
import { formatTable } from '../src/table-formatter.js';
import { generateHtmlReport } from '../src/html-formatter.js';

type RuleFormat = NonNullable<RulesGeneratorOptions['outputFormat']>;

interface ConfigOptions {
    format?: string;
    color?: boolean;
    exclude?: string[];
    include?: string[];
    safety?: boolean;
    complexity?: boolean;
    dependencies?: boolean;
    entryPoints?: string[];
    ignoreTypeCycles?: boolean;
    qualityGate?: QualityGateThresholds;
}

interface ProgramOptions {
    exclude?: string;
    include?: string;
    color?: boolean;
    safety?: boolean;
    complexity?: boolean;
    dependencies?: boolean;
    format?: string;
    initRules?: boolean | string;
    check?: boolean;
    minSafety?: string;
    minCoverage?: string;
    maxComplexity?: string;
    failOnCircular?: boolean;
    failOnDeadCode?: boolean;
    maxClones?: string;
    compare?: string;
    githubSummary?: boolean;
    hotspots?: boolean;
    top?: string;
    entry?: string;
    ignoreTypeCycles?: boolean;
    saveHistory?: boolean;
}

interface StatsWithDiff extends ProjectStats {
    baselineDiff?: BaselineDiff;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readStringArray(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) return undefined;
    return value.filter((item): item is string => typeof item === 'string');
}

function loadConfig(dir: string): ConfigOptions {
    try {
        const configPath = path.resolve(dir, 'ts-analyzer.config.json');
        if (!fs.existsSync(configPath)) return {};
        const parsed: unknown = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        if (!isRecord(parsed)) return {};
        const config: ConfigOptions = {};
        if (typeof parsed.format === 'string') config.format = parsed.format;
        if (typeof parsed.color === 'boolean') config.color = parsed.color;
        if (typeof parsed.safety === 'boolean') config.safety = parsed.safety;
        if (typeof parsed.complexity === 'boolean') config.complexity = parsed.complexity;
        if (typeof parsed.dependencies === 'boolean') config.dependencies = parsed.dependencies;
        if (typeof parsed.ignoreTypeCycles === 'boolean') config.ignoreTypeCycles = parsed.ignoreTypeCycles;
        const exclude = readStringArray(parsed.exclude);
        if (exclude) config.exclude = exclude;
        const include = readStringArray(parsed.include);
        if (include) config.include = include;
        const entryPoints = readStringArray(parsed.entryPoints);
        if (entryPoints) config.entryPoints = entryPoints;
        if (isRecord(parsed.qualityGate)) {
            const qg: QualityGateThresholds = {};
            const g = parsed.qualityGate;
            if (typeof g.minTypeSafetyScore === 'number') qg.minTypeSafetyScore = g.minTypeSafetyScore;
            if (typeof g.minTypeCoverage === 'number') qg.minTypeCoverage = g.minTypeCoverage;
            if (typeof g.maxAvgComplexity === 'number') qg.maxAvgComplexity = g.maxAvgComplexity;
            if (typeof g.maxFunctionComplexity === 'number') qg.maxFunctionComplexity = g.maxFunctionComplexity;
            if (typeof g.failOnCircular === 'boolean') qg.failOnCircular = g.failOnCircular;
            if (typeof g.failOnDeadCode === 'boolean') qg.failOnDeadCode = g.failOnDeadCode;
            if (typeof g.maxDuplicateLines === 'number') qg.maxDuplicateLines = g.maxDuplicateLines;
            if (typeof g.maxDuplicateClones === 'number') qg.maxDuplicateClones = g.maxDuplicateClones;
            if (typeof g.maxGodFiles === 'number') qg.maxGodFiles = g.maxGodFiles;
            if (typeof g.maxCallbackHell === 'number') qg.maxCallbackHell = g.maxCallbackHell;
            config.qualityGate = qg;
        }
        return config;
    } catch {
        console.warn(chalk.yellow('Warning: Could not parse ts-analyzer.config.json'));
        return {};
    }
}

function buildQualityGateThresholds(options: ProgramOptions, config: ConfigOptions): QualityGateThresholds | undefined {
    const requested = Boolean(
        options.check ||
        options.minSafety !== undefined ||
        options.minCoverage !== undefined ||
        options.maxComplexity !== undefined ||
        options.failOnCircular !== undefined ||
        options.failOnDeadCode !== undefined ||
        options.maxClones !== undefined ||
        options.githubSummary ||
        config.qualityGate
    );
    if (!requested) return undefined;

    const thresholds: QualityGateThresholds = {};
    if (options.check) {
        thresholds.minTypeSafetyScore = 70;
        thresholds.minTypeCoverage = 75;
        thresholds.maxAvgComplexity = 10;
        thresholds.failOnCircular = true;
    }
    if (config.qualityGate && typeof config.qualityGate === 'object') {
        Object.assign(thresholds, config.qualityGate);
    }
    if (options.minSafety !== undefined) thresholds.minTypeSafetyScore = parseFloat(options.minSafety);
    if (options.minCoverage !== undefined) thresholds.minTypeCoverage = parseFloat(options.minCoverage);
    if (options.maxComplexity !== undefined) thresholds.maxAvgComplexity = parseFloat(options.maxComplexity);
    if (options.failOnCircular) thresholds.failOnCircular = true;
    if (options.failOnDeadCode) thresholds.failOnDeadCode = true;
    if (options.maxClones !== undefined) thresholds.maxDuplicateClones = parseInt(options.maxClones, 10);
    return thresholds;
}

function isValidRuleFormat(value: string): value is RuleFormat {
    return value === 'cursorrules' || value === 'claudeprompt' || value === 'both';
}

function collectExtensions(options: ProgramOptions, config: ConfigOptions): string[] {
    const normalize = (ext: string): string => (ext.startsWith('.') ? ext : `.${ext}`);
    const list: string[] = [];
    if (config.include) list.push(...config.include.map(normalize));
    if (options.include) list.push(...options.include.split(',').map(normalize));
    return list;
}

function collectEntryPoints(options: ProgramOptions, config: ConfigOptions): string[] {
    const list: string[] = [];
    if (Array.isArray(config.entryPoints)) {
        list.push(...config.entryPoints.filter((p): p is string => typeof p === 'string').map(p => p.trim()).filter(Boolean));
    }
    if (options.entry) {
        list.push(...options.entry.split(',').map(p => p.trim()).filter(Boolean));
    }
    return list;
}

function heading(text: string, useColors: boolean, colorFn: (s: string) => string): string {
    return '\n' + (useColors ? colorFn(text) : text);
}

function printSafetySection(safety: TypeScriptSafetyMetrics, formatNumber: (n: number) => string, useColors: boolean): void {
    console.log(heading('TypeScript Safety:', useColors, chalk.bold.green));

    const safetyIndicator = safety.avgTypeSafetyScore >= 80
        ? (useColors ? chalk.green('Good ✓') : 'Good ✓')
        : safety.avgTypeSafetyScore >= 50
            ? (useColors ? chalk.yellow('Moderate ⚠') : 'Moderate ⚠')
            : (useColors ? chalk.red('Poor ✗') : 'Poor ✗');

    const safetyRating = safety.overallComplexity === 'Low'
        ? (useColors ? chalk.green('Low') : 'Low')
        : safety.overallComplexity === 'Medium'
            ? (useColors ? chalk.yellow('Medium') : 'Medium')
            : (useColors ? chalk.red('High') : 'High');

    const coverage = parseFloat(safety.avgTypeCoverage);
    const coverageEval = coverage >= 95
        ? (useColors ? chalk.green('(Excellent)') : '(Excellent)')
        : coverage >= 85
            ? (useColors ? chalk.green('(Good)') : '(Good)')
            : coverage >= 70
                ? (useColors ? chalk.yellow('(Moderate)') : '(Moderate)')
                : (useColors ? chalk.red('(Needs Improvement)') : '(Needs Improvement)');

    formatTable([
        { metric: 'TypeScript Files', value: `${formatNumber(safety.tsFileCount)} (${safety.tsPercentage}% of codebase)` },
        { metric: 'Type Coverage', value: `${safety.avgTypeCoverage}% ${coverageEval}` },
        { metric: 'Any Type Usage', value: formatNumber(safety.totalAnyCount) },
        { metric: 'Type Assertions', value: formatNumber(safety.totalAssertions) },
        { metric: 'Non-Null Assertions', value: formatNumber(safety.totalNonNullAssertions) },
        { metric: 'Type Safety Score', value: `${safety.avgTypeSafetyScore}/100 (${safetyIndicator})` },
        { metric: 'Type Safety Rating', value: safetyRating }
    ]);
}

function printComplexitySection(complexity: CodeComplexityMetrics, formatNumber: (n: number) => string, useColors: boolean): void {
    console.log(heading('Code Complexity:', useColors, chalk.bold.green));

    const indicator = complexity.overallComplexity === 'Low'
        ? (useColors ? chalk.green('Simple ✓') : 'Simple ✓')
        : complexity.overallComplexity === 'Medium'
            ? (useColors ? chalk.yellow('Moderate ⚠') : 'Moderate ⚠')
            : (useColors ? chalk.red('Complex ✗') : 'Complex ✗');

    formatTable([
        { metric: 'Analyzed Files', value: formatNumber(complexity.analyzedFiles) },
        { metric: 'Total Functions', value: formatNumber(complexity.totalFunctions) },
        { metric: 'Avg Cyclomatic Complexity', value: complexity.avgComplexity },
        { metric: 'Max Cyclomatic Complexity', value: formatNumber(complexity.maxComplexity) },
        { metric: 'Avg Nesting Depth', value: complexity.avgNestingDepth },
        { metric: 'Max Nesting Depth', value: formatNumber(complexity.maxNestingDepth) },
        { metric: 'Avg Function Size', value: `${complexity.avgFunctionSize} lines` },
        { metric: 'Complex Files', value: formatNumber(complexity.complexFiles) },
        { metric: 'Overall Complexity', value: indicator }
    ]);

    console.log(heading('Anti-Patterns & Code Smells:', useColors, chalk.bold.magenta));
    const { callbackHell, godFiles, excessiveParameters, magicNumbers } = complexity.codeSmells;
    const hasSmells = callbackHell > 0 || godFiles > 0 || excessiveParameters > 0 || magicNumbers > 0 ||
        complexity.duplicateCode.totalDuplicateLines > 0;

    if (!hasSmells) {
        console.log(useColors ? chalk.green('✓ No major code smells detected.') : '✓ No major code smells detected.');
        return;
    }

    formatTable([
        { metric: 'Callback Hell (Depth > 3)', value: formatNumber(callbackHell) },
        { metric: 'God Files (> 500 lines)', value: formatNumber(godFiles) },
        { metric: 'Excessive Params (> 4)', value: formatNumber(excessiveParameters) },
        { metric: 'Magic Numbers', value: formatNumber(magicNumbers) },
        {
            metric: 'Duplicate Code (Lines)',
            value: `${formatNumber(complexity.duplicateCode.totalDuplicateLines)} lines in ${complexity.duplicateCode.totalClones} clones`
        }
    ]);
}

function printDependencySection(deps: DependencyAnalysisResult, formatNumber: (n: number) => string, useColors: boolean): void {
    console.log(heading('Dependency Analysis & Module Graph:', useColors, chalk.bold.green));

    const circularIndicator = deps.circularDependencyCount === 0
        ? (useColors ? chalk.green('Passed ✓ (0 cycles)') : 'Passed ✓ (0 cycles)')
        : (useColors ? chalk.red(`Failed ✗ (${deps.circularDependencyCount} cycles)`) : `Failed ✗ (${deps.circularDependencyCount} cycles)`);
    const unusedIndicator = deps.unusedExportCount === 0
        ? (useColors ? chalk.green('Clean ✓ (0 unused)') : 'Clean ✓ (0 unused)')
        : (useColors ? chalk.yellow(`Warning ⚠ (${deps.unusedExportCount} unused)`) : `Warning ⚠ (${deps.unusedExportCount} unused)`);

    formatTable([
        { metric: 'Analyzed Modules', value: formatNumber(deps.totalFilesAnalyzed) },
        { metric: 'Circular Dependencies', value: circularIndicator },
        { metric: 'Unused / Dead Exports', value: unusedIndicator }
    ]);

    if (deps.circularDependencies.length > 0) {
        console.log(heading('⚠️  Circular Dependency Cycles:', useColors, chalk.bold.red));
        formatTable(deps.circularDependencies.map((c, i) => ({
            '#': String(i + 1),
            'Cycle Chain': `${c.formattedCycle || c.cycle.join(' -> ')}${c.isTypeOnly ? (useColors ? chalk.dim(' (type-only)') : ' (type-only)') : ''}`,
            'Hops': String(c.length || c.cycle.length - 1)
        })));
    }

    if (deps.unusedExports.length > 0) {
        console.log(heading('⚠️  Unused / Dead Exports:', useColors, chalk.bold.yellow));
        const limit = 15;
        formatTable(deps.unusedExports.slice(0, limit).map(e => ({
            'File': e.file,
            'Line': String(e.line),
            'Export Name': e.exportName
        })));
        if (deps.unusedExports.length > limit) {
            const msg = `... and ${deps.unusedExports.length - limit} more unused export(s)`;
            console.log(useColors ? chalk.dim(msg) : msg);
        }
    }
}

function printHotspots(stats: ProjectStats, topLimit: number, useColors: boolean): void {
    const topFunctions = stats.codeComplexity?.topComplexFunctions?.slice(0, topLimit) ?? [];
    if (topFunctions.length > 0) {
        console.log(heading(`🔥 Top Complex Functions (top ${topFunctions.length}):`, useColors, chalk.bold.cyan));
        formatTable(topFunctions.map(fn => ({
            'File:Line': `${fn.file}:${fn.startLine}`,
            'Function': fn.name,
            'Complexity': String(fn.cyclomaticComplexity),
            'Nesting': String(fn.maxNestingDepth),
            'Params': String(fn.paramCount),
            'Lines': String(fn.length)
        })));
    }

    const worstFiles = stats.typescriptSafety?.worstFiles?.slice(0, topLimit) ?? [];
    if (worstFiles.length > 0) {
        console.log(heading(`🛡️  Lowest Type-Safety Files (top ${worstFiles.length}):`, useColors, chalk.bold.cyan));
        formatTable(worstFiles.map(f => ({
            'File': f.file,
            'Score': `${f.typeSafetyScore}/100`,
            'Coverage': `${f.typeCoverage}%`,
            'any': String(f.anyCount),
            'as': String(f.typeAssertions),
            '!': String(f.nonNullAssertions)
        })));
    }

    const godFiles = stats.codeComplexity?.godFileList?.slice(0, topLimit) ?? [];
    if (godFiles.length > 0) {
        console.log(heading(`🏗️  God Files (top ${godFiles.length}):`, useColors, chalk.bold.magenta));
        formatTable(godFiles.map(g => ({ 'File': g.file, 'Lines': stats.formatNumber(g.lines) })));
    }

    const clones = stats.codeComplexity?.duplicateCode?.clones?.slice(0, topLimit) ?? [];
    if (clones.length > 0) {
        console.log(heading(`👯 Duplicate Code Clones (top ${clones.length}):`, useColors, chalk.bold.magenta));
        const fmt = (inst?: { filePath: string; startLine: number; endLine: number; functionName: string }): string =>
            inst ? `${inst.filePath}:${inst.startLine}-${inst.endLine} (${inst.functionName})` : '-';
        formatTable(clones.map(clone => ({
            'Clone A': fmt(clone.instances[0]),
            'Clone B': `${fmt(clone.instances[1])}${clone.instances.length > 2 ? ` (+${clone.instances.length - 2} more)` : ''}`,
            'Lines': String(clone.lines)
        })));
    }
}

function collectRecommendations(stats: ProjectStats, useColors: boolean): string[] {
    const out: string[] = [];
    const push = (msg: string, colorFn: (s: string) => string): void => {
        out.push(useColors ? colorFn(msg) : msg);
    };

    const safety = stats.typescriptSafety;
    if (safety) {
        const cov = parseFloat(safety.avgTypeCoverage);
        if (cov < 85) push('• Improve type coverage by adding more explicit type annotations', chalk.yellow);
        else if (cov < 95) push('• Consider adding explicit type annotations to remaining untyped areas', chalk.yellow);
        if (safety.totalAnyCount > 0) push(`• Replace ${safety.totalAnyCount} 'any' type usage(s) with more specific types`, chalk.yellow);
        if (safety.totalAssertions > 5) push(`• Reduce type assertions (${safety.totalAssertions} instances)`, chalk.yellow);
        if (safety.totalNonNullAssertions > 5) push(`• Replace non-null assertions (${safety.totalNonNullAssertions} instances) with null checks`, chalk.yellow);
    }

    const complexity = stats.codeComplexity;
    if (complexity) {
        if (parseFloat(complexity.avgComplexity) > 6) push('• Break down complex functions into smaller, focused ones', chalk.yellow);
        if (parseFloat(complexity.avgNestingDepth) > 3) push('• Reduce nesting depth by extracting helper functions', chalk.yellow);
        if (parseFloat(complexity.avgFunctionSize) > 15) push('• Consider refactoring large functions for maintainability', chalk.yellow);
        if (complexity.complexFiles > 0) push(`• Address high complexity in ${complexity.complexFiles} files`, chalk.yellow);
        if (complexity.duplicateCode.totalDuplicateLines > 0) {
            push(`• Extract duplicated code (${complexity.duplicateCode.totalDuplicateLines} lines) into shared helpers`, chalk.yellow);
        }
    }

    const deps = stats.dependencies;
    if (deps) {
        if (deps.circularDependencyCount > 0) push(`• Break ${deps.circularDependencyCount} circular dependency cycle(s)`, chalk.red);
        if (deps.unusedExportCount > 0) push(`• Remove or make internal ${deps.unusedExportCount} unreferenced export(s)`, chalk.yellow);
    }

    return out;
}

function formatDelta(delta: number, higherIsBetter: boolean | null, useColors: boolean): string {
    if (delta === 0) return useColors ? chalk.dim('0') : '0';
    const formatted = delta > 0 ? `+${delta}` : `${delta}`;
    if (!useColors || higherIsBetter === null) return formatted;
    const good = higherIsBetter ? delta > 0 : delta < 0;
    return useColors ? (good ? chalk.green(formatted) : chalk.red(formatted)) : formatted;
}

function printBaselineDiff(diff: BaselineDiff, useColors: boolean): void {
    console.log(heading('Baseline Comparison & Regression Tracking:', useColors, chalk.bold.cyan));
    formatTable([
        { metric: 'Type Safety Score', delta: formatDelta(diff.typeSafetyScoreDelta, true, useColors) },
        { metric: 'Type Coverage', delta: `${formatDelta(diff.typeCoverageDelta, true, useColors)}%` },
        { metric: 'Avg Complexity', delta: formatDelta(diff.avgComplexityDelta, false, useColors) },
        { metric: 'Circular Dependencies', delta: formatDelta(diff.circularDependencyDelta, false, useColors) },
        { metric: 'Unused / Dead Exports', delta: formatDelta(diff.unusedExportsDelta, false, useColors) },
        { metric: 'Duplicate Lines', delta: formatDelta(diff.duplicateLinesDelta, false, useColors) },
        { metric: 'Code Lines', delta: formatDelta(diff.codeLinesDelta, null, useColors) }
    ]);
    if (diff.regressions.length > 0) {
        console.log(heading('⚠️  Regressions Detected:', useColors, chalk.bold.red));
        for (const reg of diff.regressions) console.log(useColors ? chalk.red(`  • ${reg}`) : `  • ${reg}`);
    }
    if (diff.improvements.length > 0) {
        console.log(heading('✨ Improvements Detected:', useColors, chalk.bold.green));
        for (const imp of diff.improvements) console.log(useColors ? chalk.green(`  • ${imp}`) : `  • ${imp}`);
    }
}

function printQualityGate(qg: QualityGateResult, useColors: boolean): void {
    console.log(heading('Quality Gate Evaluation:', useColors, chalk.bold.cyan));
    if (qg.passed) {
        const msg = '✅ QUALITY GATE PASSED: All threshold checks satisfied!';
        console.log(useColors ? chalk.bold.green(msg) : msg);
        return;
    }
    const msg = '❌ QUALITY GATE FAILED: Violations detected:';
    console.log(useColors ? chalk.bold.red(msg) : msg);
    formatTable(qg.violations.map(v => ({
        'Rule': v.rule,
        'Expected': v.expected,
        'Actual': v.actual,
        'Severity': useColors ? chalk.bold.red(v.severity.toUpperCase()) : v.severity.toUpperCase()
    })));
}

function writeGitHubSummary(qg: QualityGateResult, baselineDiff: BaselineDiff | null, useColors: boolean): void {
    let summaryContent = qg.summaryMarkdown;
    if (baselineDiff) {
        summaryContent += '\n\n### 📈 Baseline Diff & Regression Tracking\n\n';
        if (baselineDiff.regressions.length > 0) {
            summaryContent += '#### ⚠️ Regressions\n' + baselineDiff.regressions.map(r => `- ${r}`).join('\n') + '\n\n';
        }
        if (baselineDiff.improvements.length > 0) {
            summaryContent += '#### ✨ Improvements\n' + baselineDiff.improvements.map(i => `- ${i}`).join('\n') + '\n\n';
        }
        if (baselineDiff.regressions.length === 0 && baselineDiff.improvements.length === 0) {
            summaryContent += '> No regressions or improvements detected compared to baseline.\n\n';
        }
    }

    if (process.env.GITHUB_STEP_SUMMARY) {
        try {
            fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryContent + '\n\n');
            console.log(useColors ? chalk.green('GitHub step summary written to $GITHUB_STEP_SUMMARY') : 'GitHub step summary written to $GITHUB_STEP_SUMMARY');
        } catch (err) {
            const msg = `Warning: Could not write to $GITHUB_STEP_SUMMARY: ${err instanceof Error ? err.message : String(err)}`;
            console.warn(useColors ? chalk.yellow(msg) : msg);
        }
    } else {
        const summaryPath = path.resolve(process.cwd(), 'github-summary.md');
        fs.writeFileSync(summaryPath, summaryContent);
        const msg = `GitHub step summary written to ${summaryPath}`;
        console.log(useColors ? chalk.green(msg) : msg);
    }

    if (!qg.passed) {
        for (const v of qg.violations) {
            console.log(`::error title=Quality Gate Violation::Rule ${v.rule} failed: expected ${v.expected}, got ${v.actual}`);
        }
    }
}

function printTextReport(stats: ProjectStats, showHotspots: boolean, topLimit: number, baselineDiff: BaselineDiff | null, useColors: boolean): void {
    console.log(heading('Project Summary:', useColors, chalk.bold.green));
    formatTable([
        { metric: 'Total Files', value: stats.formatNumber(stats.files) },
        { metric: 'Total Lines', value: stats.formatNumber(stats.totalLines) },
        { metric: 'Code Lines', value: stats.formatNumber(stats.codeLines) },
        { metric: 'Comment Lines', value: stats.formatNumber(stats.commentLines) },
        { metric: 'Empty Lines', value: stats.formatNumber(stats.emptyLines) }
    ]);

    if (stats.formattedFileTypes) {
        console.log(heading('Files by Type:', useColors, chalk.bold.green));
        formatTable(stats.formattedFileTypes.map(row => ({ ...row })));
    }
    if (stats.typescriptSafety) printSafetySection(stats.typescriptSafety, stats.formatNumber, useColors);
    if (stats.codeComplexity) printComplexitySection(stats.codeComplexity, stats.formatNumber, useColors);
    if (stats.dependencies) printDependencySection(stats.dependencies, stats.formatNumber, useColors);
    if (showHotspots) printHotspots(stats, topLimit, useColors);

    if (stats.typescriptSafety || stats.codeComplexity || stats.dependencies) {
        console.log(heading('📝 Code Quality Recommendations:', useColors, chalk.bold.blue));
        const recs = collectRecommendations(stats, useColors);
        if (recs.length > 0) console.log(recs.join('\n'));
        else console.log(useColors ? chalk.green('✓ Your code looks well structured! Keep up the good work.') : '✓ Your code looks well structured! Keep up the good work.');
    }

    if (baselineDiff) printBaselineDiff(baselineDiff, useColors);
    if (stats.qualityGateResult) printQualityGate(stats.qualityGateResult, useColors);
}

function maybeWriteSummaryAndExit(stats: ProjectStats, baselineDiff: BaselineDiff | null, options: ProgramOptions, hasGate: boolean, useColors: boolean): void {
    if (options.githubSummary && stats.qualityGateResult) {
        writeGitHubSummary(stats.qualityGateResult, baselineDiff, useColors);
    }
    if (stats.qualityGateResult && !stats.qualityGateResult.passed && hasGate) {
        process.exit(1);
    }
}

async function runCli(dir: string, options: ProgramOptions): Promise<void> {
    const config = loadConfig(dir);
    const format = options.format !== 'text' ? options.format : (config.format || 'text');
    const isJson = format === 'json';
    const isHtml = format === 'html';
    const isContext = format === 'context';
    const useColors = options.color !== false && config.color !== false && !isJson && !isHtml && !isContext;
    const spinner = (isJson || isHtml || isContext || options.initRules !== undefined) ? null : ora('Analyzing TypeScript project...').start();

    try {
        const extraExcludes = [...(config.exclude ?? []), ...(options.exclude ? options.exclude.split(',') : [])];
        const entryPoints = collectEntryPoints(options, config);
        const qualityGate = buildQualityGateThresholds(options, config);
        const stats: StatsWithDiff = await analyzeProject(dir, {
            excludePatterns: extraExcludes,
            additionalExtensions: collectExtensions(options, config),
            analyzeSafety: options.safety !== false && config.safety !== false,
            analyzeComplexity: options.complexity !== false && config.complexity !== false,
            analyzeDependencies: options.dependencies !== false && config.dependencies !== false,
            entryPoints: entryPoints.length > 0 ? entryPoints : undefined,
            ignoreTypeCycles: Boolean(options.ignoreTypeCycles || config.ignoreTypeCycles),
            qualityGate
        });

        let baselineDiff: BaselineDiff | null = null;
        if (options.compare) {
            const baselinePath = path.resolve(process.cwd(), options.compare);
            if (!fs.existsSync(baselinePath)) {
                spinner?.fail('Comparison failed');
                console.error(chalk.red(`Error: Baseline file not found: ${baselinePath}`));
                process.exit(1);
            }
            const parsedBaseline: unknown = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
            const baselineStats: Partial<ProjectStats> = {};
            if (isRecord(parsedBaseline)) {
                if (typeof parsedBaseline.codeLines === 'number') baselineStats.codeLines = parsedBaseline.codeLines;
                if (isRecord(parsedBaseline.typescriptSafety)) {
                    const tsData = parsedBaseline.typescriptSafety;
                    baselineStats.typescriptSafety = {
                        tsFileCount: typeof tsData.tsFileCount === 'number' ? tsData.tsFileCount : 0,
                        tsPercentage: String(tsData.tsPercentage ?? '0'),
                        avgTypeCoverage: String(tsData.avgTypeCoverage ?? '0'),
                        totalAnyCount: typeof tsData.totalAnyCount === 'number' ? tsData.totalAnyCount : 0,
                        totalAssertions: typeof tsData.totalAssertions === 'number' ? tsData.totalAssertions : 0,
                        totalNonNullAssertions: typeof tsData.totalNonNullAssertions === 'number' ? tsData.totalNonNullAssertions : 0,
                        avgTypeSafetyScore: typeof tsData.avgTypeSafetyScore === 'number' ? tsData.avgTypeSafetyScore : 0,
                        overallComplexity: String(tsData.overallComplexity ?? 'N/A')
                    };
                }
                if (isRecord(parsedBaseline.codeComplexity)) {
                    const cc = parsedBaseline.codeComplexity;
                    const dup = isRecord(cc.duplicateCode) ? cc.duplicateCode : {};
                    baselineStats.codeComplexity = {
                        analyzedFiles: typeof cc.analyzedFiles === 'number' ? cc.analyzedFiles : 0,
                        avgComplexity: String(cc.avgComplexity ?? '0'),
                        maxComplexity: typeof cc.maxComplexity === 'number' ? cc.maxComplexity : 0,
                        avgNestingDepth: String(cc.avgNestingDepth ?? '0'),
                        maxNestingDepth: typeof cc.maxNestingDepth === 'number' ? cc.maxNestingDepth : 0,
                        avgFunctionSize: String(cc.avgFunctionSize ?? '0'),
                        totalFunctions: typeof cc.totalFunctions === 'number' ? cc.totalFunctions : 0,
                        complexFiles: typeof cc.complexFiles === 'number' ? cc.complexFiles : 0,
                        overallComplexity: String(cc.overallComplexity ?? 'N/A'),
                        codeSmells: { magicNumbers: 0, callbackHell: 0, godFiles: 0, excessiveParameters: 0 },
                        duplicateCode: {
                            totalClones: typeof dup.totalClones === 'number' ? dup.totalClones : 0,
                            totalDuplicateLines: typeof dup.totalDuplicateLines === 'number' ? dup.totalDuplicateLines : 0,
                            clones: []
                        }
                    };
                }
                if (isRecord(parsedBaseline.dependencies)) {
                    const dp = parsedBaseline.dependencies;
                    baselineStats.dependencies = {
                        circularDependencies: [],
                        unusedExports: [],
                        dependencyGraph: {},
                        totalFilesAnalyzed: typeof dp.totalFilesAnalyzed === 'number' ? dp.totalFilesAnalyzed : 0,
                        circularDependencyCount: typeof dp.circularDependencyCount === 'number' ? dp.circularDependencyCount : 0,
                        unusedExportCount: typeof dp.unusedExportCount === 'number' ? dp.unusedExportCount : 0
                    };
                }
            }
            baselineDiff = compareWithBaseline(stats, baselineStats);
            stats.baselineDiff = baselineDiff;
        }

        if (options.initRules !== undefined) {
            const initSpinner = ora('Generating AI rules tailored to codebase...').start();
            const ruleFormat = typeof options.initRules === 'string' ? options.initRules : 'cursorrules';
            if (!isValidRuleFormat(ruleFormat)) {
                initSpinner.fail(`Invalid AI rules format: ${ruleFormat}. Must be cursorrules, claudeprompt, or both.`);
                process.exit(1);
            }
            const result = await generateRules(dir, stats, { outputFormat: ruleFormat });
            initSpinner.succeed('AI rules generated successfully!');
            if (result.cursorrulesPath) console.log(`Generated: ${chalk.green(result.cursorrulesPath)}`);
            if (result.claudepromptPath) console.log(`Generated: ${chalk.green(result.claudepromptPath)}`);
            process.exit(0);
        }

        if (isContext) {
            if (!stats.allFilePaths) {
                console.error('Error: Could not retrieve file paths for context mapping.');
                process.exit(1);
            }
            console.log(await generateContextOutline(dir, stats.allFilePaths));
            process.exit(0);
        }

        if (isJson) {
            console.log(JSON.stringify(stats, (key, value) => (key === 'formatNumber' || key === 'formattedFileTypes' ? undefined : value), 2));
            maybeWriteSummaryAndExit(stats, baselineDiff, options, Boolean(qualityGate), useColors);
            process.exit(0);
        }

        const historyEntries = options.saveHistory ? saveHistorySnapshot(dir, stats) : undefined;

        if (isHtml) {
            const htmlReportPath = path.resolve(process.cwd(), 'ts-analyzer-report.html');
            const history = historyEntries ?? loadHistory(dir);
            fs.writeFileSync(htmlReportPath, generateHtmlReport(stats, history));
            console.log(`HTML report generated at: ${htmlReportPath}`);
            maybeWriteSummaryAndExit(stats, baselineDiff, options, Boolean(qualityGate), useColors);
            process.exit(0);
        }

        spinner?.succeed('Analysis complete!');
        const parsedTop = options.top !== undefined ? parseInt(options.top, 10) : 10;
        const topLimit = Number.isFinite(parsedTop) && parsedTop > 0 ? parsedTop : 10;
        printTextReport(stats, Boolean(options.hotspots || options.top !== undefined), topLimit, baselineDiff, useColors);
        maybeWriteSummaryAndExit(stats, baselineDiff, options, Boolean(qualityGate), useColors);
    } catch (error) {
        spinner?.fail('Analysis failed');
        console.error(useColors ? chalk.red('Error:') : 'Error:', error instanceof Error ? error.message : String(error));
        process.exit(1);
    }
}

new Command()
    .name('ts-analyzer')
    .description('Comprehensive TypeScript code analyzer with CI/CD Quality Gate & Regression Tracking')
    .version('2.3.0')
    .argument('[dir]', 'project directory to analyze', '.')
    .option('-e, --exclude <patterns>', 'additional patterns to exclude (comma-separated)')
    .option('-i, --include <extensions>', 'additional file extensions to include (comma-separated)')
    .option('--no-color', 'disable colored output')
    .option('--no-safety', 'disable TypeScript safety analysis')
    .option('--no-complexity', 'disable code complexity analysis')
    .option('--no-dependencies', 'disable dependency and circular reference analysis')
    .option('-f, --format <type>', 'output format (text, json, html, or context)', 'text')
    .option('--init-rules [type]', 'generate AI coding rules (cursorrules, claudeprompt, or both)')
    .option('--check', 'run with standard quality gate checks')
    .option('--min-safety <number>', 'minimum Type Safety Score (0-100)')
    .option('--min-coverage <number>', 'minimum Type Coverage percentage (0-100)')
    .option('--max-complexity <number>', 'maximum average cyclomatic complexity allowed')
    .option('--fail-on-circular', 'fail if any circular dependencies exist')
    .option('--fail-on-dead-code', 'fail if any unused exports exist')
    .option('--max-clones <number>', 'maximum duplicate code clones allowed')
    .option('--compare <path>', 'path to a baseline JSON file to compare against and display diffs')
    .option('--github-summary', 'write GitHub Actions $GITHUB_STEP_SUMMARY markdown file or output annotations')
    .option('--hotspots', 'display detailed file/function hotspot drilldown tables')
    .option('--top <number>', 'max number of items to show per hotspot section (default: 10; implies --hotspots)')
    .option('--entry <patterns>', 'comma-separated entry point paths/globs to exclude from unused export checks')
    .option('--ignore-type-cycles', 'ignore type-only (import type / export type) circular dependencies')
    .option('--save-history', 'save metrics snapshot to .ts-analyzer/history.json for trend tracking')
    .action(runCli)
    .parse();
