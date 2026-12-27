import { useState } from 'react'
import { upload } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { complain, notify } from '../ui/overlay.tsx'

export function useUploads(path: (file: File) => string, done: () => void) {
  const [state, setState] = useState<{ name: string; share: number } | null>(null)
  const start = async (files: File[]) => {
    try {
      for (const file of files) {
        setState({ name: file.name, share: 0 })
        await upload('PUT', path(file), file, (share) => setState({ name: file.name, share }))
      }
      notify(files.length === 1 ? t`Hochgeladen` : t`${files.length} Dateien hochgeladen`, files.length === 1 ? files[0]!.name : undefined)
    } catch (error) {
      complain(error as Error)
    } finally {
      setState(null)
      done()
    }
  }
  return { state, start }
}
