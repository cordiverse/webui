import { Context } from 'cordis'
import type { Spec } from '@cordisjs/spec'

// read through the symbol, so that `@cordisjs/spec` is not required at runtime
const kSpec = Symbol.for('cordis.spec') as typeof Spec.key

/**
 * Return the `id` of the nearest declaration of `ctx`. A context inherits the
 * `Spec` of its spec fiber, so the descendants of a declared component are
 * located at that declaration. Returns `undefined` outside any declaration.
 */
export function locate(ctx: Context): string | undefined {
  return ctx[kSpec]?.config.id
}
