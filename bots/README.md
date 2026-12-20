<div align="center">

# OpenCode Rune 的 Bots 插件

**OpenCode Rune 的持久队友：一张脸、一个连续的聊天、不打扰你的长期记忆，以及在你离开时仍会运行的例行任务。**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![OpenCode Rune](https://img.shields.io/badge/OpenCode%20Rune-1.22%2B-6f42c1)](https://github.com/anomalyco/opencode-rune)
[![Platform](https://img.shields.io/badge/platform-Windows%2FLinux%2FmacOS-2ea44f)](#兼容性)

[功能导览](#功能导览) · [安装](#安装) · [使用机器人](#使用机器人) · [记忆如何工作](#记忆如何工作) · [隐私](#隐私) · [开发](#开发) · [Español](README.es.md)

</div>

> 本插件是 [anak1n-twelf/rune-bots](https://github.com/anak1n-twelf/rune-bots) 的汉化分支：界面文案使用 `locales/zh.json`，通话页面也已汉化，并补充了 macOS 平台声明。

![Rune Bots](docs/images/hero.jpg)

Bots 将 OpenCode 智能体变成持久的队友。每个机器人仍然是一个 OpenCode 智能体，拥有自己的会话、技能和权限；插件为它加上名字、动态头像、一个连续聊天、侧边栏位置、长期记忆和定时任务。

- **没有第二套运行时。** 机器人就是智能体，聊天就是会话，例行任务就是 OpenCode 自动化。
- **没有第二个仪表盘。** 聊天就在主视图中；设置面板是原生的设置页。
- **安静的长期记忆。** 机器人会从你身上学习，却不会特意提醒你。Rune 聊天视图不渲染隐藏的 HTML 标记，但会话记录中仍然保留它。详见[隐私](#隐私)。

## 功能导览

### 侧边栏里的面孔

![机器人分区](docs/images/sidebar.png)

![机器人聊天顶部栏](docs/images/header.png)

**机器人** 分区位于左侧边栏、最近会话上方，只需要 **侧边标签页** 布局。每个头像对应一个机器人：点击即可打开它的聊天。它们以固定高度的单行排列，因此会话列表不会跳动，顺序按使用频率——主机器人排在最前，然后是你最近打开的机器人。当这一行超出侧边栏宽度时，末尾会出现一个按钮打开 **所有机器人**，其中是每个机器人的可搜索列表；命令面板中也有 *切换机器人*，所以即使有三十个机器人也只需一次按键。所有地方都使用同一套头像，让人一眼就能认出每个机器人。

### 输入框区域

当当前聊天属于某个机器人时，输入框上方会出现一条紧凑的栏，显示它的头像、名称、实时状态以及 **面板** 和 **通话** 按钮，会话行上还会带一个简短的名字徽标。可以在 **设置 › 机器人 › 输入框** 中通过 **在输入框上方显示机器人栏** 关闭这条栏。输入框的 **+** 菜单会增加 **与机器人交谈…**（机器人选择器）和 **呼叫机器人**；在任何输入框中输入 `@bot:` 都会列出你的机器人以便按名称提及。

### 与应用风格一致的设置

![机器人设置面板](docs/images/profile.png)

面板是原生设置页，而不是自定义遮罩：**行为**、**记忆**、**团队** 和 **例行任务**。可以修改名称、头像、材质和颜色，编辑指令，选择模型，选择 **构建** 或 **规划**，设置权限（`先询问`、`只读`、`完全访问`），并选择机器人可以使用的技能。保存时会写入智能体文件，OpenCode 会自动重新加载它。

![设置 › 机器人](docs/images/settings.png)

### 会“隐身”的记忆

机器人会通过在其回复末尾写入一条隐藏的 HTML 注释，记住你告诉它的关于自己的信息——你的名字、语言、喜欢的工具：

```
<!-- remember color: green -->
```

OpenCode Rune 聊天视图不会渲染 HTML 注释，因此该标记在界面中不可见。但导出、其他客户端和原始会话记录中仍然包含它。重复使用同一个主题键（`color`、`language`、`editor`）会替换旧事实，并把被替换的措辞归档。记忆以纯 Markdown 形式保存在机器人的文件夹中，且只有你自己的消息才能教会它：对其他机器人的回复（`[Message from bot …]`）和例行任务运行（`[Routine: …]`）都会被忽略。

### 在你不在时运行的例行任务

![例行任务](docs/images/routines.png)

例行任务是从面板创建的 OpenCode 自动化：**每天**、**工作日**、**每周**、**每 N 小时**、**一次** 或 **cron** 表达式。每个任务都会按计划向机器人的聊天发送提示词，并带有用于测试的 **立即运行** 按钮。保存的提示词会携带隐藏的 `[Routine: …]` 标记，因此例行任务轮次永远不会教会记忆；编辑例行任务也不会重复堆叠该标记。

![聊天中的一次例行任务运行](docs/images/routines-run.png)

### 够用的上下文

聊天保持连续，但提示词不必每次都携带全部历史。机器人设置会显示 **上下文** 的已用量 / 上限 tokens 和百分比；在收到带用量的回复之前，大小显示为未知。

- **立即压缩** 会请求 OpenCode 总结聊天中较早的部分。当窗口约 65% 已满且聊天空闲时，机器人也会自行压缩，避免长任务执行到一半失败。
- **例行任务** 可以在 **此聊天** 或 **子智能体** 中运行。子智能体不会把运行过程写进聊天记录。新任务默认在此运行；在此选项出现之前创建的任务会继续在聊天中运行。
- **待办事项** 是随机器人一起携带的简短清单：它保存在提示词和 `topics/open-work.md` 中，并在开始新对话后保留。可以在机器人设置中添加、勾选和删除任务。
- **交接**：开始新对话时，会把机器人正在做什么、改了什么以及下一步写入 `topics/handoff.md`。新聊天会得到一个指向该文件的指针，而不是旧记录的副本；长期记忆永远不会被清空。

### 二十三种头像，每种六种状态

![头像](docs/images/avatars.png)

头像由 **Open Bot Avatar v0.5.2**（MIT）原生渲染：猫、幽灵、书、大脑、火箭、星星、云、盾牌、兔子、相机、调色板、女巫帽、游戏手柄、杠铃、马克杯、灯泡、聊天气泡、嫩芽、洒水壶、公牛、蛋、放大镜和画笔。每种都有空闲、思考、工作、等待、阻塞和完成状态，支持实心、玻璃、金属、扁平和毛绒材质；窗口失去焦点时动画会暂停。

### 实时语音通话

Bots 可以通过 **Fish Audio**、**OpenAI**（Realtime 与 GPT-Live）、**ElevenLabs Agents** 或 **Grok / xAI** 进行实时语音通话，并可选择通过 `think_with_opencode` 委托给机器人真实的 OpenCode 会话（使用工具、技能和记忆）。可以从绿色电话按钮、命令面板，或让机器人调用 `bots_call` 开始通话。

- **通话打开位置：** 设置 › 机器人 › 通话 › **通话打开位置**：手机大小的 **窗口**（默认，始终置顶，在 Rune 上方居中打开，可拖动到任意位置）、**机器人面板** 或 **系统浏览器**。**手机外框** 可围绕窗口绘制 iPhone 14 Pro、Pixel 6 Pro、Galaxy S8 或 iPhone 8（来自 [Devices.css](https://github.com/picturepan2/devices.css)，MIT）。
- **OpenCode 智能体与用户设置指南：** [`call/AGENT_SETUP_GUIDE.md`](call/AGENT_SETUP_GUIDE.md)（[Español](call/AGENT_SETUP_GUIDE.es.md)）
- **Fish Audio 分步指南：** [`call/GUIDE.md`](call/GUIDE.md)（[Español](call/GUIA.md)）· **独立说明：** [`call/README.md`](call/README.md)
- **所有服务商都无需隧道：** 四种服务商都在页面内将 `think_with_opencode` 作为 **客户端工具** 运行，通过通话自身的实时通道通信。服务商向页面提问，页面转发给本机回环服务器，因此通话只需要服务商密钥：不需要公网 URL，也不需要暴露端口。
- **语音通话要求：** Node.js 20+（如需用 `node:sqlite` 发现机器人，建议 22+）。

## 安装

**要求**

- **Windows、Linux 或 macOS。** 插件在 Windows 上通过 PowerShell 写入文件，在 Linux 和 macOS 上通过 POSIX `sh` 写入。Arch 是 Linux 上的参考测试发行版，其他发行版不受阻止；macOS 复用 POSIX 后端。
- **OpenCode Rune 1.22 或更高版本。**
- **设置 › 首选项 › 界面布局 › 侧边标签页。** 没有侧边标签页时不会绘制机器人分区。
- 如需例行任务：启用 OpenCode 的实验性 **自动化**（`"automations": true`），否则创建或编辑例行任务会失败。

**安装步骤**

1. 将 `bots` 文件夹复制到 Rune 插件目录，**或者** 用 `--plugin-dir` 启动 Rune 并指向包含 `bots/` 的文件夹。二选一，不要同时使用。
   - Windows 插件目录：`%APPDATA%\rune-opencode\plugins\bots`。
   - macOS 稳定版插件目录：`~/Library/Application Support/rune-opencode.stable/plugins/bots`。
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

Rune 更新的是 **应用**，而不是插件：插件是宿主在启动时读取的文件夹，因此发布新版本时需要替换该文件夹；不会有任何程序替你轮询 GitHub。

1. 查看最新的 [发布版本](https://github.com/anak1n-twelf/rune-bots/releases)。
2. 用新 `bots-<version>.zip` 中的 `bots` 文件夹替换旧的 `bots` 文件夹。
3. 重新加载：**设置 › 扩展 › 插件 › Bots › 重新加载**，或重启 Rune。

机器人的记忆和智能体文件位于 `%USERPROFILE%\.config\opencode`（Windows）或 `$XDG_CONFIG_HOME/opencode`（Linux，默认 `$HOME/.config/opencode`），都在插件文件夹之外，因此会在更新后保留。留一份旧文件夹的副本仍然是个好主意。

也可以从检出目录运行更新脚本：

```powershell
powershell -ExecutionPolicy Bypass -File dev/update.ps1 -Check
powershell -ExecutionPolicy Bypass -File dev/update.ps1
```

脚本会下载最新发布资源，将已安装文件夹备份到 `%APPDATA%\rune-opencode\plugin-backups`，替换 `plugins\bots` 并打印重新加载步骤。它拒绝替换 junction；这类检出目录请用 git 更新。

使用 git 的用户：在仓库中 `git pull` 后重新加载。扩展列表会显示已安装版本，可以与最新发布对比。

## 使用机器人

- **点击机器人** 打开它的聊天。它会一直使用同一个会话，只要 OpenCode 保留该会话。
- **齿轮** 打开设置面板：名称、头像、指令、模型、权限、技能、记忆和例行任务。
- **主机器人** 可以列出、读取、更新和创建机器人。机器人可以使用 `bots_ask` 给另一个机器人发消息；回复会在同一轮返回，或稍后出现在聊天中。回复带有 `[Reply from bot …]` 标记，且不能授予权限。
- **接管智能体** 可以把现有 OpenCode 智能体变成机器人。原智能体保持不变；机器人会获得自己的 `bot-<slug>` 智能体、聊天和记忆。
- **上下文** 在机器人设置中显示聊天有多满；**立即压缩** 按需总结它，机器人在窗口填满前也会自行这样做。
- **新对话** 会先写入交接，因此新聊天打开时就带有任务、改动和下一步，而不是空白页。
- **设置 › 机器人** 包含头像库、主机器人切换、机器人文件夹、外观选项以及输入框上方机器人栏的 **输入框** 开关。
- **机器人的输入框** 上方的栏可以打开机器人的 **面板** 或发起 **通话**；**+** 菜单可以切换到另一个机器人或呼叫一个机器人，`@bot:` 可以在任何输入框中按名称提及任意机器人。

## 记忆如何工作

| 内容 | 位置 |
| --- | --- |
| 记忆索引 | `~/.config/opencode/bots/<agent>/MEMORY.md` |
| 每个主题一个文件 | `~/.config/opencode/bots/<agent>/topics/<topic>.md` |
| 待办事项 | `~/.config/opencode/bots/<agent>/topics/open-work.md` |
| 交接给下一个聊天 | `~/.config/opencode/bots/<agent>/topics/handoff.md` |
| 被替换的措辞 | `~/.config/opencode/bots/<agent>/archive.md` |
| 智能体与提示词 | `~/.config/opencode/agents/<agent>.md` |

- 相同主题键的事实会替换前一个；旧的那一行会进入 `archive.md`。
- 提示词带有 4 KB 预算：最新的关键事实会内联，其余是指针，机器人可以按需读取。
- 手动添加的记忆会被固定：其他机器人的笔记无法替换或删除你写的内容。
- 待办事项和交接限制为 20 个任务和 4 KB。它们都是纯 Markdown，因此下一个聊天读取它们而不是整个会话记录。
- 一个尽力而为的模式检查会跳过看起来像密码、Token、密钥、PIN 或卡号的新记忆行；它不构成保证。详见 [PRIVACY.md](PRIVACY.md)。
- 只有用户自己的消息才能教会记忆。审查读取最新的 100 条消息，因此一个很长的回合不会丢失开启它的那条消息。

## 兼容性

- **仅 JavaScript。** Rune 在 opencode-rune #1913 中用 JavaScript（Psychoscript、CommonJS）替换了 Luau 插件运行时。本文件夹提供 `init.js` 及其 `.js` 模块。`.luau` 目录树已于 2026-12-08 移除（决定：只支持当前构建）。`plugin.toml` 没有 `entry` 键；宿主会加载 `init.js`。
- 契约版本 `1.22`。较新的宿主 API 都保留在 `typeof`/`ctx.contract` 判断之后，并在必要时保留对旧宿主的回退（侧边栏插槽、会话路由、面板）。
- **JavaScript 目录树是唯一的目录树。** 语言文件、图标和存储是共享的。
- **Windows、Linux 和 macOS。** 智能体和记忆文件以启动 Rune 的用户身份写入：Windows 使用 PowerShell，Linux 和 macOS 使用 POSIX `sh`。启动时会固定 App 服务报告的平台；在未暴露该服务的宿主上，会用一个优先探测 PowerShell 的回退方式判断。Arch 是 Linux 的参考测试发行版，其他发行版不受阻止。详见 [SECURITY.md](https://github.com/anak1n-twelf/rune-bots/blob/main/SECURITY.md)。`plugin.toml` 声明了 Windows、Linux 和 macOS。
- 在不具备较新 API 的宿主上，点击机器人可能会打开其设置而不是聊天，机器人互聊工具也可能不可用。
- 例行任务依赖 OpenCode 的实验性自动化 API。

## 隐私

记忆是位于 `~/.config/opencode/bots/<agent>/` 下的纯 Markdown。隐藏的 HTML 注释会留在会话记录中，并在后续回合连同内联进提示词的记忆一起再次发送给你的模型服务商。例行任务会按计划发送该提示词。密钥行检查只是尽力而为的模式匹配。完整说明：[PRIVACY.md](PRIVACY.md)。

## 开发

| 路径 | 说明 |
| --- | --- |
| `plugin.toml` | 清单：id `bots`、契约 `1.22`、Windows/Linux/macOS、存储 `bots` 和 `prefs`；无 `entry` 键 |
| `init.js` | 窗口半部分：存储、接管、聊天、输入框插槽/菜单/提及、会话归属、例行任务、记忆审查、`bots_*` 工具 |
| `model.js` | 纯模型：机器人记录、提示词、记忆文件、待办事项、交接、密钥、头像 |
| `agentfile.js` | 智能体文件和记忆文件夹的写入器（Windows 用 PowerShell，Linux/macOS 用 POSIX `sh`） |
| `panel.js` | 设置面板：行为、记忆、团队、例行任务、待办事项 |
| `view.js` | 侧边栏分区和「设置 › 机器人」页面 |
| `team.js` | 机器人互聊工具和活动日志 |
| `chat.js` | OpenCode HTTP API 的薄封装 |
| `routines.js` | 计划类型、标签以及例行任务的运行位置 |
| `utf8.js` | 仅 JavaScript：字节长度、UTF-8 截断和 base64（Psychoscript 没有 `Buffer`） |
| `locales/` | 英语、西班牙语和简体中文字符串；新增的每个键都要加入所有语言文件 |
| `docs/images/` | 本 README 中的插图 |

插件没有构建步骤。修改 JavaScript 后重启 Rune（或在 **设置 › 扩展 › 插件** 中重新加载插件）即可试用。涉及加载逻辑的改动，请在仓库根目录运行隔离检查器：

```powershell
powershell -ExecutionPolicy Bypass -File dev/check.ps1 -Only bots -Root "$env:TEMP\rune-bots-check"
```

在任何 POSIX shell 上，`sh dev/check.sh` 会运行无依赖的平台测试并检查源码树和清单，而无需启动 Rune。传入第一个参数可检查另一个检出目录中的插件文件夹。

## 参与贡献

欢迎提交 Issue 和 Pull Request。详见 [CONTRIBUTING.md](https://github.com/anak1n-twelf/rune-bots/blob/main/CONTRIBUTING.md)。

## 许可证与署名

MIT。见 [`LICENSE`](LICENSE)。第三方内容和许可证文本位于 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)：

- `base_prompts.js` 中的基础提示词：**OpenCode**（MIT）。
- 头像、骨架以及动画/外框移植：Dominik Scholz 的 **Open Bot Avatar v0.5.2**（MIT）；见 `assets/avatars/LICENSE` 和 `assets/avatars/NOTICE.md`。
