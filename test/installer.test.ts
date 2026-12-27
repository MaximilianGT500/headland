import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { SETUP } from '../server/parcel.ts'
import { emptyFolder, until } from './werkzeug.ts'

const ROOT = resolve(import.meta.dirname, '..')
const KEY = 'ru304RIOgkjz4ePIWuwGg44_abd2txAh7UUTxTHg6Is'
const DOWN = '\u001b[B'
const ENTER = '\r'
const ESC = '\u001b'
const skip = process.platform !== 'linux' || spawnSync('script', ['--version']).status !== 0

const PROGRAMS = {
  id: 'echo 0',
  uname: 'if [ "$1" = "-m" ]; then echo x86_64; else echo Linux; fi',
  ss: 'for port in $(cat "$STAND/belegt" 2>/dev/null); do echo "LISTEN 0 128 0.0.0.0:$port 0.0.0.0:*"; done',
  hostname: 'echo "192.0.2.20 172.17.0.1"',
  getent: 'if [ "$2" = "panel.example.com" ]; then echo "192.0.2.20 STREAM"; fi',
  systemctl: 'exit 0',
  docker: `printf '%s\\n' "$*" >>"$STAND/docker"
case "$*" in
  "version --format {{.Server.APIVersion}}") echo 1.52 ;;
  "version --format {{.Server.Version}}") echo 29.1.3 ;;
  "compose version --short") echo 5.0.1 ;;
  "compose ps -q headland") echo c0ffee ;;
  "compose pull headland") [ ! -f "$STAND/kein-image" ] || exit 1 ;;
  inspect*) echo healthy ;;
  *"headland code") echo abc123 ;;
  *"headland version") echo 1.2.3 ;;
  *"headland contact") echo "$(date +%s)999 Keller" ;;
esac`,
  curl: `out=""
url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2" && shift ;;
    -H) printf '%s\\n' "$2" >>"$STAND/kopf" && shift ;;
    -w | --max-time | --retry | --connect-timeout) shift ;;
    http*) url="$1" ;;
  esac
  shift
done
case "$url" in
  *registry-1*) printf 200 ;;
  */paket.tar.gz) cp "$STAND/paket.tar.gz" "$out" && printf 200 ;;
  https://quelle.example/*) if [ -n "$out" ]; then cp "$ROOT/\${url#https://quelle.example/}" "$out"; else cat "$ROOT/\${url#https://quelle.example/}"; fi ;;
  https://archiv.example/*) tar -czf - -C "$ROOT" --transform 's,^,x/,' package.json ;;
  *) exit 6 ;;
esac`,
}

async function machine(busy = '') {
  const { path, remove } = await emptyFolder()
  const bin = join(path, 'bin')
  await mkdir(bin)
  for (const [name, text] of Object.entries(PROGRAMS)) {
    await writeFile(join(bin, name), `#!/usr/bin/env bash\n${text}\n`)
    await chmod(join(bin, name), 0o755)
  }
  await writeFile(join(path, 'belegt'), busy)
  await writeFile(join(path, 'install.sh'), await readFile(join(ROOT, 'install.sh')))
  const env = {
    PATH: `${bin}:${process.env['PATH']}`,
    HOME: path,
    LANG: 'C.UTF-8',
    TERM: 'xterm',
    ROOT,
    STAND: path,
    HEADLAND_DIR: join(path, 'opt'),
    HEADLAND_BIN: join(path, 'headland'),
    HEADLAND_LOG: join(path, 'log'),
    HEADLAND_RAW: 'https://quelle.example',
    HEADLAND_ARCHIVE: 'https://archiv.example/x.tar.gz',
    HEADLAND_WAIT: '1',
  }
  const settings = async () =>
    Object.fromEntries(
      (await readFile(join(path, 'opt/.env'), 'utf8'))
        .split('\n')
        .filter((line) => /^[A-Z_]+=/.test(line))
        .map((line) => line.split(/=(.*)/s).slice(0, 2)),
    ) as Record<string, string>
  const quiet = (...options: string[]) => {
    const { status, stdout, stderr } = spawnSync('setsid', ['bash', join(path, 'install.sh'), ...options], { env, encoding: 'utf8' })
    return { status, text: stdout + stderr }
  }
  const talk = async (options: string[], ...lines: [wait: string, keys: string][]) => {
    const child = spawn('script', ['-qec', ['bash', join(path, 'install.sh'), ...options].join(' '), '/dev/null'], { env })
    let text = ''
    let seen = 0
    child.stdout.on('data', (part: Buffer) => (text += part.toString('utf8')))
    const ended = new Promise<number>((done) => child.on('close', (code) => done(code ?? -1)))
    try {
      for (const [wait, keys] of lines) {
        await until(() => text.slice(seen).includes(wait), `„${wait}“`, 20_000)
        seen = text.length
        child.stdin.write(keys)
      }
    } catch (error) {
      child.kill('SIGKILL')
      throw new Error(`${String(error)}\n${text.slice(-1500)}`, { cause: error })
    }
    const status = await ended
    return { status, text }
  }
  return { path, settings, quiet, talk, remove, calls: () => readFile(join(path, 'docker'), 'utf8') }
}

