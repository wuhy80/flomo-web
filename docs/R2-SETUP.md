# 使用 R2 或 Backblaze B2 保存图片

[项目首页](../README.md) · [帮助目录](README.md) · [图片与分享](IMAGES.md)

使用腾讯云时请看 [COS 私有桶配置指南](COS-SETUP.md)。

站点本身不需要后端：图片在浏览器里加密后，用一个**只对这一个桶有效**的令牌直传
对象存储，仓库里只留 `r2/日期/文件名` 的引用。

两种存储都行，按"有没有国际银行卡"选：

| 方案 | 需要银行卡 | 免费额度 | 国内速度 |
|---|---|---|---|
| **Cloudflare R2** | ✅ 必须绑卡才能开通 | 10 GB/月，出网免费 | 一般 |
| **Backblaze B2** | ❌ 不需要 | 10 GB，出网 3 倍存储内免费 | 较慢（美/欧） |

先用 B2 也能跑通全部流程；之后要换 R2，改设置即可（旧对象记得一起迁）。

---

## 方案一：Backblaze B2（不需要银行卡）

### 1. 注册并建桶

1. 打开 <https://www.backblaze.com/cloud-storage> → **Sign up for free**（只需邮箱，不绑卡）；
2. 左侧 **Buckets** → **Create a Bucket**：
   - Bucket Unique Name：例如 `wuhy80-flomo`
   - **Files in bucket are private**（保持私有，图片本身是密文）
   - 记下区域：**Buckets 列表里每个桶都有一个 Endpoint**，形如
     `s3.us-west-004.backblazeb2.com`，**中间那段 `us-west-004` 就是区域**。
     点进桶的详情页也能看到同一个 Endpoint。
     一个 B2 账号只有一个区域，所以所有桶的区域都一样。

### 2. 放行浏览器跨域

桶左侧 → **Bucket Settings** → **CORS Rules** → **Add CORS Rule**：

- `Allowed Origins`：`https://wuhy80.github.io`（**带协议、不带结尾斜杠**）
- `Allowed Operations`：`s3_get`、`s3_head`、`s3_put`
- `Allowed Headers`：**逐个列出**，不要只写 `*`：
  `authorization`、`content-type`、`x-amz-content-sha256`、`x-amz-date`
- `Expose Headers`：`etag`
- `Max Age`：`3600`

> 为什么必须列头：上传是带 `Authorization` 的 PUT，浏览器会先发一个 `OPTIONS`
> 预检，并在 `Access-Control-Request-Headers` 里点名这四个头。规则里少一个，
> 预检就失败，控制台只给一句 “CORS error”，很难看出缺的是哪个。

如果界面里改不动，用 B2 CLI：

> 新版控制台的 CORS 页面只有四个**来源**级预设（不共享 / 任意来源 / 所有 HTTPS 来源 /
> 某个来源），它们管的是「能不能下载」，**不包含上传需要的 PUT 和那四个请求头**。
> 上传必须用「自定义规则」，也就是下面的 CLI；网页上也写了这句话。
>
> 另外 `b2 bucket update` 需要 **writeBuckets** 能力，而这个能力**不允许出现在
> 只绑定一个桶的 key 上**。所以要新建一个「所有桶 + 读和写」的 key 来跑这条命令
> （只用于改 CORS，跑完可以删掉）。

```bash
b2 bucket update <桶名> --cors-rules '[{
  "corsRuleName": "flomo-web",
  "allowedOrigins": ["https://wuhy80.github.io"],
  "allowedOperations": ["s3_get", "s3_head", "s3_put"],
  "allowedHeaders": ["authorization", "content-type", "x-amz-content-sha256", "x-amz-date"],
  "exposeHeaders": ["etag"],
  "maxAgeSeconds": 3600
}]'
```

配完可以用一条命令验预检：

```bash
curl -i -X OPTIONS "https://s3.<区域>.backblazeb2.com/<桶名>/flomo/probe.jpg" \
  -H "Origin: https://wuhy80.github.io" \
  -H "Access-Control-Request-Method: PUT" \
  -H "Access-Control-Request-Headers: authorization,content-type,x-amz-content-sha256,x-amz-date"
```

响应里出现 `Access-Control-Allow-Origin: https://wuhy80.github.io` 才算配好。

### 3. 建应用密钥

左侧 **Application Keys** → **Add a New Application Key**：

- Name：`flomo-web`
- Allow access to：只选上面那个桶
- 权限：**Read and Write**
- 创建后**立刻复制 `keyID` 和 `applicationKey`**（后者只显示一次）。

### 4. 填进站点

打开 <https://wuhy80.github.io/flomo-web/> → 解锁 → **设置 → 图片处理 → 使用 R2 或 Backblaze B2 → 启用对象存储**。

| 字段 | 值 |
|---|---|
| 端点 | `https://s3.us-west-004.backblazeb2.com`（把区域换成你的） |
| 桶名 | `wuhy80-flomo` |
| Access Key ID | 第 3 步的 `keyID` |
| Secret Access Key | 第 3 步的 `applicationKey` |
| 区域 | `us-west-004`（**别填 auto**，签名会失败） |
| 键前缀 | 留空，或 `flomo/` |

保存后粘一张新图验证。需要搬迁旧图时，按下方的「历史图片迁移」步骤操作。

---

## 方案二：Cloudflare R2（需要银行卡）

> 开通 R2 时必须在 Cloudflare 绑定支付方式；免费额度内不扣费，但没有卡就过不去。

---

### A. 一条命令（推荐）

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

### B. 全手动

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

打开 <https://wuhy80.github.io/flomo-web/> → 解锁 → **设置 → 图片处理 → 使用 R2 或 Backblaze B2 → 启用对象存储**。

| 字段 | 值 |
|---|---|
| 端点 | `https://<Account ID>.r2.cloudflarestorage.com` |
| 桶名 | `flomo-media` |
| Access Key ID | 令牌页显示的 Access Key ID |
| Secret Access Key | 令牌页只显示一次，务必先复制 |
| 键前缀 | 可留空，或 `flomo/` |

## 历史图片迁移

1. 保存配置并粘贴一张新图，确认可以读取。仓库里应没有新增的 `media/` 文件。
2. 完成同步，在「历史图片迁移」下载完整加密备份。确认 ZIP 已下载后，点「开始迁移并保留副本」。程序会把仓库中已引用的图片逐张上传并读回校验，全部通过后才更新笔记引用。外部链接保持原样。
3. 其他设备也要配置相同的存储位置并验证图片。建议保留仓库副本。主动勾选清理时，只会在笔记同步成功后尝试删除副本，仍引用旧路径的草稿和历史版本可能无法加载原图。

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
- 迁移不会缩小 Git 历史。操作前请先 [下载完整加密备份](BACKUP.md)。
