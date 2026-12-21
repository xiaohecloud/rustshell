export interface CopyCell {
  getCode(): number;
  getChars(): string;
  getWidth(): number;
}

export interface CopyLine {
  readonly isWrapped: boolean;
  readonly length: number;
  getCell(x: number): CopyCell | undefined;
  translateToString(trimRight?: boolean, startColumn?: number, endColumn?: number, outColumns?: number[]): string;
}

export interface CopyPosition {
  start: { x: number; y: number };
  end: { x: number; y: number };
}

function selectionEol(): string {
  return typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent) ? "\r\n" : "\n";
}

function trimmedLength(line: CopyLine): number {
  let limit = line.length;
  while (limit > 0) {
    const cell = line.getCell(limit - 1);
    if (!cell) {
      limit -= 1;
      continue;
    }
    if (cell.getWidth() === 0) return limit;
    if (cell.getCode() === 0) limit -= 1;
    else break;
  }
  return limit;
}

function segmentText(line: CopyLine, startCol: number, endCol: number | undefined, restoreTabs: boolean): string {
  const rawEnd = endCol === undefined ? line.length : Math.min(endCol, line.length);
  const limit = Math.min(rawEnd, trimmedLength(line));
  let result = "";
  let col = startCol;
  while (col < limit) {
    const cell = line.getCell(col);
    if (!cell) break;
    const width = cell.getWidth();
    if (width === 0) {
      col += 1;
      continue;
    }
    if (cell.getCode() === 0) {
      let runEnd = col;
      while (runEnd < limit) {
        const next = line.getCell(runEnd);
        if (!next) break;
        const nextWidth = next.getWidth();
        if (nextWidth === 0) {
          runEnd += 1;
          continue;
        }
        if (next.getCode() !== 0) break;
        runEnd += 1;
      }
      if (restoreTabs) {
        let pos = col;
        while (pos < runEnd) {
          const nextStop = (Math.floor(pos / 8) + 1) * 8;
          if (nextStop <= runEnd) {
            result += "\t";
            pos = nextStop;
          } else {
            result += " ".repeat(runEnd - pos);
            pos = runEnd;
          }
        }
      } else {
        result += " ".repeat(runEnd - col);
      }
      col = runEnd;
      continue;
    }
    result += cell.getChars();
    col += width;
  }
  return result;
}

/**
 * Rebuilds the selected text from xterm's buffer cells. Tab characters in terminal
 * output are rendered as empty cells; when a selection is copied, runs of empty
 * cells aligned to 8-column tab stops are restored as tabs so spreadsheet apps
 * such as Yuque/Excel split the columns again.
 *
 * Returns null if the cell-based extraction does not match xterm's own selection
 * text (e.g. word/column selections), so callers can fall back to getSelection().
 */
export function extractTabbedSelection(
  getLine: (y: number) => CopyLine | undefined,
  position: CopyPosition,
  plainSelection?: string,
): string | null {
  let start = { x: position.start.x, y: position.start.y };
  let end = { x: position.end.x, y: position.end.y };
  if (start.y > end.y || (start.y === end.y && start.x > end.x)) {
    const tmp = start;
    start = end;
    end = tmp;
  }
  const build = (restoreTabs: boolean): string => {
    const result: string[] = [];
    const firstLine = getLine(start.y);
    if (!firstLine) return "";
    result.push(segmentText(firstLine, start.x, start.y === end.y ? end.x : undefined, restoreTabs));
    for (let row = start.y + 1; row <= end.y - 1; row += 1) {
      const line = getLine(row);
      if (!line) continue;
      const text = segmentText(line, 0, undefined, restoreTabs);
      if (line.isWrapped && result.length > 0) result[result.length - 1] += text;
      else result.push(text);
    }
    if (start.y !== end.y) {
      const lastLine = getLine(end.y);
      if (lastLine) {
        const text = segmentText(lastLine, 0, end.x, restoreTabs);
        if (lastLine.isWrapped && result.length > 0) result[result.length - 1] += text;
        else result.push(text);
      }
    }
    return result.map((line) => line.replace(/\u00a0/g, " ")).join(selectionEol());
  };
  try {
    const plainFromCells = build(false);
    if (plainSelection !== undefined && plainFromCells !== plainSelection) return null;
    return build(true);
  } catch {
    return null;
  }
}
