import { describe, expect, it } from "vitest";
import { EDITOR_LANGUAGES, detectLanguageFromFileName, languageExtension, languageLabel } from "./editorLanguages";

describe("remote editor language detection", () => {
  it("detects common languages by extension and file name", () => {
    expect(detectLanguageFromFileName("app.py")).toBe("python");
    expect(detectLanguageFromFileName("index.tsx")).toBe("typescript");
    expect(detectLanguageFromFileName("deploy.sh")).toBe("shell");
    expect(detectLanguageFromFileName("main.rs")).toBe("rust");
    expect(detectLanguageFromFileName("Dockerfile")).toBe("dockerfile");
    expect(detectLanguageFromFileName("nginx.conf")).toBe("nginx");
    expect(detectLanguageFromFileName("CMakeLists.txt")).toBe("cmake");
    expect(detectLanguageFromFileName(".env.production")).toBe("properties");
    expect(detectLanguageFromFileName("README.md")).toBe("markdown");
    expect(detectLanguageFromFileName("archive.unknownext")).toBe("plaintext");
  });

  it("exposes selectable language modes and extensions", () => {
    const ids = new Set(EDITOR_LANGUAGES.map((item) => item.id));
    for (const id of ["javascript", "typescript", "python", "shell", "powershell", "rust", "go", "php", "sql", "yaml", "dockerfile"]) {
      expect(ids.has(id)).toBe(true);
      expect(languageExtension(id)).toBeDefined();
    }
    expect(languageLabel("python")).toBe("Python");
    expect(languageExtension("plaintext")).toEqual([]);
    expect(languageLabel("plaintext")).toBe("纯文本");
  });
});
