/**
 * Worker entry. Hosts the server half of cordis-online: a fresh cordis
 * `Context`, the browser importer of `@cordisjs/spec`, and `OnlineWebUI` — same plugin
 * tree as the prod-cordis Node deployment, just running in a dedicated
 * Worker instead of a Node process.
 *
 * Communication with the main thread (Vue + `@cordisjs/client`) goes
 * through a `WorkerBridgeSocket` wrapping a `MessagePort` that main
 * transferred at startup. The socket implements the same `BridgeSocket`
 * contract `@cordisjs/webui` expects, so `OnlineWebUI.accept`
 * doesn't know it isn't talking to a real WebSocket.
 *
 * Boot:
 *
 *   1. polyfills (process / global etc.)
 *   2. await `init` envelope from main → port + bootConfig
 *   3. build Context, install the importer, plug LoggerConsole + OnlineWebUI
 *   4. socket.__open() — flush any buffered `entry:init`
 *   5. if `bootConfig.instanceId` is set, include `cordis.yml` from that
 *      instance's OPFS directory.
 *
 * TODO: `@cordisjs/include` requires the `std:fs` service of `@cordisjs/fs` 2.x,
 * which the worker does not provide yet.
 */

import '../polyfills.ts'
import { Context } from 'cordis'
import LoggerConsole from '@cordisjs/logger-console'
import { acceptWorkerSocketBridge } from '../socket.ts'
import Include from '@cordisjs/include'
import { installImporter } from './loader.ts'
import { OnlineWebUI } from './online-webui.ts'

async function boot() {
  const { socket, bootConfig } = await acceptWorkerSocketBridge()
  const { instanceId, instancesRoot } = bootConfig

  const ctx = new Context()
  // Anchor every pre-instance fs lookup to the OPFS root (not the worker's
  // synthetic `blob:` script URL). Refined to the instance directory once
  // one is selected (below) — see also the original main-thread bootstrap
  // for the same baseUrl reasoning.
  ctx.baseUrl = 'file:///'

  installImporter()
  await ctx.use(LoggerConsole)
  await ctx.use(OnlineWebUI, { socket })

  // Flush server → main now that all plugins have registered. `WebUI.accept`
  // sent `entry:init` synchronously while the socket was still CONNECTING;
  // that frame has been sitting in the outbox.
  socket.__open()

  if (instanceId) {
    ctx.baseUrl = `file://${instancesRoot}/${instanceId}/`
    // an absolute path, which does not depend on the base URL at the time of plugging
    try {
      await ctx.use(Include, {
        path: `${instancesRoot}/${instanceId}/cordis.yml`,
        logger: true,
      })
    } catch (e) {
      console.error('[online/worker] failed to load instance config:', e)
    }
  }
}

boot().catch((err) => {
  console.error('[online/worker] boot failed:', err)
})
