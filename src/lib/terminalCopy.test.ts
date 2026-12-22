import { describe, expect, it } from "vitest";
import { extractTabbedSelection, restoreTabsFromRawLines, type CopyCell, type CopyLine } from "./terminalCopy";

type FakeCell = { code: number; chars: string; width: number };

function cell(code: number, chars: string, width = 1): FakeCell {
  return { code, chars, width };
}

function makeLine(cells: FakeCell[], wrapped = false): CopyLine {
  return {
    isWrapped: wrapped,
    length: cells.length,
    getCell(x: number) {
      const c = cells[x];
      if (!c) return undefined;
      return {
        getCode: () => c.code,
        getChars: () => c.chars,
        getWidth: () => c.width,
      } as CopyCell;
    },
    translateToString(trimRight = false, startColumn = 0, endColumn = cells.length, outColumns?: number[]) {
      let end = Math.min(endColumn, cells.length);
      if (trimRight) {
        while (end > 0) {
          const c = cells[end - 1];
          if (!c) break;
          if (c.width === 0) {
            end -= 1;
            continue;
          }
          if (c.code === 0) end -= 1;
          else break;
        }
      }
      let result = "";
      if (outColumns) outColumns.length = 0;
      let x = startColumn;
      while (x < end) {
        const c = cells[x];
        if (!c) break;
        if (c.width === 0) {
          x += 1;
          continue;
        }
        const chars = c.code === 0 ? " " : c.chars;
        result += chars;
        if (outColumns) {
          for (let i = 0; i < chars.length; i += 1) outColumns.push(x);
        }
        x += c.width;
      }
      if (outColumns) outColumns.push(x);
      return result;
    },
  };
}

function writeCells(cells: FakeCell[], text: string): void {
  for (const ch of text) {
    const width = ch.charCodeAt(0) > 0x2e7f ? 2 : 1;
    cells.push(cell(ch.charCodeAt(0), ch, width));
    if (width === 2) cells.push(cell(0, "", 0));
  }
}

function buildCells(fields: string[], literalSpaces = false): FakeCell[] {
  const cells: FakeCell[] = [];
  fields.forEach((field, index) => {
    if (index > 0) {
      if (literalSpaces) {
        writeCells(cells, "  ");
      } else {
        const nextStop = (Math.floor(cells.length / 8) + 1) * 8;
        while (cells.length < nextStop) cells.push(cell(0, "", 1));
      }
    }
    writeCells(cells, field);
  });
  return cells;
}

describe("terminal copy tab restoration", () => {
  it("restores tab characters from empty cell gaps and keeps literal spaces", () => {
    const cells = buildCells(["CentOS", "ipmi-host", "Dell", "G3K9ZQ2"]);
    const plain = makeLine(cells).translateToString(true);
    const result = extractTabbedSelection(
      (y) => (y === 0 ? makeLine(cells) : undefined),
      { start: { x: 0, y: 0 }, end: { x: cells.length, y: 0 } },
      plain,
    );
    expect(result).toBe("CentOS\tipmi-host\tDell\tG3K9ZQ2");
    const spaced = buildCells(["A", "B"], true);
    const spacedPlain = makeLine(spaced).translateToString(true);
    expect(
      extractTabbedSelection(
        () => makeLine(spaced),
        { start: { x: 0, y: 0 }, end: { x: spaced.length, y: 0 } },
        spacedPlain,
      ),
    ).toBe(spacedPlain);
  });

  it("handles wide characters and wrapped lines", () => {
    const wideCells = buildCells(["固态sys盘", "4T * 2"]);
    const widePlain = makeLine(wideCells).translateToString(true);
    expect(
      extractTabbedSelection(
        () => makeLine(wideCells),
        { start: { x: 0, y: 0 }, end: { x: wideCells.length, y: 0 } },
        widePlain,
      ),
    ).toBe("固态sys盘\t4T * 2");

    const line1 = makeLine(buildCells(["AAAA"]));
    const line2 = makeLine(buildCells(["BBBB"]), true);
    const lines = [line1, line2];
    const plainText = line1.translateToString(true) + line2.translateToString(true);
    expect(
      extractTabbedSelection((y) => lines[y], { start: { x: 0, y: 0 }, end: { x: 4, y: 1 } }, plainText),
    ).toBe("AAAABBBB");
  });

  it("falls back when the selection coordinates do not match plain text", () => {
    const cells = buildCells(["A", "B"]);
    expect(
      extractTabbedSelection(
        () => makeLine(cells),
        { start: { x: 0, y: 0 }, end: { x: cells.length, y: 0 } },
        "different",
      ),
    ).toBeNull();
  });

  it("restores exact tabs from raw output lines even after reflow", () => {
    const raw = [
      "root@host:/# clear",
      "Ubuntu\tipmi-9fcced011031-c3c4\tDell\tDJB2BC2",
    ];
    // xterm merges wrapped physical rows into one logical line in getSelection().
    const selected = "Ubuntu  ipmi-9fcced011031-c3c4  Dell   DJB2BC2";
    const fallback = "Ubuntu\tipmi-9fcced011031-c3c4\tDell\tDJB2BC2";
    expect(restoreTabsFromRawLines(selected, raw, fallback)).toBe(
      "Ubuntu\tipmi-9fcced011031-c3c4\tDell\tDJB2BC2",
    );
  });

  it("matches multi-line selections, strips ANSI codes, and keeps unmatched lines", () => {
    const raw = [
      "\u001b[32mUbuntu\tipmi-9fcced011031-c3c4\tDell\u001b[0m",
      "not selected output",
    ];
    const selected = "Ubuntu  ipmi-9fcced011031-c3c4  Dell\nplain fallback";
    expect(restoreTabsFromRawLines(selected, raw, "Ubuntu\tipmi-9fcced011031-c3c4\tDell\ncell fallback")).toBe(
      "Ubuntu\tipmi-9fcced011031-c3c4\tDell\ncell fallback",
    );
    // A partial selection must not be replaced by a longer raw line.
    expect(restoreTabsFromRawLines("Ubuntu  ipmi-9fcced011031-c3c4", raw, "x")).toBe("x");
  });
});
