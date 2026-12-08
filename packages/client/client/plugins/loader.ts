import { Ref, ref, shallowReactive } from 'vue'
import { Component, Context, Fiber, Service } from 'cordis'
import { defineProperty, Dict } from 'cosmokit'
import { apply, DeltaState } from '@cordisjs/muon'
import { createRemote } from './rpc'

declare module 'cordis' {
  interface Context {
    $loader: LoaderService
    $entry: LoadState | undefined
    $rpc: EntryRpc | undefined
  }
}

/**
 * The config of a plugin of an entry: the state of the entry, shared by its
 * plugins, and the remote proxy of the members that the entry exposes, owned
 * by the plugin.
 */
export interface EntryRpc<S = any, E = any> {
  state: Ref<S>
  remote: E
}

export type Extension<S = any, E = any> = (ctx: Context, config: EntryRpc<S, E>) => void

export function defineExtension<S = any, E = any>(callback: Extension<S, E>) {
  return callback
}

export function unwrapExports(module: any) {
  return module?.default || module
}

/** Apply a plugin of the entry of `ctx`, with an {@link EntryRpc} as its config. */
export function applyEntry(ctx: Context, plugin: any) {
  const $entry = ctx.$entry!
  // the plugin is executed, and awaits an expression, only after `fiber` is assigned
  const remote = createRemote(ctx.client.rpc, $entry.id, () => fiber)
  const rpc: EntryRpc = { state: $entry.state, remote }
  const fiber = ctx.extend({ $rpc: rpc }).use(plugin, rpc)
  return fiber
}

/** Import the module at `url`, and apply its plugin to the entry of `ctx`. */
async function jsLoader(ctx: Context, url: string) {
  const exports = await import(/* @vite-ignore */ url)
  // the fiber of this loader has been disposed during the import
  if (!ctx.fiber.isRunning) return
  // awaiting the fiber resolves to the instance of a class plugin, which is not a valid effect
  await applyEntry(ctx, unwrapExports(exports))
}

/** Add the stylesheet at `url` to the document while the fiber of this loader is active. */
function cssLoader(ctx: Context, url: string) {
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = url
  ctx.effect(() => {
    document.head.appendChild(link)
    return () => {
      document.head.removeChild(link)
    }
  }, 'Node.appendChild')
  return new Promise<void>((resolve, reject) => {
    link.onload = () => resolve()
    link.onerror = reject
  })
}

/** The loader of a file, by the extension of its URL; `''` matches every URL. */
const loaders: Dict<Component<string>> = {
  [`.css`]: cssLoader,
  [``]: jsLoader,
}

export interface LoadState {
  /** the key of the entry in `entry:init` */
  id: string
  fibers: Dict<Fiber>
  /** the ID of the config entry of the loader that adds this entry */
  entryId?: string
  done: Ref<boolean>
  state: Ref
  delta: DeltaState
}

export default class LoaderService {
  public version?: string

  public entries = shallowReactive<Dict<LoadState>>({})

  /**
   * Resolves after the first `entry:init` registers the state of all entries.
   * Gates `ctx.client.mount()` (i.e. first paint).
   */
  public initTask: Promise<void>

  /**
   * Reactive flag: are all known entries' modules imported and applied?
   *
   * Driven by:
   * - `_initFired` (one-shot, flips on first `entry:init`)
   * - `_pending` (counter of in-flight module-import tasks)
   *
   * `ready = _initFired && _pending === 0`. Used by the route view as the
   * sole signal between "loading" (still importing modules — could be
   * initial boot or a runtime-added entry) and "404" (everything we know
   * about is loaded but the URL still doesn't match anything).
   *
   * Intentionally separate from `initTask`: `initTask` resolves after the
   * first batch of entry data lands so first paint isn't gated on module
   * latency, while `ready` keeps tracking module loads even after first
   * paint and after first paint and across runtime entry changes.
   */
  public ready = ref(false)

