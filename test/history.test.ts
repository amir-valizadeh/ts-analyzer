import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadHistory, saveHistorySnapshot } from '../src/history.js';
import type { ProjectStats } from '../src/index.js';

function sampleStats(score: number, coverage: string, complexity: string): ProjectStats {
    return {
        files: 5,
        totalLines: 200,
        codeLines: 150,
        commentLines: 20,
        emptyLines: 30,
        fileTypes: {},
        typescriptSafety: {
            tsFileCount: 5,
            tsPercentage: '100.0',
            avgTypeCoverage: coverage,
            totalAnyCount: 0,
            totalAssertions: 0,
            totalNonNullAssertions: 0,
            avgTypeSafetyScore: score,
            overallComplexity: 'Low'
        },
        codeComplexity: {
            analyzedFiles: 5,
            avgComplexity: complexity,
            maxComplexity: 6,
            avgNestingDepth: '1.5',
            maxNestingDepth: 3,
            avgFunctionSize: '12.0',
            totalFunctions: 10,
            complexFiles: 0,
            overallComplexity: 'Low',
            codeSmells: { magicNumbers: 0, callbackHell: 0, godFiles: 0, excessiveParameters: 0 },
            duplicateCode: { totalClones: 0, totalDuplicateLines: 0, clones: [] }
        },
        dependencies: {
            circularDependencies: [],
            unusedExports: [],
            dependencyGraph: {},
            totalFilesAnalyzed: 5,
            circularDependencyCount: 0,
            unusedExportCount: 0
        },
        formatNumber: (n: number): string => String(n)
    };
}

describe('history snapshots', () => {
    const tempDirs: string[] = [];

    afterEach(() => {
        for (const dir of tempDirs.splice(0)) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('returns an empty array when history file is missing or corrupt', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-analyzer-hist-'));
        tempDirs.push(dir);
        expect(loadHistory(dir)).toEqual([]);

        fs.mkdirSync(path.join(dir, '.ts-analyzer'), { recursive: true });
        fs.writeFileSync(path.join(dir, '.ts-analyzer', 'history.json'), '{bad json', 'utf8');
        expect(loadHistory(dir)).toEqual([]);
    });

    it('saves, appends, and trims snapshots to maxEntries', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-analyzer-hist-'));
        tempDirs.push(dir);

        saveHistorySnapshot(dir, sampleStats(70, '80.0', '4.2'), 3);
        saveHistorySnapshot(dir, sampleStats(75, '83.5', '3.8'), 3);
        saveHistorySnapshot(dir, sampleStats(80, '86.0', '3.5'), 3);
        const latest = saveHistorySnapshot(dir, sampleStats(85, '90.0', '3.1'), 3);

        expect(latest).toHaveLength(3);
        expect(latest.map(e => e.typeSafetyScore)).toEqual([75, 80, 85]);
        expect(loadHistory(dir)).toHaveLength(3);
    });
});
