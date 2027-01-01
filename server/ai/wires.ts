import type { AiKind, AiModel } from '../../shared/ai.ts'

const ANTHROPIC_VERSION = '2026-10-21'
const MOST_TOKENS = 16_000

export interface Place {
  kind: AiKind
  title: string
  url: string
  key: string
}

export interface Tool {
  name: string
  text: string
  schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
}

export type Input = Record<string, unknown>

export interface Call {
  id: string
  name: string
  input: Input | null
}

export interface Result {
  id: string
  name: string
  text: string
  failed: boolean
}

export type Turn = { kind: 'person'; text: string } | { kind: 'results'; results: Result[] } | { kind: 'model'; raw: unknown }

export interface Question {
  model: string
  system: string
  turns: Turn[]
  tools: Tool[]
  onText: (part: string) => void
  signal: AbortSignal
}

export interface Answer {
  raw: unknown
  calls: Call[]
  end: 'done' | 'long' | 'refused' | 'cut'
  input: number
  output: number
}

export type Dated = AiModel & { at: number }

export interface Wire {
  headers: (place: Place) => Record<string, string>
  request: (place: Place, question: Question) => { path: string; body: Record<string, unknown> }
  reader: (onText: Question['onText']) => { take: (event: unknown) => void; finish: () => Answer }
  whole?: (answer: unknown) => unknown
  listing: string
  models: (answer: unknown) => Dated[]
}

const bearer = ({ key }: Place): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {})
const marked = ({ text, failed }: Result) => (failed ? `Error: ${text}` : text)
const orNothing = <T>(list: T[]) => (list.length > 0 ? list : null)
const momentOf = (at: number | string | null | undefined) => (typeof at === 'number' ? at * 1000 : at ? Date.parse(at) || 0 : 0)

function inputOf(text: string | undefined): Input | null {
  try {
    const value = JSON.parse(text || '{}') as unknown
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Input) : null
  } catch {
    return null
  }
}

interface ClaudeUsage {
  input_tokens?: number
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
  output_tokens?: number
}
interface ClaudeBlock {
  type: string
  text?: string
  thinking?: string
  signature?: string
  id?: string
  name?: string
  input?: Input
}
interface ClaudeEvent {
  type: string
  index?: number
  message?: { usage?: ClaudeUsage }
  content_block?: ClaudeBlock
  delta?: { type?: string; text?: string; partial_json?: string; thinking?: string; signature?: string; stop_reason?: string | null }
  usage?: ClaudeUsage
}
interface ClaudeModel {
  id: string
  display_name?: string
  lifecycle?: string
  created_at?: string
}