  /**
   * HTTP status code of the document navigation request (read once at
   * construct time). The server returns 404 for SPA paths that no entry's
   * `routes` covers — when we see that here, we can render NotFound
   * immediately even if `ready` is still false because some sibling entry's
   * module is in-flight or stuck. Pure optimisation; subsequent SPA-internal
   * navigation doesn't refresh this value.
   */
  public initialStatus: number | undefined

  private _pending = 0
  private _initFired = false

  private _bumpPending(delta: number) {
    this._pending += delta
    this.ready.value = this._initFired && this._pending === 0
  }

  constructor(public ctx: Context) {
    defineProperty(this, Service.tracker, {
      property: 'ctx',
    })

    // Read once: PerformanceNavigationTiming.responseStatus (Chrome 102+,
    // Firefox 110+, Safari 16.4+). Best-effort — stays `undefined` in
    // happy-dom / node and the theme view falls back to the slower
    // ready-based decision.
    if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
      const nav = performance.getEntriesByType('navigation')[0] as
        (PerformanceNavigationTiming & { responseStatus?: number }) | undefined
      this.initialStatus = nav?.responseStatus
    }

    ctx.on('entry:delta', ({ id, ...delta }) => {
      const entry = this.entries[id]
      if (!entry) return
      const mutation = entry.delta.load(delta)
      const next = apply(entry.state.value, mutation)
      // Root replace: muon returns the new root value.
      if (mutation.path.length === 0 && mutation.kind.type === 'replace') {
        entry.state.value = next
      }
    })

    this.initTask = new Promise((resolve) => {
      this.ctx.on('entry:init', async (value) => {
        const { version, entries } = value
        if (this.version && version && this.version !== version) {
          return window.location.reload()
        }
        this.version = version

        await Promise.all(Object.entries(entries).map(async ([key, body]) => {
          if (!body) {
            const $entry = this.entries[key]
            if ($entry) {
              delete this.entries[key]
              for (const fiber of Object.values($entry.fibers)) {
                fiber.dispose()
              }
            }
            return
          }

          const { files, entryId, state, cursor } = body
          const delta = new DeltaState()
          if (cursor) delta.restore(cursor)

          let $entry = this.entries[key]
          if ($entry) {
            for (const url of Object.keys($entry.fibers)) {
              if (files.includes(url)) continue
              $entry.fibers[url].dispose()
              delete $entry.fibers[url]
            }
            $entry.entryId = entryId
            $entry.state.value = state
            $entry.delta = delta
            $entry.done.value = false
          } else {
            $entry = this.entries[key] = {
              id: key,
              done: ref(false),
              entryId,
              state: ref(state),
              fibers: {},
              delta,
            }
          }

          const ctx = this.ctx.extend({ $entry })
          const pending = files.filter((url) => !$entry!.fibers[url])
          const task = Promise.all(pending.map(async (url) => {
            const ext = Object.keys(loaders).find(ext => url.endsWith(ext))
            if (ext === undefined) return console.error(`No loader found for ${url}`)
            // registered before the file is fetched, so that a later `entry:init`
            // neither loads the file again nor misses the fiber when it disposes it
            const fiber = ctx.use(loaders[ext], url)
            $entry!.fibers[url] = fiber
            try {
              await fiber
            } catch (e) {
              console.error(`[loader] failed to load ${url}:`, e)
              // a failed file is loaded again by the next `entry:init` that lists it
              if ($entry!.fibers[url] === fiber) delete $entry!.fibers[url]
              fiber.dispose()
            }
          }))
          this._bumpPending(+1)
          // Decrement BEFORE touching $entry.done.value so that a downstream
          // Vue update triggered by `ready` flipping (or by `done` itself)
          // can't strand the counter. `finally` not `then`: defensive
          // against the inner try/catch above ever being removed —
          // otherwise a task rejection would leak the counter.
          task.finally(() => {
            this._bumpPending(-1)
            $entry!.done.value = true
          })
        }))

        if (version) {
          resolve()
          this._initFired = true
          // No-op delta to recompute `ready` now that the gate is open. If
          // every entry's modules are already cached/no-op, this flips
          // `ready` to true immediately; otherwise pending tasks will flip
          // it later via their `finally` hooks.
          this._bumpPending(0)
        }
      })
    })
  }
}
