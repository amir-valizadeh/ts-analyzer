// src/code-complexity.ts
import fs from 'fs/promises';
import path from 'path';
import * as espree from 'espree';
import * as estraverse from 'estraverse';
import * as ts from 'typescript';
import type { Node as EstreeNode } from 'estree';

interface AstNode {
  type: string;
  body?: AstNode | AstNode[];
  loc?: { start: { line: number }; end: { line: number } };
  params?: AstNode[];
  id?: { name: string };
  operator?: string;
  value?: unknown;
  complexity?: number;
  nestingDepth?: number;
}

interface SimplifiedProgram {
  type: 'Program';
  body: AstNode[];
}

interface FunctionData {
  type: string;
  name: string;
  complexity: number;
  nestingDepth: number;
  paramCount: number;
  lineCount: number;
  startLine: number;
  endLine: number;
  hash?: string;
}

export interface DuplicateClone {
  lines: number;
  instances: Array<{ filePath: string; startLine: number; endLine: number; functionName: string }>;
}

export interface FunctionComplexityHotspot {
  file: string;
  name: string;
  startLine: number;
  endLine: number;
  cyclomaticComplexity: number;
  maxNestingDepth: number;
  paramCount: number;
  length: number;
}

export interface GodFileHotspot {
  file: string;
  lines: number;
}

export interface FileComplexityMetrics {
  avgComplexity: string;
  maxComplexity: number;
  avgNestingDepth: string;
  maxNestingDepth: number;
  avgFunctionSize: string;
  avgParams: string;
  functionCount: number;
  complexityScore: number;
  complexityRating: string;
  functions: FunctionData[];
  lineCount?: number;
  codeSmells: {
    magicNumbers: number;
    callbackHell: number;
    godFiles: number; // For God Classes/Files
    excessiveParameters: number;
  };
}

export interface CodeComplexityMetrics {
  analyzedFiles: number;
  avgComplexity: string;
  maxComplexity: number;
  avgNestingDepth: string;
  maxNestingDepth: number;
  avgFunctionSize: string;
  totalFunctions: number;
  complexFiles: number;
  overallComplexity: string;
  codeSmells: {
    magicNumbers: number;
    callbackHell: number;
    godFiles: number;
    excessiveParameters: number;
  };
  duplicateCode: {
    totalClones: number;
    totalDuplicateLines: number;
    clones: DuplicateClone[];
  };
  topComplexFunctions?: FunctionComplexityHotspot[];
  godFileList?: GodFileHotspot[];
}

// Calculate cyclomatic complexity
function calculateCyclomaticComplexity(ast: AstNode): number {
  let complexity = 1; // Start with 1 (one path through the function)

  estraverse.traverse(ast as EstreeNode, {
    enter(node: EstreeNode) {
      // Count conditional statements and operators that create new paths
      switch (node.type) {
        case 'IfStatement':
        case 'ConditionalExpression':
        case 'SwitchCase':
        case 'ForStatement':
        case 'ForInStatement':
        case 'ForOfStatement':
        case 'WhileStatement':
        case 'DoWhileStatement':
          complexity++;
          break;
        case 'LogicalExpression':
          if (node.operator === '&&' || node.operator === '||') {
            complexity++;
          }
          break;
      }
    }
  });

  return complexity;
}

// Calculate nesting depth
function calculateNestingDepth(ast: AstNode): number {
  let maxDepth = 0;
  let currentDepth = 0;

  estraverse.traverse(ast as EstreeNode, {
    enter(node: EstreeNode) {
      // Count nesting for blocks and control structures
      switch (node.type) {
        case 'BlockStatement':
        case 'IfStatement':
        case 'SwitchStatement':
        case 'ForStatement':
        case 'ForInStatement':
        case 'ForOfStatement':
        case 'WhileStatement':
        case 'DoWhileStatement':
        case 'TryStatement':
          currentDepth++;
          maxDepth = Math.max(maxDepth, currentDepth);
          break;
      }
    },
    leave(node: EstreeNode) {
      // Decrement depth when leaving a block
      switch (node.type) {
        case 'BlockStatement':
        case 'IfStatement':
        case 'SwitchStatement':
        case 'ForStatement':
        case 'ForInStatement':
        case 'ForOfStatement':
        case 'WhileStatement':
        case 'DoWhileStatement':
        case 'TryStatement':
          currentDepth--;
          break;
      }
    }
  });

  return maxDepth;
}

