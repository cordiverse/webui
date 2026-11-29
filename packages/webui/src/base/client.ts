import { Context } from 'cordis'
import { WebSocket } from './types.ts'
import { mapValues } from 'cosmokit'
import { decode, encode } from '@cordisjs/codec'
import type { EntryInit, RpcResponse } from '../../shared/index.d.ts'

export class Client {
  readonly id = Math.random().toString(36).slice(2)

  constructor(readonly ctx: Context, public socket: WebSocket) {
    socket.addEventListener('message', this.receive)
    const body: EntryInit = {
      entries: mapValues(this.ctx.webui.entries, entry => entry.toJSON()!),
      version: this.ctx.webui.version,
    }
    this.send({ type: 'entry:init', body })
  }

  send(payload: any) {
    this.socket.send(encode(payload))
  }

  /** Send the result of a call. A value that cannot be encoded fails the call. */
  respond(body: RpcResponse) {
    let payload: Uint8Array
    try {
      payload = encode({ type: 'rpc:response', body })
    } catch (e: any) {
      payload = encode({
        type: 'rpc:response',
        body: { sn: body.sn, ok: false, message: `cannot serialize the result: ${e?.message ?? e}` },
      })
    }
    this.socket.send(payload)
  }

  receive = async (event: WebSocket.MessageEvent) => {
    let message: any
    try {
      if (typeof event.data === 'string') throw new TypeError('unexpected text frame')
      message = decode(event.data)
      if (typeof message !== 'object' || message === null) throw new TypeError('unexpected message')
    } catch (e) {
      // the frame is dropped, and a request in it is not answered
      this.ctx.logger.warn('cannot decode the frame: %s', e)
      return
    }
    const { type, body } = message
    const listener = this.ctx.webui.listeners[type]
    if (!listener) {
      this.ctx.logger.info('receive unknown message:', type, body)
      return
    }
    return listener.call(this, body)
  }
}
