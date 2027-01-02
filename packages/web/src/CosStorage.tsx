import { useState } from 'react'
import type { GitHubVaultSession } from '@flomo/ui'
import type { CosConfig } from '@flomo/core'
import { StorageForm, type StorageFormProps } from './StorageForm.tsx'
import { MediaMigration } from './MediaMigration.tsx'
import { MediaRecompress } from './MediaRecompress.tsx'

type Props = StorageFormProps & { session: GitHubVaultSession }

function CosStorage({ session }: { session: GitHubVaultSession }) {
  const location = session.cosLocation
  const [editing, edit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [forget, setForget] = useState(false)
  const clear = () => { setError(''); setMessage(''); setForget(false) }
  const run = async (input: CosConfig | 'check' | 'pause' | 'resume' | null) => {
    if (busy) return
    clear()
    setBusy(true)
    try {
      if (input === 'check') await session.checkCos()
      else await session.configureCos(input)
      edit(false)
      setMessage(input === 'check' ? '签名读写正常，匿名读取测试文件已被拒绝。' :
        input === null ? '本机 COS 配置已移除，云端文件保留。' :
        input === 'pause' ? '新图片将存入仓库，已有 COS 图片仍可读取。' :
        '连接测试通过，匿名读取已被拒绝。新图片将加密上传至 COS。')
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作未完成，请检查 COS 设置。')
    } finally { setBusy(false) }
  }
  const field = (label: string, name: keyof CosConfig, example: string, value?: string) =>
    <label className="fl-field">
      <span className="fl-field-label">{label}</span>
      <input name={name} className="fl-input" type={name === 'secretKey' ? 'password' : 'text'}
        defaultValue={value} placeholder={example} spellCheck={false} required autoCapitalize="none"
        autoComplete={name === 'secretKey' ? 'new-password' : 'off'} disabled={busy} />
    </label>
  return <section className="fl-cos">
    <h3>腾讯云 COS</h3>
    {location ? <p className="fl-review-note">
      <strong>{location.upload ? '新图片存入 COS' : '新图片存入仓库，COS 仅用于已有图片'}</strong>
      <br />{location.bucket} / {location.prefix} · {location.region}
    </p> : <p className="fl-review-note">新图片目前存入 GitHub 仓库。启用后，只有新图片会自动上传到 COS。</p>}
    {editing ? <form autoComplete="off" onSubmit={event => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      const read = (name: keyof CosConfig) => String(form.get(name) ?? '')
      void run({ bucket: read('bucket'), region: read('region'), prefix: read('prefix'),
        secretId: read('secretId'), secretKey: read('secretKey') })
    }}>
      {field('完整桶名（含 APPID）', 'bucket', 'flomo-images-1250000000', location?.bucket)}
      <div className="fl-cos-fields">
        {field('地域代码', 'region', 'ap-guangzhou', location?.region)}
        {field('图片目录', 'prefix', 'flomo/', location?.prefix ?? 'flomo/')}
      </div>
      <p className="fl-recovery-hint">请在 <a className="fl-md-a" href="https://console.cloud.tencent.com/cos/bucket" target="_blank" rel="noreferrer">COS 控制台 ↗</a> 设为私有读写。跨域来源填 <code>{window.location.origin}</code>，允许 GET、PUT 和 Authorization、Content-Type 请求头。防盗链白名单填 <code>{window.location.hostname}</code>，禁止空来源。</p>
      <p className="fl-recovery-hint">来源限制覆盖整个域名。已解锁的用户仍可保存或截取图片。</p>
      {field('SecretId', 'secretId', '专用 CAM 子账号的 SecretId')}
      {field('SecretKey', 'secretKey', '仅在本机加密保存')}
      <p className="fl-recovery-hint">仅使用专用子账号，限此目录的 GetObject 和 PutObject 权限。请勿填写主账号密钥。配置在本机加密保存，免密期间可自动解锁。</p>
      <p className="fl-recovery-hint">测试会写入并读回 32 字节的随机文件，再检查匿名访问。改换桶或目录时会读取已有的对象存储图片，可能产生流量费。</p>
      <div className="fl-cos-actions">
        <button className="fl-button fl-button-primary" type="submit" disabled={busy}>测试并启用 COS</button>
        <button className="fl-button" type="button" disabled={busy} onClick={() => { clear(); edit(false) }}>取消</button>
      </div>
    </form> : forget ? <>
      <p role="alert">移除后，本机无法加载未缓存的 COS 图片。请同时关闭其他已打开的标签页。重新配置原桶即可恢复读取。</p>
      <div className="fl-cos-actions">
        <button type="button" className="fl-button fl-button-danger" onClick={() => run(null)}>确认移除本机配置</button>
        <button type="button" className="fl-button" onClick={clear}>取消</button>
      </div>
    </> : <div className="fl-cos-actions">
      <button type="button" disabled={busy} className={'fl-button' + (location ? '' : ' fl-button-primary')}
        onClick={() => { clear(); edit(true) }}>{location ? '修改配置' : '配置腾讯云 COS'}</button>
      {location && <>
        <button type="button" className="fl-button" disabled={busy} onClick={() => run('check')}>测试连接</button>
        <button type="button" className="fl-button" disabled={busy} onClick={() => run(location.upload ? 'pause' : 'resume')}>
          {location.upload ? '新图改存仓库' : '恢复 COS 上传'}
        </button>
        <button type="button" className="fl-button" disabled={busy} onClick={() => { clear(); setForget(true) }}>移除配置</button>
      </>}
    </div>}
    {error && <p className="fl-gate-error" role="alert">{error}</p>}
    {(busy || message) && <p className="fl-review-note" role="status">{busy ? '正在处理，请稍候…' : message}</p>}
  </section>
}

export function ImageStorage({ initial, onSave, session }: Props) {
  const cos = session.cosLocation
  const [version, refresh] = useState(0)
  const [more, toggle] = useState(false)
  const snapshot = session.getSnapshot()
  return <div className="fl-card-lg">
    <div className="fl-recovery-title">图片处理</div>
    <p className="fl-review-note">图片在本机加密，解锁后才能查看。其他设备需要单独配置相同的桶和目录。</p>
    {!initial && <CosStorage session={session} />}
    {!cos && !initial && <button type="button" className="fl-button fl-button-ghost" aria-expanded={more}
      onClick={() => toggle(!more)}>{more ? '收起其他存储' : '使用 R2 或 Backblaze B2'}</button>}
    {!cos && (initial || more) && <StorageForm initial={initial} onSave={onSave} />}
    {(initial || cos?.upload) && <MediaMigration key={snapshot.mediaRevision} session={session} onMigrated={() => refresh(n => n + 1)} />}
    <MediaRecompress key={'stats-' + snapshot.mediaRevision + '-' + version} session={session} cos={!!cos} />
  </div>
}
