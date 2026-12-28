import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip, zstdCompress } from 'node:zlib'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { pageFiles, shortCatalogs } from './scripts/wege.ts'

const root = resolve(import.meta.dirname, 'web')
const server = `http://127.0.0.1:${process.env.PORT ?? 8080}`

const PACKED = {
  '.br': (data: Buffer) => promisify(brotliCompress)(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }),
  '.zst': (data: Buffer) => promisify(zstdCompress)(data, { params: { [constants.ZSTD_c_compressionLevel]: 19 } }),
  '.gz': (data: Buffer) => promisify(gzip)(data, { level: 9 }),
}

const packed = (folder: string): Plugin => ({
  name: 'packed',
  apply: 'build',
  async closeBundle() {
    for (const name of await readdir(folder)) {
      if (!/\.(?:js|css|svg)$/.test(name)) continue
      const data = await readFile(join(folder, name))
      for (const [ending, pack] of Object.entries(PACKED)) {
        const small = await pack(data)
        if (small.length < data.length) await writeFile(join(folder, name + ending), small)
      }
    }
  },
})

export default defineConfig({
  root,
  plugins: [shortCatalogs, react(), tailwindcss(), pageFiles, packed(resolve(import.meta.dirname, 'dist/assets'))],
  resolve: {
    alias: {
      '@': resolve(root, 'src'),
      '@shared': resolve(import.meta.dirname, 'shared'),
    },
  },
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'es2024',
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 2 },
            { name: 'router', test: /node_modules[\\/]@tanstack[\\/]/, priority: 1 },
          ],
        },
      },
    },
  },
  server: { port: 5173, proxy: { '/api': { target: server, ws: true } } },
})
