import { DecodeError, Decoder, decodeTimestampExtension, Encoder, EXT_TIMESTAMP, ExtensionCodec } from '@msgpack/msgpack'

export interface EncodeOptions {
  /** Called for each function in the value before it is encoded, which may throw to reject it. */
  function?: (value: Function) => void
}

interface Context {
  depth: number
  encoder?: Encoder<Context>
  decoder?: Decoder<Context>
  function?: (value: Function) => void
}

/** the maximum number of nested extensions that hold values, such as `Map` in `Map` */
const MAX_DEPTH = 16

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

// The library creates another encoder or decoder for a nested call, whose
// depth starts from 1 again, so the nesting of extensions is counted here.
function nest<T>(context: Context, callback: () => T): T {
  if (context.depth >= MAX_DEPTH) {
    throw context.decoder
      ? new DecodeError('the value is nested too deeply')
      : new RangeError('the value is nested too deeply')
  }
  context.depth++
  try {
    return callback()
  } finally {
    context.depth--
  }
}

const encodeValue = (value: unknown, context: Context) => nest(context, () => context.encoder!.encode(value))
const decodeValue = (data: Uint8Array, context: Context) => nest(context, () => context.decoder!.decode(data))

function decodeArray(data: Uint8Array, context: Context) {
  const value = decodeValue(data, context)
  if (!Array.isArray(value)) throw new DecodeError('expect an array')
  return value
}

function decodeString(data: Uint8Array) {
  return textDecoder.decode(data)
}

const extensionCodec = new ExtensionCodec<Context>()

// The timestamp extension cannot represent an invalid date, so a date is
// encoded by extension 2. Data of this type is still decoded.
extensionCodec.register({
  type: EXT_TIMESTAMP,
  encode: () => null,
  decode: data => decodeTimestampExtension(data),
})

// The custom extensions are tried in the ascending order of their types, and
// the first one that returns data encodes the value.

// 0: a value that cannot be encoded. A function with `toJSON()`, such as a
// schema of Schemastery, is encoded by extension 8, as `JSON.stringify()`
// does. The option is called first, as a remote expression is a function
// whose `toJSON` is another expression.
extensionCodec.register({
  type: 0,
  encode(value, context) {
    if (typeof value === 'function') {
      context.function?.(value)
      if (typeof (value as any).toJSON === 'function') return null
      throw new TypeError('cannot send a function')
    }
    return null
  },
  decode() {
    throw new DecodeError('unexpected extension 0')
  },
})

// 1: bigint, as a decimal string
extensionCodec.register({
  type: 1,
  encode: value => typeof value === 'bigint' ? textEncoder.encode(value.toString()) : null,
  decode(data) {
    const text = decodeString(data)
    if (!/^-?\d+$/.test(text)) throw new DecodeError('invalid bigint')
    return BigInt(text)
  },
})

// 2: Date, as the float64 of its time value, which is NaN for an invalid date
extensionCodec.register({
  type: 2,
  encode(value) {
    if (!(value instanceof Date)) return null
    const data = new Uint8Array(8)
    new DataView(data.buffer).setFloat64(0, value.getTime())
    return data
  },
  decode(data) {
    if (data.byteLength !== 8) throw new DecodeError('invalid date')
    return new Date(new DataView(data.buffer, data.byteOffset, 8).getFloat64(0))
  },
})

// 3: RegExp, as `[source, flags]`
extensionCodec.register({
  type: 3,
  encode: (value, context) => value instanceof RegExp ? encodeValue([value.source, value.flags], context) : null,
  decode(data, type, context) {
    const [source, flags] = decodeArray(data, context)
    if (typeof source !== 'string' || typeof flags !== 'string') throw new DecodeError('invalid regexp')
    return new RegExp(source, flags)
  },
})

// 4: Map, as the array of its entries
extensionCodec.register({
  type: 4,
  encode: (value, context) => value instanceof Map ? encodeValue([...value], context) : null,
  decode(data, type, context) {
    const entries = decodeArray(data, context)
    if (!entries.every(entry => Array.isArray(entry) && entry.length === 2)) throw new DecodeError('invalid map')
    return new Map(entries)
  },
})

// 5: Set, as the array of its values
extensionCodec.register({
  type: 5,
  encode: (value, context) => value instanceof Set ? encodeValue([...value], context) : null,
  decode: (data, type, context) => new Set(decodeArray(data, context)),
})

// 6: URL, as its `href`, before `toJSON()`, which returns the same string
extensionCodec.register({
  type: 6,
  encode: value => value instanceof URL ? textEncoder.encode(value.href) : null,
  decode: data => new URL(decodeString(data)),
})

// 7: ArrayBuffer, as its bytes
extensionCodec.register({
  type: 7,
  encode: value => value instanceof ArrayBuffer ? new Uint8Array(value) : null,
  // the data is a view of the frame, so it is copied into a buffer of its own
  decode: data => data.slice().buffer,
})

// 8: an object with `toJSON()`, as the return value. An `ArrayBufferView`,
// such as `Buffer`, which defines `toJSON()`, is encoded as binary.
extensionCodec.register({
  type: 8,
  encode(value, context) {
    if (!isObject(value) && typeof value !== 'function') return null
    if (ArrayBuffer.isView(value)) return null
    if (typeof (value as any).toJSON !== 'function') return null
    return encodeValue((value as any).toJSON(), context)
  },
  decode: (data, type, context) => decodeValue(data, context),
})

// 9: an object to be encoded as a map, which cannot have the key
// `__proto__`, as the decoder of the library refuses it. It is checked last,
// as only a map writes the own keys of an object.
extensionCodec.register({
  type: 9,
  encode(value) {
    if (!isObject(value) || Array.isArray(value) || ArrayBuffer.isView(value)) return null
    if (Object.hasOwn(value, '__proto__')) {
      throw new TypeError('cannot send an object with the key __proto__')
    }
    return null
  },
  decode() {
    throw new DecodeError('unexpected extension 9')
  },
})

/**
 * Encode a value as MessagePack, with the extensions of this package. A
 * value that cannot be encoded, such as a function or a value nested too
 * deeply, throws an error.
 */
export function encode(value: unknown, options: EncodeOptions = {}): Uint8Array {
  const context: Context = { depth: 0, function: options.function }
  context.encoder = new Encoder({ extensionCodec, context, ignoreUndefined: true })
  return context.encoder.encode(value)
}

/**
 * Decode MessagePack encoded by {@link encode}. Binary data is decoded as
 * a plain `Uint8Array` that views `data`.
 */
export function decode(data: ArrayBuffer | ArrayBufferView): unknown {
  // A subclass of `Uint8Array`, such as `Buffer`, is used by the library as
  // is, and the binary data that it decodes, as its views, would share its
  // class. Viewing the same memory as a plain `Uint8Array` avoids this.
  const bytes = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data)
  const context: Context = { depth: 0 }
  context.decoder = new Decoder({ extensionCodec, context })
  return context.decoder.decode(bytes)
}
