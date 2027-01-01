import { useRef, useState } from 'react'
import { ApiError, upload } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { complain, notify } from '../ui/overlay.tsx'

export function useUploads(path: (file: File) => string, done: () => void) {
  const [state, setState] = useState<{ name: string; share: number } | null>(null)
  const line = useRef(Promise.resolve())
  const send = async (files: File[]) => {
    const sent: string[] = []
    for (const file of files) {
      setState({ name: file.name, share: 0 })
      try {
        await upload('PUT', path(file), file, (share) => setState({ name: file.name, share }))
        sent.push(file.name)
      } catch (error) {
        complain(files.length === 1 ? (error as Error) : new Error(`${file.name}: ${(error as Error).message}`))
        if (!(error instanceof ApiError)) break
      }
    }
    setState(null)
    if (sent.length > 0)
      notify(sent.length === 1 ? t`Hochgeladen` : t`${sent.length} Dateien hochgeladen`, sent.length === 1 ? sent[0] : undefined)
    done()
  }
  return { state, start: (files: File[]) => (line.current = line.current.then(() => send(files))) }
}
