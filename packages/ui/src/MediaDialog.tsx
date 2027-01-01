import { useContext, useId, useLayoutEffect, useRef, useState } from 'react'
import type { MediaProps, MediaTarget } from './MediaTools.tsx'
import { ImageUploadContext } from './ImageSize.tsx'
import { useVaultImage } from './useVaultImage.ts'
import { prepareImage, trialEncode } from './image-attach.ts'
import { changeCode, changeImages, codeKey, codeSources, mediaImages } from './media-edit.ts'
import { applyTextareaEdit, composing } from './textarea-edit.ts'

interface Props extends MediaProps {
  target: MediaTarget
  close: () => void
}
interface Actions {
  target: MediaTarget
  current: () => boolean
  apply: MediaProps['commit']
  cancel: () => void
}

export function MediaDialog({ field, target, readImage, commit, close }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const latest = useRef(commit)
  latest.current = commit
  const title = target.kind === 'code' ? '编辑代码块' : '批量处理图片'
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  const current = () => !!ref.current?.open && field.current === target.source && target.source.value === target.value
  const cancel = () => {
    ref.current?.close()
    close()
  }
  const apply: Actions['apply'] = (...args) => {
    if (!current()) return
    cancel()
    latest.current(...args)
  }
  return <dialog ref={ref} className="fl-image-dialog fl-media-tool" aria-label={title}
    onMouseDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); cancel() }}>
    <header><strong>{title}</strong><button type="button" aria-label={'关闭' + title} onClick={cancel}>×</button></header>
    {target.kind === 'code' ? <CodeEditor {...{ target, apply, cancel, current }} /> :
      <ImageBatch {...{ target, apply, cancel, current, readImage }} />}
  </dialog>
}

const languages = ['javascript', 'typescript', 'python', 'bash', 'powershell', 'sql', 'json', 'html',
  'css', 'java', 'go', 'yaml', 'rust', 'cpp', 'csharp', 'markdown', 'mermaid', 'latex', 'text']

function CodeEditor({ target: { value, from }, apply, cancel, current }: Actions) {
  const list = useId()
  const [items] = useState(() => codeSources(value))
  const [index, setIndex] = useState(() => Math.max(0, items.findIndex(item => item.start <= from && from <= item.end)))
  const block = items[index]
  const [code, setCode] = useState(block?.code ?? '')
  const [language, setLanguage] = useState(block?.language ?? '')
  const [message, setMessage] = useState('')
  if (!block) return <small role="status">未找到可编辑的代码块。可在源码中编辑引用内的代码。</small>
  const changed = code !== block.code || language.trim() !== block.language
  const save = () => {
    if (!current()) return setMessage('正文已有变化，请复制代码后重新打开。')
    const edit = changeCode(value, block, code, language)
    if (!edit) return setMessage('语言标记中不能包含反引号。')
    apply(edit.value, edit.caret)
  }
  return <>
    {items.length > 1 && <label>代码块<select value={index} onChange={e => {
      if (changed && !window.confirm('切换代码块会放弃当前修改，是否继续？')) return
      const next = +e.target.value
      setIndex(next)
      setCode(items[next]!.code)
      setLanguage(items[next]!.language)
      setMessage('')
    }}>{items.map((item, i) => <option key={i} value={i}>
      {i + 1} · {item.language || '自动'} · {item.code.slice(0, 42)}
    </option>)}</select></label>}
    <label>语言<input list={list} value={language} placeholder="自动识别" autoCapitalize="off" spellCheck={false}
      onChange={e => { setLanguage(e.target.value); setMessage('') }} /></label>
    <datalist id={list}>{languages.map(s => <option key={s} value={s} />)}</datalist>
    <textarea aria-label="代码内容" key={index} value={code} onChange={e => setCode(e.target.value)} spellCheck={false}
      autoCapitalize="off" autoCorrect="off" wrap="off" onKeyDown={e => {
        if (composing(e) || e.altKey) return
        if (e.ctrlKey || e.metaKey) {
          if (e.key === 'Enter') {
            e.preventDefault()
            if (changed) save()
          }
          return
        }
        if (e.key !== 'Tab' && e.key !== 'Enter') return
        const area = e.currentTarget
        const edit = codeKey(area.value, area.selectionStart, area.selectionEnd, e.key, e.shiftKey)
        if (!edit) return
        e.preventDefault()
        applyTextareaEdit(area, edit, setCode)
      }} />
    <small>Tab 缩进，Shift + Tab 减少缩进，Ctrl / ⌘ + Enter 应用到正文。</small>
    {message && <p role="status">{message}</p>}
    <footer><button type="button" onClick={cancel}>取消</button>
      <button type="button" disabled={!changed} onClick={save}>应用代码</button>
    </footer>
  </>
}

function Thumbnail({ url, readImage }: { url: string; readImage: NonNullable<MediaProps['readImage']> }) {
  const { src, failure, placeholder } = useVaultImage(url, readImage)
  return <span className="fl-batch-thumb" ref={placeholder} aria-hidden="true">
    {src ? <img alt="" src={src} /> : failure ? '−' : '…'}
  </span>
}

