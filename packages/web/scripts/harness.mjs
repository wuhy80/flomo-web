/**
 * A real browser, driving the real app against a real encrypted vault.
 *
 * Shared by `screenshot.mjs` (which looks at the result) and `interact.mjs`
 * (which operates it). Nothing here ships: the mock lives entirely in the
 * injected page script, so what the browser runs is the application, not a demo
 * build of it.
 *
 * @module @flomo/web/scripts/harness
 */

import { spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { FlomoVault, parseTags } from '../../core/src/index.ts'
import { MemoryStore } from '../../core/src/testing.ts'

const here = dirname(fileURLToPath(import.meta.url))

/** Chrome and Edge, in the order worth trying. */
export const BROWSERS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'google-chrome',
  'chromium',
]

// Windows may reserve 9333 for a virtual adapter. Allow isolated test runs
// to choose their own Chrome profile and local debugger port.
const DEBUG_PORT = Number(process.env.FLOMO_TEST_PORT ?? 9333)
if (!Number.isInteger(DEBUG_PORT) || DEBUG_PORT < 1024 || DEBUG_PORT > 65535) throw Error('Invalid FLOMO_TEST_PORT')

/**
 * Build an encrypted vault fixture with believable content.
 *
 * Memos are merged rather than added, because `add` stamps `createdAt` from the
 * clock and a screenshot of ten notes all written in the same second would show
 * nothing about day grouping.
 * @param historyDays - extra daily notes for exercising pagination.
 * @param extraMemos - dated examples for exercising specific calendar cases.
 * @returns the vault header and every shard, base64-encoded as GitHub would send them.
 */
export async function fixture(historyDays = 0, extraMemos = []) {
  const store = new MemoryStore()
  const { vault } = await FlomoVault.create(store, 'demo')

  const day = (offset, hour, minute) => {
    const date = new Date()
    date.setDate(date.getDate() - offset)
    date.setHours(hour, minute, 0, 0)
    return date.toISOString()
  }

  const samples = [
    [0, 9, 12, '把「客户端加密」这件事想清楚了：站点壳可以完全公开，因为里面没有任何数据。仓库里是密文，连 GitHub 自己都读不了。 #架构'],
    [0, 11, 40, '读完《深度工作》第三章。核心观点是：**专注不是意志力问题，是环境设计问题**。\n\n想到 [[心流]] 里说的注意力结构，其实是同一件事的两种说法。 #读书'],
    [0, 14, 5, '记一个今天踩的坑：\n\n```js\n// esbuild 会把 "\\n" 打印成跨行的模板字符串\ncontent.split("\\n")  // 逐行加缩进就变成了 "\\n\\t\\t"\n```\n\n**任何逐行改写打包产物的东西都必须知道哪些行在字符串里。** #工程'],
    [0, 16, 30, '> 我们高估了一年能做的事，低估了十年能做的事。\n\n这句话每次看到都还是有感觉。 #摘录'],
    [1, 8, 20, '重新想了下反向链接的解析规则：关键是**判定"散文"之前先抹掉链接标记**，否则两条都写了同一个链接的笔记会互相成为反向链接。 #架构'],
    [1, 15, 50, '晚饭后散步 40 分钟。 #生活'],
    [2, 10, 10, '心流出现的三个条件：明确的目标、即时的反馈、挑战与技能的匹配。 #读书'],
    [3, 21, 5, '今天把每月分片的理由写进文档了：单文件写爆 1MB 后 Contents API 会变慢，分片后每次只改一个月。 #工程'],
    [5, 13, 25, '一个反直觉的取舍：**导入只增不改**。拿备份覆盖到在用的库上时，永远不会悄悄回滚较新的编辑。代价是导入无法更新已有记录 —— 这是刻意选的安全那一侧。 #架构'],
    [9, 19, 45, '开始用 [[深度工作]] 里那个「关机仪式」：下班前写下明天的第一件事。 #读书'],
  ]

  for (let i = 0; i < historyDays; i++) {
    samples.push([i + 10, 18, 0, `散步随笔 第${i + 1}篇 #散步`])
  }
  vault.merge(
    samples.map(([offset, hour, minute, content], index) => ({
      id: `demo-${index}`,
      content: String(content),
      createdAt: day(Number(offset), Number(hour), Number(minute)),
      updatedAt: day(Number(offset), Number(hour), Number(minute)),
      tags: parseTags(String(content)),
    })),
  )
  vault.merge(extraMemos)
  await vault.flush()

  const encode = (text) => Buffer.from(text, 'utf8').toString('base64')
  const header = store.raw('vault.json')
  if (header === undefined) throw new Error('fixture: no vault header was written')

  const shards = store
    .paths()
    .filter((path) => path.startsWith('data/'))
    .map((path) => ({
      path,
      name: path.slice('data/'.length),
      content: encode(store.raw(path) ?? ''),
      sha: `sha-${path}`,
    }))

  return {
    owner: 'demo',
    repo: 'flomo-demo',
    vault: { content: encode(header), sha: 'sha-vault' },
    shards,
  }
}

