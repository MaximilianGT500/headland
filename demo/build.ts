import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const project = resolve(import.meta.dirname, '..')
const data = join(import.meta.dirname, 'public/data')

async function run(...args: string[]) {
  const [code] = (await once(spawn(process.execPath, args, { cwd: project, stdio: 'inherit' }), 'exit')) as [number]
  if (code !== 0) process.exit(1)
}

rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })
await Promise.all(['de', 'en'].map((language) => run('demo/record.ts', language)))
const pictures = readdirSync(data)
  .filter((name) => /\.(?:png|bin)$/.test(name))
  .map((name) => [
    name,
    `data:${name.endsWith('.png') ? 'image/png' : 'application/octet-stream'};base64,${readFileSync(join(data, name), 'base64')}`,
  ])
writeFileSync(join(data, 'pictures.js'), `globalThis.pictures=${JSON.stringify(Object.fromEntries(pictures))}`)
await run('node_modules/vite/bin/vite.js', 'build', '-c', 'demo/vite.config.ts')
