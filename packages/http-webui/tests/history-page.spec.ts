// @vitest-environment happy-dom
//
// The `remote` proxy of an entry is lazy: `remote.foo(args)` builds an
// expression that is sent only once it is awaited. A bare statement sends
// nothing, so the clear button must await the call.

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { type Component, defineComponent, h, ref } from 'vue'
import { createRemote } from '../../client/client/plugins/rpc.ts'

const shared = vi.hoisted(() => ({ rpc: undefined as any }))

vi.mock('@cordisjs/client', () => ({
  useContext: () => ({ client: { action: { menu: () => {}, action: () => {} } } }),
  useRouter: () => ({ push: () => {} }),
  useMenu: () => () => {},
  useRpc: () => shared.rpc,
}))

const Layout = defineComponent({
  setup: (_, { slots }) => () => h('div', [slots.header?.(), slots.menu?.(), slots.default?.()]),
})

it('sends clear() when the clear button is clicked', async () => {
  const sent: unknown[] = []
  const rpc = {
    request: (id: string, chain: unknown[]) => {
      sent.push({ id, chain })
      return Promise.resolve(null)
    },
  }
  const remote = createRemote(rpc as any, 'entry', () => ({ state: 2 }) as any)
  shared.rpc = {
    state: ref({ history: [], limit: 500, proxyBaseUrl: 'https://console.example/proxy' }),
    remote,
  }

  const { default: HistoryPage } = await import('../client/history-page.vue')
  const wrapper = mount(HistoryPage as Component, {
    global: {
      stubs: {
        'k-layout': Layout,
        'k-icon': defineComponent({ setup: () => () => h('i') }),
        'history': defineComponent({ setup: () => () => h('div') }),
      },
    },
  })
  try {
    await wrapper.get('[title="Clear"]').trigger('click')
    await flushPromises()
    expect(sent).toEqual([{ id: 'entry', chain: ['clear', []] }])
  } finally {
    wrapper.unmount()
  }
})
