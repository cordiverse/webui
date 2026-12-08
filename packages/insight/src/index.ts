import { Component, Context, Fiber } from 'cordis'
import { camelize, capitalize } from 'cosmokit'
import type {} from '@cordisjs/timer'
import type {} from '@cordisjs/webui'
import type { Spec } from '@cordisjs/spec'
import type { Link, Node, State } from '../shared/index.d.ts'
import z from 'schemastery'
import assert from 'node:assert'

function format(name: string) {
  return capitalize(camelize(name))
}

function getName(component: Component) {
  if (!component) return 'Root'
  if (!component.name || component.name === 'apply') return 'Anonymous'
  return format(component.name)
}

const kGroup = Symbol.for('cordis.group')

export const name = 'insight'

export const inject = ['webui', 'std:timer']

export interface Config {}

export const Config: z<Config> = z.object({})

export function apply(ctx: Context) {
  const entry = ctx.webui.addEntry<State>({
    baseUrl: import.meta.url,
    source: '../client/index.ts',
    manifest: '../dist/manifest.json',
    routes: ['/graph'],
    state: getGraph(),
  })

  const update = ctx.debounce(() => {
    entry.mutate((d) => {
      const next = getGraph()
      d.nodes = next.nodes
      d.edges = next.edges
    })
  }, 0)
  ctx.on('internal/fiber', update)
  ctx.on('internal/replace', update)
  ctx.on('internal/service', update)
  ctx.on('internal/status', update)

  function getGraph() {
    const nodes: Node[] = []
    const edges: Link[] = []

    const services = {} as Record<number, string[]>
    // `store` is keyed by isolation symbols; only the impls visible from the root realm are listed
    for (const key of Object.getOwnPropertySymbols(ctx.reflect.store)) {
      const impl = ctx.reflect.store[key]
      if (ctx[Context.isolate][impl.name] !== key) continue
      const { uid } = impl.ctx.fiber
      if (!uid) continue
      (services[uid] ??= []).push(impl.name)
    }

    function addNode(fiber: Fiber) {
      const { uid, state, runtime } = fiber
      // read through the symbols, so that `@cordisjs/spec` and `@cordisjs/group` are not required at runtime;
      // the descendants of a spec fiber inherit its `Spec`, which is only reported on the spec fiber itself
      const spec: Spec | undefined = fiber.ctx[Symbol.for('cordis.spec') as typeof Spec.key]
      assert(uid !== null)
      const group = fiber.ctx[kGroup]
      const isGroup = !!group && group !== fiber.parent[kGroup]
      const isRoot = uid === 0
      const name = getName(runtime?.callback!)
      const node = { uid, name, state, isGroup, isRoot, services: services[uid!] }
      if (spec?.ctx.fiber === fiber && spec.config.id) node.name += ` [${spec.config.id}]`
      nodes.push(node)
    }

    function addEdge(type: 'dashed' | 'solid', source: number, target: number) {
      edges.push({ type, source, target })
    }

    addNode(ctx[Context.root].fiber)

    for (const runtime of ctx.registry.values()) {
      for (const fiber of runtime.fibers) {
        addNode(fiber)
        addEdge('solid', fiber.parent.fiber.uid!, fiber.uid!)
        for (const name of Object.keys(fiber.inject)) {
          const key = ctx[Context.isolate][name]
          const impl = ctx.reflect.store[key]
          const uid = impl?.ctx.fiber.uid
          if (!uid) continue
          addEdge('dashed', uid, fiber.uid!)
        }
      }
    }

    return { nodes, edges }
  }
}
