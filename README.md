# flomo-sim

[![部署状态](https://github.com/wuhy80/flomo-web/actions/workflows/deploy.yml/badge.svg)](https://github.com/wuhy80/flomo-web/actions/workflows/deploy.yml)
[![在线访问](https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E8%AE%BF%E9%97%AE-wuhy80.github.io-2ea44f?logo=github&logoColor=white)](https://wuhy80.github.io/flomo-web/)
[![端到端加密](https://img.shields.io/badge/%E7%AB%AF%E5%88%B0%E7%AB%AF%E5%8A%A0%E5%AF%86-AES--256--GCM-0969da?logo=lock&logoColor=white)](docs/SECURITY.md)

一款参考 [flomo](https://flomoapp.com) 的个人笔记应用。用 Markdown 或大纲记录想法，按标签、双链和日期回顾。笔记在设备上加密后同步到你自己的 GitHub 私有仓库。

**[打开网页版](https://wuhy80.github.io/flomo-web/)**　·　[第一次使用](docs/GETTING-STARTED.md)　·　[完整帮助目录](docs/README.md)　·　[常见问题](docs/FAQ.md)

## 使用指南

| 我想… | 对应指南 |
| --- | --- |
| 开始记录 | [连接私有仓库](docs/GETTING-STARTED.md) · [安装到手机](docs/MOBILE.md) · [自己部署网站](docs/DEPLOY.md) |
| 写笔记 | [编辑与快捷键](docs/EDITOR.md) · [Markdown](docs/MARKDOWN.md) · [图片与画廊](docs/IMAGES.md) |
| 整理和回顾 | [搜索与标签](docs/SEARCH.md) · [双向链接](docs/LINKS.md) · [大纲](docs/OUTLINE.md) · [日记回顾](docs/JOURNAL.md) · [待办](docs/TODO.md) |
| 保护数据 | [同步与离线](docs/SYNC.md) · [备份与恢复](docs/BACKUP.md) · [密码与隐私](docs/SECURITY.md) |
| 迁移图片 | [腾讯云 COS](docs/COS-SETUP.md) · [Cloudflare R2 与 Backblaze B2](docs/R2-SETUP.md) |

![按日期浏览笔记和标签的记录流](docs/screenshot-feed.png)

## 扩展与开发

- [每日认知](docs/DAILY-LEARNING.md) · [DeepSeek Harness 插件](docs/DSH.md) · [MCP 服务器](packages/mcp/README.md) · [GitHub 登录中转](relay/README.md)
- [项目架构](docs/ARCHITECTURE.md) · [开发说明](docs/DEVELOPING.md) · [测试命令](docs/TESTING.md) · [验证记录](docs/VERIFICATION.md)
