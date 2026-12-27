import { createSpeech, inner, m, type Text } from '../shared/speech.ts'
import { inOwn } from './speech.ts'

const german = createSpeech('de')

export class Spoken extends Error {
  readonly text: Text

  constructor(text: Text, options?: ErrorOptions) {
    super(german.say(text), options)
    this.text = text
  }
}

export class Refusal extends Spoken {
  readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 429 | 502 | 503
  readonly fields: Record<string, Text> | undefined

  constructor(status: Refusal['status'], text: Text, fields?: Record<string, Text>) {
    super(text)
    this.status = status
    this.fields = fields
  }
}

export const missing = (what: Text) => new Refusal(404, m`${inner(what)} gibt es nicht mehr`)
export const textOf = (error: unknown): Text =>
  error instanceof Spoken ? error.text : m`${error instanceof Error ? error.message : String(error)}`
export const reasonOf = (error: unknown) => inOwn(textOf(error))