const claude: Wire = {
  headers: ({ key }) => ({ 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION }),
  request: (_place, { model, system, turns, tools }) => ({
    path: 'messages',
    body: {
      model,
      max_tokens: MOST_TOKENS,
      stream: true,
      cache_control: { type: 'ephemeral' },
      system,
      tools: tools.map(({ name, text, schema }) => ({ name, description: text, input_schema: schema })),
      messages: turns.map((turn) => {
        if (turn.kind === 'model') return { role: 'assistant', content: turn.raw }
        if (turn.kind === 'person') return { role: 'user', content: [{ type: 'text', text: turn.text }] }
        return {
          role: 'user',
          content: turn.results.map(({ id, text, failed }) => ({
            type: 'tool_result',
            tool_use_id: id,
            content: text,
            ...(failed ? { is_error: true } : {}),
          })),
        }
      }),
    },
  }),
  reader(onText) {
    const blocks: ClaudeBlock[] = []
    const typed = new Map<ClaudeBlock, string>()
    const broken = new Set<ClaudeBlock>()
    let reason: string | null = null
    let input = 0
    let output = 0
    const count = (usage: ClaudeUsage | undefined) => {
      const { input_tokens: fresh = 0, cache_read_input_tokens: known, cache_creation_input_tokens: kept } = usage ?? {}
      input = Math.max(input, fresh + (known ?? 0) + (kept ?? 0))
      output = Math.max(output, usage?.output_tokens ?? 0)
    }
    return {
      take(given) {
        const event = given as ClaudeEvent
        const { delta } = event
        if (event.type === 'content_block_start') {
          blocks[event.index!] = { ...event.content_block! }
          if (event.content_block!.text) onText(event.content_block!.text)
          return
        }
        count(event.message?.usage ?? event.usage)
        if (event.type === 'message_delta') reason = delta?.stop_reason ?? reason
        const block = blocks[event.index ?? -1]
        if (!block) return
        if (event.type === 'content_block_stop' && block.type === 'tool_use') {
          const read = inputOf(typed.get(block))
          block.input = read ?? {}
          if (!read) broken.add(block)
        }
        if (delta?.type === 'text_delta') {
          block.text = (block.text ?? '') + (delta.text ?? '')
          onText(delta.text ?? '')
        }
        if (delta?.type === 'input_json_delta') typed.set(block, (typed.get(block) ?? '') + (delta.partial_json ?? ''))
        if (delta?.type === 'thinking_delta') block.thinking = (block.thinking ?? '') + (delta.thinking ?? '')
        if (delta?.type === 'signature_delta') block.signature = (block.signature ?? '') + (delta.signature ?? '')
      },
      finish() {
        const calling = reason === 'tool_use'
        return {
          raw: orNothing(blocks.filter(({ type, text }) => (type === 'text' ? text !== '' : calling))),
          calls: calling
            ? blocks.flatMap((block) =>
                block.type === 'tool_use' ? [{ id: block.id!, name: block.name!, input: broken.has(block) ? null : block.input! }] : [],
              )
            : [],
          end:
            reason === null
              ? 'cut'
              : reason === 'refusal'
                ? 'refused'
                : reason === 'max_tokens' || reason === 'model_context_window_exceeded'
                  ? 'long'
                  : 'done',
          input,
          output,
        }
      },
    }
  },
  listing: 'models?limit=1000',
  models: (answer) =>
    (answer as { data: ClaudeModel[] }).data.flatMap(({ id, display_name: title = id, lifecycle = 'active', created_at: at }) =>
      lifecycle === 'active' ? [{ id, title, at: momentOf(at) }] : [],
    ),
}

interface OpenItem {
  type: string
  call_id?: string
  name?: string
  arguments?: string
}
interface OpenEvent {
  type: string
  delta?: string
  output_index?: number
  item?: OpenItem
  response?: { usage?: { input_tokens?: number; output_tokens?: number } | null; incomplete_details?: { reason?: string } | null }
}
interface OpenModel {
  id: string
  created?: number
}

const NO_CHAT = /audio|realtime|image|tts|transcri|search|embed|instruct|moderation|chat-latest/

const responses: Wire = {
  headers: bearer,
  request: (_place, { model, system, turns, tools }) => ({
    path: 'responses',
    body: {
      model,
      instructions: system,
      store: false,
      stream: true,
      max_output_tokens: MOST_TOKENS,
      tools: tools.map(({ name, text, schema }) => ({ type: 'function', name, description: text, parameters: schema, strict: false })),
      input: turns.flatMap((turn): unknown[] => {
        if (turn.kind === 'model') return turn.raw as unknown[]
        if (turn.kind === 'person') return [{ role: 'user', content: turn.text }]
        return turn.results.map((result) => ({ type: 'function_call_output', call_id: result.id, output: marked(result) }))
      }),
    },
  }),
  reader(onText) {
    const items = new Map<number, OpenItem>()
    let end: Answer['end'] = 'done'
    let over = false
    let input = 0
    let output = 0
    return {
      take(given) {
        const { type, delta, item, output_index: index, response } = given as OpenEvent
        if (type === 'response.output_text.delta' || type === 'response.refusal.delta') onText(delta ?? '')
        if (type === 'response.refusal.delta') end = 'refused'
        if (type === 'response.output_item.done') items.set(index!, item!)
        if (type === 'response.incomplete') end = response?.incomplete_details?.reason === 'content_filter' ? 'refused' : 'long'
        if (type !== 'response.completed' && type !== 'response.incomplete') return
        over = true
        input = response?.usage?.input_tokens ?? 0
        output = response?.usage?.output_tokens ?? 0
      },
      finish() {
        const raw = [...items]
          .sort(([one], [other]) => one - other)
          .flatMap(([, item]) => (end === 'done' || item.type === 'message' ? [item] : []))
        return {
          raw: orNothing(raw),
          calls: raw.flatMap((item) =>
            item.type === 'function_call' ? [{ id: item.call_id!, name: item.name!, input: inputOf(item.arguments) }] : [],
          ),
          end: over ? end : 'cut',
          input,
          output,
        }
      },
    }
  },
  listing: 'models',
  models: (answer) =>
    (answer as { data: OpenModel[] }).data.flatMap(({ id, created }) =>
      /^(?:gpt-|o\d)/.test(id) && !NO_CHAT.test(id) ? [{ id, title: id, at: momentOf(created) }] : [],
    ),
}

