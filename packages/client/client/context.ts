import { Context, Fiber, Service } from 'cordis'
import type {} from '@cordisjs/loader'
import type * as shared from '@cordisjs/webui/shared'
import type { EntryRpc } from './plugins/loader'
import { inject, InjectionKey, markRaw, onScopeDispose, Ref, ref } from 'vue'

declare module 'cordis' {
  interface Events extends shared.Events {}
}

export const kContext = Symbol('context') as InjectionKey<Context>

export function useContext() {
  const parent = inject(kContext)!
  const fiber = parent.use(() => {})
  onScopeDispose(fiber.dispose)
  return fiber.ctx as Context
}

export function useInject<K extends string & keyof Context>(name: K): Ref<Context[K]> {
  const parent = inject(kContext)!
  const initial = parent.get(name)
  const service = ref<any>(typeof initial === 'object' && initial ? markRaw(initial) : initial)
  onScopeDispose(parent.on('internal/service', () => {
    const value = parent.get(name)
    service.value = typeof value === 'object' && value ? markRaw(value) : value
  }))
  return service
}

/** The state and the remote proxy of the entry of the current component, as the config of its plugin. */
export function useRpc<S = any, E = any>(): EntryRpc<S, E> {
  const parent = inject(kContext)!
  return parent.$rpc!
}

markRaw(Context.prototype)
markRaw(Fiber.prototype)
markRaw(Service.prototype)