// Find function declarations and calculate their metrics
function analyzeFunctions(ast: AstNode): FunctionData[] {
  const functions: FunctionData[] = [];

  estraverse.traverse(ast as EstreeNode, {
    enter(rawNode: EstreeNode) {
      const node = rawNode as AstNode;
      if (node.type === 'FunctionDeclaration' ||
        node.type === 'FunctionExpression' ||
        node.type === 'ArrowFunctionExpression') {

        // Skip functions without a body
        if (!node.body) return;

        // Get the function's source code
        let functionAst: AstNode = node;
        if (node.type === 'ArrowFunctionExpression' && !Array.isArray(node.body) && node.body.type !== 'BlockStatement') {
          functionAst = {
            type: 'ArrowFunctionExpression',
            body: {
              type: 'BlockStatement',
              body: [{ type: 'ReturnStatement', body: node.body }]
            }
          };
        }

        // Calculate complexity
        const complexity = calculateCyclomaticComplexity(functionAst);

        // Calculate nesting
        const nestingDepth = calculateNestingDepth(functionAst);

        // Count function parameters
        const paramCount = node.params ? node.params.length : 0;

        // Estimate function size (lines)
        let lineCount = 0;
        let startLine = 0;
        let endLine = 0;
        if (node.loc) {
          startLine = node.loc.start.line;
          endLine = node.loc.end.line;
          lineCount = endLine - startLine + 1;
        }

        functions.push({
          type: node.type,
          name: node.id ? node.id.name : 'anonymous',
          complexity: node.complexity || complexity,
          nestingDepth: node.nestingDepth || nestingDepth,
          paramCount,
          lineCount,
          startLine,
          endLine
        });
      }
    }
  });

  return functions;
}

// Parse a TypeScript file using the TypeScript compiler
function parseTypeScriptFile(content: string): SimplifiedProgram {
  try {
    // Create a source file
    const sourceFile = ts.createSourceFile(
      'temp.ts',
      content,
      ts.ScriptTarget.Latest,
      true
    );

    // Create a simplified program AST structure
    const simplifiedAst: SimplifiedProgram = {
      type: 'Program',
      body: []
    };

    // Function to visit TypeScript nodes and extract function information
    function visit(node: ts.Node) {
      if (ts.isLiteralExpression(node) && node.kind === ts.SyntaxKind.NumericLiteral) {
        simplifiedAst.body.push({
          type: 'Literal',
          value: parseFloat(node.text)
        });
      }

      if (ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node)) {

        const startLine = sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        const endLine = sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1;

        // Calculate complexity and nesting for this TS function
        let complexity = 1;
        let maxNesting = 0;
        let currentNesting = 0;

        function checkNode(n: ts.Node) {
          // Complexity
          if (ts.isIfStatement(n) || ts.isConditionalExpression(n) || ts.isCaseClause(n) ||
            ts.isForStatement(n) || ts.isForInStatement(n) || ts.isForOfStatement(n) ||
            ts.isWhileStatement(n) || ts.isDoStatement(n)) {
            complexity++;
          }
          if (ts.isBinaryExpression(n)) {
            if (n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
              n.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
              complexity++;
            }
          }

          // Nesting
          const isNestingNode = ts.isBlock(n) || ts.isIfStatement(n) || ts.isSwitchStatement(n) ||
            ts.isForStatement(n) || ts.isForInStatement(n) || ts.isForOfStatement(n) ||
            ts.isWhileStatement(n) || ts.isDoStatement(n) || ts.isTryStatement(n);

          if (isNestingNode) {
            currentNesting++;
            maxNesting = Math.max(maxNesting, currentNesting);
          }

          ts.forEachChild(n, checkNode);

          if (isNestingNode) {
            currentNesting--;
          }
        }

        if (node.body) {
          checkNode(node.body);
        }

        let fnName: string | undefined;
        if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isFunctionExpression(node)) && node.name) {
          fnName = ts.isIdentifier(node.name) ? node.name.text : node.name.getText(sourceFile);
        } else if (node.parent && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
          fnName = node.parent.name.text;
        } else if (node.parent && (ts.isPropertyDeclaration(node.parent) || ts.isPropertyAssignment(node.parent)) && node.parent.name) {
          fnName = ts.isIdentifier(node.parent.name) ? node.parent.name.text : node.parent.name.getText(sourceFile);
        }

        const functionNode: AstNode = {
          type: ts.isFunctionDeclaration(node) ? 'FunctionDeclaration' :
            ts.isArrowFunction(node) ? 'ArrowFunctionExpression' : 'FunctionExpression',
          id: fnName ? { name: fnName } : undefined,
          params: node.parameters ? node.parameters.map(() => ({ type: 'Identifier' })) : [],
          body: { type: 'BlockStatement', body: [] },
          loc: {
            start: { line: startLine },
            end: { line: endLine }
          },
          complexity,
          nestingDepth: maxNesting
        };

        simplifiedAst.body.push(functionNode);
      }

      ts.forEachChild(node, visit);
    }

    visit(sourceFile);

    return simplifiedAst;
  } catch (error) {
    console.error('Error parsing TypeScript file:', error);
    return { type: 'Program', body: [] };
  }
}

