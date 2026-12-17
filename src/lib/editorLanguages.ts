import type { Extension } from "@codemirror/state";
import { StreamLanguage } from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { python } from "@codemirror/lang-python";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { rust } from "@codemirror/lang-rust";
import { go } from "@codemirror/lang-go";
import { php } from "@codemirror/lang-php";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";
import { markdown } from "@codemirror/lang-markdown";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { perl } from "@codemirror/legacy-modes/mode/perl";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { http } from "@codemirror/legacy-modes/mode/http";
import { nginx } from "@codemirror/legacy-modes/mode/nginx";
import { cmake } from "@codemirror/legacy-modes/mode/cmake";
import { swift } from "@codemirror/legacy-modes/mode/swift";
import { groovy } from "@codemirror/legacy-modes/mode/groovy";
import { haskell } from "@codemirror/legacy-modes/mode/haskell";
import { pascal } from "@codemirror/legacy-modes/mode/pascal";
import { vb } from "@codemirror/legacy-modes/mode/vb";
import { csharp, dart, kotlin, scala } from "@codemirror/legacy-modes/mode/clike";

export interface EditorLanguageOption {
  id: string;
  label: string;
}

export const EDITOR_LANGUAGES: EditorLanguageOption[] = [
  { id: "plaintext", label: "纯文本" },
  { id: "javascript", label: "JavaScript / JSX" },
  { id: "typescript", label: "TypeScript / TSX" },
  { id: "html", label: "HTML" },
  { id: "css", label: "CSS / SCSS" },
  { id: "json", label: "JSON" },
  { id: "python", label: "Python" },
  { id: "shell", label: "Shell / Bash / Bat" },
  { id: "powershell", label: "PowerShell" },
  { id: "java", label: "Java" },
  { id: "c", label: "C / C++" },
  { id: "csharp", label: "C#" },
  { id: "go", label: "Go" },
  { id: "rust", label: "Rust" },
  { id: "php", label: "PHP" },
  { id: "sql", label: "SQL" },
  { id: "xml", label: "XML / SVG" },
  { id: "yaml", label: "YAML" },
  { id: "markdown", label: "Markdown" },
  { id: "ruby", label: "Ruby" },
  { id: "perl", label: "Perl" },
  { id: "lua", label: "Lua" },
  { id: "toml", label: "TOML" },
  { id: "properties", label: "Properties / INI / ENV" },
  { id: "dockerfile", label: "Dockerfile" },
  { id: "diff", label: "Diff / Patch" },
  { id: "http", label: "HTTP" },
  { id: "nginx", label: "Nginx 配置" },
  { id: "cmake", label: "CMake" },
  { id: "swift", label: "Swift" },
  { id: "kotlin", label: "Kotlin" },
  { id: "scala", label: "Scala" },
  { id: "dart", label: "Dart" },
  { id: "groovy", label: "Groovy / Gradle" },
  { id: "haskell", label: "Haskell" },
  { id: "pascal", label: "Pascal" },
  { id: "vb", label: "VB / VBScript" },
];

const EXT_LANGUAGE: Record<string, string> = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  html: "html",
  htm: "html",
  css: "css",
  scss: "css",
  less: "css",
  sass: "css",
  json: "json",
  jsonc: "json",
  py: "python",
  pyw: "python",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  ksh: "shell",
  fish: "shell",
  bat: "shell",
  cmd: "shell",
  ps1: "powershell",
  psm1: "powershell",
  psd1: "powershell",
  java: "java",
  c: "c",
  h: "c",
  cc: "c",
  cpp: "c",
  cxx: "c",
  hpp: "c",
  hh: "c",
  cs: "csharp",
  go: "go",
  rs: "rust",
  php: "php",
  phtml: "php",
  sql: "sql",
  xml: "xml",
  xsd: "xml",
  xsl: "xml",
  xslt: "xml",
  svg: "xml",
  plist: "xml",
  csproj: "xml",
  xaml: "xml",
  yml: "yaml",
  yaml: "yaml",
  md: "markdown",
  markdown: "markdown",
  rb: "ruby",
  gemspec: "ruby",
  rake: "ruby",
  pl: "perl",
  pm: "perl",
  lua: "lua",
  toml: "toml",
  properties: "properties",
  ini: "properties",
  conf: "properties",
  cfg: "properties",
  env: "properties",
  dockerfile: "dockerfile",
  diff: "diff",
  patch: "diff",
  http: "http",
  cmake: "cmake",
  swift: "swift",
  kt: "kotlin",
  kts: "kotlin",
  scala: "scala",
  sc: "scala",
  dart: "dart",
  groovy: "groovy",
  gradle: "groovy",
  hs: "haskell",
  pas: "pascal",
  pp: "pascal",
  vb: "vb",
  vbs: "vb",
};

export function detectLanguageFromFileName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower === "dockerfile" || lower.startsWith("dockerfile.")) return "dockerfile";
  if (lower === "cmakelists.txt") return "cmake";
  if (lower === "nginx.conf" || (lower.startsWith("nginx") && lower.endsWith(".conf"))) return "nginx";
  if (lower === ".env" || lower.startsWith(".env.")) return "properties";
  if (lower === "makefile" || lower === "gnumakefile") return "plaintext";
  const dot = lower.lastIndexOf(".");
  const ext = dot >= 0 ? lower.slice(dot + 1) : "";
  return EXT_LANGUAGE[ext] ?? "plaintext";
}

export function languageLabel(id: string): string {
  return EDITOR_LANGUAGES.find((item) => item.id === id)?.label ?? "纯文本";
}

const legacy = <T,>(parser: T) => StreamLanguage.define(parser as Parameters<typeof StreamLanguage.define>[0]);

export function languageExtension(id: string): Extension {
  switch (id) {
    case "javascript":
      return javascript({ jsx: true });
    case "typescript":
      return javascript({ jsx: true, typescript: true });
    case "html":
      return html();
    case "css":
      return css();
    case "json":
      return json();
    case "python":
      return python();
    case "java":
      return java();
    case "c":
      return cpp();
    case "csharp":
      return legacy(csharp);
    case "go":
      return go();
    case "rust":
      return rust();
    case "php":
      return php();
    case "sql":
      return sql();
    case "xml":
      return xml();
    case "yaml":
      return yaml();
    case "markdown":
      return markdown();
    case "shell":
      return legacy(shell);
    case "powershell":
      return legacy(powerShell);
    case "ruby":
      return legacy(ruby);
    case "perl":
      return legacy(perl);
    case "lua":
      return legacy(lua);
    case "toml":
      return legacy(toml);
    case "properties":
      return legacy(properties);
    case "dockerfile":
      return legacy(dockerFile);
    case "diff":
      return legacy(diff);
    case "http":
      return legacy(http);
    case "nginx":
      return legacy(nginx);
    case "cmake":
      return legacy(cmake);
    case "swift":
      return legacy(swift);
    case "kotlin":
      return legacy(kotlin);
    case "scala":
      return legacy(scala);
    case "dart":
      return legacy(dart);
    case "groovy":
      return legacy(groovy);
    case "haskell":
      return legacy(haskell);
    case "pascal":
      return legacy(pascal);
    case "vb":
      return legacy(vb);
    default:
      return [];
  }
}
