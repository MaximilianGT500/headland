import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, rmSync } from 'node:fs'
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
await run('node_modules/vite/bin/vite.js', 'build', '-c', 'demo/vite.config.ts')
