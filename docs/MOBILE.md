# 在手机和微信里快速记录

[项目首页](../README.md) · [帮助目录](README.md)

首次使用请在手机浏览器打开 [网页版](https://wuhy80.github.io/flomo-web/)，连接 [同一个私有仓库](GETTING-STARTED.md) 并解锁。等首次同步完成后，就可以 [离线记录](SYNC.md)。使用对象存储时还需在手机上配置同一桶和目录。

## 安装到主屏幕

- **iPhone 或 iPad** 在 Safari 的分享菜单中选择「添加到主屏幕」。
- **Android** 在 Chrome 菜单选择「安装应用」或「添加到主屏幕」。

窄屏下左右滑动顶部导航条切换视图。键盘弹出时，Markdown 工具栏会移到键盘上方。「设置 → 通用 → Markdown 快捷键 → 手机工具栏顺序」可调整常用工具。

![窄屏导航和记录界面](screenshot-mobile.png)

## 从微信或其他应用分享

**Android** 在支持 Web Share Target 的 Chrome 中安装应用后，打开系统分享面板，选择 flomo。如果微信没有提供系统分享入口，可复制文字后粘贴。

**iOS** 新建一条快捷指令，在共享表单接收文本，执行「URL 编码」，将编码结果接到下面地址的 `#compose=` 后，再用「打开 URL」打开。自建站点请替换网址。

```text
https://wuhy80.github.io/flomo-web/#compose=<URL 编码的正文>
```

分享内容会预填到快速记录框。检查内容和标签后手动发送。预填后页面会清除地址片段，刷新不会重复填入。URL 编码不提供保密性，敏感内容建议在解锁后的编辑器中直接填写。

继续阅读 [图片与分享](IMAGES.md) · [换设备与同步](SYNC.md)
