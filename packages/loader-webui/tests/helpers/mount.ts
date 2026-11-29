// Mount helper for loader-webui client component tests.
//
// Uses the real `@cordisjs/client` harness instead of the now-removed shim.
// We bring up a full ClientService (with real RouterService), instantiate
// Manager directly with the test State, and mount the requested component
// against the same Cordis Context.
//
// `send` and `kRoute`/`kRouter` shim symbols are gone; tree.spec.ts assertions
// that referred to them have been migrated to use real RouterService and
// per-entry method spies instead.

import { mount, type ComponentMountingOptions, type VueWrapper } from '@vue/test-utils'
import { ref, type Component, type Ref } from 'vue'
import { Context } from 'cordis'
import { DeltaState } from '@cordisjs/muon'
import type { EntryRpc } from '@cordisjs/client'
import { createHarness, type Harness } from '../../../webui/tests/harness/index.ts'
import Manager from '../../client/index.ts'
import type { Expose, State } from '../../src/index.ts'

export interface MountOptions {
  state: State
  /** Members of the fake `remote`; any other member resolves to `undefined`. */
  remote?: Partial<Expose>
  /** Initial router location (e.g. `/plugins/e1/config`). Defaults to `/`. */
  initialRoute?: string
  /** Extra props forwarded to the mounted component. */
  props?: Record<string, any>
}

export interface MountResult<C> {
  wrapper: VueWrapper<any>
  ctx: Context
  manager: Manager
  state: Ref<State>
  remote: Expose
  router: { currentRoute: { value: { path: string } } }
  harness: Harness
  /** Cleanup — call in `afterEach` for deterministic test isolation. */
  cleanup: () => Promise<void>
}

export async function mountWithManager<C extends Component>(
  component: C,
  options: MountOptions,
): Promise<MountResult<C>> {
  const { initialRoute = '/', props = {} } = options
  const state = ref(options.state) as Ref<State>
  // A fake of the remote proxy: every member is a function whose call
  // resolves at once, without sending a request.
  const remote = new Proxy(options.remote ?? {}, {
    get(target, prop) {
      return Reflect.get(target, prop) ?? (async () => undefined)
    },
  }) as Expose

  const harness = await createHarness()
  const { kContext, kRoute, kRouter } = harness

  // Components use `useRpc<State, Expose>()`, which reads `ctx.$rpc`. We
  // attach a synthetic $entry and $rpc, as `applyEntry()` does, so that the
  // components see `state` directly without round-tripping through the WS
  // entry:init/delta channel.
  const rpc: EntryRpc<State, Expose> = { state, remote }
  ;(harness.ctx as any).$entry = {
    id: 'loader-webui',
    state,
    delta: new DeltaState(),
    done: ref(true),
    fibers: {},
  }
  ;(harness.ctx as any).$rpc = rpc

  const manager = new Manager(harness.ctx, rpc)

  // Drive the real RouterService onto the requested initial route. Routes are
  // registered when components mount (Activity.setup); a manual push() before
  // mount won't have any matched record, but the currentRoute path string is
  // what the spec asserts on.
  if (initialRoute !== '/') {
    try { await harness.ctx.client.router.router.push(initialRoute) } catch {}
  }

  const wrapper = mount(component, {
    props,
    global: {
      provide: {
        [kContext]: harness.ctx,
        [kRouter]: harness.ctx.client.router.router,
        [kRoute]: harness.ctx.client.router.router.currentRoute,
      },
    },
  } as ComponentMountingOptions<C>)

  return {
    wrapper,
    ctx: harness.ctx,
    manager,
    state,
    remote,
    router: harness.ctx.client.router.router as any,
    harness,
    cleanup: async () => {
      wrapper.unmount()
      await harness.cleanup()
    },
  }
}
