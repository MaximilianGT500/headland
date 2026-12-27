import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { cp, mkdir, symlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { emptyFolder } from './werkzeug.ts'

const ROOT = resolve(import.meta.dirname, '..')
const run = promisify(execFile)
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

const allowed = read('.dockerignore')
  .split('\n')
  .flatMap((line) => (line.startsWith('!') ? [line.slice(1)] : []))
const stageOf = (name: string) =>
  read('Dockerfile')
    .split(/^(?=FROM )/m)
    .find((part) => part.split('\n')[0]!.endsWith(` AS ${name}`))!
const copiesIn = (stage: string) =>
  [...stage.matchAll(/^COPY (?!--from)(?:--\S+ )?(.+)$/gm)].flatMap(([, line]) => {
    const parts = line!.split(' ')
    const target = parts.pop()!
    return parts.map((from) => ({ from, to: target.endsWith('/') ? join(target, from) : target }))
  })

async function layOut(stage: string, folder: string) {
  for (const { from, to } of copiesIn(stage)) {
    assert.ok(
      allowed.some((entry) => from === entry || from.startsWith(`${entry}/`)),
      `${from} steht nicht in der .dockerignore`,
    )
    assert.ok(existsSync(join(ROOT, from)), `${from} gibt es nicht`)
    await mkdir(dirname(join(folder, to)), { recursive: true })
    await cp(join(ROOT, from), join(folder, to), { recursive: true })
  }
  await symlink(join(ROOT, 'node_modules'), join(folder, 'node_modules'))
}

test('das Docker-Image hat alles, um die Oberfläche zu bauen', async () => {
  const { path, remove } = await emptyFolder()
  try {
    await layOut(stageOf('web'), path)
    await run('npm', ['run', 'build'], { cwd: path })
    assert.ok(existsSync(join(path, 'dist/index.html')) && existsSync(join(path, 'dist/wege.json')))
  } finally {
    await remove()
  }
})

test('das Docker-Image hat alles, um Headland zu starten', async () => {
  const { path, remove } = await emptyFolder()
  try {
    await layOut(stageOf('packages'), path)
    const { stdout } = await run('node', ['server/cli.ts', 'version'], {
      cwd: path,
      env: { ...process.env, DATA_DIR: join(path, 'data'), RUN_AS: `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}` },
    })
    assert.match(stdout, /\d+\.\d+\.\d+/)
    await run('node', ['--input-type=module', '-e', "await import('./server/app.ts'); await import('./server/panel.ts')"], { cwd: path })
  } finally {
    await remove()
  }
})
