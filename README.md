<div align="center">

# Rune Bots

**OpenCode Rune 的持久队友：一张可动的脸、一个连续聊天、安静的长期记忆、例行任务与动态头像。**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/anak1n-twelf/rune-bots?label=release)](https://github.com/anak1n-twelf/rune-bots/releases/latest)
[![OpenCode Rune](https://img.shields.io/badge/OpenCode%20Rune-1.22%2B-6f42c1)](https://github.com/anomalyco/opencode-rune)
[![Platform](https://img.shields.io/badge/platform-Windows%2FLinux%2FmacOS-2ea44f)](bots/README.md#兼容性)

[功能导览](#功能导览) · [安装](#安装) · [让智能体安装](#让智能体安装) · [更新](#更新) · [仓库结构](#仓库结构) · [项目文档](#项目文档) · [Español](bots/README.es.md)

</div>

> 本仓库是 [anak1n-twelf/rune-bots](https://github.com/anak1n-twelf/rune-bots) 的汉化分支：插件界面、通话页面和主要文档已翻译为简体中文，并在 `plugin.toml` 中补充了 macOS 平台声明（复用 Linux 的 POSIX 后端），方便在 macOS 的 Rune 上安装使用。

![Rune Bots](bots/docs/images/hero.jpg)

Bots 将 OpenCode 智能体变成持久的队友。每个机器人仍然是一个 OpenCode 智能体，拥有自己的会话、技能和权限；插件为它加上名字、动态头像、一个连续聊天、侧边栏位置、长期记忆和定时任务。它只是一层薄薄的封装：没有第二套智能体运行时，没有第二套调度器，也没有第二个数据库。

- **没有第二套运行时。** 机器人就是智能体，聊天就是会话，例行任务就是 OpenCode 自动化。
- **没有第二个仪表盘。** 聊天就在主视图中；设置面板是原生的设置页。
- **安静的长期记忆。** 机器人会从你身上学习，却不会特意提醒你。聊天视图不会渲染隐藏的 HTML 标记，但会话记录中仍然保留它。详见 [隐私说明](bots/PRIVACY.md)。

## 功能导览

### 侧边栏里的面孔

![机器人分区](bots/docs/images/sidebar.png)

![机器人聊天顶部栏](bots/docs/images/header.png)

**机器人** 分区位于左侧边栏、最近会话上方，只需要 **侧边标签页** 布局。每个头像对应一个机器人：点击它即可打开聊天；齿轮打开它的设置。头像在所有地方保持一致，让人一眼就能认出每个机器人。

### 一个连续的聊天

点击机器人即可在主视图中打开它的会话，顶部显示头像、名称、用量标签，以及绑定到该机器人模型和权限的输入框。只要 OpenCode 仍保留该会话，机器人就一直使用同一个会话。

### 原生设置与 23 个头像

![机器人设置面板](bots/docs/images/profile.png)

面板是原生设置页，而不是自定义遮罩：**资料**、**行为**、**记忆**、**例行任务**、**团队** 和 **聊天**。你可以修改名称、头像、材质和颜色，编辑指令，选择模型，选择 **构建** 或 **规划** 基础，设置权限（`先询问`、`只读`、`完全访问`）以及可用技能。保存时会写入智能体文件，OpenCode 会自动重新加载它。

头像库是 **Open Bot Avatar v0.5.2**（MIT）：23 种形状，每种 6 种状态和 5 种材质。窗口失去焦点时动画会自动暂停。

### 例行任务

![例行任务](bots/docs/images/routines.png)

例行任务是从面板创建的 OpenCode 自动化：**每天**、**工作日**、**每周**、**每 N 小时**、**一次** 或 **cron** 表达式。每个任务都会按计划向机器人聊天发送提示词，并可通过 **立即运行** 测试；可以选择在机器人聊天中运行，或在 **子智能体** 中运行（新任务默认使用子智能体），这样运行过程不会留在聊天记录里。隐藏的 `[Routine: …]` 标记会确保例行任务轮次不会被记入长期记忆。

![聊天中的一次例行任务运行](bots/docs/images/routines-run.png)

### 够用的上下文

聊天保持连续，但提示词不必每次都携带全部历史。机器人设置会显示 **上下文** 的已用量 / 上限 tokens 和百分比；在收到带用量的回复之前，大小显示为未知。

- **立即压缩** 会请求 OpenCode 总结聊天中较早的部分。机器人在窗口约 65% 已满且空闲时也会自行压缩，避免长任务执行到一半失败。
- **例行任务** 可以在 **此聊天** 或 **子智能体** 中运行。子智能体不会把运行过程写进聊天记录。新任务默认如此；在此选项出现之前创建的任务会继续在聊天中运行。
- **待办事项** 是随机器人一起携带的简短清单：它保存在提示词和 `topics/open-work.md` 中，并在开始新对话后保留。可以在机器人设置中添加、勾选和删除任务。
- **交接**：开始新对话时，会先把机器人正在做什么、改了什么以及下一步写入 `topics/handoff.md`。新聊天会得到一个指向该文件的指针，而不是旧记录的副本，长期记忆永远不会被清空。

### 二十三种头像，每种六种状态

![头像](bots/docs/images/avatars.png)

头像由 **Open Bot Avatar v0.5.2**（MIT）原生渲染：猫、幽灵、书、大脑、火箭、星星、云、盾牌、兔子、相机、调色板、女巫帽、游戏手柄、杠铃、马克杯、灯泡、聊天气泡、嫩芽、洒水壶、公牛、蛋、放大镜和画笔。每种都有空闲、思考、工作、等待、阻塞和完成状态，支持实心、玻璃、金属、扁平和毛绒材质；窗口失去焦点时动画会暂停。

### 实时语音通话

Bots 可以通过 **Fish Audio**、**OpenAI**（Realtime 与 GPT-Live）、**ElevenLabs Agents** 或 **Grok / xAI** 进行实时语音通话，并可选择通过 `think_with_opencode` 委托给机器人真实的 OpenCode 会话（使用工具、技能和记忆）。可以从绿色电话按钮、命令面板，或让机器人调用 `bots_call` 开始通话。

- **通话打开位置：** 设置 › 机器人 › 通话 › **通话打开位置**：手机大小的 **窗口**（默认，始终置顶，在 Rune 上方居中打开，可拖动到任意位置）、**机器人面板** 或 **系统浏览器**。**手机外框** 可围绕窗口绘制 iPhone 14 Pro、Pixel 6 Pro、Galaxy S8 或 iPhone 8（来自 [Devices.css](https://github.com/picturepan2/devices.css)，MIT）。
- **设置指南：** [`call/AGENT_SETUP_GUIDE.md`](bots/call/AGENT_SETUP_GUIDE.md)（[Español](bots/call/AGENT_SETUP_GUIDE.es.md)）
- **Fish Audio 分步指南：** [`call/GUIDE.md`](bots/call/GUIDE.md)（[Español](bots/call/GUIA.md)）· **独立说明：** [`call/README.md`](bots/call/README.md)
- **所有服务商都无需隧道：** 四种服务商都在页面内将 `think_with_opencode` 作为 **客户端工具** 运行，通过通话自身的实时通道通信。服务商向页面提问，页面转发给本机回环服务器，因此通话只需要服务商密钥：不需要公网 URL，也不需要暴露端口。
- **语音通话要求：** Node.js 20+（如需用 `node:sqlite` 发现机器人，建议 22+）。

## 安装

**要求**

- **Windows、Linux 或 macOS。** Windows 通过 PowerShell 写入文件，Linux 和 macOS 通过 POSIX `sh` 写入。Arch 是 Linux 上的参考测试发行版，其他发行版不受阻止；macOS 复用 POSIX 后端。
- **OpenCode Rune 1.22 或更高版本。**
- **设置 › 首选项 › 界面布局 › 侧边标签页。** 没有侧边标签页时不会绘制机器人分区。
- 如需例行任务：启用 OpenCode 的实验性 **自动化**（`"automations": true`），否则创建或编辑例行任务会失败。

**安装步骤**

1. 将 `bots` 文件夹复制到 Rune 插件目录，**或者** 用 `--plugin-dir` 启动 Rune 并指向包含 `bots/` 的文件夹。二选一，不要同时使用。
   - Windows 插件目录：`%APPDATA%\rune-opencode\plugins\bots`。
   - macOS 稳定版插件目录：`~/Library/Application Support/rune-opencode.stable/plugins/bots`（开发版为 `~/Library/Application Support/rune-opencode/plugins/bots`）。
   - Linux 插件目录：`$XDG_DATA_HOME/rune-opencode/plugins/bots`（默认为 `~/.local/share/rune-opencode/plugins/bots`）。
   - 或使用传给 `--plugin-dir` 的文件夹。
2. 重启 Rune。
3. 打开 **设置 › 机器人** 添加第一个机器人，或接管一个现有智能体。
4. 选择一个 **主机器人**：只有它能通过 `bots_*` 工具读取和修改其他机器人。

不要将插件复制到应用的安装目录，否则更新应用时会被覆盖。

## 让智能体安装

把以下提示词复制到 Windows 机器上的 OpenCode（或任何能执行 shell 的智能体）中。GitHub 会在代码块上添加复制按钮。

```text
在这台 Windows 机器上为 OpenCode Rune 安装 Bots 插件。

来源：https://github.com/anak1n-twelf/rune-bots（最新发布）
目标：%APPDATA%\rune-opencode\plugins\bots

1. 用 GitHub API 读取最新发布，选择名为 bots-*.zip 的附件并下载到临时文件夹。
2. 确认 zip 中包含 bots/plugin.toml 和 bots/init.js，并从 plugin.toml 中读取版本号。
3. 如果目标已存在且是 junction 或重解析点，停止并告诉我：那是一个开发检出目录，我应该改用 git pull 更新。不要替换它。
4. 如果目标已作为普通文件夹存在，先把它复制到 %APPDATA%\rune-opencode\plugin-backups\bots-<timestamp>。
5. 用 zip 中的 bots/ 文件夹替换目标。
6. 不要触碰 %USERPROFILE%\.config\opencode。机器人的记忆和智能体文件保存在那里。不要启动、重启或重新配置 Rune。
7. 报告已安装的版本，并告诉我重新加载：设置 > 扩展 > 插件 > Bots > 重新加载（或重启 Rune）。

如果任何步骤失败，停止并把错误展示给我。不要删除目标和备份文件夹之外的任何内容。
```

该智能体需要 PowerShell 和网络访问权限，不需要管理员权限；它不会触碰你的机器人、聊天或记忆。

## 更新

Rune 更新的是 **应用**，而不是插件：插件是宿主在启动时读取的文件夹，因此发布新版本时需要替换该文件夹。也可以从检出目录运行更新脚本：

```powershell
powershell -ExecutionPolicy Bypass -File dev/update.ps1 -Check
powershell -ExecutionPolicy Bypass -File dev/update.ps1
```

脚本会下载最新发布、将已安装文件夹备份到 `%APPDATA%\rune-opencode\plugin-backups`、替换 `plugins\bots` 并打印重新加载步骤。它拒绝替换 junction；这类检出目录请用 git 更新。

从检出目录使用：在仓库中 `git pull` 后在 **设置 › 扩展 › 插件 › Bots › 重新加载**。记忆和智能体文件位于 `%USERPROFILE%\.config\opencode`（Windows）或 `$XDG_CONFIG_HOME/opencode`（Linux，默认 `$HOME/.config/opencode`），都在插件文件夹之外，因此会在更新后保留。详情：[更新](bots/README.md#更新)。

## 仓库结构

| 路径 | 说明 |
| --- | --- |
| `bots/` | 插件本体：`plugin.toml`、JS 模块、语言文件、头像骨架、截图、README（英/西）、PRIVACY、CHANGELOG |
| `bots/init.js` | 窗口半部分：存储、接管、聊天、例行任务、记忆审查、`bots_*` 工具 |
| `bots/model.js` | 纯模型：机器人记录、提示词、记忆文件、密钥、头像 |
| `bots/agentfile.js` | 智能体文件和记忆文件夹的写入器（Windows 用 PowerShell，Linux/macOS 用 POSIX `sh`） |
| `bots/panel.js` | 原生设置面板：行为、记忆、团队、例行任务 |
| `bots/view.js` | 侧边栏分区和「设置 › 机器人」页面 |
| `bots/team.js` · `bots/chat.js` · `bots/routines.js` | 机器人互聊工具、OpenCode HTTP 封装、计划与运行位置 |
| `bots/edgedock.js` | EdgeDock（Windows）：悬浮在聊天之上的屏幕边缘小窗 |
| `bots/remote-server/` | 可选远程机器人伴侣服务器及其测试 |
| `bots/docs/images/` | README 中使用的真实截图和横幅 |
| `dev/check.ps1` | 在隔离的 Rune 实例中加载插件并打印宿主日志 |
| `dev/check.sh` | 无依赖的 POSIX 检查：平台测试、清单和插件源码 |
| `dev/update.ps1` | 下载最新发布、备份并替换已安装插件 |
| `plugin.schema.json` | `plugin.toml` 的 schema（编辑器提示） |
| `.github/` | Issue 与 PR 模板 |

## 项目文档

- [隐私说明](bots/PRIVACY.md) — 记忆保存在哪里、什么会发送给模型服务商、例行任务与密钥检查。
- [安全说明](SECURITY.md) — Windows/Linux/macOS 的文件写入方式以及如何报告漏洞。
- [参与贡献](CONTRIBUTING.md) — 贡献许可、语言文件与测试计划。
- [行为准则](CODE_OF_CONDUCT.md)。
- [更新日志](bots/CHANGELOG.md) — 发布历史，最新在前。

## 开发

```powershell
powershell -ExecutionPolicy Bypass -File dev/check.ps1 -Only bots -Root "$env:TEMP\rune-bots-check"
```

每次运行请使用不同的 `-Root`。传入 `-Exe C:/path/to/opencode-desktop.exe` 可针对每日构建版本检查。隔离实例运行时会替换 OpenCode 后台服务，因此不要在正在使用的应用内运行它。

在 Linux 或 macOS 上，可以无需 Rune 运行无依赖的后端检查：

```sh
sh dev/check.sh
```

它会运行 `dev/test-platform.js`，并校验清单和插件源码。没有自动化的界面测试：请加载插件并实际查看应用。保持改动小而清晰，使用 Psychoscript 运行时上的纯 JavaScript，并把所有面向用户的字符串同时加入 `en.json`、`es.json` 和 `zh.json`。

## 许可证

MIT。见 [`LICENSE`](LICENSE)。第三方内容列在 [`bots/THIRD_PARTY_NOTICES.md`](bots/THIRD_PARTY_NOTICES.md)：OpenCode 基础提示词（MIT）与 Open Bot Avatar v0.5.2（MIT）。
