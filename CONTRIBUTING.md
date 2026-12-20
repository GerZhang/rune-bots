# 参与贡献

Bots 以 `LICENSE` 中的 MIT 许可证授权。提交贡献即表示你同意它可以在该许可证下分发，并且你拥有提交它所需的必要权利。

## 改动要求

- 保持 diff 小而集中。
- 插件仅使用 JavaScript（`init.js`，Psychoscript 运行时）；没有 `.luau` 目录树。
- 将每个面向用户的字符串同时加入 `bots/locales/en.json`、`bots/locales/es.json` 和 `bots/locales/zh.json`。
- 没有自动化的界面测试。请加载插件并实际查看应用。
- 修改文件或路径后端后，运行 `node dev/test-platform.js`。完整且无依赖的检查请在仓库根目录运行 `sh dev/check.sh`；它会运行这些测试，并校验插件源码中的 POSIX 标记和 `bots/plugin.toml` 中的平台列表。传入第一个参数可检查另一个检出目录中的插件，例如 `sh dev/check.sh path/to/bots`。在 Windows 上，`dev/check.ps1` 还会在隔离的 Rune 实例中加载插件。
- 不要提交凭据、会话 ID、真实记忆文件或个人绝对路径。
- 不要修改 `bots/assets/avatars/LICENSE` 或 `bots/THIRD_PARTY_NOTICES.md` 中随附的 MIT 文本。
- 如果重新同步 `bots/base_prompts.js`，请在同一改动中更新该文件以及 `bots/THIRD_PARTY_NOTICES.md` 中的提交哈希，并记录提示词字符串是否保持不变。

## 报告问题

Bug 和功能请求请使用 Issue 模板。漏洞请按照 `SECURITY.md` 所述通过 GitHub Security Advisory 报告。
