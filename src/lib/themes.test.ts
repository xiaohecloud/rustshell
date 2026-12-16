import { describe, expect, it } from "vitest";
import { THEMES, getTheme, isThemeId, terminalThemeFor } from "./themes";

describe("themes", () => {
  it("defines distinct terminal and UI palettes for every theme", () => {
    expect(THEMES.length).toBeGreaterThanOrEqual(9);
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
    expect(isThemeId("unknown")).toBe(false);
    expect(getTheme("unknown").id).toBe("dark");
    expect(terminalThemeFor("dracula").background).toBe("#282a36");
    expect(terminalThemeFor("solarized-light").foreground).toBe("#657b83");
  });
});
