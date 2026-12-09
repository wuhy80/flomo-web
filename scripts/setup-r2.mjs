#!/usr/bin/env node
/**
 * One-shot Cloudflare R2 setup for flomo-web's image storage.
 *
 * Creates the bucket (idempotently), installs the CORS policy the browser needs,
 * and prints exactly what to paste into 设置 → 图片存储.
 *
 * It stops short of the API token on purpose: R2's S3 credentials are created in
 * the dashboard, not through this API, so the script links to the page instead
 * of pretending it can do it.
 *
 * Usage:
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/setup-r2.mjs
 *
 * The token needs "Workers R2 Storage: Edit" on the account.
 */

const API = 'https://api.cloudflare.com/client/v4'

const token = process.env.CLOUDFLARE_API_TOKEN?.trim()
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
const bucket = process.env.R2_BUCKET?.trim() ?? 'flomo-media'
const origin = process.env.FLOMO_ORIGIN?.trim() ?? 'https://wuhy80.github.io'

if (token === undefined || token === '' || accountId === undefined || accountId === '') {
  console.error(
    [
      '缺少环境变量。先在 Cloudflare 控制台创建 API 令牌（Workers R2 Storage: Edit），然后：',
      '',
      '  PowerShell:',
      '    $env:CLOUDFLARE_API_TOKEN="..."',
      '    $env:CLOUDFLARE_ACCOUNT_ID="..."',
      '    node scripts/setup-r2.mjs',
      '',
      '  bash:',
      '    CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/setup-r2.mjs',
    ].join('\n'),
  )
  process.exit(1)
}

/**
 * Call the Cloudflare API and return its `result`.
 * @param {string} path - path below `/client/v4`.
 * @param {RequestInit} [init] - method and body.
 * @returns {Promise<unknown>} the result payload.
 */
async function call(path, init = {}) {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body.success === false) {
    const detail = Array.isArray(body.errors)
      ? body.errors.map((error) => `${error.code}: ${error.message}`).join('; ')
      : response.statusText
    const error = new Error(`${init.method ?? 'GET'} ${path} → ${response.status} ${detail}`)
    error.status = response.status
    throw error
  }
  return body.result
}

const cors = {
  rules: [
    {
      allowed: {
        origins: [origin],
        methods: ['GET', 'PUT', 'HEAD'],
        headers: ['*'],
      },
      exposeHeaders: ['ETag'],
      maxAgeSeconds: 3600,
    },
  ],
}

console.log(`账号 ${accountId}，桶 ${bucket}，允许来源 ${origin}`)

// 1. Bucket, tolerating "already exists" so a rerun is harmless.
try {
  await call(`/accounts/${accountId}/r2/buckets`, {
    method: 'POST',
    body: JSON.stringify({ name: bucket }),
  })
  console.log(`✓ 已创建桶 ${bucket}`)
} catch (error) {
  const message = String(error.message ?? '')
  if (error.status === 409 || /already exists|10004/i.test(message)) {
    console.log(`· 桶 ${bucket} 已存在，跳过创建`)
  } else {
    throw error
  }
}

// 2. CORS: without this the browser's PUT is blocked before it is even signed.
await call(`/accounts/${accountId}/r2/buckets/${bucket}/cors`, {
  method: 'PUT',
  body: JSON.stringify(cors),
})
console.log('✓ 已写入 CORS（GET/PUT/HEAD，仅限上面的来源）')

// 3. What is left for a human: the S3 credentials.
console.log(
  [
    '',
    '还差一步（浏览器里点两下，API 不提供创建 R2 令牌）：',
    `  1. 打开 https://dash.cloudflare.com/?to=/:account/r2/api-tokens`,
    '  2. Create API token → 权限选 Object Read & Write，范围限定到',
    `     桶 ${bucket}`,
    '  3. 把下面三项填进站点「设置 → 图片存储」：',
    '',
    `    端点        https://${accountId}.r2.cloudflarestorage.com`,
    `    桶名        ${bucket}`,
    '    Access Key ID     （令牌页显示）',
    '    Secret Access Key （令牌页只显示一次）',
    '',
    '填好保存后，先在站点里粘贴一张新图验证，再点「历史图片迁移」。',
  ].join('\n'),
)
