import { m, type Text } from './speech.ts'

export const AI_KINDS = ['anthropic', 'openai', 'google', 'mistral', 'deepseek', 'groq', 'openrouter', 'ollama', 'custom'] as const
export type AiKind = (typeof AI_KINDS)[number]

export interface AiKindInfo {
  title: string
  maker: Text
  url: string
  keys: string | null
  keyless: boolean
  own: boolean
}

export const AI_INFO: Record<AiKind, AiKindInfo> = {
  anthropic: {
    title: 'Claude',
    maker: 'Anthropic',
    url: 'https://api.anthropic.com/v1',
    keys: 'https://platform.claude.com/settings/keys',
    keyless: false,
    own: false,
  },
  openai: {
    title: 'GPT',
    maker: 'OpenAI',
    url: 'https://api.openai.com/v1',
    keys: 'https://platform.openai.com/api-keys',
    keyless: false,
    own: false,
  },
  google: {
    title: 'Gemini',
    maker: 'Google',
    url: 'https://generativelanguage.googleapis.com/v1beta',
    keys: 'https://aistudio.google.com/app/apikey',
    keyless: false,
    own: false,
  },
  mistral: {
    title: 'Mistral',
    maker: 'Mistral AI',
    url: 'https://api.mistral.ai/v1',
    keys: 'https://console.mistral.ai/api-keys',
    keyless: false,
    own: false,
  },
  deepseek: {
    title: 'DeepSeek',
    maker: 'DeepSeek',
    url: 'https://api.deepseek.com',
    keys: 'https://platform.deepseek.com/api_keys',
    keyless: false,
    own: false,
  },
  groq: {
    title: 'Groq',
    maker: 'Groq',
    url: 'https://api.groq.com/openai/v1',
    keys: 'https://console.groq.com/keys',
    keyless: false,
    own: false,
  },
  openrouter: {
    title: 'OpenRouter',
    maker: m`Viele Modelle mit einem Schlüssel`,
    url: 'https://openrouter.ai/api/v1',
    keys: 'https://openrouter.ai/settings/keys',
    keyless: false,
    own: false,
  },
  ollama: {
    title: 'Ollama',
    maker: m`Auf deinem eigenen Rechner`,
    url: 'http://host.docker.internal:11434/v1',
    keys: null,
    keyless: true,
    own: true,
  },
  custom: { title: m`Eigene Adresse`, maker: m`Alles, was wie OpenAI antwortet`, url: '', keys: null, keyless: true, own: true },
}

export type AiAudience = 'console' | 'staff'

export interface AiModel {
  id: string
  title: string
}

export interface AiService {
  id: string
  kind: AiKind
  title: string
  url: string
  model: AiModel
  hint: string
  problem: Text | null
}

export interface AiSettings {
  services: AiService[]
  audience: AiAudience
  limit: number
  days: { day: string; asks: number; input: number; output: number }[]
}

export interface AiReady {
  service: Pick<AiService, 'id' | 'title' | 'model' | 'kind'>
  left: number | null
  talk: string | null
}

export type AiChange =
  | { kind: 'memory'; memory: number; before: number }
  | { kind: 'java'; java: number | null; before: number | null }
  | { kind: 'flags'; flags: string; before: string }
  | { kind: 'property'; key: string; value: string; before: string | null }
  | { kind: 'rule'; key: string; value: string; before: string | null }
  | { kind: 'edit'; path: string; before: string; after: string; fresh: boolean }
  | { kind: 'rename'; path: string; name: string }
  | { kind: 'toggle'; path: string; name: string; on: boolean }
  | { kind: 'remove'; path: string; name: string }
  | { kind: 'update'; path: string; name: string; from: string | null; to: string }
  | { kind: 'install'; project: string; release: string | null; name: string; number: string | null }
  | { kind: 'software'; version: string; loader: string | null; before: string }
  | { kind: 'command'; text: string }

export type AiMark = 'open' | 'busy' | 'done' | 'failed'
export type AiStep = AiChange & { mark: AiMark; error: Text | null }

export interface AiPlan {
  id: string
  title: string
  reason: string
  steps: AiStep[]
  restart: boolean
  state: 'open' | 'busy' | 'done' | 'failed' | 'declined'
  stage: Text | null
  backup: string | null
  error: Text | null
}

export type AiPart =
  | { kind: 'text'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'look'; what: Text; mark: AiMark }
  | { kind: 'plan'; plan: AiPlan }

export interface AiMessage {
  id: number
  from: 'person' | 'ai'
  at: number
  parts: AiPart[]
}

export interface AiTalk {
  id: string
  server: string
  service: string
  model: string
  busy: boolean
  error: Text | null
  messages: AiMessage[]
}
