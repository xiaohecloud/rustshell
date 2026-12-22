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

function previousCellWidth(line: CopyLine, col: number): number {
  let index = col - 1;
  while (index >= 0) {
    const cell = line.getCell(index);
    if (!cell) return 0;
    if (cell.getWidth() === 0) {
      index -= 1;
      continue;
    }
    return cell.getWidth();
  }
  return 0;
}

function segmentText(
  line: CopyLine,
  startCol: number,
  endCol: number | undefined,
  restoreTabs: boolean,
  wrappedTail: boolean,
): string {
  const rawEnd = endCol === undefined ? line.length : Math.min(endCol, line.length);
  const limit = restoreTabs && wrappedTail ? rawEnd : Math.min(rawEnd, trimmedLength(line));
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
        if (wrappedTail && runEnd === limit && limit === line.length) {
          // Empty cells at the end of a wrapped row usually come from tabs/cursor
          // movement. A single leftover cell after a double-width glyph is just
          // wrap padding though, not a column separator.
          if (!(runEnd - col === 1 && previousCellWidth(line, col) === 2)) {
            result += "\t".repeat(Math.max(1, Math.ceil((runEnd - col) / 8)));
          }
        } else if (wrappedTail && runEnd === line.length - 1) {
          // A tab that jumps to the last column leaves a gap immediately before
          // content at cols - 1; the next character wraps after that column.
          result += "\t";
        } else {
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
    const firstWrappedTail = start.y !== end.y && Boolean(getLine(start.y + 1)?.isWrapped);
    result.push(segmentText(firstLine, start.x, start.y === end.y ? end.x : undefined, restoreTabs, firstWrappedTail));
    for (let row = start.y + 1; row <= end.y - 1; row += 1) {
      const line = getLine(row);
      if (!line) continue;
      const wrappedTail = Boolean(getLine(row + 1)?.isWrapped);
      const text = segmentText(line, 0, undefined, restoreTabs, wrappedTail);
      if (line.isWrapped && result.length > 0) result[result.length - 1] += text;
      else result.push(text);
    }
    if (start.y !== end.y) {
      const lastLine = getLine(end.y);
      if (lastLine) {
        const text = segmentText(lastLine, 0, end.x, restoreTabs, false);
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

const ANSI_PATTERN = /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*)?\u0007)|(?:(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

export function stripTerminalFormatting(text: string): string {
  return text
    .replace(ANSI_PATTERN, "")
    .replace(/\r/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

function nonWhitespaceSignature(text: string): string {
  return stripTerminalFormatting(text).replace(/\s+/g, "");
}

/**
 * Restores exact tabs/spaces on selected logical lines by matching them against
 * raw output lines captured from the PTY. This works even after xterm reflowed
 * wrapped rows on resize, where cell positions no longer align to tab stops.
 * Lines without a match keep the cell-based fallback text.
 */
export function restoreTabsFromRawLines(selectedText: string, rawLines: string[], fallbackText?: string): string {
  const eol = selectedText.includes("\r\n") ? "\r\n" : "\n";
  const selectedLines = selectedText.split(/\r?\n/);
  const fallbackLines = fallbackText !== undefined ? fallbackText.split(/\r?\n/) : null;
  const usableFallback = fallbackLines && fallbackLines.length === selectedLines.length ? fallbackLines : null;
  const signatures = rawLines.map((line) => nonWhitespaceSignature(line));
  const cleanedRaw = rawLines.map((line) => stripTerminalFormatting(line).replace(/\s+$/, ""));
  const result = selectedLines.map((line, index) => {
    const signature = nonWhitespaceSignature(line);
    if (signature) {
      for (let i = signatures.length - 1; i >= 0; i -= 1) {
        if (signatures[i] === signature) return cleanedRaw[i];
      }
    }
    return usableFallback ? usableFallback[index] : line;
  });
  return result.join(eol);
}
