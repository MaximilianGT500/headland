import { readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { packCatalog, type Catalog } from '../shared/speech.ts'

const root = resolve(import.meta.dirname, '..')
const ROUTER = resolve(root, 'web/src/router.tsx')
const START = resolve(root, 'web/src/start.tsx')

export const readPages = () =>
  [...readFileSync(ROUTER, 'utf8').matchAll(/page\('([^']+)', \(\) => import\('\.\/(pages\/\w+\.tsx)'\)/g)].map(
    ([, path, file]) => [path!, resolve(root, 'web/src', file!)] as const,
  )

export const shortCatalogs: Plugin = {
  name: 'short-catalogs',
  enforce: 'pre',
  load(id) {
    if (!/shared[\\/]languages[\\/]\w+\.json$/.test(id)) return null
    const packed = JSON.stringify(packCatalog(JSON.parse(readFileSync(id, 'utf8')) as Catalog))
    return { code: `export default JSON.parse(${JSON.stringify(packed)})`, moduleType: 'js', map: null }
  },
}

export const pageFiles: Plugin = {
  name: 'page-files',
  apply: 'build',
  generateBundle(_options, bundle) {
    const chunks = Object.values(bundle).filter((file) => file.type === 'chunk')
    const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]))
    const chunkOf = (module: string) => chunks.find(({ moduleIds }) => moduleIds.includes(module))
    const closure = (name: string, known: Set<string>) => {
      if (known.has(name)) return known
      known.add(name)
      for (const next of byName.get(name)?.imports ?? []) closure(next, known)
      return known
    }
    const entry = chunks.find(({ isEntry }) => isEntry)!
    const first = closure(entry.fileName, new Set())
    const start = closure(chunkOf(START)!.fileName, new Set())
    const filesFor = (module: string, without: Set<string>[]) => {
      const chunk = chunkOf(module)
      if (!chunk) return []
      return [...closure(chunk.fileName, new Set())].filter((name) => !without.some((set) => set.has(name))).map((name) => `/${name}`)
    }
    const pages = Object.fromEntries(readPages().map(([path, file]) => [path, filesFor(file, [first, start])]))
    const languages = Object.fromEntries(
      chunks.flatMap(({ moduleIds, fileName }) =>
        moduleIds.filter((id) => /shared[\\/]languages[\\/]/.test(id)).map((id) => [basename(id, '.json'), [`/${fileName}`]]),
      ),
    )
    this.emitFile({
      type: 'asset',
      fileName: 'wege.json',
      source: JSON.stringify({
        pages: { '*': [...start].filter((name) => !first.has(name)).map((name) => `/${name}`), ...pages },
        languages,
      }),
    })
  },
}
