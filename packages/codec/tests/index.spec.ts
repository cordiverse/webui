import { describe, expect, it } from 'vitest'
import { decode, encode } from '../src/index.ts'

const roundtrip = (value: unknown) => decode(encode(value))

describe('@cordisjs/codec', () => {
  it('keeps JSON values', () => {
    const value = { a: [1, 2.5, 'x', true, null], b: { c: '' } }
    expect(roundtrip(value)).toEqual(value)
  })

  it('keeps special numbers', () => {
    expect(roundtrip([NaN, Infinity, -Infinity])).toEqual([NaN, Infinity, -Infinity])
  })

  it('treats undefined as JSON does', () => {
    const value = roundtrip({ a: undefined, b: [undefined] }) as any
    expect(Object.hasOwn(value, 'a')).toBe(false)
    expect(value.b).toEqual([null])
  })

  it('keeps bigint of any size', () => {
    const values = [0n, -1n, 2n ** 64n, -(3n ** 100n)]
    expect(roundtrip(values)).toEqual(values)
  })

  it('keeps dates, including an invalid one', () => {
    const [valid, invalid] = roundtrip([new Date(1234567890123), new Date(NaN)]) as Date[]
    expect(valid).toBeInstanceOf(Date)
    expect(valid.getTime()).toBe(1234567890123)
    expect(invalid).toBeInstanceOf(Date)
    expect(invalid.getTime()).toBeNaN()
  })

  it('keeps regexps, maps, sets and urls', () => {
    const value = roundtrip({
      regexp: /a\s+b/giu,
      map: new Map<any, any>([['k', new Set([1n])], [1, new Date(0)]]),
      set: new Set(['a', 'b']),
      url: new URL('https://example.com/a?b=c'),
    }) as any
    expect(value.regexp).toEqual(/a\s+b/giu)
    expect(value.map).toEqual(new Map<any, any>([['k', new Set([1n])], [1, new Date(0)]]))
    expect(value.set).toEqual(new Set(['a', 'b']))
    expect(value.url).toBeInstanceOf(URL)
    expect(value.url.href).toBe('https://example.com/a?b=c')
  })

  it('decodes binary data as a plain Uint8Array of the bytes in view', () => {
    const buffer = new Uint8Array([0, 1, 2, 3, 4, 5])
    const [view, typed, arrayBuffer] = roundtrip([buffer.subarray(2, 4), new Uint16Array([1]), buffer.buffer]) as any[]
    expect(view.constructor).toBe(Uint8Array)
    expect([...view]).toEqual([2, 3])
    expect(typed.constructor).toBe(Uint8Array)
    expect(typed.byteLength).toBe(2)
    expect(arrayBuffer).toBeInstanceOf(ArrayBuffer)
    expect([...new Uint8Array(arrayBuffer)]).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('decodes binary data in a Buffer as a plain Uint8Array', () => {
    const data = Buffer.from(encode({ bytes: Buffer.from([1, 2]) }))
    const { bytes } = decode(data) as any
    expect(bytes.constructor).toBe(Uint8Array)
    expect([...bytes]).toEqual([1, 2])
  })

  it('encodes the return value of toJSON()', () => {
    class Ref {
      constructor(public url: string, public service: object) {}
      toJSON() {
        return { url: this.url }
      }
    }
    const service: any = {}
    service.self = service
    expect(roundtrip([new Ref('file:///a', service)])).toEqual([{ url: 'file:///a' }])
  })

  it('encodes own enumerable properties of a class instance', () => {
    class Point {
      constructor(public x: number, public y: number) {}
      get sum() {
        return this.x + this.y
      }
    }
    expect(roundtrip(new Point(1, 2))).toEqual({ x: 1, y: 2 })
  })

  it('rejects a function', () => {
    expect(() => encode({ f() {} })).toThrow('cannot send a function')
    expect(() => encode([() => {}], { function() {} })).toThrow('cannot send a function')
  })

  it('encodes a function with toJSON() as its return value', () => {
    const schema = Object.assign(() => {}, { toJSON: () => ({ type: 'string' }) })
    expect(roundtrip({ schema })).toEqual({ schema: { type: 'string' } })
  })

  it('calls the option for a function before toJSON()', () => {
    const expression = Object.assign(() => {}, { toJSON: () => expression })
    expect(() => encode(expression, {
      function() {
        throw new TypeError('custom')
      },
    })).toThrow('custom')
  })

  it('rejects an object encoded as a map with an own key __proto__', () => {
    expect(() => encode(JSON.parse('{"a":{"__proto__":1}}'))).toThrow('the key __proto__')
    expect(roundtrip({ constructor: 1, prototype: 2 })).toEqual({ constructor: 1, prototype: 2 })
  })

  it('accepts an own key __proto__ of a value whose keys are not encoded', () => {
    const object = Object.assign(JSON.parse('{"__proto__":1}'), { toJSON: () => 'json' })
    const map = Object.defineProperty(new Map([[1, 2]]), '__proto__', { value: 1, enumerable: true })
    expect(roundtrip([object, map])).toEqual(['json', new Map([[1, 2]])])
  })

  it('fails on a cycle through an extension', () => {
    const map = new Map<string, any>()
    map.set('self', map)
    expect(() => encode(map)).toThrow('the value is nested too deeply')
    const object: any = { toJSON: () => [object] }
    expect(() => encode(object)).toThrow('the value is nested too deeply')
    const plain: any = {}
    plain.self = plain
    expect(() => encode(plain)).toThrow()
  })

  it('rejects data nested too deeply', () => {
    let value: unknown = 0
    for (let i = 0; i < 16; i++) value = new Set([value])
    expect(roundtrip(value)).toEqual(value)
    // written directly, as the encoder refuses it: each level is an ext 8
    // header of extension 5 (Set), followed by a fixarray of one item
    let data = new Uint8Array([0])
    for (let i = 0; i < 17; i++) data = new Uint8Array([0xc7, data.length + 1, 5, 0x91, ...data])
    expect(() => decode(data)).toThrow('the value is nested too deeply')
  })
})
