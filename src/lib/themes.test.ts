import { describe, expect, it } from "vitest";
import { THEMES, getTheme, isThemeId, terminalThemeFor } from "./themes";

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const value = parseInt(full, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const linear = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(hexToRgb(foreground));
  const b = relativeLuminance(hexToRgb(background));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function blendRgbaOver(rgba: string, background: string): string {
  const match = rgba.match(/^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/);
  if (!match) throw new Error("Expected rgba color, got: " + rgba);
  const fg = [Number(match[1]), Number(match[2]), Number(match[3])];
  const alpha = Number(match[4]);
  const bg = hexToRgb(background);
  const mixed = fg.map((channel, index) => Math.round(channel * alpha + bg[index] * (1 - alpha)));
  return "#" + mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("");
}

describe("themes", () => {
  it("defines distinct terminal and UI palettes for every theme", () => {
    expect(THEMES.length).toBe(10);
    expect(new Set(THEMES.map((theme) => theme.id)).size).toBe(THEMES.length);
    for (const theme of THEMES) {
      expect(theme.terminal.background).toBeTruthy();
      expect(theme.terminal.foreground).toBeTruthy();
      expect(theme.terminal.green).toBeTruthy();
      expect(theme.ui.bgApp).toBeTruthy();
      expect(theme.ui.text).toBeTruthy();
      expect(theme.ui.accent).toBeTruthy();
    }
    expect(isThemeId("tokyo-night")).toBe(true);
    expect(isThemeId("dracula")).toBe(true);
    expect(isThemeId("seasalt-dawn")).toBe(true);
    expect(isThemeId("unknown")).toBe(false);
    expect(getTheme("unknown").id).toBe("dark");
    expect(terminalThemeFor("dracula").background).toBe("#282a36");
    expect(terminalThemeFor("solarized-light").foreground).toBe("#657b83");
    // Existing themes keep the shared derivation untouched by the optional overrides.
    expect(getTheme("dark").ui.bgHover).toBe("rgba(148, 163, 184, 0.08)");
    expect(getTheme("light").ui.borderStrong).toBe("rgba(15, 23, 42, 0.2)");
    expect(getTheme("solarized-light").ui.accentSoft).toBe("rgba(38, 139, 210, 0.1)");
  });

  it("defines the seasalt-dawn warm light theme with a complete terminal palette", () => {
    expect(isThemeId("seasalt-dawn")).toBe(true);
    const theme = getTheme("seasalt-dawn");
    expect(theme.id).toBe("seasalt-dawn");
    expect(theme.label).toBe("海盐晨光");
    expect(theme.mode).toBe("light");
    expect(theme.ui.bgApp).toBe("#f2ebdd");
    expect(theme.ui.accent).toBe("#1e6764");
    expect(theme.ui.purple).toBe("#964322"); // terracotta replaces neon purple in this theme
    expect(terminalThemeFor("seasalt-dawn").background).toBe("#faf6ec");
    expect(terminalThemeFor("seasalt-dawn").foreground).toBe("#213b3a");
    expect(theme.terminal.cursor).toBe("#c25b2d");

    const keyColors = [
      theme.ui.accent,
      theme.ui.purple,
      theme.ui.success,
      theme.ui.warning,
      theme.ui.danger,
      theme.ui.text,
      theme.ui.textSecondary,
      theme.terminal.background,
      theme.terminal.foreground,
      theme.terminal.cursor ?? "",
    ];
    expect(new Set(keyColors).size).toBe(keyColors.length);

    const ansiKeys = [
      "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
      "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
    ] as const;
    for (const key of ansiKeys) {
      expect(theme.terminal[key], "ANSI " + key).toBeTruthy();
    }
    expect(new Set(ansiKeys.map((key) => theme.terminal[key])).size).toBe(16);
  });

  it("keeps seasalt-dawn readable on warm paper and in the terminal", () => {
    const theme = getTheme("seasalt-dawn");
    const ui = theme.ui;
    const surfaces = [ui.bgApp, ui.bgSidebar, ui.bgTopbar, ui.bgTabbar, ui.bgTerminal, ui.bgElevated, ui.bgModal, ui.bgInput];
    const textRoles: Array<[string, string]> = [
      ["text", ui.text],
      ["textSecondary", ui.textSecondary],
      ["textMuted", ui.textMuted],
      ["accent", ui.accent],
      ["success", ui.success],
      ["warning", ui.warning],
      ["danger", ui.danger],
      ["purple", ui.purple],
    ];
    for (const [name, color] of textRoles) {
      for (const surface of surfaces) {
        expect(contrastRatio(color, surface), name + " on " + surface).toBeGreaterThanOrEqual(4.5);
      }
    }
    for (const surface of surfaces) {
      expect(contrastRatio(ui.accent, surface), "focus ring on " + surface).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(ui.borderStrong, surface), "strong border on " + surface).toBeGreaterThanOrEqual(3);
    }
    expect(contrastRatio(ui.accentContrast, ui.accent), "accent contrast on accent").toBeGreaterThanOrEqual(4.5);

    const softRoles: Array<[string, string, string]> = [
      ["accent", ui.accent, ui.accentSoft],
      ["success", ui.success, ui.successSoft],
      ["warning", ui.warning, ui.warningSoft],
      ["danger", ui.danger, ui.dangerSoft],
      ["purple", ui.purple, ui.purpleSoft],
    ];
    for (const [name, color, soft] of softRoles) {
      for (const surface of surfaces) {
        const blended = blendRgbaOver(soft, surface);
        expect(contrastRatio(color, blended), name + " on " + name + "Soft over " + surface).toBeGreaterThanOrEqual(4.5);
      }
    }

    const term = theme.terminal;
    const bg = term.background!;
    expect(contrastRatio(term.foreground!, bg), "terminal foreground").toBeGreaterThanOrEqual(4.5);
    const ansiKeys = [
      "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
      "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
    ] as const;
    for (const key of ansiKeys) {
      expect(contrastRatio(term[key]!, bg), "terminal " + key).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(term.cursor ?? ui.accent, bg), "terminal cursor").toBeGreaterThanOrEqual(3);
    expect(contrastRatio(term.cursorAccent ?? bg, term.cursor ?? ui.accent), "terminal cursor accent").toBeGreaterThanOrEqual(3);
  });
});
