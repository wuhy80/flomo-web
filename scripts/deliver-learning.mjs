/**
 * node scripts/deliver-learning.mjs --setup OWNER/PRIVATE_REPO
 * node scripts/deliver-learning.mjs [--status | --check YYYY-MM-DD]
 *
 * Use Git's normal SSH authorization. A bare, blob-filtered fetch supplies the
 * parent tree and channel metadata without checking out the user's notebook.
 * Nothing under the local plaintext directory is staged by path.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CHANNEL_FILE, CHANNEL_FORMAT, parseChannel, encryptEdition } from '../packages/core/src/learning-delivery.ts'
import { parseLesson, validLessonDay } from '../packages/core/src/learning.ts'

const inbox = fileURLToPath(new URL('../output/daily-learning/', import.meta.url))
const configPath = join(inbox, 'delivery.json')
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
const [action, arg] = process.argv.slice(2)

async function optional(path) {
  try { return await readFile(path, 'utf8') }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

async function illustrated(day) {
  if (!validLessonDay(day)) throw new Error('日期无效')
  const lesson = parseLesson(await readFile(join(inbox, day + '.json'), 'utf8'))
  if (lesson.date !== day) throw new Error('文件名与文章日期不符')
  const dir = join(inbox, 'figures', day)
  const manifest = await optional(join(dir, 'index.json'))
  if (!manifest) return lesson
  const figures = JSON.parse(manifest)
  if (!Array.isArray(figures) || figures.length < 1 || figures.length > 3) throw new Error('请提供一至三张配图')
  const illustrations = []
  for (const { file, after, caption, credit, url, license, licenseUrl } of figures) {
    if (typeof file !== 'string' || !/^[a-z0-9_-]+\.webp$/i.test(file)) throw new Error('图片名无效')
    const webp = await readFile(join(dir, file), 'base64')
    illustrations.push({ after, caption, credit, url, license, licenseUrl, webp })
  }
  return parseLesson(JSON.stringify({ ...lesson, illustrations }))
}

function run(args, input) {
  return execFileSync('git', args, {
    input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 90000, windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' },
  }).trim()
}

async function transport(repo) {
  if (!/^[a-z0-9-]+\/[a-z0-9._-]+$/i.test(repo) || repo.endsWith('/..')) throw new Error('仓库名无效')
  const remote = 'git@github.com:' + repo + '.git'
  // Private repos are hidden from anonymous API requests. Also require
  // authenticated SSH access, the exact configured repo, and a vault header.
  const check = await fetch('https://api.github.com/repos/' + repo, {
    redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'Cache-Control': 'no-cache' },
  })
  if (check.status !== 404) throw new Error('未能确认仓库为私有，已停止投递。HTTP ' + check.status)
  const head = run(['ls-remote', '--symref', remote, 'HEAD'])
  const branch = /^ref: (refs\/heads\/[^\s]+)\s+HEAD/m.exec(head)?.[1]
  if (!branch) throw new Error('未找到仓库默认分支')
  const dir = fileURLToPath(new URL('../out/delivery-' + repo.replace('/', '_') + '.git/', import.meta.url))
  await mkdir(dir, { recursive: true })
  run(['init', '--bare', '--quiet', dir])
  const git = (args, input) => run(['--git-dir', dir, ...args], input)
  git(['config', 'remote.origin.url', remote])
  git(['config', 'remote.origin.promisor', 'true'])
  git(['config', 'remote.origin.partialclonefilter', 'blob:none'])
  git(['fetch', '--quiet', '--depth=1', '--no-tags', '--filter=blob:none', 'origin', branch])
  const base = git(['rev-parse', 'FETCH_HEAD'])
  const exists = path => !!git(['ls-tree', base, '--', path])
  if (!exists('vault.json')) throw new Error('目标分支没有保险库，请核对仓库')
  const current = exists(CHANNEL_FILE) ? parseChannel(git(['show', base + ':' + CHANNEL_FILE])) : null

  function send(channel, docs) {
    git(['read-tree', base])
    for (const [path, data] of [[CHANNEL_FILE, JSON.stringify(channel)], ...docs]) {
      const blob = git(['hash-object', '-w', '--stdin'], data)
      git(['update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + path])
    }
    const tree = git(['write-tree', '--missing-ok'])
    const paths = git(['diff-tree', '-r', '--no-renames', '--name-only', base, tree]).split('\n')
    if (paths.length !== docs.length + 1 || paths.some(path =>
      path !== CHANNEL_FILE && !docs.some(([target]) => target === path))) throw new Error('投递目录校验失败')
    const commit = git(['-c', 'user.name=Daily Reading', '-c', 'user.email=reading@localhost',
      'commit-tree', tree, '-p', base, '-m', 'flomo: encrypted daily reading'])
    // Deliberately no force or automatic merge. A concurrent vault write wins.
    git(['push', '--quiet', 'origin', commit + ':' + branch])
    console.log('已推送至', repo, branch, commit.slice(0, 10))
  }
  return { current, exists, send }
}

async function deliver() {
  if (action === '--check') {
    const lesson = await illustrated(arg ?? today)
    console.log(lesson.date, '图文校验通过，配图', lesson.illustrations?.length ?? 0)
    return
  }
  if (action && !['--setup', '--status'].includes(action)) throw new Error('不支持的参数')
  await mkdir(inbox, { recursive: true })
  const saved = await optional(configPath)
  const settings = saved ? JSON.parse(saved) : null
  const repo = action === '--setup' ? arg : settings?.repo
  if (!repo || (settings && settings.repo !== repo)) throw new Error('请先核对并配置唯一的私有投递仓库')
  const { current, exists, send } = await transport(repo)
  if (action === '--setup' && !settings) {
    if (current) throw new Error('已有投递配置，请恢复原电脑的 delivery.json')
    const id = randomUUID()
    await writeFile(configPath, JSON.stringify({ repo, id, since: today }), { flag: 'wx', mode: 0o600 })
    send({ format: CHANNEL_FORMAT, id, pending: [] }, [])
    console.log('配对请求已发送，请打开 flomo 网页并解锁。')
    return
  }
  if (!current && action === '--setup' && settings && !settings.publicKey) {
    send({ format: CHANNEL_FORMAT, id: settings.id, pending: [] }, [])
    return
  }
  if (!current || current.id !== settings.id || !validLessonDay(settings.since)) throw new Error('投递配置不匹配，请核对仓库')
  if (settings.publicKey && current.receiver?.publicKey !== settings.publicKey) throw new Error('收件公钥已变更，停止发送')
  const names = (await readdir(inbox)).filter(name => /^\d{4}-\d\d-\d\d\.json$/.test(name))
  const days = names.map(name => name.slice(0, 10)).filter(day =>
    validLessonDay(day) && day >= settings.since && day <= today && !exists('learning/issues/' + day + '.json')).sort()
  console.log(JSON.stringify({ repo, paired: !!current.receiver, pending: current.pending, unsent: days }))
  if (action === '--status') return
  if (!current.receiver) throw new Error('等待首次解锁，文章仍在本机，配对后重试。')
  if (!settings.publicKey) {
    settings.publicKey = current.receiver.publicKey
    await writeFile(configPath, JSON.stringify(settings), { mode: 0o600 })
  }
  const docs = []
  for (const day of days) {
    const lesson = await illustrated(day)
    const ciphertext = await encryptEdition(current, lesson)
    docs.push(['learning/issues/' + day + '.json', ciphertext])
    current.pending.push(day)
    console.log(day, '已加密，配图', lesson.illustrations?.length ?? 0)
  }
  if (docs.length) send(current, docs)
  else console.log('没有待投递文章')
}

try { await deliver() } catch (e) {
  console.error('投递未完成。', e.message)
  process.exitCode = 1
}
