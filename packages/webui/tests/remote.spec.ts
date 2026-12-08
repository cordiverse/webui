// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Context, Fiber, Service } from 'cordis'
import { defineComponent } from 'vue'
import type { Entry } from '../src/index.ts'
import type { EntryRpc } from '@cordisjs/client'
import { createHarness, Harness } from './harness/index.ts'

async function until(predicate: () => boolean) {
  for (let i = 0; i < 50; i++) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  throw new Error('condition not met')
}

class Counter extends Service {
  value = 0

  constructor(ctx: Context) {
    super(ctx, 'counter')
  }

  async add(delta: number) {
    return this.value += delta
  }

  async fail() {
    throw Object.assign(new Error('denied'), { code: 'PermissionDenied' })
  }

  Scale = class {
    constructor(public factor: number) {}

    apply(value: number) {
      return value * this.factor
    }
  }

  async* count(limit: number) {
    for (let i = 0; i < limit; i++) yield i
  }

  async scale(factor: number) {
    return {
      factor,
      apply(value: number) {
        return value * this.factor
      },
    }
  }
}

declare module 'cordis' {
  interface Context {
    counter: Counter
    dep: {}
  }
}

describe('remote', () => {
  let harness: Harness

  beforeEach(async () => {
    harness = await createHarness()
  })

  afterEach(async () => {
    await harness.cleanup()
  })

  // `expect().rejects` calls a function, which a remote expression is, so an
  // expression is passed to it as the promise that `then()` returns.

  async function sync(entry: Entry) {
    await until(() => !!harness.ctx.client.loader.entries[entry.id])
  }

  async function setup<E extends object>(expose?: E, inject: string[] = []) {
    const entry = harness.ctx.webui.addEntry({ baseUrl: '', manifest: '', expose } as any)
    await sync(entry)
    let rpc!: EntryRpc<any, E>
    let runs = 0
    const fiber = harness.loadEntry(entry.id, {
      inject,
      apply: (ctx: Context, config: EntryRpc) => {
        rpc = config
        runs++
      },
    } as any)
    await fiber
    return { entry, fiber, rpc: () => rpc, runs: () => runs }
  }

  async function setupCounter() {
    await harness.ctx.use(Counter)
    const { rpc } = await setup({ counter: harness.ctx.counter })
    // a remote expression is a thenable, so it is not the result of an async function
    return { counter: rpc().remote.counter }
  }

  it('calls a function that the entry exposes, with the exposed object as `this`', async () => {
    const expose = {
      double: async (n: number) => n * 2,
      self() { return this === expose },
    }
    const { rpc } = await setup(expose)
    expect(await rpc().remote.double(21)).toBe(42)
    expect(await rpc().remote.self()).toBe(true)
  })

  it('evaluates a chain of reads, calls and constructions on the server', async () => {
    const { counter } = await setupCounter()
    expect(await counter.scale(3).apply(2)).toBe(6)
    expect(await counter.scale(3).factor).toBe(3)
    expect(await new counter.Scale(3).apply(2)).toBe(6)
    await counter.add(4)
    expect(await counter.value).toBe(4)
  })

  it('resolves an async iterable to the array of its items', async () => {
    const { counter } = await setupCounter()
    expect(await counter.count(3)).toEqual([0, 1, 2])
  })

  it('sends an expression once it is first awaited, and only once', async () => {
    const { counter } = await setupCounter()
    const request = vi.spyOn(harness.ctx.client.rpc, 'request')
    const result = counter.add(1)
    expect(request).not.toHaveBeenCalled()
    expect(await result).toBe(1)
    expect(await result).toBe(1)
    expect(await result.then((value: number) => value + 1)).toBe(2)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('routes concurrent calls by their serial numbers', async () => {
    const { rpc } = await setup({
      async slow(n: number, ms: number) {
        await new Promise(resolve => setTimeout(resolve, ms))
        return n
      },
    })
    const { remote } = rpc()
    expect(await Promise.all([remote.slow(1, 30), remote.slow(2, 10), remote.slow(3, 20)])).toEqual([1, 2, 3])
  })

  it('rejects a function or an expression as an argument without sending it', async () => {
    const { counter } = await setupCounter()
    await expect(counter.add(counter.value).then()).rejects.toThrow(/await it first/)
    await expect(counter.add({ delta: counter.value } as any).then()).rejects.toThrow(/await it first/)
    await expect(counter.add((() => 1) as any).then()).rejects.toThrow(/cannot send a function/)
    expect(await counter.add(await counter.value)).toBe(0)
  })

  it('transmits values beyond JSON in arguments and results', async () => {
    const { rpc } = await setup({ echo: (value: unknown) => value })
    const value = {
      big: 2n ** 70n,
      date: new Date(0),
      map: new Map([['a', new Set([1])]]),
      bytes: new Uint8Array([1, 2, 3]),
    }
    const result = await rpc().remote.echo(value)
    expect(result).toEqual(value)
    expect(result.bytes.constructor).toBe(Uint8Array)
  })

  it('rejects a result that cannot be encoded', async () => {
    const { rpc } = await setup({ method: () => ({ apply() {} }) })
    await expect(rpc().remote.method().then()).rejects.toThrow(/cannot serialize the result: cannot send a function/)
  })

  it('drops a frame that cannot be decoded', async () => {
    const { rpc } = await setup({ echo: (value: unknown) => value })
    harness.ctx.client.socket.value!.send(new TextEncoder().encode('not msgpack'))
    expect(await rpc().remote.echo(1)).toBe(1)
  })

  it('rejects with the message and the code of the error', async () => {
    const { counter } = await setupCounter()
    await expect(counter.fail().then()).rejects.toMatchObject({ message: 'denied', code: 'PermissionDenied' })
  })

  it('rejects a missing entry or member', async () => {
    await harness.ctx.use(Counter)
    const { entry } = await setup(Object.assign(Object.create({ inherited() {} }), { counter: harness.ctx.counter }))
    const { rpc } = harness.ctx.client
    await expect(rpc.request('absent', ['counter'])).rejects.toMatchObject({ code: 'entry-unavailable' })
    await expect(rpc.request(entry.id, ['inherited', []])).rejects.toMatchObject({ code: 'member-unavailable' })
    await expect(rpc.request(entry.id, ['counter', 'absent', []])).rejects.toMatchObject({ code: 'method-unavailable' })
    await expect(rpc.request(entry.id, ['counter', 'constructor'])).rejects.toMatchObject({ code: 'member-unavailable' })
    await expect(rpc.request(entry.id, ['counter', 'absent', 'value'])).rejects.toMatchObject({ code: 'member-unavailable' })
    await expect(rpc.request(entry.id, ['counter', 'value', { new: [] }])).rejects.toMatchObject({ code: 'method-unavailable' })
  })

  it('has no members if the entry exposes nothing', async () => {
    const { rpc } = await setup()
    await expect(rpc().remote.anything().then()).rejects.toMatchObject({ code: 'member-unavailable' })
  })

  it('is not taken as a thenable', async () => {
    const { rpc } = await setup({})
    const { remote } = rpc()
    expect(await remote).toBe(remote)
  })

  it('is the same object in the config and in useRpc()', async () => {
    const { useRpc } = await import('@cordisjs/client')
    const { fiber, rpc } = await setup({})
    let used: EntryRpc | undefined
    harness.mount(defineComponent({
      setup() {
        used = useRpc()
        return () => null
      },
    }), { entryCtx: fiber.ctx })
    expect(used).toBe(rpc())
  })

  it('uses the service of the scope of each entry', async () => {
    const expose = (ctx: Context) => {
      ctx.inject(['webui', 'counter'], (ctx) => {
        ctx.webui.addEntry({ baseUrl: '', manifest: '', expose: { counter: ctx.counter } })
      })
    }
    const fibers: Fiber[] = []
    for (const scope of [harness.ctx.isolate('counter'), harness.ctx.isolate('counter')]) {
      await scope.use(Counter)
      // awaiting a fiber resolves to the instance of its component, not the fiber
      const fiber = scope.use(expose)
      await fiber
      fibers.push(fiber)
    }
    const { entries } = harness.ctx.client.loader
    await until(() => Object.keys(entries).length === 2)
    const [a, b] = Object.keys(entries)
    const { rpc } = harness.ctx.client
    expect(await rpc.request(a, ['counter', 'add', [1]])).toBe(1)
    expect(await rpc.request(b, ['counter', 'add', [2]])).toBe(2)
    await fibers[0].dispose()
    await expect(rpc.request(a, ['counter', 'add', [1]])).rejects.toThrow()
    expect(await rpc.request(b, ['counter', 'add', [2]])).toBe(4)
  })

  it('does not send an expression of a disposed plugin', async () => {
    const { fiber, rpc } = await setup({ ping: () => 'pong' })
    const request = vi.spyOn(harness.ctx.client.rpc, 'request')
    const result = rpc().remote.ping()
    await fiber.dispose()
    await expect(result.then()).rejects.toThrow(/inactive plugin/)
    expect(request).not.toHaveBeenCalled()
  })

  it('does not send an expression of a plugin disposed during its initialization', async () => {
    const { applyEntry } = await import('@cordisjs/client')
    const entry = harness.ctx.webui.addEntry({ baseUrl: '', manifest: '', expose: { ping: () => 'pong' } })
    await sync(entry)
    let resume: (() => void) | undefined
    let remote: any
    const $entry = harness.ctx.client.loader.entries[entry.id]
    const fiber = applyEntry(harness.ctx.extend({ $entry }), async (ctx: Context, config: EntryRpc) => {
      remote = config.remote
      await new Promise<void>(resolve => resume = resolve)
    })
    await until(() => !!resume)
    expect(await remote.ping()).toBe('pong')

    const disposed = fiber.dispose()
    const request = vi.spyOn(harness.ctx.client.rpc, 'request')
    await expect(remote.ping().then()).rejects.toThrow(/inactive plugin/)
    expect(request).not.toHaveBeenCalled()
    resume!()
    await disposed
  })

  it('does not send an expression while a dependency of the plugin is withdrawn', async () => {
    const provide = () => harness.ctx.use((ctx: Context) => ctx.provide('dep', {}))
    let dep = provide()
    await dep
    const { rpc, runs } = await setup({ ping: () => 'pong' }, ['dep'])
    await until(() => runs() === 1)
    expect(await rpc().remote.ping()).toBe('pong')

    await dep.dispose()
    const request = vi.spyOn(harness.ctx.client.rpc, 'request')
    await expect(rpc().remote.ping().then()).rejects.toThrow(/inactive plugin/)
    expect(request).not.toHaveBeenCalled()

    dep = provide()
    await dep
    await until(() => runs() === 2)
    expect(await rpc().remote.ping()).toBe('pong')
  })

  it('rejects pending calls when the socket disconnects', async () => {
    const { rpc } = await setup({ hang: () => new Promise(() => {}) })
    // `then()` sends the expression
    const pending = rpc().remote.hang().then()
    // RpcService watches the socket and rejects the pending calls.
    harness.ctx.client.socket.value = undefined as any
    await expect(pending).rejects.toThrow(/socket disconnected/)
  })
})
