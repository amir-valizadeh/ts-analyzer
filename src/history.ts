import fs from 'fs';
import path from 'path';
import type { ProjectStats } from './types.js';

export interface HistoryEntry {
    timestamp: string;
    files: number;
    codeLines: number;
    typeSafetyScore: number | null;
    typeCoverage: number | null;
    avgComplexity: number | null;
    circularDependencies: number;
    unusedExports: number;
    duplicateClones: number;
}

function getHistoryPath(projectDir: string): string {
    return path.resolve(projectDir, '.ts-analyzer', 'history.json');
}

function isValidEntry(value: unknown): value is HistoryEntry {
    return (
        typeof value === 'object' &&
        value !== null &&
        'timestamp' in value &&
        'files' in value &&
        typeof value.timestamp === 'string' &&
        typeof value.files === 'number'
    );
}

export function loadHistory(projectDir: string): HistoryEntry[] {
    const filePath = getHistoryPath(projectDir);
    if (!fs.existsSync(filePath)) return [];
    try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(isValidEntry);
    } catch {
        return [];
    }
}

export function saveHistorySnapshot(
    projectDir: string,
    stats: ProjectStats,
    maxEntries = 50
): HistoryEntry[] {
    const history = loadHistory(projectDir);
    const parsedCoverage = stats.typescriptSafety
        ? parseFloat(stats.typescriptSafety.avgTypeCoverage)
        : NaN;
    const parsedComplexity = stats.codeComplexity
        ? parseFloat(stats.codeComplexity.avgComplexity)
        : NaN;

    const entry: HistoryEntry = {
        timestamp: new Date().toISOString(),
        files: stats.files,
        codeLines: stats.codeLines,
        typeSafetyScore: stats.typescriptSafety ? stats.typescriptSafety.avgTypeSafetyScore : null,
        typeCoverage: Number.isFinite(parsedCoverage) ? parsedCoverage : null,
        avgComplexity: Number.isFinite(parsedComplexity) ? parsedComplexity : null,
        circularDependencies: stats.dependencies?.circularDependencyCount ?? 0,
        unusedExports: stats.dependencies?.unusedExportCount ?? 0,
        duplicateClones: stats.codeComplexity?.duplicateCode.totalClones ?? 0
    };

    const next = [...history, entry];
    const limit = Math.max(1, maxEntries);
    const trimmed = next.length > limit ? next.slice(next.length - limit) : next;

    const filePath = getHistoryPath(projectDir);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(trimmed, null, 2), 'utf8');
    return trimmed;
}
