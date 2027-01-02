/** In-browser COS and GitHub fixtures. All attachments and credentials are synthetic. */
import assert from 'node:assert/strict'
import { fixture, openApp } from './harness.mjs'

const url = process.argv[2] ?? 'http://127.0.0.1:5278/'
const stamp = '2030-01-01T12:00:00Z'
const data = await fixture(0, [{ id: 'photo', content: '图片迁移测试', editorMode: 'markdown',
  createdAt: stamp, updatedAt: stamp, tags: [] }])

function init() {
  const github = window.fetch
  window.fetch = async (input, options) => {
    const url = new URL(String(input), location.href)
    if (!url.hostname.endsWith('.myqcloud.com')) return github(input, options)
    if (url.hostname !== 'demo-1234567890.cos.ap-guangzhou.myqcloud.com' || url.search) throw Error('Unexpected COS URL')
    const authorization = new Headers(options.headers).get('Authorization')
    if (!authorization) return new Response(null, { status: window.publicBucket ? 200 : 403 })
    if (!authorization.includes('q-header-list=host;origin&')) throw Error('Missing Origin signature')
    if (options.method === 'PUT') {
      if (window.offlineCos) throw new TypeError('Failed to fetch')
      if (window.rotated && !authorization.includes('q-ak=NEWID&')) return new Response(null, { status: 403 })
      sessionStorage.setItem(url.pathname, btoa(String.fromCharCode(...options.body)))
      return new Response()
    }
    const encoded = sessionStorage.getItem(url.pathname)
    if (!encoded) return new Response(null, { status: 404 })
    if (url.pathname.endsWith('.jpg')) window.readPhoto = true
    return new Response(Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0)))
  }
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () {
    if (this.download.endsWith('.zip')) { window.backupFile = this.download; return }
    click.call(this)
  }
  window.pastePhoto = async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 32
    canvas.getContext('2d').fillRect(0, 0, 64, 32)
    const blob = await new Promise(resolve => canvas.toBlob(resolve))
    const transfer = new DataTransfer()
    transfer.items.add(new File([blob], 'private.png', { type: 'image/png' }))
    const field = document.querySelector('.fl-memo-edit textarea')
    field.focus()
    field.setSelectionRange(field.value.length, field.value.length)
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
  }
}

