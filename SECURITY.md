# 安全说明

Bots 是本地代码。它运行在 OpenCode Rune 内部，拥有启动应用的用户权限。它通过 `agentfile.js` 中的两个后端写入文件：**Windows 上的 PowerShell**，以及 **Linux 和 macOS 上的 POSIX `sh`**。宿主 App 报告的平台会在启动时固定；在未提供该服务的宿主上，会先用 PowerShell 探测，不可用时回退到 Linux。两个后端保持相同的约束：校验智能体 ID，路径限制在机器人自己的文件夹内，拒绝符号链接/重解析点，记忆内容通过 stdin 而不是环境变量传递。

文件位于 OpenCode 配置目录下：Windows 为 `%USERPROFILE%\.config\opencode`，Linux 和 macOS 为 `$XDG_CONFIG_HOME/opencode`（默认 `$HOME/.config/opencode`）：

- 智能体定义：`~/.config/opencode/agents/<agent>.md`
- 记忆：`~/.config/opencode/bots/<agent>/`（`MEMORY.md`、`topics/*.md`、`archive.md`）

Arch 是 Linux 的参考测试发行版；其他发行版不受阻止。macOS 使用同一套 POSIX 后端。

安装前请审查源码。不要把它安装到应用程序目录，也不要同时从用户配置目录和 `--plugin-dir` 启用它。

用于跳过类似密码、Token、密钥、PIN 或卡号的记忆行的模式检查不是安全边界。详见 `bots/PRIVACY.md`。

## 报告漏洞

请通过本仓库的 GitHub Security Advisory 私下报告漏洞。对于尚未修复的问题，请不要提交公开 Issue。我们会在 7 天内确认收到报告。

报告中请包含插件版本、Rune 版本，以及复现问题的最小步骤。不要包含真实的会话记录、记忆文件或凭据。