interface GeminiPart {
  text?: string
  thought?: boolean
  thoughtSignature?: string
  functionCall?: { id?: string; name: string; args?: Input }
}
interface GeminiEvent {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[]
  promptFeedback?: { blockReason?: string }
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
}
interface GeminiModel {
  name: string
  displayName?: string
  supportedGenerationMethods?: string[]
}

const NO_TALK = /image|tts|audio|live|embed|computer|robotics/
const HELD_BACK = /^(?:SAFETY|RECITATION|BLOCKLIST|PROHIBITED_CONTENT|SPII|LANGUAGE)$/
const NAMELESS = 'ohne-'

const gemini: Wire = {
  headers: ({ key }) => ({ 'x-goog-api-key': key }),
  request: (_place, { model, system, turns, tools }) => ({
    path: `models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
    body: {
      systemInstruction: { parts: [{ text: system }] },
      generationConfig: { maxOutputTokens: MOST_TOKENS },
      tools: [{ functionDeclarations: tools.map(({ name, text, schema }) => ({ name, description: text, parametersJsonSchema: schema })) }],
      contents: turns.map((turn) => {
        if (turn.kind === 'model') return { role: 'model', parts: turn.raw }
        if (turn.kind === 'person') return { role: 'user', parts: [{ text: turn.text }] }
        return {
          role: 'user',
          parts: turn.results.map(({ id, name, text, failed }) => ({
            functionResponse: { ...(id.startsWith(NAMELESS) ? {} : { id }), name, response: { [failed ? 'error' : 'output']: text } },
          })),
        }
      }),
    },
  }),
  reader(onText) {
    const parts: GeminiPart[] = []
    let end: Answer['end'] = 'done'
    let usage: NonNullable<GeminiEvent['usageMetadata']> = {}
    return {
      take(given) {
        const { candidates, promptFeedback, usageMetadata } = given as GeminiEvent
        const { content, finishReason = '' } = candidates?.[0] ?? {}
        for (const part of content?.parts ?? []) {
          parts.push(part)
          if (part.text && !part.thought) onText(part.text)
        }
        if (finishReason === 'MAX_TOKENS') end = 'long'
        if (HELD_BACK.test(finishReason) || promptFeedback?.blockReason) end = 'refused'
        usage = usageMetadata ?? usage
      },
      finish: () => ({
        raw: orNothing(end === 'done' ? parts : parts.filter(({ text }) => text)),
        calls:
          end === 'done'
            ? parts.flatMap(({ functionCall: call }, index) =>
                call ? [{ id: call.id ?? `${NAMELESS}${index}`, name: call.name, input: call.args ?? {} }] : [],
              )
            : [],
        end,
        input: usage.promptTokenCount ?? 0,
        output: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
      }),
    }
  },
  listing: 'models?pageSize=1000',
  models: (answer) =>
    (answer as { models: GeminiModel[] }).models.flatMap(({ name, displayName, supportedGenerationMethods: ways = [] }, index) => {
      const id = name.replace(/^models\//, '')
      return id.startsWith('gemini-') && !NO_TALK.test(id) && ways.includes('generateContent')
        ? [{ id, title: displayName ?? id, at: -index }]
        : []
    }),
}

interface ChatPiece {
  index?: number
  id?: string
  function?: { name?: string; arguments?: string | Input }
}
interface ChatMessage {
  content?: string | { type?: string; text?: string }[] | null
  reasoning_content?: string | null
  reasoning_details?: unknown[]
  tool_calls?: ChatPiece[] | null
}
interface ChatUsage {
  prompt_tokens?: number
  completion_tokens?: number
}
interface ChatEvent {
  choices?: { delta?: ChatMessage; message?: ChatMessage; finish_reason?: string | null }[]
  usage?: ChatUsage | null
  x_groq?: { usage?: ChatUsage }
}
interface ChatModel {
  id: string
  name?: string | null
  created?: number | null
  capabilities?: { function_calling?: boolean } | null
  supported_parameters?: string[]
}

const EXTRAS: Partial<Record<AiKind, Record<string, unknown>>> = {
  openrouter: { max_tokens: MOST_TOKENS, stream_options: { include_usage: true } },
  ollama: { stream_options: { include_usage: true } },
}
const NO_WORDS = /embed|whisper|tts|moderation|guard|ocr|transcri|image/i
const wordsOf = (content: ChatMessage['content']) =>
  Array.isArray(content) ? content.map(({ type, text }) => (type === 'text' ? (text ?? '') : '')).join('') : (content ?? '')

const chat: Wire = {
  headers: bearer,
  request: ({ kind }, { model, system, turns, tools }) => ({
    path: 'chat/completions',
    body: {
      model,
      stream: true,
      ...EXTRAS[kind],
      tools: tools.map(({ name, text, schema }) => ({ type: 'function', function: { name, description: text, parameters: schema } })),
      messages: [
        { role: 'system', content: system },
        ...turns.flatMap((turn): unknown[] => {
          if (turn.kind === 'model') return [turn.raw]
          if (turn.kind === 'person') return [{ role: 'user', content: turn.text }]
          return turn.results.map((result) => ({ role: 'tool', tool_call_id: result.id, content: marked(result) }))
        }),
      ],
    },
  }),
  reader(onText) {
    const calls: { id: string; name: string; text: string }[] = []
    const details: unknown[] = []
    let words = ''
    let thoughts = ''
    let end: Answer['end'] = 'done'
    let usage: ChatUsage = {}
    const add = (piece: ChatPiece, place: number) => {
      const index = piece.index ?? place
      const known = calls[index]
      const given = piece.function?.arguments ?? ''
      const text = typeof given === 'string' ? given : JSON.stringify(given)
      if (known && (!piece.id || piece.id === known.id)) known.text += text
      else calls[known ? calls.length : index] = { id: piece.id ?? `ruf_${index}`, name: piece.function?.name ?? '', text }
    }
    return {
      take(given) {
        const event = given as ChatEvent
        usage = event.usage ?? event.x_groq?.usage ?? usage
        const [choice] = event.choices ?? []
        const { content, reasoning_content: thought, reasoning_details: more, tool_calls: pieces } = choice?.delta ?? {}
        const part = wordsOf(content)
        if (part) {
          words += part
          onText(part)
        }
        thoughts += thought ?? ''
        if (more) details.push(...more)
        pieces?.forEach(add)
        if (choice?.finish_reason === 'length') end = 'long'
        if (choice?.finish_reason === 'content_filter') end = 'refused'
      },
      finish() {
        const made = end === 'done' ? calls.filter(Boolean) : []
        const message = {
          role: 'assistant',
          content: words,
          ...(thoughts ? { reasoning_content: thoughts } : {}),
          ...(details.length > 0 ? { reasoning_details: details } : {}),
        }
        const tools = made.map(({ id, name, text }) => ({
          id,
          type: 'function',
          function: { name, arguments: inputOf(text) && text ? text : '{}' },
        }))
        return {
          raw: tools.length > 0 ? { ...message, tool_calls: tools } : words ? message : null,
          calls: made.map(({ id, name, text }) => ({ id, name, input: inputOf(text) })),
          end,
          input: usage.prompt_tokens ?? 0,
          output: usage.completion_tokens ?? 0,
        }
      },
    }
  },
  whole(answer) {
    const { choices, usage } = answer as ChatEvent
    return { usage, choices: choices?.map(({ message, finish_reason }) => ({ delta: message, finish_reason })) }
  },
  listing: 'models',
  models: (answer) =>
    (answer as { data: ChatModel[] }).data.flatMap(({ id, name, created, capabilities, supported_parameters: takes }) =>
      capabilities?.function_calling === false || takes?.includes('tools') === false || NO_WORDS.test(id)
        ? []
        : [{ id, title: name || id, at: momentOf(created) }],
    ),
}

export const WIRES: Record<AiKind, Wire> = {
  anthropic: claude,
  openai: responses,
  google: gemini,
  mistral: chat,
  deepseek: chat,
  groq: chat,
  openrouter: chat,
  ollama: chat,
  custom: chat,
}

export const FAVOURITES: Partial<Record<AiKind, RegExp>> = {
  anthropic: /^claude-sonnet-/,
  openai: /^gpt-[\d.]+-sol$/,
  google: /^gemini-helium$/,
  mistral: /^mistral-large-latest$/,
  deepseek: /pro$/,
  groq: /gpt-oss-120b$/,
  openrouter: /^anthropic\/claude-sonnet-[\d.]+$/,
}