test('ohne Terminal richtet sich ein Panel ganz über Optionen ein', { skip }, async () => {
  const { quiet, settings, calls, remove } = await machine()
  try {
    const { status, text } = quiet('--role', 'panel', '--domain', 'panel.example.com', '--lang', 'de')
    assert.equal(status, 0, text)
    assert.match(text, /panel\.example\.com zeigt auf diesen Rechner/)
    assert.match(text, /https:\/\/panel\.example\.com\/einrichten\?code=abc123/)
    const env = await settings()
    assert.deepEqual(
      [env.PANEL_ONLY, env.DOCKER_SOCKET, env.DOMAIN, env.COMPOSE_PROFILES, env.TRUST_PROXY, env.APP_BIND],
      ['1', '/dev/null', 'panel.example.com', 'caddy', '1', '127.0.0.1'],
    )
    assert.match(await calls(), /compose up -d --no-build/)
    const again = quiet('--access', 'lan')
    assert.equal(again.status, 0, again.text)
    const next = await settings()
    assert.deepEqual(
      [next.DOMAIN, next.COMPOSE_PROFILES, next.TRUST_PROXY, next.APP_BIND, next.PANEL_ONLY],
      ['', undefined, '0', '0.0.0.0', '1'],
    )
  } finally {
    await remove()
  }
})

test('das fertige Image kommt aus der Registry, sonst entsteht es aus dem Quellcode', { skip }, async () => {
  const { path, quiet, calls, remove } = await machine()
  try {
    const loaded = quiet('--role', 'all', '--access', 'lan', '--lang', 'de')
    assert.equal(loaded.status, 0, loaded.text)
    assert.match(loaded.text, /✓ Image von ghcr\.io laden/)
    assert.doesNotMatch(await calls(), /^build /m)
    await writeFile(join(path, 'kein-image'), '')
    const built = quiet('--update')
    assert.equal(built.status, 0, built.text)
    assert.match(built.text, /Das Skript baut das Image stattdessen aus dem Quellcode[\s\S]*✓ Image aus dem Quellcode bauen/)
    assert.match(await calls(), /^build --pull --build-arg VERSION=\d+\.\d+\.\d+ -t ghcr\.io\/maximiliangt500\/headland:latest /m)
    const env = join(path, 'opt/.env')
    await writeFile(env, (await readFile(env, 'utf8')).replace(/^APP_TAG=.*$/m, 'APP_TAG=9.9.9'))
    const missing = quiet('--update')
    assert.equal(missing.status, 1, missing.text)
    assert.match(missing.text, /Das Image mit dem Tag 9\.9\.9 ließ sich nicht laden/)
  } finally {
    await remove()
  }
})

