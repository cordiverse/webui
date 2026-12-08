import { Component, Context, EffectMetadata, FiberState, Inject, Service } from 'cordis'
import { readFile } from 'node:fs/promises'
import { Dict, pick } from 'cosmokit'
import { Entry, EntryOptions, EntryTree } from '@cordisjs/loader'
import { Entry as ClientEntry } from '@cordisjs/webui'
import { PackageJson, SearchObject } from './types.ts'
import type {} from '@cordisjs/timer'
import z from 'schemastery'

declare module 'cordis' {
  interface Context {
    _manager: Manager
  }
}

declare module '@cordisjs/loader' {
  interface EntryOptions {
    label?: string | null
    collapse?: boolean | null
  }
}

export interface LocalObject extends Pick<SearchObject, 'shortname' | 'workspace' | 'manifest'> {
  package: Pick<PackageJson, 'name' | 'version'>
  readme?: Dict<string | null>
  _readmeFiles?: Dict<string | Promise<string>>
  runtime?: RuntimeData | null
}

export interface Dependency {
  name: string
  request: string
  path?: string
  workspace?: boolean
  package?: PackageJson
}

export interface EvalResult {
  error?: 'syntax' | 'evaluation' | 'validation' | 'serialization'
  value?: any
}

export interface EntryData extends EntryOptions, Required<EntryLocation> {
  isGroup?: boolean
  state?: FiberState
  effects?: EffectMetadata[]
}

export interface Provider {
  location?: string
  schema?: z
}

export interface ServiceData {
  root?: Provider
  local: Dict<Provider>
  global: Dict<Provider>
}

export interface State {
  entries: EntryData[]
  packages: Dict<LocalObject>
  services: Dict<ServiceData>
  prefix: string
}

export interface Expose {
  listConfig(): EntryData[]
  createConfig(options: Omit<EntryOptions, 'id'> & EntryLocation): Promise<string>
  updateConfig(options: Omit<EntryOptions, 'name'> & EntryLocation): Promise<void>
  removeConfig(options: { id: string }): Promise<void>
  evalConfig(options: { id: string; expr: string; schema: z }): Promise<EvalResult>
  listDependencies(): Promise<Dependency[]>
  listPackages(): Promise<LocalObject[]>
  getPackageRuntime(options: { name: string }): Promise<RuntimeData | null>
  getPackageReadme(options: { name: string; locale: string }): Promise<string | null>
  listServices(): Promise<Dict<ServiceData>>
}

export interface RuntimeData {
  schema?: z
  usage?: string
  inject?: Dict<any>
}

export interface EntryLocation {
  parent?: string | null
  position?: number
}

@Inject('loader')
@Inject('std:timer')
export abstract class Manager extends Service {
  static name = 'manager'

  public entry?: ClientEntry<State, Expose>

  protected packages: Dict<LocalObject> = Object.create(null)

  private plugins = new WeakMap<Component, string>()
  private pending = new Set<string>()
  private flushTimer?: NodeJS.Timeout
  protected rootTree: EntryTree
  private rootPrefix = ''

  constructor(public ctx: Context) {
    super(ctx, '_manager')
    let entry: Entry | undefined = this.ctx[Entry.key]
    while (entry?.parent.tree.ctx[Entry.key]) {
      entry = entry.parent.tree.ctx[Entry.key]
    }
    this.rootTree = entry?.subtree ?? this.ctx.loader
    const rootEntry = this.rootTree.ctx[Entry.key]
    this.rootPrefix = rootEntry ? rootEntry.id + EntryTree.sep : ''
  }

  private stripId(id?: string): string | null {
    if (!id) return null
    if (!this.rootPrefix) return id
    if (id + EntryTree.sep === this.rootPrefix) return null
    if (id.startsWith(this.rootPrefix)) return id.slice(this.rootPrefix.length)
    return id
  }

  getEntries() {
    return [...this.rootTree.entries()].map<EntryData>((entry) => ({
      ...entry.options,
      id: this.stripId(entry.id)!,
      config: entry.subgroup?.data === entry.options.config ? undefined : entry.options.config,
      parent: this.stripId(entry.parent.ctx[Entry.key]?.id),
      position: entry.parent.data.indexOf(entry.options),
      isGroup: !!entry.subgroup,
      state: (entry.innerFiber ?? entry.outerFiber)?.state,
      effects: entry.innerFiber?.getEffects?.(),
    }))
  }

  private getServiceInfo(ctx: Context, name: string): Provider | undefined {
    const key = ctx[Context.isolate][name]
    const impl = ctx.reflect.store[key]
    if (!impl) return
    const location = this.stripId(this.ctx.loader.locate(impl.ctx.fiber)) ?? undefined
    const schema = impl.value?.Config
    return { location, schema }
  }

  getServices() {
    const result = Object.create(null) as Dict<ServiceData>
    for (const [name, { type }] of Object.entries(this.ctx.reflect.props)) {
      if (type !== 'service') continue
      result[name] = {
        root: this.getServiceInfo(this.ctx[Context.root], name),
        local: {},
        global: {},
      }
    }
    for (const entry of this.rootTree.entries()) {
      if (!entry.options.isolate) continue
      for (const [name, value] of Object.entries(entry.options.isolate)) {
        if (!result[name]) continue
        const id = this.stripId(entry.id)!
        if (value === true) {
          result[name].local[id] = this.getServiceInfo(entry.ctx, name)!
        } else {
          result[name].global[value] = this.getServiceInfo(entry.ctx, name)!
        }
      }
    }
    return result
  }

