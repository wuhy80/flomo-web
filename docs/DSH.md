# 在 DeepSeek Harness 中使用 flomo

[项目首页](../README.md) · [帮助目录](README.md)

在 DSH 中安装 `dsh-flomo` 后，点击侧栏 flomo 图标即可查看和记录笔记。插件与网页版共用保险库格式。需要在其他客户端中调用工具时，参阅 [MCP 服务器](../packages/mcp/README.md)。

## 安装插件

在仓库根目录安装依赖并构建。构建会生成 `packages/dsh-plugin/lib/index.js` 和 `client.js`。

```bash
pnpm install
pnpm build:plugin
```

在 DSH 的插件管理器中使用 `link:` 安装到当前 profile。下面是示例，请把路径替换为本机的插件目录。

```
plugin_manager install_bundle  target = link:D:\code\flomo-sim\packages\dsh-plugin
```

**更改 host 代码后请重启 DSH。** DSH 按包名缓存已导入的模块，关闭再打开 bundle 只会重新执行 `apply`。客户端支持热更新。详见 [开发说明](DEVELOPING.md)。

## 连接保险库

首次打开面板，填写 [私有仓库与令牌](GETTING-STARTED.md)，再用保险库密码解锁。插件的 host 进程负责访问仓库、保管解锁密钥和处理工具请求，client 负责显示面板。

| 内容 | 保存位置与行为 |
| --- | --- |
| 仓库所有者、名称、分支 | 默认保存在 `~/.dsh/flomo.json`。可用 `FLOMO_CONFIG_PATH` 指定文件路径 |
| GitHub 令牌 | 面板调用 DSH 凭据服务，写入 `FLOMO_GITHUB_TOKEN` |
| 保险库密码 | 默认不保存，重启后重新解锁。插件可以读取可选凭据 `FLOMO_PASSWORD`，面板不提供写入入口 |

## 在对话里使用

解锁后，可以说「把这条记到 flomo」或「最近有哪些关于架构的笔记」。`flomo_add` 会在加密并推送到 GitHub 后返回成功。

| 工具 | 作用 |
|---|---|
| `flomo_add` | 记一条（`#标签` 写在正文里自动解析） |
| `flomo_search` | 全文搜索，可按标签过滤 |
| `flomo_recent` | 最近 N 条 |
| `flomo_daily_review` | 每日回顾（当天固定，排除最近两天） |
| `flomo_tags` | 标签统计 |
| `flomo_random` | 随机漫步 |

## 本机权限

解锁期间，面板通过 `/flomo-sim/api/state` 获取明文。请求的连接地址和 Host 都必须是本机回环地址。服务会拒绝跨站请求标记，并在有 Origin 时核对来源。没有这些浏览器标记的本机请求仍可能被接受。

请只安装可信插件。同一台机器上的其他进程以及同源 DSH 插件可能读取已解锁的内容。工具返回的明文也可能进入对话。遇到面板或工具注册问题，请看 [验证记录](VERIFICATION.md)。
