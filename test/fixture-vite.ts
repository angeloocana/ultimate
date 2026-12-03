import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mergeConfig } from 'vite-plus'
import type { Plugin, TransformResult, UserConfig, UserConfigFnPromise } from 'vite-plus'

interface CachedTransform {
  file: string
  source: string
  result: TransformResult
  importedUrls: string[]
}

const maxCachedRoots = 4
const cacheByRoot = new Map<string, Map<string, CachedTransform>>()

function cacheFor(root: string) {
  let cache = cacheByRoot.get(root)
  if (cache) {
    cacheByRoot.delete(root)
    cacheByRoot.set(root, cache)
    return cache
  }
  cache = new Map()
  cacheByRoot.set(root, cache)
  if (cacheByRoot.size > maxCachedRoots) cacheByRoot.delete(cacheByRoot.keys().next().value!)
  return cache
}

function cloneResult(result: TransformResult): TransformResult {
  return {
    ...result,
    ...(result.deps ? { deps: [...result.deps] } : {}),
    ...(result.dynamicDeps ? { dynamicDeps: [...result.dynamicDeps] } : {}),
  }
}

function readCurrent(file: string) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
}

/**
 * Reuse content-verified SSR transforms across test servers that share a source tree. Each server keeps its own
 * `ModuleRunner` and module graph (with imported-module edges restored for hot-reload invalidation), and invalidated or
 * edited files always fall back to Vite's transform.
 */
function ssrTransformCache(): Plugin {
  return {
    name: 'ultimate:test-ssr-cache',
    configureServer(server) {
      const ssr = server.environments.ssr
      const cache = cacheFor(ssr.config.root)
      const original = ssr.transformRequest.bind(ssr)
      ssr.transformRequest = async (url: string) => {
        const mod = await ssr.moduleGraph.getModuleByUrl(url)
        if (mod?.transformResult) return mod.transformResult
        const cached = !mod || mod.lastInvalidationTimestamp === 0 ? cache.get(url) : undefined
        if (cached) {
          const target = mod ?? (await ssr.moduleGraph.ensureEntryFromUrl(url))
          if (target.transformResult) return target.transformResult
          if (target.file === cached.file && readCurrent(cached.file) === cached.source) {
            const result = cloneResult(cached.result)
            ssr.moduleGraph.updateModuleTransformResult(target, result)
            if (cached.importedUrls.length)
              await ssr.moduleGraph.updateModuleInfo(
                target,
                new Set(cached.importedUrls),
                null,
                new Set(),
                null,
                false,
              )
            return result
          }
          cache.delete(url)
        }
        const result = await original(url)
        if (result) {
          const target = await ssr.moduleGraph.getModuleByUrl(url)
          if (target?.file && !target.file.startsWith('\0')) {
            const source = readCurrent(target.file)
            if (source !== undefined)
              cache.set(url, {
                file: target.file,
                source,
                result: cloneResult(result),
                importedUrls: [...target.importedModules].map((imported) => imported.url),
              })
          }
        }
        return result
      }
    },
  }
}

/**
 * The Vite config of a source copy at `root`. Server boots (`command === 'serve'`) only load server `.ts` facets and
 * watch files, so they skip the full web/lint config and reuse content-verified SSR transforms across boots; web builds
 * and `vp lint` (`command === 'build'`) load the source copy's full config.
 */
export function fixtureConfig(
  root: string,
  loadBase: () => Promise<UserConfig>,
): UserConfigFnPromise {
  const files = ['vite.config.ts', 'vite.config.source.ts'].map((name) => join(root, name))
  const overrides: UserConfig = {
    cacheDir: '.vite-cache',
    optimizeDeps: { entries: [] },
    server: { watch: { ignored: [(file: string) => files.includes(file)] } },
  }
  return async ({ command }) => {
    if (command === 'serve') return { root: 'web', ...overrides, plugins: [ssrTransformCache()] }
    return mergeConfig(await loadBase(), overrides)
  }
}

/** The Vite config of a `linkServerSource` tree: reuse SSR transforms and watch only when a test needs live edits. */
export function serverSourceConfig(watch = false): UserConfig {
  return {
    server: { watch: watch ? { followSymlinks: false } : null },
    plugins: [ssrTransformCache()],
  }
}
