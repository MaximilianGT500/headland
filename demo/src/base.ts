import { m, type Text } from '@shared/speech.ts'
import type { Session } from '@shared/types.ts'
import { replyOf, serverOf } from './data.ts'

export const NOTE = m`Das ist nur eine Demo, hier wird nichts gespeichert.`

export class Refused extends Error {
  readonly status: number
  readonly text: Text

  constructor(status: number, text: Text) {
    super('refused')
    this.status = status
    this.text = text
  }
}

export type Work = (input: never, ...parts: string[]) => unknown
export const newId = () => Math.random().toString(36).slice(2, 10)
export const me = () => replyOf<Session>('session').me!.name
export const needRunning = (id: string) => {
  if (serverOf(id).state !== 'running') throw new Refused(409, m`Der Server läuft gerade nicht`)
}