test('die Fragen führen zum Ziel, auch mit einem Schritt zurück', { skip }, async () => {
  const { talk, settings, remove } = await machine('80 8080')
  try {
    const { status, text } = await talk(
      ['--lang', 'de', '--zone', 'Europe/Berlin'],
      ['Was soll auf diesem Rechner laufen?', DOWN + ENTER],
      ['belegt ist 80', ESC],
      ['Was soll auf diesem Rechner laufen?', '1' + ENTER],
      ['Wie willst du das Panel erreichen?', '3' + ENTER],
      ['Passt alles?', '4' + ENTER],
      ['Port des Panels', '\u00158080' + ENTER],
      ['Port 8080 ist schon belegt', '\u00159000' + ENTER],
      ['Passt alles?', '1' + ENTER],
    )
    assert.equal(status, 0, text)
    assert.match(text, /http:\/\/192\.0\.2\.20:9000\/einrichten\?code=abc123/)
    const env = await settings()
    assert.deepEqual([env.APP_PORT, env.APP_BIND, env.PANEL_ONLY, env.HEADLAND_LANGUAGE], ['9000', '0.0.0.0', undefined, 'de'])
  } finally {
    await remove()
  }
})

test('ein Node holt sich das Programm vom Panel und wartet auf den ersten Kontakt', { skip }, async () => {
  const { path, quiet, settings, calls, remove } = await machine()
  try {
    const parcel = join(path, 'paket')
    await mkdir(join(parcel, 'app'), { recursive: true })
    await mkdir(join(parcel, 'docker'))
    for (const name of SETUP)
      await writeFile(join(parcel, name === 'docker/Dockerfile.fertig' ? 'Dockerfile' : name), await readFile(join(ROOT, name)))
    await writeFile(join(parcel, 'app/package.json'), '{\n  "version": "1.2.3"\n}\n')
    spawnSync('tar', ['-czf', join(path, 'paket.tar.gz'), '-C', parcel, '.'])
    const { status, text } = quiet('--node', KEY, '--port', '4431', '--from', 'https://panel.example.com/', '--lang', 'en')
    assert.equal(status, 0, text)
    assert.match(text, /it calls this machine Keller/)
    const env = await settings()
    assert.deepEqual(
      [env.NODE_KEY, env.APP_PORT, env.APP_BIND, env.SFTP_BIND, env.HEADLAND_FROM],
      [KEY, '4431', '0.0.0.0', '127.0.0.1', 'https://panel.example.com'],
    )
    assert.match(await calls(), /^build --pull --build-arg VERSION=1\.2\.3 .*\.paket$/m)
    assert.ok(!(await readFile(join(path, 'kopf'), 'utf8')).includes(KEY))
    assert.ok(!existsSync(join(path, 'opt/.paket')))
    assert.ok(!(await readFile(join(path, 'opt/compose.yaml'), 'utf8')).includes('build: .'))
    assert.match(quiet('--role', 'panel').text, /There is a node in/)
  } finally {
    await remove()
  }
})

test('falsche Angaben und Abbrüche ändern nichts', { skip }, async () => {
  const { path, quiet, talk, remove } = await machine()
  try {
    for (const [options, reason] of [
      [['--role', 'chef'], /--role gibt es/],
      [['--node', 'kurz'], /nicht vollständig/],
      [['--role', 'node'], /braucht den Schlüssel/],
      [['--access', 'domain'], /gehört eine Domain/],
      [['--domain', 'ohne punkt'], /ist ungültig/],
      [['--port', '99999'], /zwischen 1 und 65535/],
      [['--zone', 'Mond'], /Zeitzone kennt/],
      [['--ports', '1-2'], /Bereich sieht so aus/],
      [['--from', 'panel'], /Adresse des Panels/],
      [['--update'], /liegt keine Installation/],
      [['--quatsch'], /gibt es nicht/],
    ] as [string[], RegExp][]) {
      const { status, text } = quiet('--lang', 'de', ...options)
      assert.equal(status, 1, options.join(' '))
      assert.match(text, reason, options.join(' '))
    }
    assert.match(quiet('--lang', 'de', '--check').text, /Der Rechner passt|Schau dir die Hinweise/)
    const { status, text } = await talk(['--lang', 'de'], ['Was soll auf diesem Rechner laufen?', '\u0003'])
    assert.equal(status, 130)
    assert.match(text, /es wurde nichts verändert/)
    assert.ok(!existsSync(join(path, 'opt')))
  } finally {
    await remove()
  }
})
