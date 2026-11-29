import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { Context } from 'cordis'
import Fs from '@cordisjs/fs'
import NodeFs from '@cordisjs/fs-node'
import Loader from '@cordisjs/loader'
import { WebSocket } from 'ws'
import { decode, encode } from '@cordisjs/codec'
import { pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { startMarketMock, MockServer } from './helpers/registry.ts'
import { Fixture, getFreePort, resetTmp, setupFixture } from './helpers/fixture.ts'

function waitFor(cond: () => any, timeout = 8000, interval = 100): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const t0 = Date.now()
    const iv = setInterval(() => {
      try {
        if (cond()) {
          clearInterval(iv)
          resolve()
          return
        }
      } catch {}
      if (Date.now() - t0 > timeout) {
        clearInterval(iv)
        reject(new Error('waitFor timed out'))
      }
    }, interval)
  })
}

async function bootCordis(cwd: string): Promise<Context> {
  const ctx = new Context()
  await ctx.use(Fs, { baseUrl: pathToFileURL(cwd + '/').href })
  await ctx.use(NodeFs)
  await (ctx as any).use(Loader)
  await (ctx as any).loader.create({
    name: '@cordisjs/include',
    config: { path: './cordis.yml' },
  })
  await waitFor(() => (ctx as any).webui && (ctx as any).market && (ctx as any).installer, 60_000)
  return ctx
}

async function openClient(serverPort: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${serverPort}/api`)
  const messages: any[] = []
  ws.on('message', (data) => {
    try { messages.push(decode(data as Uint8Array)) } catch {}
  })
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve())
    ws.once('error', reject)
  })
  return { ws, messages }
}

let _sn = 0

// Resolve a market-style entry id from entry:init messages by matching a
// predicate against the state of the entry. RPC needs the random Entry.id,
// not a name.
function findEntryId(messages: any[], predicate: (state: any) => boolean): string | undefined {
  for (const m of messages) {
    if (m.type !== 'entry:init') continue
    for (const id in m.body?.entries ?? {}) {
      if (predicate(m.body.entries[id]?.state)) return id
    }
  }
}

async function rpcCall(ws: WebSocket, messages: any[], entryId: string, method: string, args: any[]): Promise<any> {
  const sn = ++_sn
  ws.send(encode({ type: 'rpc:request', body: { sn, id: entryId, chain: [method, args] } }))
  return new Promise((resolve, reject) => {
    const t0 = Date.now()
    const iv = setInterval(() => {
      const r = messages.find((m) => m.type === 'rpc:response' && m.body?.sn === sn)
      if (r) {
        clearInterval(iv)
        if (r.body.ok) resolve(r.body.value)
        else reject(new Error(r.body.message))
        return
      }
      if (Date.now() - t0 > 60_000) {
        clearInterval(iv)
        reject(new Error(`rpc ${method} timed out`))
      }
    }, 50)
  })
}

describe('@cordisjs/market E2E', () => {
  let mock: MockServer

  beforeAll(async () => {
    resetTmp()
    mock = await startMarketMock()
  })

  afterAll(async () => {
    await mock?.close().catch(() => {})
  })

  describe('installing a new dependency', () => {
    let ctx: Context
    let fixture: Fixture
    let serverPort: number

    beforeAll(async () => {
      serverPort = await getFreePort()
      fixture = await setupFixture({
        marketEndpoint: `http://127.0.0.1:${mock.port}/index.json`,
        serverPort,
      })
      ctx = await bootCordis(fixture.cwd)
    }, 180_000)

    afterAll(async () => {
      try { await ctx?.fiber.dispose() } catch {}
    })

    it('reflects the freshly installed dependency in WS broadcast', async () => {
      const { ws, messages } = await openClient(serverPort)
      await waitFor(() => messages.some((m) => m.type === 'entry:init'), 10_000)

      const marketEntryId = findEntryId(messages, (state) => !!state?.market || !!state?.installed)
      expect(marketEntryId, 'market entry not found in entry:init').to.be.a('string')

      await rpcCall(ws, messages, marketEntryId!, 'install', [
        { '@cordisjs/server-echo': '^1.0.0' },
      ])

      await waitFor(
        () => messages.some((m) => JSON.stringify(m).includes('@cordisjs/server-echo')),
        120_000,
      )

      expect(existsSync(join(fixture.cwd, 'node_modules/@cordisjs/server-echo'))).to.be.true
      ws.close()
    }, 180_000)

    it('loader-webui packages list gains the newly installed entry', async () => {
      const { ws, messages } = await openClient(serverPort)
      await waitFor(() => messages.some((m) => m.type === 'entry:init'), 10_000)

      const loaderEntryId = findEntryId(messages, (state) => !!state?.packages)
      expect(loaderEntryId, 'loader-webui entry not found in entry:init').to.be.a('string')

      const marketEntryId = findEntryId(messages, (state) => !!state?.market || !!state?.installed)
      expect(marketEntryId, 'market entry not found in entry:init').to.be.a('string')

      const baseline = messages.length

      await rpcCall(ws, messages, marketEntryId!, 'install', [
        { '@cordisjs/server-echo': '^1.0.0' },
      ])

      await waitFor(() => messages.slice(baseline).some((m) =>
        m.type === 'entry:delta'
        && m.body?.id === loaderEntryId
        && JSON.stringify(m.body ?? {}).includes('@cordisjs/server-echo'),
      ), 60_000)

      ws.close()
    }, 180_000)
  })
})