/**
 * The script injected into the page before the app loads.
 *
 * It replaces `fetch` with a Contents API over the fixture and seeds the stored
 * connection, so the application's own session, crypto and rendering all run
 * unmodified.
 *
 * Every write is recorded on `window.__flomoWrites` rather than discarded. That is
 * what lets a test ask what the app tried to persist — and, more to the point,
 * check that what it tried to persist contains no plaintext.
 * @param data - the fixture.
 * @returns the source to evaluate.
 */
/** The canned AI completion the bootstrap answers chat/completions calls with.
 * Kept in normal code so JSON.stringify escapes its newlines into the template
 * safely — a real newline inside the injected source would be a syntax error. */
const AI_REPLY = {
  choices: [{ message: { content: '## 洞察结果\n\n- 你在 **工程** 上投入最多\n- 建议每天回顾一次' } }],
}

function bootstrap(data) {
  return `(() => {
  try {
  const VAULT = ${JSON.stringify(data.vault)};
  const SHARDS = ${JSON.stringify(data.shards)};
  const OWNER = ${JSON.stringify(data.owner)};
  const REPO = ${JSON.stringify(data.repo)};
  const prefix = '/repos/' + OWNER + '/' + REPO + '/contents/';

  localStorage.setItem('flomo-sim:config:v1', JSON.stringify({
    owner: OWNER, repo: REPO, token: 'demo-token', remember: true,
  }));

  // Recorded writes persist in localStorage, so a reload sees what the app just
  // saved — the way real GitHub would.
  window.__flomoWrites = JSON.parse(localStorage.getItem('__flomoFixtureWrites') ?? '[]');

  const reply = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  window.__flomoReads = [];
  window.fetch = async (input, init) => {
    const url = String((input && input.url) || input);
    const path = url.slice(url.indexOf(prefix) + prefix.length).split('?')[0];
    const method = (init && init.method) || 'GET';
    if (new URL(url, location.href).pathname === '/repos/' + OWNER + '/' + REPO) {
      return reply({ full_name: OWNER + '/' + REPO, owner: { login: OWNER }, private: true });
    }

    // AI 洞察 calls an OpenAI-compatible endpoint straight from the page; tests
    // assert against the recorded request instead of a live provider.
    if (url.includes('/chat/completions')) {
      let aiBody = {};
      try {
        aiBody = JSON.parse(String(init && init.body));
      } catch (error) {
        /* body was not JSON */
      }
      window.__aiCalls = (window.__aiCalls ?? []).concat([{ url, body: aiBody }]);
      return reply(${JSON.stringify(AI_REPLY)});
    }

    if (method === 'PUT') {
      if (window.__failFixtureWrites) return reply({ message: 'Simulated write failure' }, 503);
      const sha = 'sha-written-' + window.__flomoWrites.length;
      window.__flomoWrites.push({ path, sha, body: init && init.body ? String(init.body) : '' });
      localStorage.setItem('__flomoFixtureWrites', JSON.stringify(window.__flomoWrites));
      return reply({ content: { sha } });
    }

    window.__flomoReads.push(path);
    // Media round-trips: a GET under media/ answers the bytes the test PUT.
    if (path.startsWith('media/')) {
      const written = window.__flomoWrites.findLast((w) => w.path === path);
      if (written === undefined) return new Response('not found', { status: 404 });
      return reply({ content: String(JSON.parse(written.body).content), sha: written.sha });
    }

    if (path === 'vault.json') return reply(VAULT);
    if (path === 'data') {
      const files = new Map(SHARDS.map(s => [s.path, s.sha]));
      for (const w of window.__flomoWrites) if (w.path.startsWith('data/')) files.set(w.path, w.sha);
      return reply([...files].map(([path, sha]) => ({
        type: 'file', name: path.slice(5), path, sha,
      })));
    }
    // A shard that was PUT earlier replays the recorded content, so reloads see
    // what the app just saved — the way real GitHub would.
    const written = (window.__flomoWrites ?? []).filter((w) => w.path === path).at(-1);
    if (written !== undefined) {
      return reply({ content: String(JSON.parse(written.body).content), sha: written.sha });
    }
    const shard = SHARDS.find((s) => s.path === path);
    if (shard) return reply({ content: shard.content, sha: shard.sha });
    return reply({ message: 'Not Found' }, 404);
  };
  } catch (error) {
    // Runs before every document script, including on origins where storage is
    // unavailable; failing loudly here would break the page it is meant to help.
    console.error('[harness] bootstrap failed', error);
  }
})()`
}