  @Inject('webui')
  injectWebUI() {
    this.entry = this.ctx.webui.addEntry<State, Expose>({
      baseUrl: import.meta.url,
      source: '../client/index.ts',
      manifest: '../dist/manifest.json',
      routes: ['/plugins{/*id}'],
      state: {
        entries: this.getEntries(),
        packages: this.packages,
        services: this.getServices(),
        prefix: this.rootPrefix,
      },
      expose: {
        listConfig: () => this.getEntries(),
        createConfig: async (options) => {
          const { parent, position, ...rest } = options
          return this.rootTree.create(rest, parent, position)
        },
        updateConfig: async (options) => {
          const { id, parent, position, ...rest } = options
          this.rootTree.update(id, rest, parent, position)
        },
        removeConfig: async (options) => {
          this.rootTree.remove(options.id)
        },
        evalConfig: async ({ id, expr, schema }) => {
          const entry = this.rootTree.resolve(id)
          schema = z(schema)
          let value: any
          try {
            value = entry.evaluate(expr)
          } catch (error) {
            if (error instanceof SyntaxError) return { error: 'syntax' }
            return { error: 'evaluation' }
          }
          try {
            value = schema(value)
          } catch (error) {
            return { error: 'validation' }
          }
          try {
            JSON.stringify(value)
          } catch (error) {
            return { error: 'serialization' }
          }
          return { value }
        },
        listDependencies: () => this.getDependencies(),
        listPackages: () => this.getPackages(),
        getPackageRuntime: async ({ name }) => {
          let runtime = this.packages[name]?.runtime
          if (runtime !== undefined) return runtime
          runtime = await this.parseExports(name)
          if (this.packages[name]) {
            this.packages[name].runtime = runtime
            this.flushPackage(name)
          }
          return runtime
        },
        getPackageReadme: async ({ name, locale }) => {
          const files = this.packages[name]?._readmeFiles
          if (!files) return null
          if (!files[locale]) return null
          if (typeof files[locale] === 'string') {
            files[locale] = readFile(files[locale], 'utf8')
            files[locale].then((content) => {
              if (this.packages[name]?._readmeFiles !== files) return
              this.packages[name].readme![locale] = content
              this.flushPackage(name)
            })
          }
          return files[locale]
        },
        listServices: async () => this.getServices(),
      },
    })

    // kick off package scan; results will arrive via flushPackage
    this.getPackages()

    const updateEntries = this.ctx.debounce(() => {
      this.entry?.mutate((d) => {
        d.entries = this.getEntries()
      })
    }, 0)

    this.ctx.on('loader/config-update', updateEntries)

    this.ctx.on('internal/service', this.ctx.debounce(() => {
      this.entry?.mutate((d) => {
        d.services = this.getServices()
      })
    }, 0))

    this.ctx.on('internal/fiber', (fiber) => {
      const name = this.plugins.get(fiber.runtime!.callback)
      if (!name || !this.packages[name].runtime) return
      this.flushPackage(name)
    })

    this.ctx.on('internal/status', updateEntries)

    // a component replaced in place, e.g. by HMR, may have a new schema
    this.ctx.on('internal/replace', (fiber) => {
      const entry = fiber.ctx[Entry.key]
      const name = entry?.options.name
      if (!name || entry!.innerFiber !== fiber) return
      this.updatePackage(name)
    })
  }

  abstract getPackages(): Promise<LocalObject[]>
  abstract getDependencies(): Promise<Dependency[]>

  /** Drop cached scan results so subsequent reads re-walk node_modules. */
  protected reset() {}

  /** Force re-scan and re-broadcast the full packages dict. */
  async refresh() {
    this.reset()
    this.packages = Object.create(null)
    await this.getPackages()
    this.entry?.mutate((d) => {
      d.packages = this.packages
    })
  }

  flushPackage(name: string) {
    this.pending.add(name)
    this.flushTimer ??= setTimeout(() => {
      const updates = pick(this.packages, this.pending)
      this.pending.clear()
      this.flushTimer = undefined
      this.entry?.mutate((d) => {
        Object.assign(d.packages, updates)
      })
    }, 100)
  }

  async updatePackage(name: string) {
    if (!this.packages[name]?.runtime) return
    this.packages[name].runtime = await this.parseExports(name)
    this.flushPackage(name)
  }

  async parseExports(name: string) {
    try {
      const exports = await this.ctx.loader.import(name)
      const plugin = this.ctx.loader.unwrapExports(exports)
      if (plugin) this.plugins.set(plugin, name)
      const result: RuntimeData = { inject: {} }
      result.schema = plugin?.Config || plugin?.schema
      result.usage = plugin?.usage
      result.inject = Inject.resolve(plugin?.using || plugin?.inject)

      // make sure that result can be serialized into json
      JSON.stringify(result)
      return result
    } catch (error) {
      this.ctx.logger.warn('failed to load %C', name)
      this.ctx.logger.warn(error)
      return null
    }
  }
}

export namespace Manager {
  export interface Config {}
}
