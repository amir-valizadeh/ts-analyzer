import type { TypeScriptSafetyMetrics } from './typescript-safety.js';
import type { CodeComplexityMetrics } from './code-complexity.js';
import type { DependencyAnalysisResult } from './dependency-analysis.js';

export interface LineCount {
    total: number;
    nonEmpty: number;
    code: number;
    comments: number;
    empty: number;
}

export interface FileTypeData {
    files: number;
    totalLines: number;
    codeLines: number;
    commentLines: number;
    emptyLines: number;
}

export interface FileTypeFormatted {
    'Extension': string;
    'Files': string;
    'Total Lines': string;
    'Code Lines': string;
    'Comment Lines': string;
    'Empty Lines': string;
    '% of Codebase': string;
}

export interface QualityGateThresholds {
    minTypeSafetyScore?: number;
    minTypeCoverage?: number;
    maxAvgComplexity?: number;
    maxFunctionComplexity?: number;
    failOnCircular?: boolean;
    failOnDeadCode?: boolean;
    maxDuplicateLines?: number;
    maxDuplicateClones?: number;
    maxGodFiles?: number;
    maxCallbackHell?: number;
}

export interface QualityGateViolation {
    rule: string;
    expected: string;
    actual: string;
    severity: 'error' | 'warning';
}

export interface QualityGateResult {
    passed: boolean;
    thresholds: QualityGateThresholds;
    violations: QualityGateViolation[];
    summaryMarkdown: string; // Formatted for $GITHUB_STEP_SUMMARY
}

export interface ProjectOptions {
    excludePatterns?: string[];
    additionalExtensions?: string[];
    analyzeSafety?: boolean;
    analyzeComplexity?: boolean;
    analyzeDependencies?: boolean;
    entryPoints?: string[];
    ignoreTypeCycles?: boolean;
    qualityGate?: QualityGateThresholds;
}

export interface ProjectStats {
    files: number;
    totalLines: number;
    codeLines: number;
    commentLines: number;
    emptyLines: number;
    fileTypes: Record<string, FileTypeData>;
    formattedFileTypes?: FileTypeFormatted[];
    typescriptSafety: TypeScriptSafetyMetrics | null;
    codeComplexity: CodeComplexityMetrics | null;
    dependencies: DependencyAnalysisResult | null;
    qualityGateResult?: QualityGateResult | null;
    formatNumber: (num: number) => string;
    allFilePaths?: string[];
}
