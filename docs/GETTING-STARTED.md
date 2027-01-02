# 连接私有仓库，写下第一条笔记

[项目首页](../README.md) · [帮助目录](README.md)

你需要一个 GitHub 账号和一台可信设备。可以直接使用 [网页版](https://wuhy80.github.io/flomo-web/)，也可以先 [部署到自己的 GitHub Pages](DEPLOY.md)。两种方式都把笔记保存在你自己的私有仓库里。

**已经有保险库？** 跳到第 3 步，连接原来的仓库和分支。换设备无需新建保险库。

## 1. 创建私有数据仓库

在 GitHub [新建仓库](https://github.com/new)，名称可用 `flomo-data`。选择 **Private**，保持仓库为空，点击 **Create repository**。数据仓库无需启用 Pages。

## 2. 生成只访问这个仓库的令牌

打开 [细粒度令牌创建页](https://github.com/settings/personal-access-tokens/new)，按下表填写。连接表单中的「还没有？去创建」也能打开创建页。

| 字段 | 建议值 |
| --- | --- |
| Token name | `flomo-sim`，可加设备名称 |
| Expiration | 选择到期日，记下日期以便提前更换 |
| Repository access | **Only select repositories**，只选刚建的 `flomo-data` |
| Repository permissions → Contents | **Read and write** |

点击 **Generate token**，复制以 `github_pat_` 开头的令牌。GitHub 只显示一次。请勿把它放进笔记、仓库或截图。

网页也提供「在我的账号下创建这个私有仓库」按钮，需要额外授予 `Administration: Read and write`。按第 1 步自己建好仓库后，无需授予这项权限。

## 3. 连接并解锁

打开 [网页版](https://wuhy80.github.io/flomo-web/)。如果看到「用 GitHub 登录」，点「改用手动令牌」即可使用上一步的令牌。自建站点也可配置 [OAuth 中转](../relay/README.md)，两种方式的权限差异见 [密码与隐私](SECURITY.md)。

![连接 GitHub 私有数据仓库的表单](guide-01-setup.png)

1. 输入 GitHub 用户名、私有仓库名和令牌。分支留空会使用默认分支。填入到期日后，网页会提前 14 天提醒。
2. 在个人设备上可勾选「在这台设备上记住」。点击「连接」，网页会检查令牌、仓库归属和私有状态。
3. 首次创建保险库时，设置至少 8 个字符的密码，首尾不要留空格。两次输入一致后，**把恢复码另存到密码管理器或纸上**。已有保险库直接用原密码或恢复码解锁。

![创建或解锁保险库](guide-02-vault.png)

> 若预期打开旧库却出现创建页面，先检查用户名、仓库名和分支。不要重新初始化。

## 4. 写下第一条笔记

在快速记录框选择 Markdown，输入 `今天读了两章 #读书`，点「发送」或按 `Ctrl/Cmd + Enter`。点击侧栏的「读书」标签，确认能找到这条笔记，再查看标题旁的云朵是否显示已同步。

![解锁后的记录流和快速记录框](guide-03-feed.png)

接下来可尝试 [编辑与快捷键](EDITOR.md)、[在手机上使用](MOBILE.md) 或 [下载第一份加密备份](BACKUP.md)。
