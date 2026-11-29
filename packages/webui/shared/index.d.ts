import type { Delta, DeltaOp, PathSegment } from '@cordisjs/muon'

export interface DeltaCursor {
  p: PathSegment[]
  o: DeltaOp
}

export interface EntryData {
  files: string[]
  entryId?: string
  state?: any
  cursor?: DeltaCursor
}

export interface EntryInit {
  entries: Record<string, EntryData>
  version: string
}

export interface EntryDelta extends Delta {
  id: string
}

/**
 * A step of an expression: a string reads the property of that name, an
 * array calls the current value with these arguments, and `{ new }`
 * constructs the current value with these arguments.
 */
export type RpcStep = string | any[] | { new: any[] }

/**
 * The evaluation of an expression on the members that the entry of `id`
 * exposes. The result of an expression whose value is an async iterable is
 * the array of its items. Arguments and results are encoded by
 * `@cordisjs/codec`, which keeps values such as `bigint`, `Date`, `Map` and
 * binary data, and rejects functions without `toJSON()`.
 */
export interface RpcRequest {
  /** unique within a connection, and echoed by the response */
  sn: number
  /** the key of the entry in {@link EntryInit.entries} */
  id: string
  chain: RpcStep[]
}

/** The result of a call. A call has at most one result, and none if the connection closes first. */
export type RpcResponse =
  | { sn: number; ok: true; value: any }
  | { sn: number; ok: false; message: string; code?: string }

/**
 * The messages, each sent as a binary WebSocket frame of `{ type, body }`
 * encoded by `@cordisjs/codec`.
 */
export interface Events {
  'entry:init'(data: EntryInit): void
  'entry:delta'(data: EntryDelta): void
  'rpc:request'(data: RpcRequest): void
  'rpc:response'(data: RpcResponse): void
}