/** Poll `http://127.0.0.1:<port>/json/version` until Chrome answers. */
async function waitForDebugger() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)
      if (response.ok) return
    } catch {
      /* not up yet */
    }
    await new Promise((ready) => setTimeout(ready, 100))
  }
  throw new Error('chrome never opened its debug port')
}

/**
 * Open a minimal DevTools Protocol session.
 * @returns `send` plus `close`.
 */
async function connect() {
  const list = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()
  const page = list.find((target) => target.type === 'page')
  if (page === undefined) throw new Error('no page target')

  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((ready, fail) => {
    socket.onopen = ready
    socket.onerror = fail
  })

  let next = 0
  const pending = new Map()
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data))
    const entry = pending.get(message.id)
    if (entry === undefined) return
    pending.delete(message.id)
    if (message.error) entry.reject(new Error(JSON.stringify(message.error)))
    else entry.resolve(message.result)
  }

  return {
    close: () => socket.close(),
    send: (method, params) =>
      new Promise((resolvePromise, rejectPromise) => {
        next += 1
        pending.set(next, { resolve: resolvePromise, reject: rejectPromise })
        socket.send(JSON.stringify({ id: next, method, params }))
      }),
  }
}

/** Resolve the browser to launch. */
function findBrowser() {
  // A bare name (no path separator) is left to PATH; a path must actually exist.
  const browser = BROWSERS.find((candidate) => !candidate.includes('\\') || existsSync(candidate))
  if (browser === undefined) {
    throw new Error('no Chrome or Edge found; install one or add its path to BROWSERS')
  }
  return browser
}

/**
 * Launch the app in a headless browser, unlocked and ready to drive.
 * @param url - the running app.
 * @param options - viewport size and an optional prebuilt fixture.
 * @returns the session.
 */
