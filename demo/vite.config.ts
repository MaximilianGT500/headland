import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { packCatalog, type Catalog } from '../shared/speech.ts'

const project = resolve(import.meta.dirname, '..')
const languages = resolve(project, 'shared/languages')
const files = {
  'theme.js': resolve(project, 'web/public/theme.js'),
  'icon.svg': resolve(project, 'web/public/icon.svg'),
}

const browserParts: Plugin = {
  name: 'browser-parts',
  enforce: 'pre',
  resolveId(source, importer) {
    if (!source.startsWith('.') || !importer) return null
    const name = ['catalogs', 'push'].find((entry) => resolve(dirname(importer), source) === resolve(project, `web/src/lib/${entry}.ts`))
    return name ? resolve(import.meta.dirname, `src/${name}.ts`) : null
  },
}

const sideFiles: Plugin = {
  name: 'side-files',
  generateBundle() {
    for (const [fileName, path] of Object.entries(files)) this.emitFile({ type: 'asset', fileName, source: readFileSync(path, 'utf8') })
    for (const name of readdirSync(languages))
      this.emitFile({
        type: 'asset',
        fileName: `languages/${name.replace('.json', '.js')}`,
        source: `globalThis.catalog=${JSON.stringify(packCatalog(JSON.parse(readFileSync(resolve(languages, name), 'utf8')) as Catalog))}`,
      })
  },
}

const classicScript: Plugin = {
  name: 'classic-script',
  enforce: 'post',
  transformIndexHtml: {
    order: 'post',
    handler(html, { bundle }) {
      const print = createHash('sha256')
      for (const [name, file] of Object.entries(bundle ?? {}).sort(([one], [other]) => (one < other ? -1 : 1)))
        print.update(name).update(file.type === 'chunk' ? file.code : file.source)
      for (const name of ['de.js', 'en.js']) print.update(readFileSync(resolve(import.meta.dirname, 'public/data', name)))
      const version = print.digest('hex').slice(0, 8)
      return html
        .replace(/\s*<script type="module"[^>]*><\/script>/, '')
        .replace(/<link rel="stylesheet" crossorigin/, '<link rel="stylesheet"')
        .replace('href="/icon.svg"', 'href="icon.svg"')
        .replace('src="theme.js"', `src="theme.js?v=${version}"`)
        .replace('href="./app.css"', `href="app.css?v=${version}"`)
        .replace('</body>', `  <script src="app.js?v=${version}"></script>\n  </body>`)
    },
  },
}

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [browserParts, react(), tailwindcss(), sideFiles, classicScript],
  resolve: { alias: { '@': resolve(project, 'web/src'), '@shared': resolve(project, 'shared') } },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2024',
    assetsInlineLimit: (path) => /\/geist(-mono)?-latin-wght-normal\.woff2$/.test(path),
    cssCodeSplit: false,
    modulePreload: false,
    chunkSizeWarningLimit: 2000,
    rolldownOptions: {
      transform: { define: { 'import.meta': '{}' } },
      output: {
        format: 'iife',
        codeSplitting: false,
        entryFileNames: 'app.js',
        assetFileNames: (asset) => (asset.names[0]?.endsWith('.css') ? 'app.css' : 'fonts/[name][extname]'),
      },
    },
  },
})
