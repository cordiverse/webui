// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createHarness, Harness } from './harness/index.ts'

async function flush(times = 5) {
  for (let i = 0; i < times; i++) await Promise.resolve()
}

describe('entry state sync via muon delta', () => {
  let harness: Harness

  beforeEach(async () => { harness = await createHarness() })
  afterEach(async () => { await harness.cleanup() })

  async function setup(state?: object) {
    const entry = harness.ctx.webui.addEntry({ baseUrl: '', manifest: '', state })
    await flush()
    return { entry, $entry: harness.ctx.client.loader.entries[entry.id] }
  }

  it('initial state is observable on the client', async () => {
    const { $entry } = await setup({ count: 7 })
    expect($entry.state.value.count).toBe(7)
  })

  it('mutate() pushes a delta that updates the client value', async () => {
    const { entry, $entry } = await setup({ x: 1, y: 1 })
    const { state } = $entry

    entry.mutate(d => { d.x = 99 })
    await flush()
    expect(state.value).toEqual({ x: 99, y: 1 })

    entry.mutate(d => {
      d.x = 2
      d.y = 3
    })
    await flush()
    expect(state.value).toEqual({ x: 2, y: 3 })
  })

  it('has no state if the entry declares none', async () => {
    const { entry, $entry } = await setup()
    entry.mutate((d: any) => { d.x = 1 })
    await flush()
    expect($entry.state.value).toBeUndefined()
  })

  it('initializes and updates the state of an entry that exposes an object with a cycle', async () => {
    const service: any = {}
    service.self = service
    const entry = harness.ctx.webui.addEntry({ baseUrl: '', manifest: '', state: { n: 0 }, expose: { service } })
    await flush()
    const $entry = harness.ctx.client.loader.entries[entry.id]
    entry.mutate(d => { d.n = 5 })
    await flush()
    expect($entry.state.value.n).toBe(5)
  })
})
