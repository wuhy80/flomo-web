# 项目架构与数据格式

[项目首页](../README.md) · [帮助目录](README.md)

网页版与 DSH 面板共用 `@flomo/core` 和 `@flomo/ui`。网页由 GitHub Pages 静态托管，浏览器负责加密、解密和同步。DSH 通过本机 host 服务读取同一个保险库。

## 代码目录

| 位置 | 职责 |
| --- | --- |
| `packages/core/` | 零运行时依赖。加密、笔记模型、块与行内解析、按月分片、GitHub 和对象存储客户端 |
| `packages/core/src/testing.ts` | 经 `@flomo/core/testing` 导出内存仓库，供各包测试使用 |
| `packages/ui/` | React 组件、样式、编辑器和浏览器会话 |
| `packages/web/` | Vite 应用、Pages 部署产物、Service Worker 与浏览器脚本 |
| `packages/dsh-plugin/` | [DSH 插件](DSH.md)。`src/index.ts` 注册路由和工具，`src/routes.ts` 处理请求，`src/client/` 提供界面 |
| `packages/mcp/` | [MCP 服务器](../packages/mcp/README.md)，通过 stdio 提供读写工具 |
| `relay/` | 可选的 [GitHub OAuth 中转](../relay/README.md)，运行在 Cloudflare Worker 上 |

核心和 UI 直接分发 TypeScript 源码，网页由 Vite 打包，插件由 esbuild 打包。两者都使用 `packages/ui/src/styles.ts` 导出的样式字符串。插件客户端通过 `window.__ModuleLoader__.load` 封装。不要逐行缩进打包产物，跨行模板字符串中的空白会随之变化，详见 [开发说明](DEVELOPING.md)。

## 私有仓库

```text
vault.json                  派生参数和加密校验值
data/2025-06.json           月度密文或分组索引
data/parts/2025-06/…        按组保存的密文及分段
media/日期/文件名            仓库中的加密图片
todo.json                   独立待办
tags.json                   手动标签
```

每月独立加密。较小的月份使用 v1 单文件。单篇超大笔记会使用 v2 分段索引。多篇合计较大的月份按约 192 KB 的明文预算分组，超过预算的单篇独立成组。每组独立加密，必要时继续分段，最后发布 v3 月度索引。后续修改只需上传变动组和索引，不变的组可从本机缓存复用。单篇长文改动仍需整篇上传。网络中断可能留下未引用的密文段。

**多设备升级** 新版可读取 v1 和 v2。旧格式的大月份首次修改时会重新加密并上传整月，旧客户端无法读取 v3。请先更新使用同一保险库的网页、插件和其他客户端。

月份列表来自目录列举。不同月份各自写入，不需要更新全库共用的索引。

[对象存储图片](IMAGES.md) 沿用 `r2/日期/文件名` 的内部引用，具体位置由设备配置决定。密钥和授权范围见 [密码与隐私](SECURITY.md)。

## Markdown 与索引

标签、双链和渲染共用 `packages/core/src/blocks.ts` 的块结构和 `inline.ts` 的行内解析。代码围栏中的 `#include` 和 `[[x]]` 不参与标签或链接索引，输入框也不在围栏内补全标签。

- 网页版由 Web Worker 分批准备全文搜索、双链和标题补全需要的文本、链接及标题，索引仅在内存中使用。后台任务尚未完成或不可用时，查询可按需计算。反向链接仍按笔记遍历，复用已解析的目标，未建立全库关系图。仅修改正文且标签顺序与内容不变时，复用已有的标签统计。
- 长篇 Markdown 在原位编辑时优先重用未改变的行和章节，结构不确定时重新解析。可视区域以外的部分正文、短列表、任务和引用用等高占位，接近屏幕时恢复排版。
- 分栏预览在空行与长列表的同级条目之间分段，输入时复用未改动的内容。脚注按全文编号，页内链接可跨段跳转，列表保留连续编号和子项层级。

## 缓存与同步

- 首次下载最多并行读取 4 个月。以后根据 GitHub 返回的文件 SHA 复用未变化的月份，已删除的月份也会从本机副本移除。解锁后再次核对时，若版本一致就跳过本机月度密文读取，有更新时只解密发生变化的月份。每次仍核对保险库头、月份目录、待办和标签。
- 浏览器按仓库和分支在 IndexedDB 保存密文。原有 localStorage 副本会在完整同步成功后自动迁移。存储受限时会尝试回退到 localStorage，容量不足时仍可在线使用。
- 本机历史按版本分别加密，打开时读取索引，选中版本后才解密对应正文。多个标签页的同步通知会合并，GitHub 返回 ETag 时可复用未变化的待办与标签文件。
- Service Worker 只缓存站点静态文件，复用哈希相同的资源，保留上一版已缓存文件供已打开的页面使用。分享内容、登录回调参数、GitHub 响应和笔记不进网页缓存。开发服务器不注册 Service Worker。

## 构建与版本记录

- 图标由 `packages/web/scripts/make-icons.py` 根据插件图标的形状生成。manifest 提供 192 和 512 像素图标及 maskable 图标，iOS 另用 `apple-touch-icon`。图标已提交，CI 无需 Pillow。
- `packages/web/scripts/releases.ts` 从完整 Git 历史读取网页、界面和核心功能的提交标题，按北京时间日期合并去重。`feat`、`fix`、`perf` 分别归入新增、修复、优化。文档、测试、内部重构和构建维护不列入版本。历史中文摘要保存在 `packages/web/scripts/release-archive.ts`。

参阅 [部署流程](DEPLOY.md) · [测试命令](TESTING.md) · [验证范围](VERIFICATION.md)