export async function openApp(url, options = {}) {
  const width = options.width ?? 1280
  const height = options.height ?? 1000
  const data = options.data ?? (await fixture())

  // The setup screenshot needs a browser with no history: a reused profile
  // would still hold the injected config from an earlier run.
  const profile = join(
    here,
    '..',
    'node_modules',
    (options.setup === true ? '.chrome-screenshot-setup' : '.chrome-screenshot') + (DEBUG_PORT === 9333 ? '' : '-' + DEBUG_PORT),
  )
  if (options.setup === true) rmSync(profile, { recursive: true, force: true })
  await mkdir(profile, { recursive: true })

  const child = spawn(
    findBrowser(),
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${profile}`,
      `--window-size=${width},${height}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  await waitForDebugger()
  const cdp = await connect()

  /**
   * Evaluate an expression in the page and return its value.
   * @param expression - the source to run.
   * @returns the value.
   */
  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    return result.result?.value
  }

  /**
   * Wait for an expression to become truthy.
   *
   * On timeout it prints what the page was actually showing: a bare "timed out"
   * says nothing about whether the app errored, stayed locked, or never mounted.
   * @param expression - the condition.
   * @param label - what is being waited for.
   */
  const waitFor = async (expression, label) => {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (await evaluate(expression)) return
      await new Promise((ready) => setTimeout(ready, 150))
    }
    const text = await evaluate('document.body.innerText.slice(0, 600)')
    throw new Error(`timed out waiting for ${label}\n--- page said ---\n${text}`)
  }

  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')

  // Emulated rather than merely requested, so a narrow size also exercises the
  // stylesheet's media queries instead of only shrinking the window.
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 720,
  })

  // Injected before any document script, on every navigation. Setting the stub
  // from a normal evaluate and then reloading would wipe it — which is exactly
  // what happened the first time this was written, and the app quietly went to
  // the real api.github.com and came back with "Bad credentials".
  // `setup: true` skips the injected config entirely, so the page shows the
  // first-run 连接数据仓库 form — what a brand-new visitor sees.
  if (options.setup !== true) {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: bootstrap(data) })
    // A new session starts from the pristine fixture: writes recorded by an
    // earlier session on this profile were sealed by that session's key, and
    // replaying them would make 'demo' unlock forever impossible.
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        try {
          // Once per browser session: reloads must keep what the session saved.
          if (sessionStorage.getItem('__flomoSessionBoot') === null) {
            localStorage.removeItem('__flomoFixtureWrites')
            localStorage.removeItem('flomo-sim:trust:v1')
            indexedDB.deleteDatabase('flomo-sim-ciphertext')
            indexedDB.deleteDatabase('flomo-sim-local')
            localStorage.removeItem('flomo-sim:feed-page-size:v1')
            // A new fixture has a new vault key. Don't simulate a concurrent
            // writer with unreadable drafts from a previous browser run.
            const draftPrefix = 'flomo-sim:draft:v1:' + encodeURIComponent(${JSON.stringify(data.owner + '/' + data.repo + '@')})
            for (const key of Object.keys(localStorage)) {
              if (key.startsWith(draftPrefix) || key.startsWith('flomo-sim:pending:v1:')) localStorage.removeItem(key)
            }
            sessionStorage.setItem('__flomoSessionBoot', '1')
          }
          window.__flomoWrites = JSON.parse(localStorage.getItem('__flomoFixtureWrites') ?? '[]')
        } catch (e) {}
      })()`,
    })
  }

  if (options.init) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: options.init })
  await cdp.send('Page.navigate', { url })
  await waitFor('document.querySelector(".fl-root") !== null', 'the app to mount')

  const session = {
    cdp,
    evaluate,
    waitFor,

    /**
     * Type into a field the way a person does.
     *
     * A synthetic `input` event built from a native setter is the usual trick, but
     * React's synthetic event system does not always see it — and a harness that
     * silently fails to type is worse than one that does not try.
     * @param selector - the field.
     * @param text - what to type.
     */
    async typeInto(selector, text) {
      await waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`, selector)
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`)
      await cdp.send('Input.insertText', { text })
    },

    /**
     * Click by label, including icon-only buttons and navigation with decorative icons.
     *
     * An exact match wins. Failing that, a button whose text *starts with* the
     * label is accepted — the sidebar's nav rows carry a count badge inside them,
     * so "全部" reads as "全部10" and an exact match finds nothing.
     * @param label - the button's text.
     */
    async clickLabel(label) {
      const clicked = await evaluate(`(() => {
        const wanted = ${JSON.stringify(label)};
        const buttons = [...document.querySelectorAll('button')];
        const text = (node) => {
          const label = node.getAttribute('aria-label');
          if (label) return label;
          const copy = node.cloneNode(true);
          copy.querySelectorAll('[aria-hidden="true"]').forEach((icon) => icon.remove());
          return copy.textContent.trim() || node.title;
        };
        const button = buttons.find((node) => text(node) === wanted)
          ?? buttons.find((node) => text(node).startsWith(wanted));
        if (button === undefined) return false;
        button.click();
        return true;
      })()`)
      if (clicked !== true) throw new Error(`no button labelled ${JSON.stringify(label)}`)
      await new Promise((ready) => setTimeout(ready, 300))
    },

    /**
     * Replace a field's contents.
     *
     * `insertText` inserts at the cursor, so the field is selected first — otherwise
     * this would append to what is already there and the test would be editing
     * something nobody typed.
     * @param selector - the field.
     * @param text - the replacement.
     */
    async replaceText(selector, text) {
      await waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`, selector)
      await evaluate(`(() => {
        const field = document.querySelector(${JSON.stringify(selector)});
        field.focus();
        field.select();
      })()`)
      await cdp.send('Input.insertText', { text })
    },

    /**
     * Click a button inside the memo whose text contains a phrase.
     *
     * The memo actions are per-memo, so clicking "编辑" globally would always reach
     * the newest note — which is never the one a test means to change.
     * @param contains - a phrase from the memo's body.
     * @param label - the button's text.
     */
    async clickInMemo(contains, label) {
      const clicked = await evaluate(`(async () => {
        const wanted = ${JSON.stringify(contains)};
        const memo = [...document.querySelectorAll('.fl-memo')]
          .find((node) => node.textContent.includes(wanted));
        if (memo === undefined) return false;
        // The actions live behind the memo's ... button; open it first.
        memo.querySelector('.fl-more')?.click();
        await new Promise((ready) => setTimeout(ready, 150));
        const button = [...memo.querySelectorAll('button')]
          .find((candidate) => candidate.textContent.trim() === ${JSON.stringify(label)});
        if (button === undefined) return false;
        button.click();
        return true;
      })()`)
      if (clicked !== true) {
        throw new Error(`no ${JSON.stringify(label)} button in the memo containing ${contains}`)
      }
      await new Promise((ready) => setTimeout(ready, 300))
    },

    /**
     * Empty a field.
     *
     * Not `insertText('')`, which inserts nothing and leaves the value alone. The
     * selection is deleted with a real Backspace instead, so React sees an ordinary
     * input event.
     * @param selector - the field.
     */
    async clearText(selector) {
      await waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`, selector)
      await evaluate(`(() => {
        const field = document.querySelector(${JSON.stringify(selector)});
        field.focus();
        field.select();
      })()`)
      const key = {
        key: 'Backspace',
        code: 'Backspace',
        windowsVirtualKeyCode: 8,
        nativeVirtualKeyCode: 8,
      }
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
      await new Promise((ready) => setTimeout(ready, 200))
    },

    /**
     * The bodies of the memos on screen, in the order they appear.
     *
     * Read from the body element rather than from the memo's `innerText`. The action
     * buttons are first in the DOM and only *look* last, and on a narrow viewport
     * they are visible rather than `display: none` — so taking the first line of
     * `innerText` returns "详情" there and the body on desktop.
     */
    memos: () =>
      evaluate(
        '[...document.querySelectorAll(".fl-memo")].map((node) => node.querySelector(".fl-memo-body")?.innerText ?? "")',
      ),

    /**
     * Unlock the vault through the real form.
     *
     * Device trust may have opened the vault before this ran — the gate then
     * never shows, and waiting for it would time out on a perfectly healthy
     * page.
     * @param password - the fixture password.
     */
    async unlock(password = 'demo') {
      // Wait for whichever appears first: the trust unlock may beat the gate.
      await waitFor(
        'document.querySelector(".fl-gate input[type=password], .fl-composer, .fl-card-lg") !== null',
        'the gate or an already-open feed',
      )
      if (await evaluate('document.querySelector(".fl-composer, .fl-card-lg") !== null')) return
      await waitFor('document.querySelector(".fl-gate input[type=password]") !== null', 'the gate')
      await session.typeInto('.fl-gate input[type=password]', password)
      await evaluate('document.querySelector(".fl-gate form").requestSubmit()')
      await waitFor(
        'document.querySelector(".fl-composer, .fl-card-lg") !== null',
        'the feed to unlock',
      )
    },

    /**
     * Capture the page to a file.
     * @param path - where to write the PNG.
     */
    async screenshot(path) {
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(path, Buffer.from(shot.data, 'base64'))
    },

    /** Everything the app tried to persist, in order. */
    writes: () => evaluate('window.__flomoWrites ?? []'),

    /** Tear down the browser. */
    close() {
      cdp.close()
      child.kill()
    },
  }

  return session
}
