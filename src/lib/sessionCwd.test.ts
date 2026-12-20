import { describe, expect, it } from "vitest";
import {
  applyCwdFromCommand,
  parsePromptCwd,
  applyRemoteHome,
  buildLocalCdCommand,
  buildSshCdCommand,
  createLocalCwdState,
  createSshCwdState,
  toMsysPath,
} from "./sessionCwd";

describe("session current-directory tracking", () => {
  it("tracks cd commands on a remote POSIX shell", () => {
    const state = createSshCwdState("hly");
    applyRemoteHome(state, "/home/hly");
    expect(state.cwd).toBe("/home/hly");
    expect(applyCwdFromCommand(state, "cd /var/log")).toBe(true);
    expect(state.cwd).toBe("/var/log");
    expect(applyCwdFromCommand(state, "cd ../tmp")).toBe(true);
    expect(state.cwd).toBe("/var/tmp");
    expect(applyCwdFromCommand(state, "cd")).toBe(true);
    expect(state.cwd).toBe("/home/hly");
    expect(applyCwdFromCommand(state, "cd -")).toBe(true);
    expect(state.cwd).toBe("/var/tmp");
    expect(applyCwdFromCommand(state, "cd '~/my dir'")).toBe(true);
    expect(state.cwd).toBe("/home/hly/my dir");
    expect(applyCwdFromCommand(state, "ls -la")).toBe(false);
    expect(applyCwdFromCommand(state, "cd /x && ls")).toBe(true);
    expect(state.cwd).toBe("/x");
  });

  it("does not override a cwd the user already changed when home arrives", () => {
    const state = createSshCwdState("root");
    expect(state.cwd).toBe("/root");
    applyRemoteHome(state, "/srv/root");
    expect(state.cwd).toBe("/srv/root");
    applyCwdFromCommand(state, "cd /data");
    applyRemoteHome(state, "/srv/root2");
    expect(state.cwd).toBe("/data");
    expect(state.home).toBe("/srv/root2");
  });

  it("tracks local Windows PowerShell / CMD directories", () => {
    const ps = createLocalCwdState("C:\\Users\\demo", "windows", "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    expect(ps).not.toBeNull();
    if (!ps) return;
    expect(applyCwdFromCommand(ps, "cd C:\\Windows")).toBe(true);
    expect(ps.cwd).toBe("C:\\Windows");
    expect(applyCwdFromCommand(ps, "Set-Location -LiteralPath 'C:\\Program Files'")).toBe(true);
    expect(ps.cwd).toBe("C:\\Program Files");
    expect(applyCwdFromCommand(ps, "cd ..")).toBe(true);
    expect(ps.cwd).toBe("C:\\");
    const cmd = createLocalCwdState("C:\\Users\\demo", "windows", "cmd.exe");
    if (!cmd) return;
    expect(applyCwdFromCommand(cmd, "cd /d D:\\work\\app")).toBe(true);
    expect(cmd.cwd).toBe("D:\\work\\app");
  });

  it("creates startup cd commands for duplicate sessions", () => {
    expect(buildSshCdCommand("/var/log/my dir")).toBe("cd -- '/var/log/my dir'");
    expect(buildLocalCdCommand("powershell.exe", "C:\\Users\\O'Brien", "windows")).toBe("Set-Location -LiteralPath 'C:\\Users\\O''Brien'");
    expect(buildLocalCdCommand("cmd.exe", "D:\\work", "windows")).toBe('cd /d "D:\\work"');
    expect(buildLocalCdCommand("bash.exe", "C:\\Users\\demo", "windows")).toBe('cd -- "$(cygpath -u \'C:\\Users\\demo\')"');
    expect(toMsysPath("C:\\Users\\demo")).toBe("/c/Users/demo");
  });

  it("extracts cwd hints from rendered shell prompts", () => {
    expect(parsePromptCwd("root@ipmi-fd1526f4f4a3-5fea:/data/iso# ")).toBe("/data/iso");
    expect(parsePromptCwd("hly@host:~/work$ ")).toBe("~/work");
    expect(parsePromptCwd("root@host:~# ")).toBe("~");
    expect(parsePromptCwd("[root@host /var/log]# ")).toBe("/var/log");
    expect(parsePromptCwd("PS C:\\Windows> ")).toBe("C:\\Windows");
    expect(parsePromptCwd("C:\\Users\\demo> ")).toBe("C:\\Users\\demo");
    // Prompt text followed by a typed command must not be treated as a prompt.
    expect(parsePromptCwd("root@host:/data# echo root@x:/fake#")).toBeNull();
    expect(parsePromptCwd("some ordinary output")).toBeNull();
  });
});
