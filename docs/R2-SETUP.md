# 把图片存到 Cloudflare R2

站点本身不需要后端：图片在浏览器里加密后，用一个**只对这一个桶有效**的令牌直传
R2，仓库里只留 `r2/日期/文件名` 的引用。免费额度 10 GB、出网免费，个人笔记够用很多年。

下面两种做法选一个。**方案 A 一条命令**，方案 B 全手动（大约 6 次点击）。

---

## 前置：开通 R2

1. 注册/登录 <https://dash.cloudflare.com>；
2. 左侧 **R2 Object Storage** → 首次会要求绑定支付方式（免费额度内不扣费，但必须有卡）；
3. 开通后停在 R2 Overview 页。

---

## 方案 A：一条命令（推荐）

### A1. 建一个"能管 R2"的临时 API 令牌

打开 <https://dash.cloudflare.com/profile/api-tokens> → **Create Token** →
**Custom token** → 权限选 **Workers R2 Storage: Edit**，账户资源选你的账号，创建后复制。

同时记下 **Account ID**（R2 Overview 页右侧，或 URL 里那串 32 位十六进制）。

### A2. 跑脚本

在仓库根目录：

```powershell
# PowerShell
$env:CLOUDFLARE_API_TOKEN="粘贴刚才的令牌"
$env:CLOUDFLARE_ACCOUNT_ID="你的 Account ID"
node scripts/setup-r2.mjs
```

```bash
# bash / macOS / Linux
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/setup-r2.mjs
```

脚本会：创建桶 `flomo-media`（已存在则跳过）→ 写入 CORS（只允许
`https://wuhy80.github.io` 的 GET/PUT/HEAD）→ 打印接下来要填的三项。

可用环境变量覆盖默认值：

| 变量 | 默认 | 说明 |
|---|---|---|
| `R2_BUCKET` | `flomo-media` | 桶名 |
| `FLOMO_ORIGIN` | `https://wuhy80.github.io` | 允许的来源；换域名时改这里 |

---

## 方案 B：全手动

| 步骤 | 链接 |
|---|---|
| 建桶 | <https://dash.cloudflare.com/?to=/:account/r2/overview> → **Create bucket**，名字 `flomo-media` |
| 配 CORS | 进桶 → **Settings → CORS Policy → Add rule**：Origin `https://wuhy80.github.io`，Methods 勾 `GET`/`PUT`，Headers `*` |
| 建令牌 | <https://dash.cloudflare.com/?to=/:account/r2/api-tokens> → **Create API token** → 权限 `Object Read & Write`，只选这个桶 |

CORS 的等价 JSON（脚本写的就是这份）：

```json
{
  "rules": [
    {
      "allowed": {
        "origins": ["https://wuhy80.github.io"],
        "methods": ["GET", "PUT", "HEAD"],
        "headers": ["*"]
      },
      "maxAgeSeconds": 3600
    }
  ]
}
```

---

## 填进站点

打开 <https://wuhy80.github.io/flomo-web/> → 解锁 → **设置 → 图片存储 → 启用对象存储**：

| 字段 | 值 |
|---|---|
| 端点 | `https://<Account ID>.r2.cloudflarestorage.com` |
| 桶名 | `flomo-media` |
| Access Key ID | 令牌页显示的 Access Key ID |
| Secret Access Key | 令牌页只显示一次，务必先复制 |
| 键前缀 | 可留空，或 `flomo/` |

保存后：

1. 粘一张新图 → 应能显示；仓库里不应出现新的 `media/` 文件；
2. 点 **历史图片迁移** → 把已有的图搬过去，看结果是"全部成功"；
3. 随便点开几篇旧笔记确认图片还在。

---

## 常见报错

| 现象 | 原因 | 处理 |
|---|---|---|
| `HTTP 403` + `SignatureDoesNotMatch` | Secret 贴错或带了空格 | 重新复制 Secret，注意首尾不要有空白 |
| `HTTP 403` + CORS 相关 | 桶的 CORS 没放行 `https://wuhy80.github.io` | 按上面的 JSON 重配，注意是 `PUT` 不是 `POST` |
| `HTTP 404`（读图时） | 对象没上传成功，或换了桶没迁数据 | 重新粘贴那张图，或从旧桶把对象复制过来 |
| 上传成功但显示"图片加载失败" | 读的路径与写的路径不一致（前缀填错） | 键前缀要么都空、要么都以 `/` 结尾 |

---

## 费用与边界

- 免费：**10 GB 存储/月**、100 万次写、1000 万次读、**出网免费**；
- 超出：$0.015/GB/月（10GB → 100GB 每月多约 $1.35）；
- 桶里是密文，**没有密码读出来也是乱码**；但对象名带日期，介意的话别把桶设成公开；
- 换桶/换账号：改设置即可，但旧对象要自己迁，否则旧图 404；
- Git 历史不会因为迁移变小，要真正瘦身得用 `git filter-repo` 重写历史（见 README 相关段落）。
