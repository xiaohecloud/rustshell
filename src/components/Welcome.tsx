import { Server, SquareTerminal, ShieldCheck, FolderSync, ArrowRight, Plus, Keyboard, Search, Settings, Zap } from "lucide-react";
import type { AppInfo } from "../types";
import { shellById } from "../lib/utils";

interface WelcomeProps {
  info: AppInfo | null;
  onNewSession: () => void;
  onLocalQuick: (shellId?: string) => void;
}

export function Welcome({ info, onNewSession, onLocalQuick }: WelcomeProps) {
  const defaultShell = shellById(info, null);

  return (
    <div className="welcome">
      <div className="welcome-grid-bg" />
      <div className="welcome-glow welcome-glow-a" />
      <div className="welcome-glow welcome-glow-b" />
      <div className="welcome-inner">
        <div className="welcome-eyebrow">
          <span className="eyebrow-dot" />
          Rust 驱动 · TypeScript 界面 · 类 Xshell 体验
        </div>
        <h1>欢迎使用 <span className="welcome-brand">RustShell</span></h1>
        <p className="welcome-lead">
          把 SSH 会话、本地 Shell 与 SFTP 文件管理放进同一个干净的工作台。
          稳定的 Rust 后端负责连接与终端数据流，xterm.js 提供顺手的终端体验。
        </p>

        <div className="welcome-actions">
          <button className="welcome-card welcome-card-primary" onClick={onNewSession}>
            <span className="welcome-card-icon"><Server size={22} /></span>
            <span className="welcome-card-body">
              <strong>新建 SSH 会话 <Plus size={14} /></strong>
              <span>保存主机、端口、分组与登录凭据，一键连接远程服务器</span>
            </span>
            <ArrowRight size={18} className="welcome-card-arrow" />
          </button>
          <button className="welcome-card" onClick={() => onLocalQuick(defaultShell?.id)}>
            <span className="welcome-card-icon welcome-card-icon-alt"><SquareTerminal size={22} /></span>
            <span className="welcome-card-body">
              <strong>打开本地终端</strong>
              <span>{defaultShell ? "启动 " + defaultShell.label + "，无需任何配置" : "启动本机 Shell"}</span>
            </span>
            <ArrowRight size={18} className="welcome-card-arrow" />
          </button>
        </div>

        <div className="welcome-features">
          <div className="feature">
            <span className="feature-icon feature-icon-green"><ShieldCheck size={17} /></span>
            <div>
              <strong>加密凭据与主机密钥校验</strong>
              <p>密码使用 AES-256-GCM 本机加密保存；首次连接核对指纹，密钥变化时发出警告。</p>
            </div>
          </div>
          <div className="feature">
            <span className="feature-icon feature-icon-purple"><FolderSync size={17} /></span>
            <div>
              <strong>内置 SFTP 文件管理</strong>
              <p>在终端旁边直接浏览目录、上传下载文件与文件夹，并重命名或删除远程文件。</p>
            </div>
          </div>
          <div className="feature">
            <span className="feature-icon feature-icon-amber"><Zap size={17} /></span>
            <div>
              <strong>多标签、快捷命令与搜索</strong>
              <p>标签页保持会话不中断；常用命令一键发送，终端内支持全文搜索与自定义主题。</p>
            </div>
          </div>
        </div>

        <div className="welcome-shortcuts">
          <span className="shortcut-title"><Keyboard size={14} /> 常用快捷键</span>
          <span className="shortcut"><span className="kbd">Ctrl</span><span className="kbd">Shift</span><span className="kbd">T</span> 新建会话</span>
          <span className="shortcut"><span className="kbd">Ctrl</span><span className="kbd">Shift</span><span className="kbd">W</span> 关闭标签</span>
          <span className="shortcut"><span className="kbd">Ctrl</span><span className="kbd">Shift</span><span className="kbd">F</span> 终端搜索</span>
          <span className="shortcut"><span className="kbd">Ctrl</span><span className="kbd">,</span> 设置</span>
          <span className="shortcut"><Search size={12} /> 左侧搜索会话</span>
          <span className="shortcut"><Settings size={12} /> 主题与字体可自定义</span>
        </div>
      </div>
    </div>
  );
}
