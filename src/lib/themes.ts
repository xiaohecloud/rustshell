import type { ITheme } from "@xterm/xterm";
import type { ThemeId } from "../types";

export interface ThemeUi {
  bgApp: string;
  bgSidebar: string;
  bgTopbar: string;
  bgTabbar: string;
  bgTerminal: string;
  bgElevated: string;
  bgModal: string;
  bgInput: string;
  bgHover: string;
  bgHoverStrong: string;
  bgActive: string;
  bgChip: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentStrong: string;
  accentSoft: string;
  accentContrast: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  purple: string;
  purpleSoft: string;
  shadowSm: string;
  shadowLg: string;
  backdrop: string;
  gridLine: string;
  glowA: string;
  glowB: string;
}

export interface RustTheme {
  id: ThemeId;
  label: string;
  mode: "dark" | "light";
  ui: ThemeUi;
  terminal: ITheme;
}

type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  const clean = hex.replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const value = parseInt(full, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function rgba(rgb: Rgb, alpha: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

interface CoreTheme {
  id: ThemeId;
  label: string;
  mode: "dark" | "light";
  surfaces: {
    bgApp: string;
    bgSidebar: string;
    bgTopbar: string;
    bgTabbar: string;
    bgTerminal: string;
    bgElevated: string;
    bgModal: string;
    bgInput: string;
  };
  text: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentContrast: string;
  success: string;
  warning: string;
  danger: string;
  purple: string;
  term: {
    bg: string;
    fg: string;
    cursor?: string;
    selection?: string;
    black: string;
    red: string;
    green: string;
    yellow: string;
    blue: string;
    magenta: string;
    cyan: string;
    white: string;
    brightBlack: string;
    brightRed: string;
    brightGreen: string;
    brightYellow: string;
    brightBlue: string;
    brightMagenta: string;
    brightCyan: string;
    brightWhite: string;
  };
  /** Optional per-theme UI token overrides (keeps the shared derivation intact for the other themes). */
  uiOverrides?: Partial<ThemeUi>;
  /** Optional per-theme terminal token overrides (for example warm scrollbar colors). */
  terminalOverrides?: Partial<ITheme>;
}

function buildTheme(core: CoreTheme): RustTheme {
  const dark = core.mode === "dark";
  const accentRgb = hexToRgb(core.accent);
  const purpleRgb = hexToRgb(core.purple);
  const ui: ThemeUi = {
    ...core.surfaces,
    bgHover: dark ? "rgba(148, 163, 184, 0.08)" : "rgba(15, 23, 42, 0.055)",
    bgHoverStrong: dark ? "rgba(148, 163, 184, 0.14)" : "rgba(15, 23, 42, 0.09)",
    bgActive: rgba(accentRgb, dark ? 0.12 : 0.1),
    bgChip: dark ? "rgba(148, 163, 184, 0.08)" : "rgba(15, 23, 42, 0.055)",
    border: dark ? "rgba(148, 163, 184, 0.13)" : "rgba(15, 23, 42, 0.1)",
    borderStrong: dark ? "rgba(148, 163, 184, 0.24)" : "rgba(15, 23, 42, 0.2)",
    text: core.text,
    textSecondary: core.textSecondary,
    textMuted: core.textMuted,
    accent: core.accent,
    accentStrong: core.accent,
    accentSoft: rgba(accentRgb, dark ? 0.14 : 0.1),
    accentContrast: core.accentContrast,
    success: core.success,
    successSoft: rgba(hexToRgb(core.success), dark ? 0.14 : 0.12),
    warning: core.warning,
    warningSoft: rgba(hexToRgb(core.warning), dark ? 0.13 : 0.12),
    danger: core.danger,
    dangerSoft: rgba(hexToRgb(core.danger), dark ? 0.13 : 0.1),
    purple: core.purple,
    purpleSoft: rgba(purpleRgb, dark ? 0.14 : 0.1),
    shadowSm: dark ? "0 4px 14px rgba(0, 0, 0, 0.25)" : "0 4px 14px rgba(15, 23, 42, 0.08)",
    shadowLg: dark ? "0 24px 70px rgba(0, 0, 0, 0.55)" : "0 24px 60px rgba(15, 23, 42, 0.18)",
    backdrop: dark ? "rgba(3, 6, 12, 0.62)" : "rgba(15, 23, 42, 0.38)",
    gridLine: dark ? "rgba(148, 163, 184, 0.045)" : "rgba(15, 23, 42, 0.04)",
    glowA: rgba(accentRgb, dark ? 0.14 : 0.15),
    glowB: rgba(purpleRgb, dark ? 0.12 : 0.1),
    ...core.uiOverrides,
  };
  const t = core.term;
  const terminal: ITheme = {
    background: t.bg,
    foreground: t.fg,
    cursor: t.cursor ?? core.accent,
    cursorAccent: t.bg,
    selectionBackground: t.selection ?? rgba(accentRgb, dark ? 0.3 : 0.22),
    selectionInactiveBackground: rgba(accentRgb, dark ? 0.16 : 0.12),
    black: t.black,
    red: t.red,
    green: t.green,
    yellow: t.yellow,
    blue: t.blue,
    magenta: t.magenta,
    cyan: t.cyan,
    white: t.white,
    brightBlack: t.brightBlack,
    brightRed: t.brightRed,
    brightGreen: t.brightGreen,
    brightYellow: t.brightYellow,
    brightBlue: t.brightBlue,
    brightMagenta: t.brightMagenta,
    brightCyan: t.brightCyan,
    brightWhite: t.brightWhite,
    scrollbarSliderBackground: dark ? "rgba(148, 163, 184, 0.18)" : "rgba(15, 23, 42, 0.16)",
    scrollbarSliderHoverBackground: dark ? "rgba(148, 163, 184, 0.32)" : "rgba(15, 23, 42, 0.28)",
    scrollbarSliderActiveBackground: dark ? "rgba(148, 163, 184, 0.42)" : "rgba(15, 23, 42, 0.36)",
    ...core.terminalOverrides,
  };
  return { id: core.id, label: core.label, mode: core.mode, ui, terminal };
}

const CORES: CoreTheme[] = [
  {
    id: "dark",
    label: "深海夜色",
    mode: "dark",
    surfaces: {
      bgApp: "#080b12",
      bgSidebar: "#0b1019",
      bgTopbar: "#0c121d",
      bgTabbar: "#090e17",
      bgTerminal: "#0a0e17",
      bgElevated: "#111827",
      bgModal: "#101725",
      bgInput: "#0b1220",
    },
    text: "#e7edf7",
    textSecondary: "#9ba9c0",
    textMuted: "#66758d",
    accent: "#38bdf8",
    accentContrast: "#05202f",
    success: "#34d399",
    warning: "#fbbf24",
    danger: "#f87171",
    purple: "#a78bfa",
    term: {
      bg: "#0a0e17",
      fg: "#dbe6f3",
      cursor: "#38bdf8",
      black: "#1e293b",
      red: "#f87171",
      green: "#4ade80",
      yellow: "#fbbf24",
      blue: "#60a5fa",
      magenta: "#c084fc",
      cyan: "#22d3ee",
      white: "#e2e8f0",
      brightBlack: "#64748b",
      brightRed: "#fca5a5",
      brightGreen: "#86efac",
      brightYellow: "#fde68a",
      brightBlue: "#93c5fd",
      brightMagenta: "#d8b4fe",
      brightCyan: "#67e8f9",
      brightWhite: "#ffffff",
    },
  },
  {
    id: "light",
    label: "清爽浅色",
    mode: "light",
    surfaces: {
      bgApp: "#eef2f8",
      bgSidebar: "#f5f7fb",
      bgTopbar: "#ffffff",
      bgTabbar: "#e9eef6",
      bgTerminal: "#fbfcfe",
      bgElevated: "#ffffff",
      bgModal: "#ffffff",
      bgInput: "#f4f6fb",
    },
    text: "#0f172a",
    textSecondary: "#46566e",
    textMuted: "#77859b",
    accent: "#0284c7",
    accentContrast: "#ffffff",
    success: "#059669",
    warning: "#b45309",
    danger: "#dc2626",
    purple: "#7c3aed",
    term: {
      bg: "#fbfcfe",
      fg: "#1e293b",
      cursor: "#0284c7",
      black: "#0f172a",
      red: "#dc2626",
      green: "#15803d",
      yellow: "#b45309",
      blue: "#1d4ed8",
      magenta: "#7c3aed",
      cyan: "#0e7490",
      white: "#475569",
      brightBlack: "#64748b",
      brightRed: "#ef4444",
      brightGreen: "#16a34a",
      brightYellow: "#d97706",
      brightBlue: "#2563eb",
      brightMagenta: "#9333ea",
      brightCyan: "#0891b2",
      brightWhite: "#0f172a",
    },
  },
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    mode: "dark",
    surfaces: {
      bgApp: "#16161e",
      bgSidebar: "#1a1b26",
      bgTopbar: "#1a1b26",
      bgTabbar: "#16161e",
      bgTerminal: "#1a1b26",
      bgElevated: "#1f2335",
      bgModal: "#1f2335",
      bgInput: "#16161e",
    },
    text: "#c0caf5",
    textSecondary: "#9aa5ce",
    textMuted: "#565f89",
    accent: "#7aa2f7",
    accentContrast: "#0b1020",
    success: "#9ece6a",
    warning: "#e0af68",
    danger: "#f7768e",
    purple: "#bb9af7",
    term: {
      bg: "#1a1b26",
      fg: "#c0caf5",
      cursor: "#c0caf5",
      selection: "rgba(122, 162, 247, 0.3)",
      black: "#15161e",
      red: "#f7768e",
      green: "#9ece6a",
      yellow: "#e0af68",
      blue: "#7aa2f7",
      magenta: "#bb9af7",
      cyan: "#7dcfff",
      white: "#a9b1d6",
      brightBlack: "#414868",
      brightRed: "#f7768e",
      brightGreen: "#9ece6a",
      brightYellow: "#e0af68",
      brightBlue: "#7aa2f7",
      brightMagenta: "#bb9af7",
      brightCyan: "#7dcfff",
      brightWhite: "#c0caf5",
    },
  },
  {
    id: "catppuccin-mocha",
    label: "Catppuccin Mocha",
    mode: "dark",
    surfaces: {
      bgApp: "#181825",
      bgSidebar: "#11111b",
      bgTopbar: "#1e1e2e",
      bgTabbar: "#11111b",
      bgTerminal: "#1e1e2e",
      bgElevated: "#313244",
      bgModal: "#1e1e2e",
      bgInput: "#181825",
    },
    text: "#cdd6f4",
    textSecondary: "#bac2de",
    textMuted: "#7f849c",
    accent: "#89b4fa",
    accentContrast: "#11111b",
    success: "#a6e3a1",
    warning: "#f9e2af",
    danger: "#f38ba8",
    purple: "#cba6f7",
    term: {
      bg: "#1e1e2e",
      fg: "#cdd6f4",
      cursor: "#f5e0dc",
      selection: "rgba(137, 180, 250, 0.3)",
      black: "#45475a",
      red: "#f38ba8",
      green: "#a6e3a1",
      yellow: "#f9e2af",
      blue: "#89b4fa",
      magenta: "#f5c2e7",
      cyan: "#94e2d5",
      white: "#bac2de",
      brightBlack: "#585b70",
      brightRed: "#f38ba8",
      brightGreen: "#a6e3a1",
      brightYellow: "#f9e2af",
      brightBlue: "#89b4fa",
      brightMagenta: "#f5c2e7",
      brightCyan: "#94e2d5",
      brightWhite: "#a6adc8",
    },
  },
  {
    id: "nord",
    label: "Nord",
    mode: "dark",
    surfaces: {
      bgApp: "#242933",
      bgSidebar: "#2e3440",
      bgTopbar: "#2e3440",
      bgTabbar: "#272c36",
      bgTerminal: "#2e3440",
      bgElevated: "#3b4252",
      bgModal: "#343b49",
      bgInput: "#2b303b",
    },
    text: "#eceff4",
    textSecondary: "#d8dee9",
    textMuted: "#7b88a1",
    accent: "#88c0d0",
    accentContrast: "#2e3440",
    success: "#a3be8c",
    warning: "#ebcb8b",
    danger: "#bf616a",
    purple: "#b48ead",
    term: {
      bg: "#2e3440",
      fg: "#d8dee9",
      cursor: "#d8dee9",
      selection: "rgba(136, 192, 208, 0.3)",
      black: "#3b4252",
      red: "#bf616a",
      green: "#a3be8c",
      yellow: "#ebcb8b",
      blue: "#81a1c1",
      magenta: "#b48ead",
      cyan: "#88c0d0",
      white: "#e5e9f0",
      brightBlack: "#4c566a",
      brightRed: "#bf616a",
      brightGreen: "#a3be8c",
      brightYellow: "#ebcb8b",
      brightBlue: "#81a1c1",
      brightMagenta: "#b48ead",
      brightCyan: "#8fbcbb",
      brightWhite: "#eceff4",
    },
  },
  {
    id: "dracula",
    label: "Dracula",
    mode: "dark",
    surfaces: {
      bgApp: "#21222c",
      bgSidebar: "#282a36",
      bgTopbar: "#282a36",
      bgTabbar: "#21222c",
      bgTerminal: "#282a36",
      bgElevated: "#343746",
      bgModal: "#282a36",
      bgInput: "#21222c",
    },
    text: "#f8f8f2",
    textSecondary: "#c5c8d6",
    textMuted: "#6272a4",
    accent: "#bd93f9",
    accentContrast: "#191a21",
    success: "#50fa7b",
    warning: "#f1fa8c",
    danger: "#ff5555",
    purple: "#ff79c6",
    term: {
      bg: "#282a36",
      fg: "#f8f8f2",
      cursor: "#f8f8f2",
      selection: "rgba(189, 147, 249, 0.3)",
      black: "#21222c",
      red: "#ff5555",
      green: "#50fa7b",
      yellow: "#f1fa8c",
      blue: "#bd93f9",
      magenta: "#ff79c6",
      cyan: "#8be9fd",
      white: "#f8f8f2",
      brightBlack: "#6272a4",
      brightRed: "#ff5555",
      brightGreen: "#50fa7b",
      brightYellow: "#f1fa8c",
      brightBlue: "#bd93f9",
      brightMagenta: "#ff79c6",
      brightCyan: "#8be9fd",
      brightWhite: "#ffffff",
    },
  },
  {
    id: "gruvbox",
    label: "Gruvbox Dark",
    mode: "dark",
    surfaces: {
      bgApp: "#1d2021",
      bgSidebar: "#282828",
      bgTopbar: "#282828",
      bgTabbar: "#1d2021",
      bgTerminal: "#282828",
      bgElevated: "#3c3836",
      bgModal: "#282828",
      bgInput: "#1d2021",
    },
    text: "#ebdbb2",
    textSecondary: "#d5c4a1",
    textMuted: "#a89984",
    accent: "#fabd2f",
    accentContrast: "#282828",
    success: "#b8bb26",
    warning: "#fe8019",
    danger: "#fb4934",
    purple: "#d3869b",
    term: {
      bg: "#282828",
      fg: "#ebdbb2",
      cursor: "#ebdbb2",
      selection: "rgba(250, 189, 47, 0.26)",
      black: "#282828",
      red: "#cc241d",
      green: "#98971a",
      yellow: "#d79921",
      blue: "#458588",
      magenta: "#b16286",
      cyan: "#689d6a",
      white: "#a89984",
      brightBlack: "#928374",
      brightRed: "#fb4934",
      brightGreen: "#b8bb26",
      brightYellow: "#fabd2f",
      brightBlue: "#83a598",
      brightMagenta: "#d3869b",
      brightCyan: "#8ec07c",
      brightWhite: "#fbf1c7",
    },
  },
  {
    id: "one-dark",
    label: "One Dark",
    mode: "dark",
    surfaces: {
      bgApp: "#21252b",
      bgSidebar: "#282c34",
      bgTopbar: "#282c34",
      bgTabbar: "#21252b",
      bgTerminal: "#282c34",
      bgElevated: "#2c313a",
      bgModal: "#282c34",
      bgInput: "#21252b",
    },
    text: "#d7dae0",
    textSecondary: "#abb2bf",
    textMuted: "#7f848e",
    accent: "#61afef",
    accentContrast: "#1a1e24",
    success: "#98c379",
    warning: "#e5c07b",
    danger: "#e06c75",
    purple: "#c678dd",
    term: {
      bg: "#282c34",
      fg: "#abb2bf",
      cursor: "#528bff",
      selection: "rgba(97, 175, 239, 0.3)",
      black: "#1e2127",
      red: "#e06c75",
      green: "#98c379",
      yellow: "#e5c07b",
      blue: "#61afef",
      magenta: "#c678dd",
      cyan: "#56b6c2",
      white: "#abb2bf",
      brightBlack: "#5c6370",
      brightRed: "#e06c75",
      brightGreen: "#98c379",
      brightYellow: "#e5c07b",
      brightBlue: "#61afef",
      brightMagenta: "#c678dd",
      brightCyan: "#56b6c2",
      brightWhite: "#ffffff",
    },
  },
  {
    id: "solarized-light",
    label: "Solarized Light",
    mode: "light",
    surfaces: {
      bgApp: "#eee8d5",
      bgSidebar: "#fdf6e3",
      bgTopbar: "#fdf6e3",
      bgTabbar: "#eee8d5",
      bgTerminal: "#fdf6e3",
      bgElevated: "#fdf6e3",
      bgModal: "#fdf6e3",
      bgInput: "#f5efdc",
    },
    text: "#073642",
    textSecondary: "#586e75",
    textMuted: "#839496",
    accent: "#268bd2",
    accentContrast: "#fdf6e3",
    success: "#859900",
    warning: "#b58900",
    danger: "#dc322f",
    purple: "#6c71c4",
    term: {
      bg: "#fdf6e3",
      fg: "#657b83",
      cursor: "#586e75",
      selection: "rgba(38, 139, 210, 0.22)",
      black: "#073642",
      red: "#dc322f",
      green: "#859900",
      yellow: "#b58900",
      blue: "#268bd2",
      magenta: "#d33682",
      cyan: "#2aa198",
      white: "#eee8d5",
      brightBlack: "#93a1a1",
      brightRed: "#cb4b16",
      brightGreen: "#586e75",
      brightYellow: "#657b83",
      brightBlue: "#839496",
      brightMagenta: "#6c71c4",
      brightCyan: "#2aa198",
      brightWhite: "#fdf6e3",
    },
  },
  {
    id: "seasalt-dawn",
    label: "海盐晨光",
    mode: "light",
    surfaces: {
      bgApp: "#f2ebdd",
      bgSidebar: "#efe7d6",
      bgTopbar: "#f7f2e7",
      bgTabbar: "#ebe2cf",
      bgTerminal: "#faf6ec",
      bgElevated: "#fcf9f2",
      bgModal: "#fbf7ee",
      bgInput: "#f4eee1",
    },
    text: "#183333",
    textSecondary: "#385451",
    textMuted: "#526058",
    accent: "#1e6764",
    accentContrast: "#fbf7ee",
    success: "#2a6348",
    warning: "#7c520b",
    danger: "#9c3628",
    purple: "#964322",
    uiOverrides: {
      bgHover: "rgba(98, 82, 56, 0.07)",
      bgHoverStrong: "rgba(98, 82, 56, 0.12)",
      bgActive: "rgba(30, 103, 100, 0.10)",
      bgChip: "rgba(98, 82, 56, 0.075)",
      border: "#d5c7ae",
      borderStrong: "#81735b",
      accentStrong: "#15514f",
      accentSoft: "rgba(30, 103, 100, 0.085)",
      successSoft: "rgba(42, 99, 72, 0.11)",
      warningSoft: "rgba(124, 82, 11, 0.10)",
      dangerSoft: "rgba(156, 54, 40, 0.09)",
      purpleSoft: "rgba(150, 67, 34, 0.10)",
      shadowSm: "0 5px 16px rgba(78, 60, 36, 0.10)",
      shadowLg: "0 26px 64px rgba(62, 45, 26, 0.20)",
      backdrop: "rgba(44, 37, 25, 0.42)",
      gridLine: "rgba(103, 88, 62, 0.045)",
      glowA: "rgba(203, 157, 96, 0.10)",
      glowB: "rgba(30, 103, 100, 0.05)",
    },
    terminalOverrides: {
      scrollbarSliderBackground: "rgba(112, 96, 70, 0.26)",
      scrollbarSliderHoverBackground: "rgba(112, 96, 70, 0.42)",
      scrollbarSliderActiveBackground: "rgba(30, 103, 100, 0.50)",
    },
    term: {
      bg: "#faf6ec",
      fg: "#213b3a",
      cursor: "#c25b2d",
      selection: "rgba(30, 103, 100, 0.22)",
      black: "#2d2a24",
      red: "#a33a2b",
      green: "#2e6b4f",
      yellow: "#8a5a12",
      blue: "#275c86",
      magenta: "#8a3e5c",
      cyan: "#176b70",
      white: "#49615b",
      brightBlack: "#726a5a",
      brightRed: "#b84a2f",
      brightGreen: "#337a58",
      brightYellow: "#94620b",
      brightBlue: "#30699c",
      brightMagenta: "#a04b6b",
      brightCyan: "#0e787b",
      brightWhite: "#123334",
    },
  },
];


export const THEMES: RustTheme[] = CORES.map(buildTheme);

const THEME_MAP = new Map<string, RustTheme>(THEMES.map((theme) => [theme.id, theme]));

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && THEME_MAP.has(value);
}

export function getTheme(id: ThemeId | string | null | undefined): RustTheme {
  return (id && THEME_MAP.get(id)) || THEMES[0];
}

export function terminalThemeFor(id: ThemeId | string | null | undefined): ITheme {
  return getTheme(id).terminal;
}

function cssVarName(key: string): string {
  return "--" + key.replace(/[A-Z]/g, (match) => "-" + match.toLowerCase());
}

/** Applies the theme's UI palette as CSS custom properties and sets data-theme/mode attributes. */
export function applyThemeToDocument(id: ThemeId | string | null | undefined): void {
  const theme = getTheme(id);
  const root = document.documentElement;
  root.dataset.theme = theme.id;
  root.dataset.themeMode = theme.mode;
  root.style.colorScheme = theme.mode;
  for (const [key, value] of Object.entries(theme.ui)) {
    root.style.setProperty(cssVarName(key), value);
  }
}
