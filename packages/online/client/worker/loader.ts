/**
 * Browser-side importer of `@cordisjs/spec`. Every spec imports its component
 * through the importer, so that bare specifiers resolve via a
 * `/-/modules/<name>` URL, intercepted by the service worker in production,
 * and by Vite middleware in dev (see the `module-prefix` plugin of `src/dev.ts`).
 */

import { setImporter } from '@cordisjs/spec'
import { MODULE_PREFIX } from '@cordisjs/online'

function importViaModulePrefix(name: string) {
  if (name.startsWith('.')) {
    throw new Error(`relative imports are not supported in cordis-online: ${name}`)
  }
  const url = MODULE_PREFIX + encodeURI(name)
  return import(/* @vite-ignore */ url)
}

/** Route the imports of all specs through the module prefix. */
export function installImporter() {
  setImporter(async (specifier) => importViaModulePrefix(specifier))
}
