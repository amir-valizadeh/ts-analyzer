// src/table-formatter.ts
/**
 * Simple table formatter that handles ANSI color codes correctly
 */
export function formatTable(data: Array<Record<string, unknown>>, options?: { title?: string }): void {
    if (!data || data.length === 0) {
        console.log('No data to display');
        return;
    }

    if (options?.title) {
        console.log(`\n${options.title}`);
    }

    const allKeys: Set<string> = new Set<string>();
    data.forEach((item: Record<string, unknown>): void => {
        Object.keys(item).forEach((key: string): void => {
            allKeys.add(key);
        });
    });
    const headers: string[] = Array.from(allKeys);

    const getVisibleLength = (str: string): number => {
        return str.replace(/\x1B\[[0-9;]*m/g, '').length;
    };

    const colWidths: Record<string, number> = {};
    headers.forEach((header: string): void => {
        colWidths[header] = header.length;
        data.forEach((row: Record<string, unknown>): void => {
            const value: string = row[header] !== undefined ? String(row[header]) : '';
            colWidths[header] = Math.max(colWidths[header], getVisibleLength(value));
        });
    });

    const padString = (str: string, length: number, padChar: string = ' '): string => {
        const visibleLength: number = getVisibleLength(str);
        const paddingNeeded: number = Math.max(0, length - visibleLength);
        return str + padChar.repeat(paddingNeeded);
    };

    let headerRow: string = '│ ';
    let separator: string = '├─';
    let topBorder: string = '┌─';
    let bottomBorder: string = '└─';

    headers.forEach((header: string, index: number): void => {
        const isLast: boolean = index === headers.length - 1;
        const width: number = colWidths[header];
        headerRow += padString(header, width) + (isLast ? ' │' : ' │ ');
        separator += '─'.repeat(width) + (isLast ? '─┤' : '─┼─');
        topBorder += '─'.repeat(width) + (isLast ? '─┐' : '─┬─');
        bottomBorder += '─'.repeat(width) + (isLast ? '─┘' : '─┴─');
    });

    console.log(topBorder);
    console.log(headerRow);
    console.log(separator);

    data.forEach((row: Record<string, unknown>): void => {
        let dataRow: string = '│ ';
        headers.forEach((header: string, index: number): void => {
            const isLast: boolean = index === headers.length - 1;
            const value: string = row[header] !== undefined ? String(row[header]) : '';
            dataRow += padString(value, colWidths[header]) + (isLast ? ' │' : ' │ ');
        });
        console.log(dataRow);
    });

    console.log(bottomBorder);
}