export async function analyzeFileComplexity(filePath: string): Promise<FileComplexityMetrics> {
  try {
    const content = await fs.readFile(filePath, 'utf8');
    const extension = path.extname(filePath);

    // Choose the appropriate parser based on file extension
    let ast: AstNode;

    if (extension === '.ts' || extension === '.tsx') {
      // Use TypeScript parser for .ts and .tsx files
      ast = parseTypeScriptFile(content);
    } else {
      // Use espree for JavaScript files
      try {
        const parserOptions: espree.Options = {
          ecmaVersion: 2022,
          sourceType: 'module',
          loc: true,
          ecmaFeatures: {
            jsx: extension === '.jsx'
          }
        };

        ast = espree.parse(content, parserOptions) as AstNode;
      } catch (parseError) {
        console.error(`Parsing error in ${filePath}: ${parseError instanceof Error ? parseError.message : String(parseError)}`);
        return {
          avgComplexity: '0',
          maxComplexity: 0,
          avgNestingDepth: '0',
          maxNestingDepth: 0,
          avgFunctionSize: '0',
          avgParams: '0',
          functionCount: 0,
          complexityScore: 0,
          complexityRating: 'N/A',
          functions: [],
          lineCount: 0,
          codeSmells: { magicNumbers: 0, callbackHell: 0, godFiles: 0, excessiveParameters: 0 }
        };
      }
    }

    // Analyze the functions in the file
    const functions = analyzeFunctions(ast);
    const contentLines = content.split('\n');

    // Generate duplicate code hashes
    functions.forEach(fn => {
      if (fn.lineCount >= 3 && fn.startLine > 0 && fn.endLine > 0) {
        // Extract exact code and strip whitespace for agnostic comparison
        let codeBlock = contentLines.slice(fn.startLine - 1, fn.endLine).join('\n');

        // Strip out varying function names robustly using regex
        codeBlock = codeBlock.replace(/function\s+[a-zA-Z0-9_$]+/g, 'function anon');
        codeBlock = codeBlock.replace(/(const|let|var)\s+[a-zA-Z0-9_$]+\s*=\s*(async\s*)?\(/g, '$1 anon = $2(');

        fn.hash = codeBlock.replace(/\s+/g, '');
      }
    });

    let magicNumbers = 0;
    estraverse.traverse(ast as EstreeNode, {
      enter(rawNode: EstreeNode) {
        const node = rawNode as AstNode;
        if (node.type === 'Literal' && typeof node.value === 'number') {
          // A magic number could be considered > 10
          if (node.value > 10 || node.value < -10) {
            magicNumbers++;
          }
        }
      }
    });

    // Check for god file (> 500 lines)
    const lineCount = contentLines.length;
    const godFiles = lineCount > 500 ? 1 : 0;

    let callbackHell = 0;
    let excessiveParameters = 0;
    functions.forEach(fn => {
      if (fn.nestingDepth > 3) callbackHell++;
      if (fn.paramCount > 4) excessiveParameters++;
    });

    if (functions.length === 0) {
      return {
        avgComplexity: '0',
        maxComplexity: 0,
        avgNestingDepth: '0',
        maxNestingDepth: 0,
        avgFunctionSize: '0',
        avgParams: '0',
        functionCount: 0,
        complexityScore: 0,
        complexityRating: 'N/A',
        functions: [],
        lineCount,
        codeSmells: { magicNumbers, callbackHell, godFiles, excessiveParameters }
      };
    }

    // Calculate average and maximum values
    const totalComplexity = functions.reduce((sum, fn) => sum + fn.complexity, 0);
    const maxComplexity = Math.max(...functions.map(fn => fn.complexity));

    const totalNestingDepth = functions.reduce((sum, fn) => sum + fn.nestingDepth, 0);
    const maxNestingDepth = Math.max(...functions.map(fn => fn.nestingDepth));

    const totalLineCount = functions.reduce((sum, fn) => sum + fn.lineCount, 0);
    const totalParams = functions.reduce((sum, fn) => sum + fn.paramCount, 0);

    const avgComplexity = totalComplexity / functions.length;
    const avgNestingDepth = totalNestingDepth / functions.length;
    const avgFunctionSize = totalLineCount / functions.length;
    const avgParams = totalParams / functions.length;

    // Calculate a complexity score (0-100, higher means more complex)
    const complexityWeight = 0.4;
    const nestingWeight = 0.3;
    const sizeWeight = 0.2;
    const paramsWeight = 0.1;

    // Normalized scores (0-100)
    const complexityScore = Math.min((avgComplexity / 10) * 100, 100);
    const nestingScore = Math.min((avgNestingDepth / 5) * 100, 100);
    const sizeScore = Math.min((avgFunctionSize / 30) * 100, 100);
    const paramsScore = Math.min((avgParams / 6) * 100, 100);

    const totalScore = (complexityScore * complexityWeight) +
      (nestingScore * nestingWeight) +
      (sizeScore * sizeWeight) +
      (paramsScore * paramsWeight);

    // Define complexity rating
    let complexityRating: string;
    if (totalScore < 30) complexityRating = 'Low';
    else if (totalScore < 60) complexityRating = 'Medium';
    else complexityRating = 'High';

    return {
      avgComplexity: avgComplexity.toFixed(1),
      maxComplexity,
      avgNestingDepth: avgNestingDepth.toFixed(1),
      maxNestingDepth,
      avgFunctionSize: avgFunctionSize.toFixed(1),
      avgParams: avgParams.toFixed(1),
      functionCount: functions.length,
      complexityScore: Math.round(totalScore),
      complexityRating,
      functions,
      lineCount,
      codeSmells: { magicNumbers, callbackHell, godFiles, excessiveParameters }
    };
  } catch (error) {
    console.error(`Error analyzing file complexity for ${filePath}:`, error);
    return {
      avgComplexity: '0',
      maxComplexity: 0,
      avgNestingDepth: '0',
      maxNestingDepth: 0,
      avgFunctionSize: '0',
      avgParams: '0',
      functionCount: 0,
      complexityScore: 0,
      complexityRating: 'N/A',
      functions: [],
      lineCount: 0,
      codeSmells: { magicNumbers: 0, callbackHell: 0, godFiles: 0, excessiveParameters: 0 }
    };
  }
}

export async function calculateProjectComplexity(projectPath: string, fileList: string[]): Promise<CodeComplexityMetrics> {
  const jsExtensions = ['.js', '.jsx', '.ts', '.tsx'];
  const jsFiles = fileList.filter(file => jsExtensions.includes(path.extname(file)));

  if (jsFiles.length === 0) {
    return {
      analyzedFiles: 0,
      avgComplexity: '0.0',
      maxComplexity: 0,
      avgNestingDepth: '0.0',
      maxNestingDepth: 0,
      avgFunctionSize: '0.0',
      totalFunctions: 0,
      complexFiles: 0,
      overallComplexity: 'N/A',
      codeSmells: { magicNumbers: 0, callbackHell: 0, godFiles: 0, excessiveParameters: 0 },
      duplicateCode: { totalClones: 0, totalDuplicateLines: 0, clones: [] },
      topComplexFunctions: [],
      godFileList: []
    };
  }

  let totalComplexity = 0;
  let totalNestingDepth = 0;
  let totalFunctionSize = 0;
  let maxComplexityGlobal = 0;
  let maxNestingDepthGlobal = 0;
  let totalFunctions = 0;
  let complexFiles = 0;

  let totalSmells = { magicNumbers: 0, callbackHell: 0, godFiles: 0, excessiveParameters: 0 };
  const globalFunctionHashes = new Map<string, Array<{ filePath: string; startLine: number; endLine: number; functionName: string }>>();
  const topComplexFunctions: FunctionComplexityHotspot[] = [];
  const godFileList: GodFileHotspot[] = [];

  for (const file of jsFiles) {
    const filePath = path.join(projectPath, file);
    const metrics = await analyzeFileComplexity(filePath);

    if (metrics.codeSmells.godFiles > 0) {
      godFileList.push({
        file,
        lines: metrics.lineCount ?? 0
      });
    }

    // Track for clones and function-level hotspots
    metrics.functions.forEach(fn => {
      topComplexFunctions.push({
        file,
        name: fn.name,
        startLine: fn.startLine,
        endLine: fn.endLine,
        cyclomaticComplexity: fn.complexity,
        maxNestingDepth: fn.nestingDepth,
        paramCount: fn.paramCount,
        length: fn.lineCount
      });

      if (fn.hash) {
        let entries = globalFunctionHashes.get(fn.hash);
        if (!entries) {
          entries = [];
          globalFunctionHashes.set(fn.hash, entries);
        }
        entries.push({
          filePath: file,
          startLine: fn.startLine,
          endLine: fn.endLine,
          functionName: fn.name
        });
      }
    });

    totalComplexity += parseFloat(metrics.avgComplexity) * metrics.functionCount;
    totalNestingDepth += parseFloat(metrics.avgNestingDepth) * metrics.functionCount;
    totalFunctionSize += parseFloat(metrics.avgFunctionSize) * metrics.functionCount;
    maxComplexityGlobal = Math.max(maxComplexityGlobal, metrics.maxComplexity);
    maxNestingDepthGlobal = Math.max(maxNestingDepthGlobal, metrics.maxNestingDepth);
    totalFunctions += metrics.functionCount;

    totalSmells.magicNumbers += metrics.codeSmells.magicNumbers;
    totalSmells.callbackHell += metrics.codeSmells.callbackHell;
    totalSmells.godFiles += metrics.codeSmells.godFiles;
    totalSmells.excessiveParameters += metrics.codeSmells.excessiveParameters;

    if (metrics.complexityRating === 'High') {
      complexFiles++;
    }
  }

  topComplexFunctions.sort((a, b) => {
    if (b.cyclomaticComplexity !== a.cyclomaticComplexity) {
      return b.cyclomaticComplexity - a.cyclomaticComplexity;
    }
    if (b.maxNestingDepth !== a.maxNestingDepth) {
      return b.maxNestingDepth - a.maxNestingDepth;
    }
    if (b.length !== a.length) {
      return b.length - a.length;
    }
    if (a.file !== b.file) {
      return a.file.localeCompare(b.file);
    }
    return a.startLine - b.startLine;
  });

  godFileList.sort((a, b) => {
    if (b.lines !== a.lines) {
      return b.lines - a.lines;
    }
    return a.file.localeCompare(b.file);
  });

  // Calculate project averages
  const avgComplexity = totalFunctions > 0 ? (totalComplexity / totalFunctions).toFixed(1) : '0.0';
  const avgNestingDepth = totalFunctions > 0 ? (totalNestingDepth / totalFunctions).toFixed(1) : '0.0';
  const avgFunctionSize = totalFunctions > 0 ? (totalFunctionSize / totalFunctions).toFixed(1) : '0.0';

  // Determine overall complexity
  let overallComplexity: string;
  const complexFilesPercentage = (complexFiles / jsFiles.length) * 100;

  if (parseFloat(avgComplexity) < 4 && complexFilesPercentage < 10) {
    overallComplexity = 'Low';
  } else if (parseFloat(avgComplexity) < 8 && complexFilesPercentage < 25) {
    overallComplexity = 'Medium';
  } else {
    overallComplexity = 'High';
  }

  // Calculate global duplication metrics
  const clones: DuplicateClone[] = [];
  let totalDuplicateLines = 0;
  for (const instances of globalFunctionHashes.values()) {
    if (instances.length > 1) {
      const lines = instances[0].endLine - instances[0].startLine + 1;
      clones.push({ lines, instances });
      totalDuplicateLines += lines * (instances.length - 1);
    }
  }

  return {
    analyzedFiles: jsFiles.length,
    avgComplexity,
    maxComplexity: maxComplexityGlobal,
    avgNestingDepth,
    maxNestingDepth: maxNestingDepthGlobal,
    avgFunctionSize,
    totalFunctions,
    complexFiles,
    overallComplexity,
    codeSmells: totalSmells,
    duplicateCode: {
      totalClones: clones.length,
      totalDuplicateLines,
      clones
    },
    topComplexFunctions,
    godFileList
  };
}