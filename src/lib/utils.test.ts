import { describe, expect, it } from "vitest";
import {
  attemptSummary,
  attemptsChain,
  authMethodLabel,
  base64ToBytes,
  bytesToBase64,
  activeDefaultsProfile,
  defaultsProvidePassphrase,
  defaultsProvidePassword,
  effectiveSessionDefaults,
  fileName,
  formatBytes,
  hasUsableSessionDefaults,
  joinLocal,
  joinRemote,
  parentRemote,
  parseQuickTarget,
  profileHasStoredPassphrase,
  profileHasStoredPassword,
  profileQuickSummary,
  quickConnectPlaceholder,
  quickConnectPlaceholderForProfile,
  sessionDefaultsSummary,
  toEffectiveDefaults,
} from "./utils";
import type { SessionDefaults, SessionDefaultsAttempt, SessionDefaultsProfile, SessionDefaultsState } from "../types";

describe("parseQuickTarget", () => {
  it("parses user@host", () => {
    expect(parseQuickTarget("deploy@example.com")).toEqual({ username: "deploy", host: "example.com", });
  });
  it("parses user@host:port", () => {
    expect(parseQuickTarget("deploy@example.com:2222")).toEqual({ username: "deploy", host: "example.com", port: 2222 });
  });
  it("parses host:port without username", () => {
    expect(parseQuickTarget("10.0.0.8:2200")).toEqual({ host: "10.0.0.8", port: 2200 });
  });
  it("parses ssh:// URLs", () => {
    expect(parseQuickTarget("ssh://root@server.local:22")).toEqual({ username: "root", host: "server.local", port: 22 });
  });
  it("parses bracketed IPv6", () => {
    expect(parseQuickTarget("[::1]:2222")).toEqual({ host: "::1", port: 2222 });
    expect(parseQuickTarget("admin@[2001:db8::1]:2200")).toEqual({ username: "admin", host: "2001:db8::1", port: 2200 });
  });
  it("treats bare IPv6 as a host", () => {
    expect(parseQuickTarget("2001:db8::1")).toEqual({ host: "2001:db8::1" });
  });
  it("rejects malformed targets", () => {
    for (const bad of ["", "   ", "user@", "@host", "host:99999", "host:abc", "host:0", "user name@host", "ssh://", "[::1", "host/path"]) {
      expect(parseQuickTarget(bad), "should reject " + JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("formatBytes", () => {
  it("formats byte sizes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(10 * 1024)).toBe("10 KB");
    expect(formatBytes(10.5 * 1024)).toBe("10.5 KB");
    expect(formatBytes(1024 * 1024 * 3.25)).toBe("3.25 MB");
    expect(formatBytes(-1)).toBe("—");
  });
});

describe("remote path helpers", () => {
  it("computes parent directories", () => {
    expect(parentRemote("/home/user/file.txt")).toBe("/home/user");
    expect(parentRemote("/home")).toBe("/");
    expect(parentRemote("/")).toBe("/");
    expect(parentRemote("/home/user/")).toBe("/home");
    expect(parentRemote("relative")).toBe("/");
  });
  it("joins remote paths", () => {
    expect(joinRemote("/", "etc")).toBe("/etc");
    expect(joinRemote("/home/user", "file")).toBe("/home/user/file");
    expect(joinRemote("/home/user/", "file")).toBe("/home/user/file");
    expect(joinRemote(".", "file")).toBe("file");
  });
  it("extracts file names", () => {
    expect(fileName("/home/user/app.log")).toBe("app.log");
    expect(fileName("C:\\Users\\demo\\report.pdf")).toBe("report.pdf");
    expect(fileName("/home/user/dir/")).toBe("dir");
  });
});

describe("local path helpers", () => {
  it("joins Windows and POSIX style paths", () => {
    expect(joinLocal("C:\\Users\\demo", "report.pdf")).toBe("C:\\Users\\demo\\report.pdf");
    expect(joinLocal("C:\\Users\\demo\\", "report.pdf")).toBe("C:\\Users\\demo\\report.pdf");
    expect(joinLocal("C:\\", "report.pdf")).toBe("C:\\report.pdf");
    expect(joinLocal("/home/demo", "report.pdf")).toBe("/home/demo/report.pdf");
    expect(joinLocal("/", "report.pdf")).toBe("/report.pdf");
  });
});

describe("base64 helpers", () => {
  it("roundtrips binary and UTF-8 bytes", () => {
    const bytes = new TextEncoder().encode("RustShell ✓ 终端 \u001b[32mok\u001b[0m");
    const encoded = bytesToBase64(bytes);
    expect(Array.from(base64ToBytes(encoded))).toEqual(Array.from(bytes));
  });
});
describe("default session properties", () => {
  const keyDefaults: SessionDefaults = {
    username: "root",
    port: 2222,
    authMethod: "key",
    privateKeyPath: "C:\\Users\\demo\\.ssh\\id_ed25519",
    hasPassword: false,
    hasPassphrase: true,
  };
  const empty: SessionDefaults = {
    username: "",
    port: 22,
    authMethod: "password",
    privateKeyPath: null,
    hasPassword: false,
    hasPassphrase: false,
  };

  it("detects usable defaults", () => {
    expect(hasUsableSessionDefaults(keyDefaults)).toBe(true);
    expect(hasUsableSessionDefaults({ ...keyDefaults, username: "  " })).toBe(false);
    expect(hasUsableSessionDefaults({ ...keyDefaults, privateKeyPath: "" })).toBe(false);
    expect(hasUsableSessionDefaults({ ...keyDefaults, authMethod: "password", hasPassword: false })).toBe(true);
    expect(hasUsableSessionDefaults(empty)).toBe(false);
  });

  it("summarizes defaults for the quick connect hint", () => {
    expect(sessionDefaultsSummary(keyDefaults)).toBe("root · 公钥");
    expect(sessionDefaultsSummary(keyDefaults, "配置1")).toBe("配置1：root · 公钥");
    expect(sessionDefaultsSummary({ ...keyDefaults, authMethod: "password" })).toBe("root · 密码");
    expect(sessionDefaultsSummary(empty)).toBeNull();
    expect(quickConnectPlaceholder(empty)).toBe("快速连接  user@host[:port]");
    expect(quickConnectPlaceholder(keyDefaults)).toContain("root · 公钥");
    expect(quickConnectPlaceholder(keyDefaults, "配置1")).toContain("配置1：root · 公钥");
    expect(quickConnectPlaceholder(keyDefaults)).toContain("回车直连");
  });

  it("derives the active profile and effective defaults from multi-attempt configs", () => {
    const keyAttempt: SessionDefaultsAttempt = { id: "a1", username: "root", authMethod: "key", privateKeyPath: keyDefaults.privateKeyPath, hasPassword: false, hasPassphrase: true };
    const pwAttempt: SessionDefaultsAttempt = { id: "a2", username: "deploy", authMethod: "password", privateKeyPath: null, hasPassword: true, hasPassphrase: false };
    const p1: SessionDefaultsProfile = { id: "cfg-1", name: "配置1", port: 2222, attempts: [keyAttempt, pwAttempt] };
    const p2: SessionDefaultsProfile = { id: "cfg-2", name: "配置2", port: 2200, attempts: [{ id: "a3", username: "ops", authMethod: "password", privateKeyPath: null, hasPassword: true, hasPassphrase: false }] };
    const state: SessionDefaultsState = { enabled: true, activeId: "cfg-2", profiles: [p1, p2] };

    expect(activeDefaultsProfile(state)?.id).toBe("cfg-2");
    expect(effectiveSessionDefaults(state)).toEqual({
      username: "ops",
      port: 2200,
      authMethod: "password",
      privateKeyPath: null,
      hasPassword: true,
      hasPassphrase: false,
    });
    expect(effectiveSessionDefaults({ ...state, enabled: false })).toBeNull();
    expect(effectiveSessionDefaults({ enabled: true, activeId: null, profiles: [] })).toBeNull();
    // Missing/invalid activeId falls back to the first configuration.
    expect(activeDefaultsProfile({ enabled: true, activeId: "gone", profiles: [p1, p2] })?.id).toBe("cfg-1");
    // The effective prefill shape always comes from the first attempt of the active config.
    expect(toEffectiveDefaults(p1)).toEqual({
      username: "root",
      port: 2222,
      authMethod: "key",
      privateKeyPath: keyDefaults.privateKeyPath,
      hasPassword: false,
      hasPassphrase: true,
    });
    expect(effectiveSessionDefaults({ enabled: true, activeId: "cfg-1", profiles: [p1] })?.username).toBe("root");
    const emptyProfile: SessionDefaultsProfile = { id: "cfg-empty", name: "空配置", port: 22, attempts: [] };
    expect(toEffectiveDefaults(emptyProfile)).toBeNull();
    expect(effectiveSessionDefaults({ enabled: true, activeId: "cfg-empty", profiles: [emptyProfile] })).toBeNull();
  });

  it("summarizes ordered authentication attempts", () => {
    const attempts: SessionDefaultsAttempt[] = [
      { id: "a1", username: "root", authMethod: "key", privateKeyPath: "C:\\Users\\demo\\.ssh\\id_ed25519", hasPassword: false, hasPassphrase: true },
      { id: "a2", username: "root", authMethod: "password", hasPassword: true, hasPassphrase: false },
      { id: "a3", username: "deploy", authMethod: "key", privateKeyPath: "C:\\Users\\demo\\.ssh\\id_rsa", hasPassword: false, hasPassphrase: false },
    ];
    const profile: SessionDefaultsProfile = { id: "cfg-1", name: "配置1", port: 2222, attempts };
    expect(authMethodLabel("key")).toBe("公钥");
    expect(authMethodLabel("password")).toBe("密码");
    expect(attemptSummary(attempts[0])).toBe("root · 公钥");
    expect(attemptSummary(attempts[1])).toBe("root · 密码");
    expect(attemptsChain(attempts)).toBe("root/公钥 → root/密码 → deploy/公钥");
    expect(profileHasStoredPassword(profile)).toBe(true);
    expect(profileHasStoredPassphrase(profile)).toBe(true);
    expect(profileQuickSummary(profile)).toBe("配置1：root · 公钥 等 3 种方式");
    expect(quickConnectPlaceholderForProfile(profile)).toContain("配置1：root · 公钥 等 3 种方式");
    expect(quickConnectPlaceholderForProfile(profile)).toContain("回车直连");
    expect(profileQuickSummary({ id: "c", name: "单方式", port: 22, attempts: [attempts[1]] })).toBe("单方式：root · 密码");
    expect(quickConnectPlaceholderForProfile(null)).toBe("快速连接  user@host[:port]");
    expect(quickConnectPlaceholderForProfile({ id: "c", name: "空", port: 22, attempts: [] })).toBe("快速连接  user@host[:port]");
  });

  it("matches default passwords by username and passphrases by key path", () => {
    const passwordDefaults: SessionDefaults = { username: "root", port: 22, authMethod: "password", privateKeyPath: null, hasPassword: true, hasPassphrase: false };
    expect(defaultsProvidePassword(passwordDefaults, "root", "password")).toBe(true);
    expect(defaultsProvidePassword(passwordDefaults, " root ", "password")).toBe(true);
    expect(defaultsProvidePassword(passwordDefaults, "admin", "password")).toBe(false);
    expect(defaultsProvidePassword(passwordDefaults, "root", "key")).toBe(false);
    expect(defaultsProvidePassword({ ...passwordDefaults, username: "" }, "", "password")).toBe(false);
    expect(defaultsProvidePassphrase(keyDefaults, "key", keyDefaults.privateKeyPath)).toBe(true);
    expect(defaultsProvidePassphrase(keyDefaults, "key", "C:\\other\\key")).toBe(false);
    expect(defaultsProvidePassphrase(keyDefaults, "password", keyDefaults.privateKeyPath)).toBe(false);
    expect(defaultsProvidePassphrase({ ...keyDefaults, hasPassphrase: false }, "key", keyDefaults.privateKeyPath)).toBe(false);
  });
});