const app = await openApp(url + '#view=focus%3Aphoto', { data, init: '(' + init + ')()', width: 1060, height: 890 })
const { evaluate, waitFor, cdp, clickLabel } = app
const done = 'document.querySelector(".fl-cloud-sync")?.title.startsWith("已同步")'
const field = 'document.querySelector(".fl-memo-edit textarea")'
const images = 'Object.keys(sessionStorage).filter(key => key.startsWith("/flomo/") && key.endsWith(".jpg"))'
const expect = text => waitFor('document.body.innerText.includes(' + JSON.stringify(text) + ')', text)
const resize = async width => {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 890, deviceScaleFactor: 1, mobile: width < 720 })
  await evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
}
try {
  await app.unlock()
  await waitFor(done, 'initial sync')
  await app.clickInMemo('图片迁移测试', '编辑')
  await evaluate('pastePhoto()')
  await waitFor(field + '?.value.includes(".jpg")', 'repository image uploaded')
  await clickLabel('保存')
  await waitFor(done + ' && window.__flomoWrites.length >= 2', 'note synchronized')
  await clickLabel('设置')
  await clickLabel('图片处理')
  await clickLabel('配置腾讯云 COS')
  await resize(390)
  assert.ok(await evaluate('document.querySelector(".fl-cos").scrollWidth <= document.querySelector(".fl-cos").clientWidth'))
  await evaluate('document.querySelector(".fl-cos").scrollIntoView({block:"start"})')
  if (process.env.FLOMO_COS_SHOTS) await app.screenshot(process.env.FLOMO_COS_SHOTS + '/form.png')
  await resize(1060)
  for (const [field, text] of Object.entries({
    bucket: 'demo-1234567890', region: 'ap-guangzhou', secretId: 'TESTID', secretKey: 'fixture-secret',
  })) await app.replaceText('.fl-cos input[name=' + field + ']', text)
  await evaluate('window.publicBucket = true')
  await clickLabel('测试并启用 COS')
  await expect('可被公开读取')
  await evaluate('window.publicBucket = false')
  await clickLabel('测试并启用 COS')
  await expect('匿名读取已被拒绝')
  assert.ok(await evaluate('!document.querySelector("input[name=secretKey]") && !/fixture-secret|TESTID/.test(JSON.stringify(localStorage))'))
  await clickLabel('下载迁移前备份')
  await waitFor('window.backupFile && !!document.querySelector(".fl-media-move input")', 'ZIP download')
  assert.equal(await evaluate('document.querySelector(".fl-media-move .fl-button").disabled'), true)
  await evaluate('document.querySelector(".fl-media-move input").click()')
  await clickLabel('开始迁移并保留副本')
  await expect('已校验并迁移 1 张')
  assert.equal(await evaluate(images + '.length'), 1)
  assert.ok(await evaluate('!!JSON.parse(atob(sessionStorage.getItem(' + images + '[0]))).ct'))
  await clickLabel('统计当前图片')
  await expect('不足 0.01')
  await evaluate('document.querySelector(".fl-cos").scrollIntoView({block:"start"})')
  if (process.env.FLOMO_COS_SHOTS) await app.screenshot(process.env.FLOMO_COS_SHOTS + '/result.png')
  await clickLabel('新图改存仓库')
  await expect('已有 COS 图片仍可读取')
  await clickLabel('恢复 COS 上传')
  await expect('匿名读取已被拒绝')
  await evaluate('window.oldPage = true; location.hash = "view=focus%3Aphoto"')
  await cdp.send('Page.reload')
  await waitFor('!window.oldPage && !!document.querySelector(".fl-root")', 'reload')
  await app.unlock()
  await waitFor(done, 'sync after reload')
  await waitFor('[...document.querySelectorAll("[data-memo-id=photo] img")].some(el => el.naturalWidth === 64)', 'migrated picture')
  await app.clickInMemo('图片迁移测试', '编辑')
  await evaluate('window.offlineCos = true; pastePhoto()')
  await waitFor('document.querySelector(".fl-cloud-sync")?.title.includes("1 张图片待同步")', 'offline COS upload')
  await waitFor(field + '?.value.split("r2/").length === 3', 'two distinct COS refs')
  await evaluate('window.offlineCos = false; window.dispatchEvent(new Event("online"))')
  await waitFor(images + '.length === 2', 'COS upload retried')
  await waitFor('!document.querySelector(".fl-cloud-sync")?.title.includes("张图片待同步")', 'first queue drained')
  await evaluate('window.offlineCos = true; pastePhoto()')
  await waitFor(field + '?.value.split("r2/").length === 4', 'another offline attachment')
  await clickLabel('保存')
  await clickLabel('设置')
  await clickLabel('图片处理')
  await clickLabel('修改配置')
  await evaluate('window.offlineCos = false; window.rotated = true')
  for (const [field, text] of Object.entries({ secretId: 'NEWID', secretKey: 'rotated-secret', prefix: 'wrong' })) {
    await app.replaceText('.fl-cos input[name=' + field + ']', text)
  }
  await clickLabel('测试并启用 COS')
  await expect('还有图片待上传')
  await app.replaceText('.fl-cos input[name=prefix]', 'flomo')
  await clickLabel('测试并启用 COS')
  await waitFor(images + '.length === 3', 'rotated key retries the queue in the same location')
  assert.equal((await app.writes()).filter(w => w.path.startsWith('media/')).length, 1)
  console.log('COS checks, mobile form, private credentials, backup, verified migration, cost, reload and offline upload passed.')
} finally {
  app.close()
}
