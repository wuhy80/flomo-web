# 测试命令与覆盖范围

[项目首页](../README.md) · [帮助目录](README.md)

在仓库根目录运行。CI 使用 Node.js 24，pnpm 版本由 `package.json` 指定。首次检出先执行 `pnpm install`。

## 提交前检查

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm smoke
```

`pnpm test` 按 glob 收集 core、ui、web、插件、MCP 和 relay 的测试。产物测试根据内容哈希按需重建插件。`pnpm smoke` 以无重写、无 SPA 回退的静态服务器检查 `packages/web/dist/`，核对资源 URL、哈希、Service Worker 和预缓存清单。

## 浏览器交互

需要 Chrome 或 Edge。在一个终端运行 `pnpm dev`，另一个终端按需执行下面的命令。默认端口为 5273，发生冲突时使用 Vite 打印的地址。脚本通过 [测试环境](../packages/web/scripts/harness.mjs) 注入模拟 GitHub 和加密样例库，模拟数据只用于测试。

| 命令 | 检查内容 |
| --- | --- |
| `pnpm --filter @flomo/web interact` | 桌面与手机视口。输入、发送、搜索、编辑、置顶、导航、写入密文 |
| `pnpm --filter @flomo/web shots http://127.0.0.1:5273/ shot.png` | 生成截图。加 `--locked` 查看门禁，加 `--size 420x900` 查看窄屏 |
| `node packages/web/scripts/note-tabs.mjs http://127.0.0.1:5273/` | 验证笔记前进和后退、标签管理、双栏编辑和工作区恢复 |
| `node packages/web/scripts/live-find.mjs http://127.0.0.1:5273/` | 验证原位查找、折叠章节、远处匹配、选区和替换 |
| `node packages/web/scripts/link-tools.mjs http://127.0.0.1:5273/` | 验证未链接提及、失效检查和标题改名预览 |
| `node packages/web/scripts/editor-undo.mjs http://127.0.0.1:5273/` | 验证 Markdown 和大纲跨标签撤销、重做、输入法及锁定清理 |
| `node packages/web/scripts/offline-images.mjs http://127.0.0.1:5273/` | 验证离线插图、刷新预览、重连上传顺序与丢失响应后的重试 |
| `node packages/web/scripts/editor-sync.mjs http://127.0.0.1:5273/` | 验证本机历史迁移与恢复、延迟上传、离线队列和冲突合并 |
| `node packages/web/scripts/startup.mjs http://127.0.0.1:5273/` | 对正在运行的开发站点验证密文迁移、离线搜索、图片复用和草稿恢复，端口按实际情况调整 |
| `node packages/web/scripts/cos-storage.mjs http://127.0.0.1:5273/` | 使用本机模拟桶验证私有访问、加密配置、备份迁移、费用估算和离线补传，无需腾讯云账号 |

## 构建后测试

| 命令 | 用途 |
| --- | --- |
| `pnpm preview` | 在本机预览构建产物 |
| `node packages/web/scripts/refresh.mjs` | 构建后在 Chrome 中验证慢网刷新、断网重开、升级失败和新版切换 |
| `pnpm bench:editor` | 构建后测量长文输入和滚动性能，加 `--split` 测分栏，加 `--mobile` 测窄屏 |
| `pnpm bench:rows` | 构建后测量 500 行大纲和待办的交互耗时 |
| `pnpm build:plugin` / `pnpm watch:plugin` | 构建插件或监听变更并重新构建 |
| `pnpm mcp` | 启动 stdio 服务，凭据配置见 [MCP 文档](../packages/mcp/README.md) |

[长文基准](DEVELOPING.md#测长文编辑性能) 说明采样过程、CPU 降速和指标读法。历史测试数据和未实测的环境见 [验证记录](VERIFICATION.md)。

## 按问题定位测试

| 测试文件 | 重点 |
| --- | --- |
| [core.test.ts](../packages/core/test/core.test.ts) | 加密往返、月度分片、写冲突、标签、搜索、每日回顾 |
| [github.test.ts](../packages/core/test/github.test.ts) | 本机 HTTP 模拟 Contents API，覆盖 UTF-8 与折行 base64、分支、过期 SHA、状态码和写入大小 |
| [cache.test.ts](../packages/core/test/cache.test.ts) | 网络中断、404 清理、缓存损坏、写满和按命名空间清理 |
| [cos.test.ts](../packages/core/test/cos.test.ts) · [media.test.ts](../packages/core/test/media.test.ts) | COS 签名、匿名访问检查、图片引用和密文读写 |
| [github-session.test.ts](../packages/ui/test/github-session.test.ts) | 浏览器会话、离线状态、加密配置、迁移校验和清理时机 |
| [styles.test.ts](../packages/ui/test/styles.test.ts) · [shortcuts.test.ts](../packages/ui/test/shortcuts.test.ts) | 类名使用与定义、`fl-` 前缀、快捷键和输入焦点 |
| [service-worker.test.ts](../packages/web/test/service-worker.test.ts) | 离线启动、升级失败时的旧版保留、跨域和非 GET 请求处理 |
| [app.test.ts](../packages/web/test/app.test.ts) | 用 esbuild 打包后渲染连接表单、解锁界面和缺少配置的状态 |
| [host.test.ts](../packages/dsh-plugin/test/host.test.ts) · [artifacts.test.ts](../packages/dsh-plugin/test/artifacts.test.ts) | 实际路由、工具注册、插件独立加载和面板渲染 |
| [repo.test.ts](../packages/core/test/repo.test.ts) | 仓库配置、帮助页链接与插件标识符 |
