import { m } from '@shared/speech.ts'
import type { ContentFile, ContentState, FileContent, FileEntry, Hits, InstallPreview, Release, Verdict } from '@shared/types.ts'
import { NOTE, Refused, type Work } from './base.ts'
import { keyOf, recording, replyOf } from './data.ts'
import { changed, work } from './wire.ts'

interface Wish {
  source: ContentFile['source']
  project: string
  release: string | null
}

const listKey = (id: string, path: string) => keyOf(`servers/${id}/files`, new URLSearchParams(path ? { path } : {}))
const folderOf = (path: string) => path.split('/').slice(0, -1).join('/')
const fileOf = (path: string) => path.split('/').at(-1)!

export function saveText(id: string, { path, text }: { path: string; text: string }): FileContent {
  const saved = { path, text, size: new Blob([text]).size, changedAt: Date.now() }
  recording.replies[keyOf(`servers/${id}/files/text`, new URLSearchParams({ path }))] = saved
  recording.replies[keyOf(`servers/${id}/files/history`, new URLSearchParams({ path }))] ??= []
  const list = replyOf<FileEntry[]>(listKey(id, folderOf(path)))
  const entry = list.find(({ name }) => name === fileOf(path))
  if (entry) Object.assign(entry, { size: saved.size, changedAt: saved.changedAt })
  else list.push({ name: fileOf(path), folder: false, size: saved.size, changedAt: saved.changedAt, text: true })
  return saved
}

export function makeFolder(id: string, { path, name }: { path: string; name: string }) {
  replyOf<FileEntry[]>(listKey(id, path)).push({ name, folder: true, size: 0, changedAt: Date.now(), text: false })
  recording.replies[listKey(id, path ? `${path}/${name}` : name)] = []
}

function removeFiles(id: string, { paths }: { paths: string[] }) {
  for (const path of paths) {
    const list = replyOf<FileEntry[]>(listKey(id, folderOf(path)))
    list.splice(
      list.findIndex(({ name }) => name === fileOf(path)),
      1,
    )
  }
}

const contentOf = (id: string) => replyOf<ContentState>(`servers/${id}/content`)

function toggle(id: string, { paths, on }: { paths: string[]; on: boolean }) {
  for (const file of contentOf(id).files) if (paths.includes(file.path)) file.enabled = on
}

function removeContent(id: string, { paths }: { paths: string[] }) {
  const content = contentOf(id)
  content.files = content.files.filter(({ path }) => !paths.includes(path))
}

function updateContent(id: string, { paths, careful }: { paths: string[]; careful?: boolean }) {
  const chosen = contentOf(id).files.filter((file) => file.update && (paths.length === 0 || paths.includes(file.path)))
  const number = { n: chosen.length, one: m`Update`, many: m`Updates` }
  const trial = [m`Eine Kopie ohne Welten wird angelegt`, m`Probelauf ${1}: ${m`so wie jetzt`}`, m`Probelauf ${2}: ${m`${number}`}`]
  return work(
    id,
    m`Updates installieren`,
    [...(careful ? trial : []), m`Lädt herunter`, m`Tauscht die Dateien`],
    () => {
      for (const file of chosen) Object.assign(file, { version: file.update!.number, update: null })
      if (careful)
        recording.replies[`servers/${id}/content/verdict`] = {
          at: Date.now(),
          kind: 'updates',
          files: [],
          rest: chosen.length,
          solved: true,
          runs: 2,
          seconds: 48,
        } satisfies Verdict
      changed(`servers/${id}/content`)
    },
    careful ? 6 : 2.5,
  )
}

export function addContent(id: string, { source, project }: Pick<Wish, 'source' | 'project'>, version?: string) {
  const hit = replyOf<Hits['hits'][number]>(`market/${source}/${project}`)
  const release = replyOf<Release[]>(`market/${source}/${project}/releases`)[0]!
  const { files } = contentOf(id)
  const kind = files[0]?.kind ?? 'plugin'
  if (!files.some((file) => file.project === project))
    files.push({
      path: `${kind}s/${hit.slug}-${release.number}.jar`,
      file: `${hit.slug}-${release.number}.jar`,
      name: hit.title,
      id: hit.slug,
      version: version ?? release.number,
      text: hit.text,
      enabled: true,
      size: release.size,
      kind,
      source,
      project,
      side: hit.side,
      page: hit.page,
      icon: hit.icon,
      update: null,
      needs: [],
    })
  changed(`servers/${id}/content`)
}

function install(id: string, { source, project }: Wish) {
  const hit = replyOf<Hits['hits'][number] | undefined>(`market/${source}/${project}`)
  const preview = replyOf<InstallPreview | undefined>(`servers/${id}/content/preview ${JSON.stringify({ source, project, release: null })}`)
  if (!hit || !preview) throw new Refused(400, NOTE)
  return work(id, m`${hit.title} installieren`, [m`Lädt herunter`, m`Legt die Dateien ab`], () => addContent(id, { source, project }))
}

export const FILES: Record<string, Work> = {
  'PUT servers/*/files/text': (input: { path: string; text: string }, id) => saveText(id!, input),
  'POST servers/*/files/folder': (input: { path: string; name: string }, id) => makeFolder(id!, input),
  'POST servers/*/files/remove': (input: { paths: string[] }, id) => removeFiles(id!, input),
  'POST servers/*/content': (input: Wish, id) => install(id!, input),
  'POST servers/*/content/check': (_: unknown, id) => ({ count: contentOf(id!).files.filter(({ update }) => update).length }),
  'POST servers/*/content/toggle': (input: { paths: string[]; on: boolean }, id) => toggle(id!, input),
  'POST servers/*/content/remove': (input: { paths: string[] }, id) => removeContent(id!, input),
  'POST servers/*/content/update': (input: { paths: string[]; careful?: boolean }, id) => updateContent(id!, input),
}
