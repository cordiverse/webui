import { Context, Fiber, FiberState, Service } from 'cordis'
import { defineProperty } from 'cosmokit'
import { watch } from 'vue'
import type { RpcRequest, RpcResponse, RpcStep } from '@cordisjs/webui/shared'

/** the marker of a remote expression */
export const kChain = Symbol('cordis.client.chain')

// A function, or an expression that has not been awaited, cannot be sent.
function checkArgument(key: string, value: any) {
  if (value?.[kChain]) {
    throw new TypeError('cannot send a remote expression, await it first')
  }
  if (typeof value === 'function') {
    throw new TypeError('cannot send a function')
  }
  return value
}

interface Pending {
  resolve: (value: any) => void
  reject: (error: Error) => void
}

/** A failure of a call, with the `code` that the server reports, if any. */
export class RpcError extends Error {
  constructor(message: string, public code?: string) {
    super(message)
  }
}

export default class RpcService {
  private _sn = 0
  private _pending = new Map<number, Pending>()

  constructor(public ctx: Context) {
    defineProperty(this, Service.tracker, {
      property: 'ctx',
    })

    ctx.on('rpc:response' as any, (body: RpcResponse) => {
      const pending = this._pending.get(body.sn)
      if (!pending) return
      this._pending.delete(body.sn)
      if (body.ok) pending.resolve(body.value)
      else pending.reject(new RpcError(body.message, body.code))
    })

    // Reject all pending RPCs when the socket goes away (reconnect, manual close, etc.)
    ctx.effect(() => watch(ctx.client.socket, (value) => {
      if (value) return
      const error = new Error('socket disconnected')
      for (const [, pending] of this._pending) pending.reject(error)
      this._pending.clear()
    }))
  }

  /** Evaluate an expression on the members that the entry of `id` exposes. */
  request(id: string, chain: RpcStep[]): Promise<any> {
    const socket = this.ctx.client.socket.value
    if (!socket) return Promise.reject(new Error('socket not connected'))
    const sn = ++this._sn
    let payload: string
    try {
      payload = JSON.stringify({ type: 'rpc:request', body: { sn, id, chain } satisfies RpcRequest }, checkArgument)
    } catch (error) {
      return Promise.reject(error)
    }
    return new Promise((resolve, reject) => {
      this._pending.set(sn, { resolve, reject })
      socket.send(payload)
    })
  }
}

const isProbe = (prop: string | symbol): prop is symbol => {
  return typeof prop === 'symbol' || prop.startsWith('__') || prop in Object.prototype
}

/**
 * Whether a fiber runs, including the execution of its plugin. A fiber that
 * is disposed during the execution remains `LOADING` until the execution
 * settles, but no longer has a `uid`.
 */
export function isActive(fiber: Fiber) {
  if (fiber.uid === null) return false
  return fiber.state === FiberState.LOADING || fiber.state === FiberState.ACTIVE
}

/**
 * Create the remote proxy of the members that the entry of `id` exposes. An
 * expression is sent once it is awaited, and evaluated on the server. It is
 * not sent but rejected while `owner` returns an inactive fiber.
 */
export function createRemote(rpc: RpcService, id: string, owner: () => Fiber, chain: RpcStep[] = []): any {
  let result: Promise<any> | undefined
  const send = () => {
    const fiber = owner()
    if (!isActive(fiber)) {
      return Promise.reject(new Error('cannot send a request from an inactive plugin'))
    }
    return rpc.request(id, chain)
  }
  // a function expression rather than an arrow function, so that it can be constructed
  return new Proxy(function () {}, {
    get(target, prop) {
      if (prop === kChain) return true
      if (isProbe(prop)) return Reflect.get(target, prop)
      if (prop === 'then' || prop === 'catch' || prop === 'finally') {
        // the proxy itself is not a thenable
        if (!chain.length) return
        return (...args: any[]) => (result ??= send())[prop as 'then'](...args)
      }
      return createRemote(rpc, id, owner, [...chain, prop])
    },
    apply(target, thisArg, args) {
      return createRemote(rpc, id, owner, [...chain, args])
    },
    construct(target, args) {
      return createRemote(rpc, id, owner, [...chain, { new: args }])
    },
  })
}
