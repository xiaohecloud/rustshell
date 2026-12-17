# RustShell

**Rust + TypeScript 编写的类 Xshell SSH / 本地终端客户端。**

Rust 负责 SSH 协议、伪终端、SFTP 与凭据存储；TypeScript + React 负责界面；终端由 xterm.js 6 驱动，远程文本编辑器由 CodeMirror 6 驱动；外壳使用 Tauri v2，产物是一个原生桌面可执行文件。

## 下载与运行

- 前往 [Releases](https://github.com/xiaohecloud/rustshell/releases) 下载 `RustShell-0.3.1-windows-x64.zip`（包含 `rustshell.exe`、README 与运行说明），或直接下载单文件 `rustshell.exe`。
- 系统要求：**Windows 10 / 11 x64**，以及 **Microsoft Edge WebView2 Runtime**（Windows 11 与正常更新的 Windows 10 一般自带；若缺少请安装微软官方的 Evergreen WebView2 Runtime）。单个 exe 约 6.3 MB，无需安装，直接运行。
- 浏览器预览：安装好 Node.js / pnpm 后可执行 `pnpm install && pnpm dev`，或直接打开已部署的 Vite 预览页面（自动使用模拟后端，不连接真实服务器）。

![欢迎界面](docs/screenshots/welcome.png)

> 欢迎界面截图来自真实的桌面可执行文件；SSH / SFTP、主机密钥与设置截图来自浏览器预览（模拟数据）。桌面版连接真实的 SSH 服务器、本地 Shell 与远程 SFTP。

## 功能一览

- **会话管理**：分组、搜索、新建 / 编辑 / 删除，本地 Shell 快速启动；支持一键保存并连接。
- **多标签终端**：xterm.js 6、真彩色、自适应大小；会话结束后显示原因并可重新连接；支持鼠标中键点击标签快速关闭，或点击关闭按钮；标签较多时支持鼠标滚轮横向滚动、左右箭头按钮滚动，新标签与当前标签会自动滚入可见区域。
- **SSH 客户端**：基于 [russh](https://github.com/warp-tech/russh) 0.66（纯 Rust，ring 加密后端）。
  - 密码认证，并在密码失败时自动尝试 keyboard-interactive（non-echo 提示复用密码）。
  - 公钥认证：支持 OpenSSH、PEM、PKCS#8、PuTTY PPK 私钥，支持加密私钥口令。
  - 30 秒 keepalive；终端 windows-change 窗口同步。
- **主机密钥校验**：SHA-256 指纹（`SHA256:...`），首次连接默认需确认（TOFU），密钥变化时显示红色警告并对比旧指纹；可在设置 → 安全与数据开启“自动信任新服务器密钥”，首次连接未知主机时自动信任并继续（密钥变化仍会警告）。已知主机保存在本机 `known_hosts.json`。
- **本地终端**：基于 portable-pty / ConPTY。Windows 自动探测 PowerShell 7、Windows PowerShell、CMD、Git Bash；Linux / macOS 回退到 `$SHELL` / bash / zsh / sh。
- **SFTP 文件管理**：与终端并排的右侧面板。
  - 浏览目录、路径跳转、上一级、回到主目录。
  - 上传多个文件、递归上传文件夹。
  - 下载文件、递归下载文件夹。
  - 新建文件夹、重命名、递归删除（带确认）。
  - **内置远程文本编辑器**：双击文本文件（或选中后按 Enter）在 CodeMirror 6 编辑器中打开，支持 30+ 种语言高亮、UTF-8 / UTF-8 BOM / UTF-16 LE / UTF-16 BE，保留原始换行符（LF / CRLF / CR）与文件权限，Ctrl+S 立即保存回远程；二进制文件、超过 2 MB 或非 UTF-8/UTF-16 编码的文件会给出提示，仍可通过行内下载按钮下载。编辑器内常用快捷键：Ctrl+S 保存、Ctrl+F 查找、Ctrl+H 替换、Ctrl+G 跳转行、Ctrl+Z/Ctrl+Y 撤销重做、Ctrl+D 复制当前行、Ctrl+/ 切换注释、Alt+↑/↓ 或 Ctrl+Shift+↑/↓ 移动行、Ctrl+Shift+K 删除行。
  - **SFTP 兼容模式**：服务器未启用 SFTP 子系统（sshd_config 未配置 `Subsystem sftp`）时，会自动尝试开启 SSH exec 通道执行 OpenSSH `sftp-server`（常见路径与 PATH，包括 Windows OpenSSH），使用同一套 SFTP 协议继续提供全部文件操作；面板标题会显示“兼容模式”。若服务器连 `sftp-server` 也不存在，则给出启用子系统或安装 `openssh-sftp-server` 的明确提示。
  - **服务器状态监控**：同一右侧面板提供“状态”标签页，每 2.6 秒通过 SSH exec 读取 Linux `/proc` 与 `df`/`ps`，展示主机名/运行时间/负载、CPU 使用率与核心型号、内存及 Swap、所有挂载点磁盘占用（超过 4 个时在固定高度列表内用鼠标滚轮查看）、网络上下行实时速率与累计流量趋势图，以及可按 CPU / 内存切换排序的进程占用排行。
- **终端搜索**：`Ctrl+Shift+F` 打开搜索浮层，显示匹配数量（当前缓冲区至多扫描 20,000 行）；`Enter` / `Shift+Enter` 跳转。
- **复制粘贴**：`Ctrl+Shift+C/V`、选中即复制（可选）、右键菜单（复制 / 粘贴 / 全选 / 清空 / 查找）；`Ctrl+Shift+V` 会阻止浏览器默认粘贴事件，避免一次粘贴重复发送两遍。
- **快捷命令栏**：保存常用命令，点击或按快捷键时只把命令**插入**当前活动终端，不会自动回车执行（命令末尾缺少空白时会自动补一个空格），方便继续补参数后自行按 Enter；按顺序自动绑定 `Ctrl+F1`、`Ctrl+F2` … `Ctrl+F12` 快捷键（命令条上显示快捷键标签）；支持删除。
- **多会话同步输入（同时操作）**：点击标签栏右侧“同步输入”，勾选需要联动的会话（可全选，也可只选其中几个），开启后在任一已选会话中输入、粘贴或发送快捷命令，其余已选会话同步收到相同输入；顶部横幅实时显示同步组，可随时“管理”或“关闭同步”；未勾选的会话不受影响；已选会话关闭时会自动移出同步组，同步模式保持开启，可在顶部横幅随时“加入当前会话”/“关闭当前会话同步”，组内少于 2 个已连接会话时暂停广播。
- **SSH 退出自动回落本地终端与本地 Shell 中间层**：在 SSH 会话里输入 `exit`（或远程会话自然结束）后，不再停留在“会话已结束”界面，而是自动把该标签切换为本地 Shell（Windows 下为探测到的 PowerShell / CMD 等默认本地 Shell），可以继续运行 `ping`、`ipconfig` 等本机命令。RustShell 启动 PowerShell / PowerShell 7 / CMD 时会在 PATH 最前面注入生成的 `ssh` 中间层（`ssh.cmd` + `ssh-shim.ps1`）：简单的 `ssh` 命令会被 RustShell 接管并按快速连接相同流程（OpenSSH 配置、默认会话属性、主机密钥确认）重新连接，连接后的 SFTP、状态监控等功能与原会话一致；其它命令原样放行，不支持的 ssh 选项仍交给系统 ssh。
- **默认会话属性（多套配置 + 多认证方式顺序尝试 + 免保存直连）**：在设置中管理“配置1”“配置2”等多套命名默认属性，可添加、编辑、删除配置，点击圆点选择当前使用，并通过总开关启用或关闭。每套配置可包含多个按顺序尝试的认证方式（每个方式独立用户名，密码或公钥 + 可选口令），登录失败自动换下一种；顶部快速连接输入 `host` 或 `user@host[:port]` 回车即按当前配置直连，**不会创建已保存会话**；新建会话对话框也会自动带入当前配置并提供“仅本次连接”；所有认证方式都失败时会自动弹出“手动认证”窗口，可切换 **密码 / 公钥**（私钥文件 + 可选口令）并手动输入用户名和凭据继续连接（仅本次连接）。
- **快速连接**：顶部输入 `host`、`user@host[:port]`、`host:port`、`[ipv6]:port` 或 `ssh://user@host:port`；默认属性已启用且当前配置可用时直接连接，否则打开预填的连接对话框。
- **OpenSSH 配置（~/.ssh/config + ProxyJump）**：设置中可开启/关闭并查看本机 OpenSSH 配置解析结果；快速连接、新建会话或设置页的 Host 别名“连接”会自动匹配 Host / Match originalhost 规则，套用 HostName、User、Port、IdentityFile 与 ProxyJump（支持多级跳板机），效果类似在 cmd 中直接执行 `ssh 192.168.50.1`；跳板机使用其配置或默认私钥认证。
- **设置**：9 套主题（深海夜色、清爽浅色、Tokyo Night、Catppuccin Mocha、Nord、Dracula、Gruvbox Dark、One Dark、Solarized Light）、内置 5 款开源编程字体 + 系统字体、字号、光标样式、光标闪烁、回滚缓冲、选中即复制、关闭标签前确认、**自动信任新服务器密钥**（首次连接免弹确认，密钥变化仍警告）；右侧实时预览同步主题配色、字体、实际字号与光标样式，并立即应用到已打开终端。
- **凭据加密**：勾选记住的密码 / 私钥口令使用 AES-256-GCM 加密后保存在本机应用数据目录。
- **浏览器预览模式**：没有 Tauri 运行时（例如直接打开 Vite 开发服务器）时，自动切换到模拟后端，用于体验交互与布局；界面会明确标注“浏览器预览 / 演示数据”。

更多截图见 [docs/screenshots](docs/screenshots)：

| SSH + SFTP | 主机密钥确认 |
| --- | --- |
| ![SSH 与 SFTP](docs/screenshots/ssh-sftp.png) | ![主机密钥确认](docs/screenshots/host-key.png) |

| 设置（主题 / 字体 / 实时预览） | 浅色主题 |
| --- | --- |
| ![设置](docs/screenshots/settings.png) | ![浅色主题](docs/screenshots/light-theme.png) |

| 主题示例：Dracula | 主题示例：Solarized Light |
| --- | --- |
| ![Dracula 主题](docs/screenshots/theme-dracula.png) | ![Solarized Light 主题](docs/screenshots/theme-solarized.png) |

| 同步输入（多会话同时操作） | 同步输入会话选择 |
| --- | --- |
| ![同步输入](docs/screenshots/sync-input.png) | ![同步输入会话选择](docs/screenshots/sync-dialog.png) |

| 服务器状态监控 | 手动认证（支持密码 / 公钥） |
| --- | --- |
| ![服务器状态监控](docs/screenshots/monitor.png) | ![手动认证](docs/screenshots/manual-auth.png) |
| ![远程文件编辑](docs/screenshots/editor.png) | ![OpenSSH 配置](docs/screenshots/openssh-config.png) |

| OpenSSH 配置（Host / Match / ProxyJump） |
| --- |
| ![OpenSSH 配置](docs/screenshots/openssh-config.png) |

## 技术架构

```
┌──────────────────────────────────────────────────────────────┐
│ TypeScript UI（React 19 + Vite 8 + xterm.js 6 + lucide-react）│
│  会话侧栏 / 标签栏 / 终端 / SFTP 面板 / 设置 / 各类对话框        │
└───────────────┬──────────────────────────────────────────────┘
                │ Tauri invoke + event（camelCase JSON，终端字节用 base64）
┌───────────────▼──────────────────────────────────────────────┐
│ Rust 后端（Tauri v2）                                          │
│  commands (lib.rs) ── AppState { Store, SessionManager, ... } │
│    ├─ ssh.rs       主机密钥探测、认证、打开 shell / 通道          │
│    ├─ sessions.rs  会话表、读写任务、输出门控、退出事件            │
│    ├─ local.rs     本地 Shell / PTY 与 PowerShell/CMD ssh 中间层  │
│    ├─ sftp.rs      list / mkdir / rename / delete / upload / download │
│    └─ store.rs     profiles / known_hosts / session_defaults + AES-256-GCM │
└──────────────────────────────────────────────────────────────┘
```

几个实现要点：

- **不丢首屏输出**：SSH / 本地会话建立后，后端读取任务先等待一个 watch 门控；前端终端挂载并注册好监听后调用 `start_session`，门控才打开，因此登录 banner、首次提示符和启动命令都不会丢失。
- **主机密钥先探测、后连接**：前端先调用 `probe_host` 获取算法与指纹，再按“已知 / 首次 / 已变更”决定是否弹出确认框——开启“自动信任新服务器密钥”后，状态为“首次”的未知主机不再弹框而直接信任并继续，状态为“已变更”仍会警告；`connect_session` 仅在用户确认 / 自动信任的指纹、或已保存指纹与实际密钥一致时才继续认证。主机密钥只在整条连接认证成功后写入 known_hosts。
- **认证重试**：密码错误 / 未保存密码、私钥需要口令 / 口令错误会重新弹出凭据对话框；重试沿用已信任的主机指纹，不会重复弹主机密钥确认。
- **同步输入广播**：终端输入统一经前端 `sendSessionInput` 发送；同步开启且来源会话在同步组内时，同一输入会并发发送给组内其他已连接会话（键盘输入、粘贴、快捷命令均走该路径），未勾选的会话不受影响。
- **SFTP 延迟建连**：SSH 会话首次打开文件面板时才申请 `sftp` 子系统通道，不影响只使用终端的会话。
- **进程退出检测**：Windows ConPTY 下子进程退出后输出管道不一定立刻关闭，本地任务同时监听读取线程与子进程退出状态，避免会话卡在“运行中”。

## 快速开始

### 环境要求

- Rust **1.92+**（当前使用 stable-x86_64-pc-windows-msvc 构建；Linux / macOS 需对应的 Tauri 依赖）
- Node.js **20+**、pnpm **10+**
- Windows 10/11 自带 WebView2 Runtime；旧系统需要安装
- Windows 需要 MSVC 生成工具与 Windows SDK

### 开发模式

```bash
pnpm install
pnpm tauri dev          # 启动真实的 Tauri 桌面应用
```

只预览界面（模拟后端，无需编译 Rust）：

```bash
pnpm dev                # http://127.0.0.1:1420
```

### 构建

```bash
pnpm build              # tsc --noEmit && vite build（产物在 dist/，会被嵌入 Rust 可执行文件）
cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml
# 产物：src-tauri/target/release/rustshell.exe（Windows）
# 注意：--features custom-protocol 会把 dist/ 内嵌进可执行文件；
# 不加该特性时 Tauri 处于开发模式，会去加载 devUrl (http://localhost:1420)。
```

也可以使用 `pnpm tauri build` 生成平台安装包（本仓库未随附安装包构建产物）。仓库中已构建的可执行文件位于 [src-tauri/target/release/rustshell.exe](src-tauri/target/release/rustshell.exe)。

> 发布配置开启了 LTO、`opt-level = "s"`、`panic = "abort"` 和 strip，首次 release 构建耗时较长。

## 使用说明

### 会话与连接

- 左侧“会话管理”支持按名称、主机、用户名搜索；点击分组标题折叠 / 展开。
- 点击 **+** 或 **新建会话** 打开连接对话框：
  - **SSH 会话**：名称、分组、主机、端口、用户名、认证方式（密码 / 公钥）、启动命令。
  - **本地终端**：选择自动探测到的本地 Shell，或填写自定义可执行文件路径。
- “仅保存”只保存配置；“保存并连接”保存后立即连接；新建会话与快速连接对话框都提供“仅本次连接”，不会保存会话。
- 新建 / 快速连接对话框会自动带入“默认会话属性”（见下一节）。
- 首次连接未知主机时默认核对 SHA-256 指纹；可在设置 → 安全与数据开启“自动信任新服务器密钥”跳过首次确认，主机密钥变化仍会出现红色警告和旧指纹。
- 连接框关闭后可能出现密码 / 私钥口令提示框；提示框中的“记住”会把凭据加密保存到对应会话。
- **SSH 退出自动回落本地终端**：在 SSH 会话中执行 `exit` 或远程会话自然结束后，标签会自动切换为本地 Shell（默认本地终端，Windows 下为探测到的 PowerShell / CMD 等），而不是停留在“会话已结束”；可继续输入 `ping`、`ipconfig` 等本机命令。只有回落本地终端失败时才会保留“会话已结束”卡片（可重新连接或关闭标签）。
- **在本地终端用 ssh 继续连接（PowerShell / CMD 中间层）**：RustShell 启动 Windows PowerShell、PowerShell 7 或 CMD 本地终端时，会在该子进程的 PATH 最前面注入位于 `%APPDATA%\com.rustshell.desktop\ssh-shim` 的 `ssh.cmd` / `ssh-shim.ps1` 包装命令（仅影响 RustShell 打开的终端）。在本地 Shell 中输入简单的 `ssh host`、`ssh user@host`、`ssh host:port`、`ssh -p 端口 ...`、`ssh -l 用户 ...` 并回车时，由 shim 将请求写入本地请求目录并由 RustShell 接管，不启动系统 ssh；随后按与顶部快速连接完全相同的流程连接（OpenSSH 配置 / 默认会话属性、主机密钥确认、认证提示），连接成功后新 SSH 标签会替换当前本地标签，SFTP 文件面板与服务器状态监控随之可用。命令由真实的 PowerShell/CMD 执行，所以历史记录、粘贴、编辑、Tab 补全都由 shell 自身处理；`ping`、`ipconfig`、`echo` 等其它命令原样放行。带 `-i`、`-v`、`-L`、`-o` 等其他选项或带远程命令时，shim 直接交给系统 `ssh.exe` 执行。Git Bash / 自定义本地 Shell 仍使用旧的前端命令行识别作为兼容回退。本地 Shell 自身输入 `exit` 则正常关闭标签。

### 主题、字体与实时预览

- **9 套主题**：深海夜色（默认深色）、清爽浅色、Tokyo Night、Catppuccin Mocha、Nord、Dracula、Gruvbox Dark、One Dark、Solarized Light。每个主题同时提供界面配色和终端 ANSI 配色（背景、前景、16 色、光标、选区、滚动条），在“设置 → 外观”的缩略图中选择后立即生效并保存。
- **字体**：内置 5 款开源等宽字体（JetBrains Mono、Fira Code、IBM Plex Mono、Source Code Pro、Geist Mono，SIL Open Font License，随应用离线提供 latin 子集 woff2），并保留系统字体 Cascadia Mono 与 Consolas 选项；中文等非拉丁字符自动回退到系统字体。
- **实时预览**：右侧预览会使用当前主题的终端配色，按真实字体和实际字号（11–24px，不再截断）渲染，正确显示方块 / 下划线 / 竖线三种光标以及闪烁开关；预览下方提示会同步显示当前主题、字体、字号与光标状态。
- **立即应用**：主题、字体、字号、光标样式 / 闪烁、回滚缓冲修改后立即更新所有已打开的终端（并重新计算终端行列数），无需重连或重启。

### 多会话同步输入

需要同时在多台机器上执行同一条命令时，可使用输入同步：

- 打开至少 2 个已连接的会话（SSH 或本地终端均可），点击标签栏右侧的 **同步输入**。
- 在“同步输入”对话框里勾选需要联动的会话：默认全选，也可以点“全选 / 全不选”后只勾选其中几个；点击 **启用同步**。至少需要勾选 2 个已连接会话。
- 开启后，在任意一个已勾选的会话里输入（键盘输入、粘贴、快捷命令栏插入均支持），其他已勾选的会话会同时收到相同输入；未勾选的会话不受影响。
- 开启时标签栏按钮高亮并显示组内会话数，每个参与同步的标签前会出现同步图标，终端上方显示同步横幅；组内任一已选会话均可作为输入来源。
- **关闭 / 加入当前会话同步**：同步横幅上提供 **关闭当前会话同步** 按钮，只把当前会话移出同步组，其他已选会话继续互相同步；同步模式保持开启（剩余已连接成员不足 2 个时暂停广播，不会自动关闭）。被移出的当前会话标签不再显示同步标记，其他活动会话或当前会话可点击横幅上的 **加入当前会话** 单独加入同步组；已选会话不足 2 个时也可以再次加入，恢复后立即恢复同步。
- **取消同步**：点击横幅上的 **关闭同步**，或打开“同步输入”对话框点击左下角 **关闭同步**；也可以点击 **管理** 重新调整勾选的会话。关闭后各会话恢复独立输入。
- 如果组内有会话断开 / 关闭，会自动从同步组移除；同步模式保持开启，已连接成员少于 2 个时暂停广播。横幅仍提供“加入当前会话”（当前活动会话已连接且不在组内时）与“关闭同步”；在“同步输入”对话框中，同步已启用时也允许只保留 1 个已连接会话后保存。

### 默认会话属性与免保存直连

当需要频繁连接大量机器、不想逐个保存会话时，使用 **设置 → 默认会话属性** 管理多套命名配置。每套配置包含一个默认端口和一组**按顺序尝试的认证方式**；每个认证方式单独填写用户名，并选择密码或公钥。它由一个总开关和一组配置组成：

- **启用默认会话属性** 开关：
  - 开启：顶部快速连接与新建会话自动应用当前选中的配置；
  - 关闭：快速连接回退为弹出连接对话框，新建会话不再预填默认值；已有配置会保留，重新打开开关即可恢复。
- **配置列表**：例如“配置1”“配置2”……每行显示配置名称、认证方式尝试顺序（如 `root/公钥 → root/密码 → deploy/公钥 · 端口 22`）、方式数量与已保存凭据标记（已存密码 / 已存口令）；点击左侧圆点把该配置设为“当前使用”（同一时刻只有一套当前配置）。
  - **添加配置**：点击“添加配置”打开“添加默认配置”对话框，填写配置名称、默认端口，并在“认证方式（按顺序尝试）”中配置一种或多种认证方式，最后点击“保存配置”。第一套添加的配置会自动成为当前使用。
  - **每个认证方式**：
    - **用户名**：必填，每个方式独立填写（例如方式 1 用 `root`、方式 2 用 `deploy`）。
    - **认证方式**：密码（填写密码，可勾选“记住密码”加密保存）或公钥（选择私钥文件，支持 OpenSSH / PEM / PKCS#8 / PPK，可填写私钥口令并勾选“记住口令”加密保存）。
    - 点击 **添加认证方式** 可继续添加，数量不限于 3 个；每个方式右上角有 **上移 / 下移 / 删除** 按钮调整尝试顺序（至少保留一种）。
  - **编辑配置**：点击配置行或右侧铅笔按钮打开“编辑默认配置”对话框；密码 / 口令输入框留空表示保持已保存的值，取消“记住”并保存则清除该凭据。
  - **删除配置**：点击右侧垃圾桶按钮并确认删除；删除当前配置后会自动把剩余的第一套配置设为当前使用，删除最后一套后列表为空，需要重新添加。
  - 只有点击“保存配置”才会写入后端；点击“取消”、遮罩或按 Esc 会放弃此次编辑，设置窗口底部的“完成”只负责关闭设置。

连接时会按认证方式列表顺序逐个尝试：

1. **先校验主机密钥**：首次连接新主机默认需核对并信任 SHA-256 指纹（保存在 `known_hosts.json`，不是已保存会话）；一次连接尝试中只确认一次。在设置 → 安全与数据开启“自动信任新服务器密钥”后，首次连接未知主机将自动信任并继续，不再弹出确认框；已记录主机密钥发生变化时仍会警告。
2. **依次尝试认证方式 1、2、3……**：密码错误、密钥被拒、私钥口令错误、私钥文件不可用等认证失败会自动换下一种；某一种登录成功就停止并进入终端。
3. **未保存的凭据按需询问**：某个方式没有保存密码 / 口令时，会弹出标题类似“认证方式 1/3：输入登录密码”的对话框；输入后继续尝试该方式，若仍认证失败会继续尝试下一种；取消询问则终止本次连接。
4. **网络错误不切换**：无法连接、超时等非认证错误会直接报错，不再逐个方式重试。
5. **全部失败 → 手动认证**：当配置中的所有认证方式都因认证错误失败时，不再只弹出错误提示，而是弹出“手动认证”窗口（显示主机、端口、第一尝试用户名与失败原因）。窗口默认带入首个认证方式的用户名和认证方式（密码，或公钥及其私钥路径），可切换 **密码 / 公钥** 并输入密码或私钥文件 + 口令；仅本次连接、不保存会话；凭据错误时错误显示在窗口内，可直接修改重试；网络类错误仍直接报错。

其他入口的行为：

- **顶部快速连接直连**：按钮显示“直连”，占位提示显示当前配置，例如“配置1：root · 公钥 等 3 种方式”。输入 `host` 或 `user@host[:port]` 后回车即按当前配置的认证方式顺序尝试，**不会保存会话**，也不打开会话配置对话框。
  - 输入 `user@host` 时会用该用户名覆盖每个认证方式中的用户名：密码只对原用户名生效（覆盖后该密码方式会弹窗询问密码，不会误用原用户名保存的密码）；公钥的已存口令只属于对应私钥文件，覆盖用户名后仍可复用。
- **新建会话自动带入**：点击“新建会话”时，对话框预填当前配置的**第一个认证方式**与端口，并提示“已套用默认配置‘配置1’”，同时说明该配置共有 N 种认证方式。只填主机、保持默认登录信息并点击“仅本次连接”时，会按顺序尝试全部认证方式且不保存会话；如果修改了用户名 / 认证方式 / 私钥，或手动填写了密码 / 口令，则只按当前这一种方式连接。“仅保存 / 保存并连接”保存的普通会话只保存当前这一种认证方式。
- **回退条件**：开关关闭、还没有任何配置，或当前配置没有任何认证方式时，顶部快速连接会回退为弹出连接对话框（预填用户输入的主机 / 用户名等信息）。

注意事项：

- 后端只有在总开关开启，并且请求明确引用某套默认配置与某个认证方式时，才会取用对应的已保存凭据；密码保存值仅用于该方式自己的用户名，公钥口令仅用于该方式自己的私钥路径，不会把凭据错配给其他用户名或私钥。
- 默认属性仅适用于 SSH 会话；本地终端仍通过侧栏“快速启动”或新建本地终端会话打开。
- 默认密码 / 口令仅在勾选“记住”时加密保存到本机；未勾选时每次需要时按上述规则询问。
- 浏览器预览模式预置了两套演示配置：**配置1** 有 3 种认证方式（① root + 公钥 `id_ed25519`，已存口令；② root + 密码；③ deploy + 公钥 `id_rsa_deploy`）；**配置2** 为 ops + 密码（端口 2222），已存密码均为 `demo`。在预览中输入密码 `wrong` 可模拟认证失败，从而体验自动切换下一种方式；私钥路径包含 `locked` 会要求口令、包含 `missing` 会模拟私钥文件不可用。
- `session_defaults.json` 会自动迁移旧格式：上一版“每套配置单一认证方式”会各自变为对应配置的第 1 个认证方式；更早的单配置格式会迁移为“配置1”并设为当前使用。

### OpenSSH 配置与跳板机

- 在 **设置 → OpenSSH 配置** 中可启用/关闭“读取本机 OpenSSH 配置（~/.ssh/config）并使用 ProxyJump 跳板机”，默认开启；下方显示实际读取的配置文件路径、Host 别名与 Match 规则摘要，可点击刷新重新读取；具体 Host 别名右侧带“连接”按钮，可直接按该配置发起连接。
- 快速连接（顶部输入框）或“新建会话”中输入 `~/.ssh/config` 里的别名、或匹配 `Match originalhost` 规则的地址时，会自动套用：
  - `HostName`（支持 `%h`、`%n`、`%p`、`%r`、`%d`、`%u`、`%%` 等常见替换）
  - `User`、`Port`
  - `IdentityFile`（支持 `~`，多个按顺序尝试；未配置时按顺序尝试默认 `~/.ssh/id_ed25519`、`id_rsa`、`id_ecdsa`、`id_dsa` 中存在的文件）
  - `ProxyJump`（支持逗号分隔的多级跳板机及嵌套跳板机；`none` 可禁用）
- 规则匹配支持 `Host` 通配符 `*` / `?` / `!` 否定、多个模式、`Match originalhost` / `Match host` / `Match user` / `Match all` 以及常见 `Include` 文件；按 OpenSSH 的“先匹配到的值生效”语义处理（IdentityFile 累积）。不支持的 Match 条件（如 `exec`、`tagged`）不会误匹配。
- 示例：若配置包含 `Match originalhost 192.168.50.*` → `User ops`、`ProxyJump jump-server`，而 `jump-server` 定义了 `HostName`、`User`、`Port`、`IdentityFile`，则在快速连接输入 `192.168.50.1` 时，会自动经该跳板机连接并以 `ops` 用户、配置/默认私钥登录。
- 跳板机按顺序使用其解析出的私钥文件（配置的 IdentityFile 或默认私钥）进行公钥认证；当前仅支持无需口令的跳板机私钥，不支持跳板机密码、SSH Agent 或 `ProxyCommand`。
- 认证顺序与 OpenSSH 一致：连接时先尝试 `none` 认证（部分经跳板机访问的内网主机只允许 `none` 登录时可直接成功），再使用配置的私钥；目标拒绝私钥时按应用原有流程报错。
- 目标主机的指纹仍按应用的 known_hosts 流程确认/保存；跳板机主机密钥当前不在应用 known_hosts 中校验。
- 已保存的普通会话仍使用其保存的主机、端口、用户名与认证方式；OpenSSH 配置主要作用于快速连接、“新建会话”的“仅本次连接”与设置页的别名连接。

### SFTP 文件面板

- 点击顶部 **文件** 打开。只有当前活动标签是已连接的 SSH 会话时才可用。
- 路径栏可直接输入路径后回车；`↑` 返回上一级，`⌂` 回到主目录。
- 双击文件夹进入，双击文本文件直接打开内置编辑器；行内下载按钮可下载任意文件（双击已知二进制类型文件也走下载），行内按钮还可重命名、删除。
- “上传文件”可多选；“上传文件夹”会递归创建远程目录并上传其中文件（跳过本地符号链接）。
- 删除文件夹会递归删除其中所有内容，操作前有确认对话框。
- **双击编辑远程文本文件**：编辑器以居中的大窗口打开，顶部工具栏可切换语言模式、换行符（LF / CRLF / CR）、自动换行、跳转行，并显示文件编码；底部状态栏显示光标行列、总行数、保存状态与文件大小。修改后按 Ctrl+S 会立即写回远程服务器并刷新文件列表，标题旁的圆点与状态栏提示未保存状态；关闭有未保存修改的文件时会确认“放弃未保存的修改？”。文件内容按原编码与原换行符保存（UTF-8 BOM 与 CRLF 实测保持不变），权限保持不变。编辑器读取上限 2 MB，二进制或非 UTF-8/UTF-16 文件会提示并可用行内下载按钮下载。
- **SFTP 子系统未启用时**：RustShell 会自动切换到 SSH exec 兼容模式，尝试用 `sh -c` 在常见路径（`/usr/lib/openssh/sftp-server`、`/usr/libexec/openssh/sftp-server`、`/usr/lib/ssh/sftp-server`、`/usr/lib/sftp-server`、`/usr/local/libexec/...` 等）或 `sftp-server` / Windows `sftp-server.exe` 中找到并启动 OpenSSH SFTP 服务器；成功后面板标题显示“兼容模式”，浏览、上传、下载、重命名、删除等操作保持完整。若找不到 `sftp-server`，请让服务器管理员在 `sshd_config` 中启用 `Subsystem sftp` 或安装 `openssh-sftp-server`，面板会给出对应错误提示。
- **状态标签页**：点击右侧面板顶部的“状态”，可查看远程 Linux 主机的实时状态（文件视图仍在“文件”标签）：
  - 顶部显示主机名、运行时间、1/5/15 分钟负载，每 2.6 秒自动刷新，右上角可手动刷新。
  - CPU 卡片：使用率、核心数与 CPU 型号；内存卡片：已用 / 总量、占比、Swap；超过 65% 变黄、超过 85% 变红。
  - 网络卡片：下载 / 上传实时速率、累计流量、最近 30 次采样的双线趋势图与当前峰值。
  - 磁盘占用：显示全部可识别的 `/` 与 `/dev/*` 挂载点（最多 64 个）；不超过 4 个时直接展开，超过 4 个时列表固定高度、用鼠标滚轮向下滚动查看其余挂载点，标题显示“N 个挂载点 · 滚轮查看全部”。每个挂载点显示占用率、占用条、已用 / 总量 / 可用空间。
  - 进程占用排行：采集服务器全部进程后按 CPU 或内存排序展示前 6 个（排名、名称、PID、CPU%、内存%、RSS 与占比条）；内存百分比按 RSS / 总内存重新计算并保留两位小数（低于 1% 的进程不再都显示为 0.0%）。
  - 采集依赖 SSH exec 与远端 Linux 的 `/proc`、`df`、`ps`；非 Linux 或禁止 exec 的主机会显示无法读取状态及原因。

### 快捷键

| 快捷键 | 作用 |
| --- | --- |
| `Ctrl+Shift+T` | 新建会话 |
| `Ctrl+Shift+W` | 关闭当前标签（可在设置中开启确认） |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 切换标签 |
| `Ctrl+Shift+F` | 当前终端内搜索（`Enter` 下一个，`Shift+Enter` 上一个，`Esc` 关闭） |
| `Ctrl+Shift+C` | 复制终端选中内容 |
| `Ctrl+Shift+V` | 从剪贴板粘贴到终端 |
| `Ctrl+,` | 打开设置 |
| `Ctrl+F1` … `Ctrl+F12` | 插入第 1–12 个快捷命令到当前会话，不自动回车（按“快捷命令”栏中的顺序；超出 12 个的命令无快捷键；弹窗打开或会话未连接时不会发送；可补参数后按 Enter 执行） |
| 标签上按鼠标中键 | 直接关闭该会话标签（遵循“关闭已连接的标签页前确认”设置） |
| 终端内右键 | 复制 / 粘贴 / 全选 / 清空屏幕 / 查找 |
| 双击文件行 / 文件夹行 | 打开远程文本编辑器 / 进入文件夹 |
| 编辑器内 Ctrl+S | 立即保存回远程服务器 |
| 编辑器内 Ctrl+F / Ctrl+H | 查找 / 替换 |
| 编辑器内 Ctrl+G | 跳转到指定行 |
| 编辑器内 Ctrl+Z / Ctrl+Y | 撤销 / 重做 |
| 编辑器内 Ctrl+D / Ctrl+Shift+K | 复制当前行 / 删除当前行 |
| 编辑器内 Ctrl+/ | 切换行注释 |
| 编辑器内 Alt+↑/↓ 或 Ctrl+Shift+↑/↓ | 上移 / 下移当前行 |

快捷命令快捷键说明：

- 快捷命令按当前列表顺序编号：第 1 个为 `Ctrl+F1`，第 2 个为 `Ctrl+F2`，依此类推直到 `Ctrl+F12`；增删命令后快捷键会自动顺延。
- 快捷命令条隐藏时快捷键依然有效；插入目标仍是当前活动会话（开启同步输入且当前会话在同步组内时，会同步插入给组内其他会话）。快捷键只插入命令文本，不发送回车；命令末尾没有空白时会自动补一个空格，方便直接输入参数，确认后再按 Enter 执行。
- 鼠标中键关闭标签会先经过关闭确认设置：若开启“关闭已连接的标签页前确认”，会弹出确认框。

### 数据与安全

| 文件 | 说明 |
| --- | --- |
| `profiles.json` | 会话配置（密码、口令字段仅保存密文） |
| `session_defaults.json` | 默认会话属性：`enabled` 总开关、`activeId` 当前配置、`profiles` 配置数组（每套含名称、端口与 `attempts` 认证方式数组；每个方式含独立用户名、认证方式、私钥路径，密码 / 口令仅保存密文） |
| `known_hosts.json` | 已信任主机的密钥类型与 SHA-256 指纹 |
| `secret.key` | 本机随机生成的 AES-256 密钥（Base64） |

- **Windows 数据目录**：`%APPDATA%\com.rustshell.desktop\`
- **Linux**：`$XDG_DATA_HOME/com.rustshell.desktop/` 或 `~/.local/share/com.rustshell.desktop/`
- **macOS**：`~/Library/Application Support/com.rustshell.desktop/`

安全说明：

- 密码 / 口令渲染进程不会从磁盘读回后明文回显；编辑会话或默认属性时输入框留空表示“保持原值”，取消“记住”并保存则清除对应密文。
- 默认密码属于默认用户名，默认私钥口令属于默认私钥文件；后端只在登录身份与默认属性匹配时使用默认凭据，避免把默认凭据发给不匹配的主机 / 用户。
- 加密密钥与数据文件位于同一用户目录，防护目标是避免明文落盘与随手查看；它不等同于操作系统级密钥链。对能完整读取你用户目录的攻击者，应依赖磁盘加密与系统账户安全。
- 主机指纹的 SHA-256 Base64 计算与 OpenSSH 一致；主机密钥保存策略为本应用独立的 TOFU 存储，不读取也不修改 `~/.ssh/known_hosts`。
- 除用户主动连接的 SSH 目标外，应用不进行任何网络访问，也没有遥测。

## 测试与验证

```bash
# Rust：21 个测试，覆盖加密存储、凭据持久化、默认配置多认证方式增删改/排序/凭据保留/启用开关/当前配置/v2 与 v1 旧格式迁移/按用户名与私钥路径匹配、OpenSSH 配置 Host/Match/ProxyJump 解析、监控脚本 base64 传输与全部进程采集、RSS 内存百分比、多于 6 个挂载点解析、本地 Shell ssh 中间层脚本与请求目录处理、SFTP 文本文件 UTF-8/BOM/UTF-16 编解码与二进制识别、known_hosts 状态转换、
# 本机 ConPTY / cmd.exe 交互与退出、内嵌 SSH/SFTP 服务器上的
# 主机密钥拒绝、密码错误、公钥认证、SFTP 子系统文件操作、SFTP exec 兼容模式回退、shell 交互、上传/下载/重命名/递归删除、远程监控 /proc 解析与 SSH exec 采集
cargo test --manifest-path src-tauri/Cargo.toml --lib

# 前端测试：19 个 Vitest 测试（工具函数、多配置/认证方式摘要、9 套主题调色板）
pnpm test

# 类型检查 + 生产构建
pnpm build
```

本次交付前已实际验证：

- `cargo test --lib`：21 passed。
- `pnpm test`：21 passed（含编辑器语言识别测试）。
- `pnpm build`：TypeScript 无错误，Vite 构建成功。
- 浏览器预览端到端操作（模拟后端）：
  - 基础流程：打开本地终端、输入命令、SSH 主机密钥确认、信任后连接、密码错误重试、快速连接、SFTP 新建 / 上传 / 重命名 / 删除 / 下载、快捷命令发送、终端搜索、深浅主题切换、关闭与重连。
  - 默认会话属性（多认证方式）：全新预览预置“配置1”（root/公钥 → root/密码 → deploy/公钥，3 种方式）与“配置2”（ops/密码，端口 2222），顶部显示“配置1：root · 公钥 等 3 种方式”；设置中打开配置1编辑弹窗可见 3 个认证方式卡片，每个方式独立用户名与凭据/密钥字段；新增“配置3 · 回退测试”（① root + 已存密码 wrong；② deploy + 已存密码 demo；端口 2200）并设为当前后，快速连接 `fallback.example.com` 只确认一次主机密钥，随后第 1 种方式认证失败、自动换第 2 种并成功登录为 `deploy@fallback.example.com:2200`，无密码询问、未新增已保存会话；新增“配置4 · 提示测试”（① alice + 未记住密码；② bob + 已存密码）并设为当前后，快速连接 `prompt.example.com` 第 1 种方式弹出“认证方式 1/2：输入登录密码”，输入错误密码后自动换第 2 种并成功登录为 `bob@prompt.example.com:2201`；随后编辑配置4将第 2 种方式上移并删除原第 1 种，列表摘要更新为单方式 `bob/密码`；切回配置1打开新建会话，提示包含“该配置共有 3 种认证方式……按顺序全部尝试”，仅填主机并点击“仅本次连接”后自动信任主机并成功登录为 `root@dialog.example.com`，已保存会话数仍为 6。
  - 自动信任新服务器密钥：在设置 → 安全与数据开启后，快速连接全新主机 `autotrust.example.com` 未出现“确认服务器身份”对话框，直接完成连接且未新增已保存会话；关闭该选项后，快速连接 `manualtrust.example.com` 重新弹出主机密钥确认框。
  - 多会话同步输入：在全新预览打开 3 个本地终端标签，于“同步输入”对话框全选启用后，在活动终端输入 `echo SYNC_ALL_1` 回车，三个标签均显示命令与 `SYNC_ALL_1` 输出；取消勾选第一个标签并“保存并同步”后，在第三个标签输入 `echo SYNC_PARTIAL`，仅第二、第三个标签收到，未勾选的第一个标签不受影响；切换到未勾选的第一个标签输入 `echo NO_SYNC_1`，其他标签未收到；点击横幅“关闭同步”后在第三个标签输入 `echo AFTER_STOP`，仅当前标签收到；重新全选启用后点击快捷命令栏“查看磁盘 df -h”，所有同步标签均收到该命令；同步按钮数量、标签同步标记、横幅提示、未加入会话的“加入当前会话”，以及“全不选”时“启用同步”按钮禁用均符合预期。
  - 标签栏溢出与单会话退出同步：打开多个本地标签直到标签栏出现横向溢出，出现左右滚动按钮且新建 / 切换标签时当前标签自动滚入可见区域，点击左右按钮可以横向滚动查看被遮挡的前后标签；在 3 个标签全选同步后点击横幅“关闭当前会话同步”，当前会话被移出同步组（同步标记消失，横幅显示“当前会话未加入”与“加入当前会话”，组内仍保留 2 个会话），在未加入的当前会话输入 `echo CUR_OFF_OK` 不会同步到其他会话；切到仍在组内的第一个标签输入 `echo GROUP_STILL` 后，第二个标签收到而第三个未收到。
  - 主题、字体与实时预览：设置中 9 套主题卡片均显示各自的配色缩略图与色板；切换到 Tokyo Night 后界面/弹窗/预览背景与强调色立即变化，切换到 Dracula 后侧栏、按钮、欢迎页渐变与背景变为紫调，切换到 Solarized Light 后界面与终端预览变为米色浅色主题；打开本地终端后切换主题，xterm 终端背景、前景与配色实时更新；将字体改为 JetBrains Mono（内置）并把字号调到 20px 后，预览字体明显改变、字号真实增大，提示行同步为“Tokyo Night · JetBrains Mono · 20px · 下划线光标（闪烁）”；在 方块 / 下划线 / 竖线 间切换时光标形状与提示同步变化，取消“光标闪烁”后预览光标停止闪烁；切换 Solarized Light 后终端背景同步变为米色。
  - 快捷命令快捷键：预览的快捷命令栏显示 `Ctrl+F1`–`Ctrl+F4` 快捷键标签；v0.3.1 起按 `Ctrl+F1`、`Ctrl+F2` 只把第 1、2 条演示快捷命令插入当前会话，不自动回车（命令末尾缺少空白时自动补一个空格），可继续输入参数，按 Enter 才执行；验证了 F1–F12 在终端自定义按键处理中正确放行给全局快捷键。
  - 默认配置失败后手动认证：新建默认配置“失败测试”（2 种密码方式均为 `wrong`，端口 2200）并设为当前；快速连接 `manual.example.com` 并信任主机密钥后，两种认证方式均失败并弹出“手动认证”窗口（提示 2 种方式失败及最后错误，用户名预填 root）；输入 `bob / wrong` 时错误显示在窗口内且窗口保持打开；改为 `bob / demo` 后连接成功为 `bob@manual.example.com:2200`，已保存会话数保持 6、未新增会话。
  - 手动认证支持公钥：在“手动认证”窗口中切换到“公钥”，私钥文件与私钥口令占位/浏览按钮正常显示；填入测试私钥路径与口令后点击“连接”，成功建立 `root@manual.example.com:2200` 会话，证明手动认证不再只支持密码。
  - 服务器状态监控：连接 SSH 预览会话后打开右侧“文件”面板并切换到“状态”，展示主机名 `prod-web-01`、运行时间、负载、CPU 使用率与 8 核型号、内存/Swap 占用、网络下载/上传实时速率与累计流量（首轮采样后显示实时速率与趋势线）、7 个挂载点（`/`、`/boot`、`/data`、`/disk/vol1..3`、`/var/log`）的磁盘占用列表（固定高度并提示“7 个挂载点 · 滚轮查看全部”，可用滚轮查看全部），以及进程占用排行；点击“内存”切换排序后进程按内存占比重排，自动刷新时间与数据每 2.6 秒更新。
- 真实 Rust 后端：通过进程内 russh 服务器测试真实 SSH 握手、密码与公钥认证、shell 通道读写、SFTP 子系统全部文件操作，并模拟服务器禁用 SFTP 子系统（subsystem 请求失败、exec 通道可启动 sftp-server）验证自动回退到 `SftpMode::Exec` 后可正常列目录；通过同一进程内 SSH 服务器的 exec 通道返回监控样例，验证 `monitor::fetch_snapshot` 端到端采集、解析出主机名/CPU/内存/磁盘/网络/进程；通过 ConPTY 测试真实 `cmd.exe` 输出与退出；默认会话属性由 store 单元测试覆盖：多套配置与多认证方式增删改、顺序保存、按方式保留/清除凭据、首套自动设为当前、删除当前自动顺延、启用开关关闭后凭据查询失效、按配置/方式 ID 查找凭据（密码按用户名、密钥按路径匹配）、加密落盘与重载、校验错误、v2 与 v1 旧格式自动迁移。
- **真实桌面可执行文件**：`custom-protocol` 发布版（约 6.33 MB）在关闭 Vite 开发 / 预览服务器后独立启动，WebView2 调试目标为 `http://tauri.localhost/`（说明前端资源已内嵌）。通过 WebView2 调试协议驱动实际桌面进程完成：
  - 点击欢迎页“打开本地终端”，启动真实 Windows PowerShell（ConPTY）并显示提示符；
  - 在终端中输入 `echo RUSTSHELL_E2E_OK` 并回车，xterm.js 正确回显命令与输出；
  - 通过连接对话框填写并“仅保存”一个带密码的 SSH 会话，侧栏与 `profiles.json` 正常写入；再通过删除按钮和确认框删除，`profiles.json` 恢复为 `[]`；
  - 关闭标签后真实 PowerShell 会话被结束后端（标签数归零）；
  - 默认会话属性（多认证方式）：真实桌面启动后自动把操作者已有的单方式“配置1”迁移为 1 个认证方式（保留原 id、名称、用户名、端口与密码密文）；随后新增“配置2 · 多方式测试”（端口 2200，3 种认证方式：① root + 密码 ② deploy + 密码 ③ bob + 公钥 + 口令），列表显示“3 种方式 / 已存密码 / 已存口令”及 `root/密码 → deploy/密码 → bob/公钥`；把配置2 设为当前使用后顶部显示“配置2 · 多方式测试：root · 密码 等 3 种方式”且按钮为“直连”；输入 `127.0.0.1` 回车直接由 Rust 后端探测并在无服务器时提示“无法连接到 127.0.0.1:2200：由于目标计算机积极拒绝…”（未弹连接对话框、标签数 0、已保存会话数 1 未变）；打开新建会话对话框时用户名 `root`、端口 `2200`、认证方式“密码”已预填，提示包含“该配置共有 3 种认证方式……”，底部含“仅本次连接”；再次编辑配置2 时 3 个认证方式卡片及 bob 的私钥路径正确回显；`session_defaults.json` 中两套配置的 `attempts` 顺序和内容正确，`wrong-e2e` / `prod-e2e` / `key-pass-e2e` 等明文均未出现，均写入 `passwordEnc` / `passphraseEnc` 密文；验证结束后恢复了测试前的默认配置备份（仅保留原有“配置1”），`profiles.json` 与 `known_hosts.json` 哈希保持不变。
  - 自动信任与真实 SSH 验证：使用本机临时 Python/Paramiko SSH 服务器（127.0.0.1:2222，仅接受 root/demo）验证；开启设置后其勾选状态写入应用设置；新建临时默认配置“自动信任测试”（2 种密码方式：root/wrong-e2e → root/demo，端口 2222）并设为当前；快速连接 `127.0.0.1` 期间用 MutationObserver 监控页面，全程未出现“确认服务器身份”对话框，第 1 种密码认证失败后自动切换第 2 种成功登录，标签显示 `root@127.0.0.1`、终端出现测试 SSH 服务器 banner、状态栏为 `SSH 已连接 root@127.0.0.1:2222`，已保存会话数仍为 1；随后 `known_hosts.json` 才写入 `127.0.0.1:2222`（ssh-rsa），`session_defaults.json` 中临时配置两种密码均为密文且无明文；验证结束后关闭测试服务器，恢复测试前的默认配置与 known_hosts 备份并关闭该设置，`profiles.json` 哈希保持不变。
  - 多会话同步输入（真实桌面 + 真实本地 Shell）：打开 Windows PowerShell ×2 与命令提示符 (CMD) 共 3 个已连接本地终端，在“同步输入”对话框全选启用后，于活动终端输入 `echo sync_real_ok`，三个会话均出现命令回显与 `sync_real_ok`；取消勾选第一个并保存（组内 2 个会话）后，在第二个标签输入 `echo sync_partial_ok`，仅第二、第三个会话收到；点击横幅“关闭同步”后在第二个标签输入 `echo sync_stop_ok`，仅该会话收到；标签栏同步按钮数量、标签同步标记、横幅与关闭操作正常，测试结束关闭全部本地标签后会话正常结束。
  - 标签栏溢出与单会话退出同步（真实桌面）：打开 Windows PowerShell ×2 与命令提示符 (CMD) 共 3 个本地标签并全选启用同步，横幅出现“关闭当前会话同步”；点击后当前 CMD 会话被移出同步组（同步标记由 3 变 2，横幅显示“当前会话未加入”及“加入当前会话”）；在已移出的 CMD 中输入 `echo real_cur_off` 仅该会话收到；切到仍在组内的第二个 PowerShell 输入 `echo real_group_still`，前两个 PowerShell 均收到而 CMD 未收到；随后再打开 3 个本地标签使标签栏溢出（共 6 个标签，scrollWidth 1147 > clientWidth 960），出现左右滚动按钮，点击左按钮 scrollLeft 134→0、右按钮 0→187，可正常横向滚动查看；最后关闭全部本地标签，用户原有配置与主机记录哈希保持不变。
  - 主题与字体资源：在 `custom-protocol` 发布版桌面进程中确认 `document.fonts.load` 对 JetBrains Mono、Fira Code、IBM Plex Mono、Source Code Pro、Geist Mono 各返回 1 个字形集（400 状态 loaded），字体文件已随应用内嵌、可离线使用；应用启动后 `data-theme` / `data-theme-mode` 与 CSS 变量（如 light 主题 `--accent: #0284c7`、`--bg-app: #eef2f8`）正确设置。
  - 快捷命令快捷键与鼠标中键关闭（真实桌面）：操作者原有第 1 条快捷命令在命令条显示 `Ctrl+F1`；在 PowerShell 标签按 `Ctrl+F1` 只插入该命令文本（末尾自动补一个空格），终端停留在提示符且未执行；继续输入 `--total` 后命令追加参数但仍未执行，按 Enter 后才真正执行并显示 PowerShell 解析报错与新提示符；按 `Ctrl+F2` 提示“尚未添加快捷命令 2（Ctrl+F2）”；打开 3 个本地标签后用 CDP 对第一个标签发送鼠标中键按下/释放事件，标签数由 3 变 2 且第一个标签被直接关闭（当前未开启关闭确认），最后关闭全部本地标签。
  - 默认配置失败后手动认证（真实桌面 + 本地 SSH 服务器）：用本机临时 Paramiko SSH 服务器（仅接受 root/demo）验证；添加临时配置“手动认证测试”（2 种密码方式 root/wrong-e2e-1 → root/wrong-e2e-2，端口 2222）并设为当前；快速连接 `127.0.0.1` 并信任主机密钥后两种方式均认证失败，弹出“手动认证”窗口；输入 `badpass` 时窗口内显示真实后端错误“认证失败：用户名或密码错误…”并保持打开；输入 `demo` 后连接成功，标签为 `root@127.0.0.1`、终端出现测试 SSH 服务器 banner、状态栏显示 `SSH 已连接 root@127.0.0.1:2222`；另用本机 SSH 服务器（仅接受 root 公钥）验证手动认证的“公钥”模式：在窗口切换到“公钥”、填入测试私钥文件后连接成功为同一主机；验证后恢复测试前的默认配置与 known_hosts 备份，原有数据哈希保持不变。
  - OpenSSH 配置与 ProxyJump（真实桌面 + 本机真实 `~/.ssh/config`）：通过发布版命令验证 `get_ssh_config_info` 能解析本机配置中的 Host 别名与 `Match originalhost` 规则；`resolve_ssh_target` 对匹配规则的内网地址返回配置中的用户名、`IdentityFile` 私钥与 `ProxyJump` 跳板机链，不匹配的地址返回 `matched=false`；在快速连接输入匹配的内网地址后实际经跳板机连接成功（状态栏显示该用户@内网地址已连接）；目标内网主机接受 `none` 认证，已参照 OpenSSH 增加 `none` 优先尝试；测试后恢复默认配置、profiles 与 known_hosts 备份，哈希保持不变。
  - SSH 退出回落本地终端与本地 ssh 接管（真实桌面 + 真实本地 Shell）：打开真实发布版，经 OpenSSH 配置连接内网主机后输入 `exit`，原 SSH 标签自动变为 Windows PowerShell（显示 PS 提示符、状态栏“本地终端”，无“会话已结束”遮罩，并提示已切换本地终端）；在本地 PowerShell 输入 `echo fallback-real-ok` 正常输出；输入 `ssh <匹配规则的内网地址>` 回车后被 RustShell 接管，原本地标签被替换为远程 SSH 会话（标签数保持 1、状态栏显示 SSH 已连接、终端出现远程提示符），行为与快速连接一致；测试后恢复 profiles、known_hosts 与默认配置备份。
  - 服务器状态监控：浏览器预览验证“文件 / 状态”标签切换、CPU/内存/磁盘/网络速率与趋势线、进程排行及 CPU/内存排序切换，2.6 秒自动刷新正常；Rust 进程内 SSH 服务器通过 exec 通道返回监控样例，验证 `monitor::fetch_snapshot` 端到端采集与解析；发布版桌面进程中调用 `monitor_snapshot`（无效会话 ID）返回 `SESSION_NOT_FOUND`，确认命令注册与前后端桥接正常。
  - 服务器状态监控（真实桌面 + OpenSSH ProxyJump）：修复监控脚本经 base64 传输后，在真实桌面经 OpenSSH ProxyJump 连接内网主机并打开“状态”标签，成功显示主机名、运行时间、负载、CPU、内存、网络速率与趋势、磁盘挂载点及进程排行。 另在 v0.2.1 验证磁盘列表：真实主机显示 8 个挂载点（此前被截断为 6 个），标题提示“8 个挂载点 · 滚轮查看全部”，列表固定高度 250px（内容高度 490px），在列表上滚轮向下滚动后 scrollTop 从 0 变为 120；浏览器预览用 7 个演示挂载点验证同样效果。 另在 v0.2.2 验证进程排行：监控脚本不再把 `ps` 截断为前 100 个 PID，而是采集全部进程后排序；真实主机 CPU 排行显示 `pop_machine 129.0%`、`m-telegraf 4.8%` 等，切换内存排行显示 `pop_machine 5.3%（6.71 GB）`、`node_vmagent 0.15%`、`vmagent 0.12%`、`python 0.04%` 等（内存百分比按 RSS / 总内存重算并保留两位小数），不再全部显示 0.0%。 另在 v0.3.0 验证远程文本编辑器（真实桌面调试版 + 真实 SFTP 主机）：在 SFTP 面板双击临时 Python 文件打开 CodeMirror 编辑器，自动识别为 Python 并高亮（26 个高亮 span）；Ctrl+F/Ctrl+H 打开搜索替换面板，Ctrl+G 跳转行、Ctrl+D 复制行、Ctrl+/ 切换注释、Ctrl+Z/Ctrl+Y 撤销重做均生效；未保存时关闭弹出“放弃未保存的修改？”并可选择继续编辑；Ctrl+S 保存后远端文件从 171 B 变为 202 B 且末尾新增 print('editor-save-ok')，刷新列表并提示“已保存”。另创建 CRLF 与 UTF-8 BOM 临时文件验证：编辑器识别 CRLF / UTF-8 BOM，修改并保存后远端仍为 0D 0A 换行和 EF BB BF BOM，原文件权限 640 保持不变；二进制/无效编码由后端 SFTP 文本编解码测试覆盖。测试后已删除远端临时文件并恢复本机应用数据。 发布版 v0.3.0 也在真实主机打开临时 Python 文件并 Ctrl+S 保存成功（远端 113 B，状态栏文件大小同步为 114 B），随后清理远端临时文件。 另在 v0.3.1 验证两个修复（真实桌面发布版）：在本地 PowerShell 标签分别按 Ctrl+Shift+V 与 Ctrl+V，捕获的 keydown 事件均 `defaultPrevented=true`（阻止浏览器原生 paste 事件，避免与手动 term.paste 叠加导致粘贴两遍），每次按键只触发一次剪贴板读取/粘贴提示；按 Ctrl+F1 只插入快捷命令文本（末尾自动补一个空格）且不执行，继续输入 `--total` 后追加参数仍未执行，按 Enter 后才执行并返回提示符。
  - 本地 ssh 命令接管修复（真实桌面 + 真实本地 Shell）：定位到新开本地标签时 xterm 焦点事件 ESC[I / ESC[O 被计入输入缓冲导致命令不匹配；修复为忽略焦点/CSI 控制序列并兼容粘贴后，在新开 Windows PowerShell 标签中键入 `ssh <匹配规则的内网地址>` 会被 RustShell 接管并替换为 SSH 会话（而非启动系统 ssh），SFTP 与状态面板随新 SSH 标签恢复可用；`echo` 等普通本机命令仍正常执行。另验证无 OpenSSH 规则的主机（`ssh root@sh.bt.xiaohecloud.cn`）会进入默认配置尝试并弹出手动认证窗口；接管时立即向本地 Shell 发送 Ctrl+C 清空未执行命令行，取消手动认证后再按 Enter 只会得到新提示符，不会误执行遗留命令启动系统 ssh。
  - 本地 Shell ssh 中间层（真实桌面）：PowerShell 与 CMD 会话均注入 `ssh.cmd`/`ssh-shim.ps1`；输入 `ssh root@sh.bt.xiaohecloud.cn` 时命令被中间层接管并转入 RustShell 连接流程（本机测试时目标返回 Disconnected 错误，不再启动系统 ssh，本地提示符干净）；`echo shim-works` / `echo cmd-ok` 等其它命令正常放行；`ssh -V` 命中回退分支并输出系统 `OpenSSH_for_Windows_9.5p2` 版本；输入 `ssh 11.86.66.1` 被接管并替换为 `hly@11.86.66.1` SSH 会话。
  - OpenSSH 配置（浏览器预览）：设置页“OpenSSH 配置”展示演示配置路径 `C:\Users\demo\.ssh\config`、Host 别名列表（带“连接”按钮）与 Match 规则；快速连接 `10.20.30.1` 时自动按匹配规则以 `ops` 用户和演示私钥建立会话（标签 `ops@10.20.30.1`，未套用默认配置的 root 凭据）；在设置页点击 `centos` 的“连接”后弹出目标主机密钥确认，信任后连接成功为 `root@192.168.60.128`。
  - 同步输入单独加入当前会话（浏览器预览）：打开 2 个 SSH 标签并启用同步后，在活动标签点击“关闭当前会话同步”，横幅仍保持“同步输入已开启”，显示已选 1 个会话、“加入当前会话”按钮与暂停广播提示；点击“加入当前会话”后横幅恢复“组内 2 个会话……”与同步标记，按钮切换回“关闭当前会话同步”。
  - SSH 退出回落本地终端与本地 ssh 接管（浏览器预览）：在同步组内两个 SSH 标签输入 `exit`，会话退出后各自在原标签位置变为本地 Windows PowerShell（显示 PS 提示符，无“会话已结束”遮罩），同步横幅继续开启并提示已选 0 个会话；在本地 PowerShell 输入 `echo fallback-ok` 正常输出；输入 `ssh 10.20.30.1`（命中演示 OpenSSH 匹配规则）回车后被 RustShell 接管并弹出目标主机密钥确认，信任后原本地标签被替换为 `ops@10.20.30.1` SSH 会话（标签数不变、状态栏显示 SSH 已连接），其他本地标签保留。

## 项目结构

```
.
├─ index.html
├─ vite.config.ts / tsconfig.json / package.json
├─ public/icon.png
├─ public/fonts/              # 内置等宽字体 woff2（JetBrains Mono / Fira Code / IBM Plex Mono / Source Code Pro / Geist Mono）
├─ docs/screenshots/            # README 截图（欢迎页来自桌面版，其余为浏览器预览）
├─ scripts/gen_icon.py          # 生成应用图标
├─ src/                         # TypeScript / React UI
│  ├─ main.tsx / App.tsx
│  ├─ types.ts
│  ├─ lib/
│  │  ├─ backend.ts             # Backend 接口与错误归一化
│  │  ├─ tauriBackend.ts        # Tauri invoke / event / dialog / 剪贴板 / 打开链接
│  │  ├─ mockBackend.ts         # 浏览器预览模拟后端（含监控演示数据）
│  │  └─ utils.ts / utils.test.ts
│  ├─ components/               # 侧栏、顶栏、终端、SFTP、CodeEditorDialog、设置、对话框…
│  ├─ lib/editorLanguages.ts    # 远程编辑器语言识别与 CodeMirror 语言映射
│  └─ styles/                   # base / layout / terminal / overlays / sftp / editor
└─ src-tauri/                   # Rust 后端与 Tauri 配置
   ├─ Cargo.toml / tauri.conf.json / capabilities/default.json
   ├─ icons/                    # 应用图标（png / ico）
   └─ src/
      ├─ main.rs / lib.rs       # 入口、AppState、27 个 Tauri 命令
      ├─ models.rs              # 前后端共享数据结构与错误类型
      ├─ store.rs               # 会话配置、默认会话属性、凭据加密、known_hosts
      ├─ monitor.rs             # SSH exec 采集远程 Linux CPU/内存/磁盘/网络/进程并解析
      ├─ ssh_config.rs          # OpenSSH ~/.ssh/config 解析、Host/Match 匹配与 ProxyJump 链
      ├─ ssh.rs                 # 主机密钥探测、认证、SSH 直接连接与 ProxyJump 隧道连接
      ├─ sessions.rs            # 会话管理与终端输出任务
      ├─ local.rs               # 本地 Shell / PTY、PowerShell/CMD ssh 中间层脚本与请求目录
      ├─ sftp.rs                # SFTP 文件操作、远程文本文件读写与编码处理
      └─ ssh_tests.rs           # 进程内 SSH/SFTP 测试服务器与集成测试
```

### Tauri 命令清单

`get_app_info`、`list_profiles`、`save_profile`、`delete_profile`、`get_session_defaults`、`save_session_defaults_profile`、`delete_session_defaults_profile`、`set_session_defaults_enabled`、`set_active_session_defaults`、`probe_host`、`take_local_ssh_requests`、`get_ssh_config_info`、`resolve_ssh_target`、`connect_session`、`start_session`、`send_input`、`resize_session`、`close_session`、`sftp_list`、`sftp_mkdir`、`sftp_rename`、`sftp_delete`、`sftp_upload`、`sftp_download`、`sftp_read_text`、`sftp_write_text`、`monitor_snapshot`。

终端输出事件：`terminal-data`（`{ sessionId, data(base64) }`）；退出事件：`terminal-exit`（`{ sessionId, reason, exitCode }`）。

## 已知限制

- 尚未实现端口转发、X11 转发、SSH Agent 转发、ProxyCommand、堡垒机、会话导入导出（Xshell `.xsh`）与分屏。
- Keyboard-interactive 仅自动用密码回应非回显提示；一次性验证码（OTP）等交互式多因素认证尚未提供输入界面。
- SFTP 上传 / 下载没有逐字节进度条与取消按钮，只有开始 / 完成状态、结果通知与失败原因。
- 未集成操作系统凭据管理器（见“数据与安全”）。
- 未对超大规模目录（数万文件）做虚拟滚动；SFTP 权限展示只读，不支持 chmod。
- 真实桌面进程已验证本地终端、会话保存 / 删除与内嵌资源加载；真实 SSH / SFTP 连接未对接公网或第三方服务器进行 UI 级验证（SSH / SFTP 核心路径由进程内 russh 服务器的集成测试覆盖）。Linux / macOS 桌面端尚未实测。
- 默认会话属性支持多套命名配置、每套配置支持多个认证方式顺序尝试，但同一时刻只有一套配置处于“当前使用”，不会按主机 / 分组自动切换配置；多认证方式回退适用于默认配置的快速直连和“仅本次连接”，保存的普通会话仍为单一认证方式；仅适用于 SSH 会话，本地终端仍通过快速启动或自定义本地会话打开。
- 同步输入按当前已打开会话（标签）分组，同一时刻只有一个同步组，不会跨应用窗口或重启后保留；只同步键盘输入 / 粘贴 / 快捷命令，不同步终端尺寸；SSH 与本地终端都可加入同步组；同步开启后组内少于 2 个已连接会话时暂停广播但不会自动关闭，可随时加入/移出当前会话或手动关闭同步。
- SFTP 兼容模式依赖服务器能通过 SSH exec 启动 `sftp-server`（OpenSSH 常见安装自带）；如果服务器既禁用 SFTP 子系统又缺少 `sftp-server`（或禁用 exec），文件面板会给出配置提示，无法提供文件管理。
- 服务器状态监控目前依赖 Linux `/proc`、`df`、`ps` 与 SSH exec；非 Linux 主机或禁止 exec 的服务器无法采集状态（面板会显示错误原因），且进程列表可能因 `ps` 选项或权限差异为空。
- OpenSSH 配置目前只读取默认路径 `~/.ssh/config`（不提供自定义路径设置）；跳板机仅支持无需口令的私钥认证，不支持跳板机密码、加密跳板机私钥、SSH Agent 与 ProxyCommand；跳板机主机密钥未纳入应用 known_hosts 校验；已保存的普通会话不会自动应用 OpenSSH 配置。
- SSH 会话自然结束（如输入 `exit`）后自动切换到默认本地 Shell；本地 Shell 中间层覆盖 Windows PowerShell / PowerShell 7 / CMD（通过注入 PATH 的 `ssh.cmd` 包装，仅支持简单 `ssh [user@]host[:port]`、`ssh -p`、`ssh -l` 命令，带 `-i`、`-v`、`-L`、`-o` 等选项、远程命令或通过方向键历史调出的命令仍交给系统 ssh）；Git Bash / 自定义 Shell 仍使用前端输入缓冲识别作为回退（忽略终端焦点/控制序列并支持粘贴，历史调出的 ssh 命令仍交给系统 ssh）；拦截时若走连接对话框 / 手动认证流程，本地标签会保留而不是被替换，连接成功后新标签位于原位置。
- 网页预览模式的数据保存在浏览器 `localStorage`，密码仅作演示，不是真正的安全存储。