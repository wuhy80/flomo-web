# 部署到自己的 GitHub Pages

[项目首页](../README.md) · [帮助目录](README.md)

如果只想写笔记，可以直接 [连接数据仓库](GETTING-STARTED.md)。想用自己的网址、控制更新时机或修改网页时，再按下面的步骤发布。

| 仓库 | 用途 | 可见性 |
| --- | --- | --- |
| `flomo-web` | 前端代码与公开网页 | 公开 |
| `flomo-data` | 加密的笔记、待办和附件 | **私有**，不开启 Pages |

## 1. 准备站点仓库

[将项目 Fork 到自己的账号](https://github.com/wuhy80/flomo-web/fork)，点击 **Create fork**。进入新仓库的 **Actions**，如果工作流未启用，先启用它们。

已有本地代码时，也可以把代码推送到自己的公开仓库，使用 `main` 分支。不要把笔记、令牌或恢复码提交到站点仓库。

## 2. 首次发布

1. 在站点仓库打开 **Settings → Pages**，将 **Build and deployment → Source** 设为 **GitHub Actions**。
2. 在 **Actions** 中选 **Deploy web app to GitHub Pages**，点 **Run workflow**，选择 `main` 并运行。
3. 等检查和部署都出现绿色对勾，打开部署结果中的网址。项目站通常为 `https://你的用户名.github.io/flomo-web/`。相对资源路径也适用于域名根目录。

## 3. 连接数据

在刚发布的网址上按 [首次使用指南](GETTING-STARTED.md) 连接私有仓库。默认可用手动令牌。需要 GitHub 登录按钮时，按 [中转部署说明](../relay/README.md) 配置自己的账号和来源。

使用 [腾讯云 COS](COS-SETUP.md) 或 [R2、B2](R2-SETUP.md) 时，把示例中的跨域来源换成自己的站点来源。换域名前先完成同步，下载加密备份。新域名下需重新连接，原浏览器中的草稿和设置不会随域名迁移。

## 更新版本

- 在 GitHub 上选择 **Sync fork → Update branch**。主干上影响网页或构建配置的变更通过检查后会自动部署。纯文档更新可直接在 GitHub 阅读。
- 需要重新发布时可以在 `main` 上手动运行同一工作流。部署只使用通过检查的产物，排除源码映射。
- 浏览器下载好新版本后，重新打开或刷新页面即可使用。打开「版本更新」可按日期、版本号或关键词搜索。默认站点的 [版本记录](https://wuhy80.github.io/flomo-web/#view=updates) 也支持离线查看。

参阅 [常见问题](FAQ.md) · [构建与版本记录](ARCHITECTURE.md) · [开发说明](DEVELOPING.md)
