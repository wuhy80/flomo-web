import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cosConfig, createCosMediaStore } from '../src/cos.ts'

const config = {
  bucket: 'flomo-1234567890', region: 'ap-guangzhou', prefix: 'flomo/',
  secretId: 'TESTID', secretKey: 'test-key',
}

describe('COS private object storage', () => {
  it('matches cos-js-sdk-v5 1.10.1 for an Origin-bound browser GET and PUT', async () => {
    const location = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin: 'https://wuhy80.github.io' } })
    try {
      const seen: string[] = []
      const store = createCosMediaStore(config, async (url, init) => {
        const method = init?.method ?? ''
        seen.push(method)
        assert.equal(url, 'https://flomo-1234567890.cos.ap-guangzhou.myqcloud.com/flomo/2027-01-01/pic.jpg')
        assert.equal(init?.redirect, 'error')
        assert.equal(init?.credentials, 'omit')
        assert.equal(init?.mode, 'cors')
        assert.equal(init?.referrerPolicy, 'origin')
        const signature = method === 'GET' ? '06a7f80a250cdc76cfd5bd458b46909f97c6d482' : 'bb1e9b1328d4bee22cbae280d300248bcfee71e6'
        assert.equal(new Headers(init?.headers).get('Authorization'),
          'q-sign-algorithm=sha1&q-ak=TESTID&q-sign-time=1699999970;1700000270&q-key-time=1699999970;1700000270' +
          '&q-header-list=host;origin&q-url-param-list=&q-signature=' + signature)
        return new Response(new Uint8Array([1]))
      }, () => 1_700_000_000_000)
      const ref = await store.put('2027-01-01', 'pic.jpg', new Uint8Array([1]))
      assert.equal(ref, 'r2/2027-01-01/pic.jpg')
      assert.deepEqual(await store.get(ref), new Uint8Array([1]))
      assert.deepEqual(seen, ['PUT', 'GET'])
    } finally {
      if (location) Object.defineProperty(globalThis, 'location', location)
      else Reflect.deleteProperty(globalThis, 'location')
    }
  })

  it('limits configuration and paths before any network request', async () => {
    assert.equal(cosConfig({ ...config, prefix: ' work/notes ' }).prefix, 'work/notes/')
    for (const invalid of [{ bucket: 'no-appid' }, { region: 'ap-guangzhou.example.com' }, { prefix: '../x' },
      { bucket: 'a@b-1234567' }, { prefix: '/flomo' }, { secretId: 'key&x' }, { secretKey: '' }]) {
      assert.throws(() => cosConfig({ ...config, ...invalid }))
    }
    let calls = 0
    const store = createCosMediaStore(config, async () => { calls++; return new Response() })
    for (const ref of ['2027-01-01/pic.jpg', 'r2/1/.', 'r2/1/..', 'r2/1/%2e%2e', 'r2/1/a?b', 'r2/../a']) {
      await assert.rejects(store.get(ref), /路径无效/)
    }
    assert.equal(calls, 0)
  })

  it('only accepts an exact read-back and an explicit anonymous denial', async () => {
    let status = 403
    let corrupt = false
    let sample = new Uint8Array()
    const calls: string[] = []
    const store = createCosMediaStore(config, async (url, init) => {
      const authorized = new Headers(init?.headers).has('Authorization')
      calls.push([String(url).split('/').pop(), init?.method, authorized].join('/'))
      if (!authorized) {
        if (!status) throw new TypeError('fetch failed')
        return new Response(null, { status })
      }
      if (init?.method === 'PUT') sample = new Uint8Array(init.body as Uint8Array)
      return new Response(corrupt ? new Uint8Array() : sample)
    })
    await store.check()
    assert.equal(sample.length, 32)
    assert.deepEqual(calls, ['.flomo-connection-check/PUT/true', '.flomo-connection-check/GET/true', '.flomo-connection-check/GET/false'])
    status = 200
    await assert.rejects(store.check(), /公开读取/)
    status = 404
    await assert.rejects(store.check(), /未确认/)
    status = 0
    await assert.rejects(store.check(), /无法确认/)
    corrupt = true
    await assert.rejects(store.check(), /不一致/)
    const forbidden = createCosMediaStore(config, async () => new Response(null, { status: 403 }))
    await assert.rejects(forbidden.check(), /写入失败.*403/)
  })
})