function ImageBatch({ target: { value, from, to }, apply, cancel, current, readImage }: Actions & Pick<MediaProps, 'readImage'>) {
  const upload = useContext(ImageUploadContext)
  const [items] = useState(() => mediaImages(value))
  const [checked, setChecked] = useState(() => {
    const hits = items.filter(item => from === to ? item.start <= from && from <= item.end : item.start < to && from < item.end)
    return new Set((hits.length ? hits : items).map(item => item.start))
  })
  const [action, setAction] = useState<'width' | 'reset' | 'replace' | 'compress'>('width')
  const [width, setWidth] = useState('320')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  if (!items.length) return <small role="status">正文中没有可处理的图片。代码示例中的图片会保留原文。</small>
  const selected = items.filter(item => checked.has(item.start))
  const valid = !!selected.length && (action !== 'width' || (Number.isInteger(+width) && +width >= 48 && +width <= 4096))
    && (action !== 'replace' || files.length === 1 || files.length === selected.length)
  const check = () => {
    if (!current()) throw Error('正文已有变化，请重新打开。')
  }
  const save = async () => {
    if (!valid || busy) return
    setBusy(true)
    setMessage('')
    try {
      const refs = new Map<number, string>()
      const cache = new Map<string | File, string>()
      if (action === 'compress' || action === 'replace') {
        if (!upload) throw Error('当前无法上传图片。')
        for (const [i, item] of selected.entries()) {
          check()
          setMessage('正在处理 ' + (i + 1) + ' / ' + selected.length)
          const key = action === 'replace' ? files[files.length === 1 ? 0 : i]! : item.url
          if (!cache.has(key)) {
            if (typeof key === 'string') {
              if (!readImage || /^https?:\/\//i.test(key)) continue
              const original = await readImage(key)
              check()
              const bytes = await trialEncode(original.bytes, original.mime, 1600, 0.72)
              check()
              cache.set(key, bytes && bytes.length < original.bytes.length ? await upload(bytes, 'image/webp') : key)
            } else {
              const prepared = await prepareImage(key)
              if (typeof prepared === 'string') throw Error(prepared)
              check()
              cache.set(key, await upload(prepared.bytes, prepared.mime))
            }
          }
          refs.set(item.start, cache.get(key)!)
        }
      }
      check()
      const edit = changeImages(value, selected, action === 'width' ? +width : action === 'reset' ? undefined : refs)
      if (!edit) return setMessage(action === 'compress' ? '没有可进一步压缩的图片。' : '图片没有变化。')
      apply(edit.value, edit.position(from), edit.position(to))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '图片处理失败，正文未变。')
    } finally { setBusy(false) }
  }
  return <>
    <div className="fl-media-options">
      <button type="button" disabled={busy} onClick={() => {
        setChecked(new Set(checked.size === items.length ? [] : items.map(item => item.start)))
        setMessage('')
      }}>{checked.size === items.length ? '取消全选' : '全选'}</button>
      <span>已选 {checked.size} / {items.length} 张</span>
    </div>
    <div className="fl-media-items">
      {items.map(({ start, url, alt, width }, i) => <label key={start}>
        <input type="checkbox" checked={checked.has(start)} disabled={busy}
          onChange={e => {
            const next = new Set(checked)
            if (e.target.checked) next.add(start)
            else next.delete(start)
            setChecked(next)
            setMessage('')
          }} />
        {readImage && !/^https?:\/\//i.test(url) && <Thumbnail url={url} readImage={readImage} />}
        <span title={url}>{i + 1} · {alt || '图片'} · {url}</span><small>{width ? width + ' px' : '默认'}</small>
      </label>)}
    </div>
    <div className="fl-media-options">
      <label>批量操作<select disabled={busy} value={action} onChange={e => {
        setAction(e.target.value as typeof action)
        setFiles([])
        setMessage('')
      }}>
        <option value="width">统一宽度</option>
        <option value="reset">恢复默认宽度</option>
        {upload && <option value="replace">替换图片</option>}
        {upload && readImage && <option value="compress">压缩附件</option>}
      </select></label>
      {action === 'width' && <label>宽度<input type="number" min={48} max={4096} value={width}
        onChange={e => { setWidth(e.target.value); setMessage('') }} /> px</label>}
    </div>
    {action === 'replace' && <>
      <input type="file" disabled={busy} aria-label="选择替换图片" accept="image/*" multiple
        onChange={e => { setFiles(Array.from(e.target.files ?? [])); setMessage('') }} />
      <small>选择一张替换全部，或选择 {selected.length} 张按顺序替换。原附件会保留。</small>
    </>}
    {action === 'compress' && <small>压缩为 WebP，最长边 1600 px。仅替换变小的图片，跳过外链和 GIF。保留原附件。</small>}
    {message && <p role="status">{message}</p>}
    <footer><button type="button" onClick={cancel}>取消</button>
      <button type="button" disabled={!valid || busy} onClick={() => void save()}>应用到正文</button>
    </footer>
  </>
}
