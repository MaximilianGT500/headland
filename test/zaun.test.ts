import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { lstat, mkdir, readdir, readFile, readlink, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { after, beforeEach, test } from 'node:test'
import { Worker } from 'node:worker_threads'
import {
  listIn,
  listInSync,
  makeIn,
  openIn,
  readIn,
  readInSync,
  readTextIn,
  removeIn,
  removeInSync,
  renameIn,
  statIn,
  streamIn,
  writeIn,
  writeInSync,
} from '../server/fence.ts'
import { emptyFolder } from './werkzeug.ts'

let folder: Awaited<ReturnType<typeof emptyFolder>>
let root = ''
let secret = ''
const made: (typeof folder)[] = []
beforeEach(async () => {
  folder = await emptyFolder()
  made.push(folder)
  root = join(folder.path, 'server')
  secret = join(folder.path, 'geheim')
  await mkdir(root)
  await mkdir(secret)
  await writeFile(join(secret, 'headland.db'), 'geheim')
})
after(() => Promise.all(made.map(({ remove }) => remove())))

const untouched = async () => {
  assert.equal(await readFile(join(secret, 'headland.db'), 'utf8'), 'geheim')
  assert.deepEqual(await readdir(secret), ['headland.db'])
}

test('Lesen und Schreiben im eigenen Ordner geht wie gewohnt', async () => {
  await writeIn(root, 'plugins/Emi/config.yml', 'an: true')
  writeInSync(root, 'plugins/Mia/config.yml', 'an: false')
  await writeIn(root, 'groß.bin', Readable.from([Buffer.from('ab'), Buffer.from('cd')]))
  assert.equal(await readTextIn(root, 'plugins/Emi/config.yml'), 'an: true')
  assert.equal(readInSync(root, 'plugins/Mia/config.yml').toString(), 'an: false')
  assert.equal(await readTextIn(root, '/groß.bin'), 'abcd')
  assert.deepEqual((await listIn(root, 'plugins')).map(({ name }) => name).sort(), ['Emi', 'Mia'])
  assert.deepEqual(
    listInSync(root, '')
      .map(({ name }) => name)
      .sort(),
    ['groß.bin', 'plugins'],
  )
  const { body, size } = await streamIn(root, 'groß.bin')
  assert.equal(size, 4)
  assert.equal(Buffer.concat(await body.toArray()).toString(), 'abcd')
  await renameIn(root, 'groß.bin', 'neu/klein.bin')
  assert.equal(await statIn(root, 'groß.bin'), null)
  assert.equal((await statIn(root, 'neu/klein.bin'))?.size, 4)
  await makeIn(root, 'welt/region')
  assert.deepEqual(await readdir(join(root, 'welt')), ['region'])
  await removeIn(root, 'plugins')
  removeInSync(root, 'neu')
  await removeIn(root, 'gibt/es/nicht')
  assert.deepEqual(await readdir(root), ['welt'])
  await assert.rejects(removeIn(root, '.'), /außerhalb/)
})

test('eine Verknüpfung innerhalb des Servers bleibt benutzbar', async () => {
  await mkdir(join(root, 'echt'))
  await symlink('echt', join(root, 'kurz'))
  await writeIn(root, 'kurz/notiz.txt', 'Hallo Lea')
  assert.equal(await readFile(join(root, 'echt/notiz.txt'), 'utf8'), 'Hallo Lea')
  assert.equal(await readTextIn(root, 'kurz/notiz.txt'), 'Hallo Lea')
  await removeIn(root, 'kurz')
  assert.equal(await readTextIn(root, 'echt/notiz.txt'), 'Hallo Lea')
})

test('keine Verknüpfung führt beim Lesen oder Schreiben hinaus', async () => {
  await symlink(join(secret, 'headland.db'), join(root, 'ops.json'))
  await symlink(join(secret, 'neu.db'), join(root, 'leer.json'))
  await symlink(secret, join(root, 'logs'))
  for (const path of ['ops.json', 'logs/headland.db', 'leer.json', '../geheim/headland.db']) {
    await assert.rejects(readIn(root, path), /Server/)
    assert.throws(() => readInSync(root, path), /Server/)
    await assert.rejects(writeIn(root, path, 'böse'), /Server/)
    assert.throws(() => writeInSync(root, path, 'böse'), /Server/)
  }
  await assert.rejects(listIn(root, 'logs'), /Server/)
  await assert.rejects(writeIn(root, 'logs/tief/neu.txt', 'böse'), /Server/)
  await assert.rejects(removeIn(root, 'logs/headland.db'), /Server/)
  await assert.rejects(renameIn(root, 'logs/headland.db', 'meins.db'), /Server/)
  await untouched()
})

test('die Zwischendatei lässt sich nicht vorher durch eine Verknüpfung ersetzen', async () => {
  for (const name of ['server.properties.neu', 'server.properties.headland-neu'])
    await symlink(join(secret, 'headland.db'), join(root, name))
  await writeIn(root, 'server.properties', 'motd=Hallo')
  assert.equal(await readTextIn(root, 'server.properties'), 'motd=Hallo')
  await untouched()
})

test('wer eine Verknüpfung löscht oder verschiebt, trifft nur sie selbst', async () => {
  await symlink(secret, join(root, 'hinaus'))
  await renameIn(root, 'hinaus', 'weg')
  assert.equal(await readlink(join(root, 'weg')), secret)
  await removeIn(root, 'weg')
  await assert.rejects(lstat(join(root, 'weg')), /ENOENT/)
  await untouched()
})

test('ein Download, den niemand liest, beendet Headland nicht', async () => {
  await writeFile(join(root, 'mod.jar'), 'inhalt')
  const fence = new URL('../server/fence.ts', import.meta.url).href
  const script = `const { streamIn } = await import(${JSON.stringify(fence)})
    for (let count = 0; count < 20; count++) await streamIn(${JSON.stringify(root)}, 'mod.jar')
    for (let count = 0; count < 20; count++) {
      globalThis.gc()
      await new Promise((done) => setTimeout(done, 10))
    }
    console.log('lebt')`
  assert.equal(execFileSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', script], { encoding: 'utf8' }).trim(), 'lebt')
})

test('eine Leitung statt einer Datei hält Headland nicht auf', { skip: process.platform === 'win32' }, async () => {
  execFileSync('mkfifo', [join(root, 'latest.log')])
  await assert.rejects(readIn(root, 'latest.log'), /keine Datei/)
  await assert.rejects(openIn(root, 'latest.log'), /keine Datei/)
  await assert.rejects(streamIn(root, 'latest.log'), /keine Datei/)
})

test('zu große Dateien landen nicht im Arbeitsspeicher', async () => {
  await writeFile(join(root, 'viel.json'), Buffer.alloc(2048))
  await assert.rejects(readIn(root, 'viel.json', 1024), /zu viel/)
  assert.throws(() => readInSync(root, 'viel.json', 1024), /zu viel/)
})

test('auch wer den Ordner im selben Moment austauscht, kommt nicht hinaus', { skip: process.platform !== 'linux' }, async () => {
  await mkdir(join(root, 'plugins'))
  await writeFile(join(root, 'plugins/headland.db'), 'eigen')
  const swapper = new Worker(
    `const { renameSync, symlinkSync } = require('node:fs')
     const { workerData, parentPort } = require('node:worker_threads')
     const { root, secret } = workerData
     let count = 0
     const free = () => {
       try {
         renameSync(root + '/plugins', root + '/alt' + count++)
       } catch {
         return
       }
     }
     symlinkSync(secret, root + '/falle')
     parentPort.postMessage('bereit')
     const end = Date.now() + 1500
     while (Date.now() < end) {
       renameSync(root + '/plugins', root + '/echt')
       for (let done = false; !done;)
         try {
           renameSync(root + '/falle', root + '/plugins')
           done = true
         } catch {
           free()
         }
       renameSync(root + '/plugins', root + '/falle')
       for (let done = false; !done;)
         try {
           renameSync(root + '/echt', root + '/plugins')
           done = true
         } catch {
           free()
         }
     }`,
    { eval: true, workerData: { root, secret } },
  )
  await new Promise((done) => swapper.once('message', done))
  let over = false
  const left = new Promise<void>((done) =>
    swapper.once('exit', () => {
      over = true
      done()
    }),
  )
  let wrote = 0
  let stopped = 0
  while (!over) {
    await writeIn(root, 'plugins/headland.db', 'eigen').then(
      () => wrote++,
      () => stopped++,
    )
    await writeIn(root, 'plugins/tief/neu.txt', 'eigen').catch(() => stopped++)
    try {
      writeInSync(root, 'plugins/headland.db', 'eigen')
      assert.equal(readInSync(root, 'plugins/headland.db').toString(), 'eigen')
    } catch (error) {
      if (error instanceof assert.AssertionError) throw error
      stopped++
    }
    await new Promise((done) => setImmediate(done))
  }
  await left
  assert.ok(wrote > 0 && stopped > 0, `${wrote} geschrieben, ${stopped} aufgehalten`)
  await untouched()
})

test('nach vielen Zugriffen bleibt kein Ordner offen', { skip: process.platform !== 'linux' }, async () => {
  await writeIn(root, 'a/b/c.txt', 'x')
  const before = readdirSync('/proc/self/fd').length
  for (let count = 0; count < 200; count++) {
    await readIn(root, 'a/b/c.txt')
    readInSync(root, 'a/b/c.txt')
    await readIn(root, 'a/b/fehlt.txt').catch(() => undefined)
    await writeIn(root, `a/n${count}/c.txt`, 'x')
  }
  assert.ok(readdirSync('/proc/self/fd').length <= before + 2)
})
