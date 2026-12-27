import { randomUUID } from 'node:crypto'

type Json = Record<string, unknown>

export interface HeardResult {
  name: string
  text: string
  failed: boolean
}
export interface Heard {
  provider: string
  model: string
  system: string
  asked: string[]
  results: HeardResult[][]
  tools: string[]
}
export type Said = { text: string } | { call: string; input: Json }
export type Brain = (heard: Heard) => Said[] | Promise<Said[]>

export const MIND_KEY = 'sk-probe-0123456789abcdef'

interface Frame {
  event?: string
  data: unknown
}
interface Mind {
  models: unknown
  check: (path: string, body: Json) => string | null
  hear: (path: string, body: Json) => Omit<Heard, 'provider'>
  say: (said: Said[], body: Json) => Frame[]
  end?: string
}

const sse = (frames: Frame[], end: string | undefined, pause: number) =>
  new Response(
    new ReadableStream<Uint8Array>({
      async start(stream) {
        const encoder = new TextEncoder()
        for (const { event, data } of frames) {
          if (pause > 0) await new Promise((done) => setTimeout(done, pause))
          stream.enqueue(encoder.encode(`${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`))
        }
        if (end) stream.enqueue(encoder.encode(`data: ${end}\n\n`))
        stream.close()
      },
    }),
    { headers: { 'content-type': 'text/event-stream; charset=utf-8' } },
  )
const refuse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const pieces = (text: string) => text.match(/[\s\S]{1,9}/g) ?? []
const extra = (body: Json, known: string[]) => Object.keys(body).find((key) => !known.includes(key))
const listOf = (value: unknown) => (Array.isArray(value) ? (value as Json[]) : [])
const words = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))

const claudeMind = (): Mind => {
  const thoughts = new Set<string>()
  const blocksOf = (message: Json) =>
    typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : listOf(message.content)
  return {
    models: {
      data: [
        { type: 'model', id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', created_at: '2026-12-01T00:00:00Z', lifecycle: 'active' },
        {
          type: 'model',
          id: 'claude-sonnet-5-6',
          display_name: 'Claude Sonnet 5.6',
          created_at: '2026-11-20T00:00:00Z',
          lifecycle: 'active',
        },
        {
          type: 'model',
          id: 'claude-opus-4-1',
          display_name: 'Claude Opus 4.1',
          created_at: '2025-08-05T00:00:00Z',
          lifecycle: 'deprecated',
        },
      ],
      has_more: false,
    },
    check(_path, body) {
      const strange = extra(body, ['model', 'max_tokens', 'messages', 'system', 'tools', 'stream', 'cache_control'])
      if (strange) return `${strange}: Extra inputs are not permitted`
      if (!Number.isInteger(body.max_tokens)) return 'max_tokens: Field required'
      const messages = listOf(body.messages)
      if (messages[0]?.role !== 'user' || messages.at(-1)?.role !== 'user')
        return 'messages: the conversation must begin and end with a user message'
      for (const [index, message] of messages.entries()) {
        const blocks = blocksOf(message)
        if (blocks.length === 0) return `messages.${index}: content must not be empty`
        if (blocks.some(({ type, text }) => type === 'text' && !text)) return `messages.${index}: text content blocks must be non-empty`
        if (blocks.some(({ type, signature }) => type === 'thinking' && !thoughts.has(signature as string)))
          return `messages.${index}: Invalid signature in thinking block`
        const calls = blocks.filter(({ type }) => type === 'tool_use').map(({ id }) => id)
        const answers = messages[index + 1] ? blocksOf(messages[index + 1]!).filter(({ type }) => type === 'tool_result') : []
        if (calls.length > 0 && !calls.every((id) => answers.some(({ tool_use_id }) => tool_use_id === id)))
          return `messages.${index}: tool_use ids were found without tool_result blocks immediately after: ${calls.join(', ')}`
        const before = index > 0 ? blocksOf(messages[index - 1]!).filter(({ type }) => type === 'tool_use') : []
        if (blocks.some(({ type, tool_use_id }) => type === 'tool_result' && !before.some(({ id }) => id === tool_use_id)))
          return `messages.${index}: unexpected tool_use_id found in tool_result blocks`
        if (before.length > 0 && !blocks.some(({ type }) => type === 'thinking') && message.role === 'assistant')
          return 'messages: roles must alternate'
      }
      for (const { name, input_schema: schema } of listOf(body.tools))
        if (!/^[\w-]{1,128}$/.test(String(name)) || (schema as Json | undefined)?.type !== 'object')
          return 'tools: input_schema.type must be object'
      return null
    },
    hear(_path, body) {
      const names = new Map<unknown, string>()
      const messages = listOf(body.messages)
      for (const message of messages)
        for (const { type, id, name } of blocksOf(message)) if (type === 'tool_use') names.set(id, String(name))
      return {
        model: String(body.model),
        system: String(body.system),
        tools: listOf(body.tools).map(({ name }) => String(name)),
        asked: messages
          .filter(({ role }) => role === 'user')
          .flatMap((message) => blocksOf(message).flatMap(({ type, text }) => (type === 'text' ? [String(text)] : []))),
        results: messages.flatMap((message) => {
          const found = blocksOf(message).filter(({ type }) => type === 'tool_result')
          return found.length > 0
            ? [
                found.map(({ tool_use_id, content, is_error }) => ({
                  name: names.get(tool_use_id) ?? '',
                  text: words(content),
                  failed: is_error === true,
                })),
              ]
            : []
        }),
      }
    },
    say(said) {
      const signature = randomUUID()
      thoughts.add(signature)
      const frames: Frame[] = []
      const add = (type: string, data: Json = {}) => frames.push({ event: type, data: { type, ...data } })
      add('message_start', {
        message: {
          id: `msg_${randomUUID()}`,
          role: 'assistant',
          content: [],
          usage: { input_tokens: 900, cache_read_input_tokens: 100, output_tokens: 1 },
        },
      })
      add('ping')
      add('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } })
      add('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature } })
      add('content_block_stop', { index: 0 })
      said.forEach((entry, place) => {
        const index = place + 1
        if ('text' in entry) {
          add('content_block_start', { index, content_block: { type: 'text', text: '' } })
          for (const text of pieces(entry.text)) add('content_block_delta', { index, delta: { type: 'text_delta', text } })
        } else {
          add('content_block_start', {
            index,
            content_block: { type: 'tool_use', id: `toolu_${randomUUID()}`, name: entry.call, input: {} },
          })
          for (const part of pieces(JSON.stringify(entry.input)))
            add('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: part } })
        }
        add('content_block_stop', { index })
      })
      add('message_delta', {
        delta: { stop_reason: said.some((entry) => 'call' in entry) ? 'tool_use' : 'end_turn', stop_sequence: null },
        usage: { output_tokens: 200 },
      })
      add('message_stop')
      return frames
    },
  }
}

const openMind = (): Mind => {
  const thoughts = new Set<unknown>()
  return {
    models: {
      object: 'list',
      data: ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6-luna', 'gpt-realtime-2.1', 'text-embedding-3-large', 'gpt-image-2'].map(
        (id, index) => ({
          id,
          object: 'model',
          created: 1_790_000_000 - index,
        }),
      ),
    },
    check(_path, body) {
      const strange = extra(body, ['model', 'instructions', 'input', 'tools', 'stream', 'store', 'max_output_tokens'])
      if (strange) return `Unknown parameter: '${strange}'.`
      const items = listOf(body.input)
      const calls = items.filter(({ type }) => type === 'function_call').map(({ call_id }) => call_id)
      const outputs = items.filter(({ type }) => type === 'function_call_output').map(({ call_id }) => call_id)
      const open = calls.find((id) => !outputs.includes(id))
      if (open) return `No tool output found for function call ${String(open)}.`
      const lost = outputs.find((id) => !calls.includes(id))
      if (lost) return `No tool call found for function call output with call_id ${String(lost)}.`
      for (const [index, { type, encrypted_content: sealed }] of items.entries()) {
        if (type !== 'reasoning') continue
        if (!thoughts.has(sealed)) return 'The encrypted content could not be verified.'
        if (!['message', 'function_call'].includes(String(items[index + 1]?.type)))
          return "Item of type 'reasoning' was provided without its required following item."
      }
      if (
        listOf(body.tools).some(
          ({ type, name, parameters, strict }) => type !== 'function' || !name || !parameters || typeof strict !== 'boolean',
        )
      )
        return "Missing required parameter: 'tools[0].name'."
      return null
    },
    hear(_path, body) {
      const items = listOf(body.input)
      const names = new Map(
        items.flatMap(({ type, call_id, name }) => (type === 'function_call' ? [[call_id, String(name)] as const] : [])),
      )
      const results: HeardResult[][] = []
      items.forEach(({ type, call_id, output }, index) => {
        if (type !== 'function_call_output') return
        if (items[index - 1]?.type !== 'function_call_output') results.push([])
        results.at(-1)!.push({ name: names.get(call_id) ?? '', text: words(output), failed: words(output).startsWith('Error: ') })
      })
      return {
        model: String(body.model),
        system: String(body.instructions),
        tools: listOf(body.tools).map(({ name }) => String(name)),
        asked: items.flatMap(({ role, content }) => (role === 'user' ? [words(content)] : [])),
        results,
      }
    },
    say(said) {
      const sealed = randomUUID()
      thoughts.add(sealed)
      const frames: Frame[] = []
      let sequence = 0
      const add = (type: string, data: Json) => frames.push({ event: type, data: { type, sequence_number: sequence++, ...data } })
      add('response.created', { response: { id: 'resp_1', status: 'in_progress', error: null } })
      const reasoning = { type: 'reasoning', id: `rs_${randomUUID()}`, summary: [], encrypted_content: sealed }
      add('response.output_item.added', { output_index: 0, item: { ...reasoning, encrypted_content: '' } })
      add('response.output_item.done', { output_index: 0, item: reasoning })
      said.forEach((entry, place) => {
        const index = place + 1
        if ('text' in entry) {
          const id = `msg_${randomUUID()}`
          add('response.output_item.added', { output_index: index, item: { type: 'message', id, role: 'assistant', content: [] } })
          for (const delta of pieces(entry.text))
            add('response.output_text.delta', { output_index: index, item_id: id, content_index: 0, delta })
          add('response.output_item.done', {
            output_index: index,
            item: {
              type: 'message',
              id,
              role: 'assistant',
              status: 'completed',
              content: [{ type: 'output_text', text: entry.text, annotations: [] }],
            },
          })
        } else {
          const call = { type: 'function_call', id: `fc_${randomUUID()}`, call_id: `call_${randomUUID()}`, name: entry.call }
          add('response.output_item.added', { output_index: index, item: { ...call, arguments: '' } })
          for (const delta of pieces(JSON.stringify(entry.input)))
            add('response.function_call_arguments.delta', { output_index: index, item_id: call.id, delta })
          add('response.output_item.done', {
            output_index: index,
            item: { ...call, arguments: JSON.stringify(entry.input), status: 'completed' },
          })
        }
      })
      add('response.completed', {
        response: { id: 'resp_1', status: 'completed', error: null, usage: { input_tokens: 1000, output_tokens: 200, total_tokens: 1200 } },
      })
      return frames
    },
  }
}

const geminiMind = (): Mind => {
  const signatures = new Set<unknown>()
  const partsOf = (content: Json) => listOf(content.parts)
  return {
    models: {
      models: [
        { name: 'models/gemini-4-carbon', displayName: 'Gemini 4 Carbon', supportedGenerationMethods: ['generateContent', 'countTokens'] },
        { name: 'models/gemini-helium', displayName: 'Gemini Helium', supportedGenerationMethods: ['generateContent', 'countTokens'] },
        { name: 'models/gemini-embedding-2', displayName: 'Gemini Embedding 2', supportedGenerationMethods: ['embedContent'] },
      ],
    },
    check(path, body) {
      if (!/\/models\/[\w.-]+:streamGenerateContent$/.test(path)) return 'Not found'
      const strange = extra(body, ['systemInstruction', 'contents', 'tools', 'generationConfig'])
      if (strange) return `Invalid JSON payload received. Unknown name "${strange}": Cannot find field.`
      const contents = listOf(body.contents)
      if (contents.at(-1)?.role !== 'user') return 'Please ensure that the conversation ends with a user turn.'
      for (const [index, content] of contents.entries()) {
        const calls = partsOf(content).filter(({ functionCall }) => functionCall)
        if (calls.length === 0) continue
        if (!signatures.has(calls[0]!.thoughtSignature)) return 'Function call is missing a thought_signature in functionCall parts.'
        const answers = partsOf(contents[index + 1] ?? {}).filter(({ functionResponse }) => functionResponse)
        if (answers.length !== calls.length || partsOf(contents[index + 1]!).length !== answers.length)
          return 'Please ensure that the number of function response parts is equal to the number of function call parts of the function call turn.'
      }
      const declared = listOf(body.tools).flatMap((tool) => listOf(tool.functionDeclarations))
      return declared.every(({ name, parametersJsonSchema }) => name && parametersJsonSchema)
        ? null
        : 'functionDeclarations: parameters missing'
    },
    hear(path, body) {
      const contents = listOf(body.contents)
      return {
        model: /models\/([^:]+)/.exec(path)![1]!,
        system: words(partsOf(body.systemInstruction as Json)[0]?.text),
        tools: listOf(body.tools).flatMap((tool) => listOf(tool.functionDeclarations).map(({ name }) => String(name))),
        asked: contents.flatMap((content) =>
          content.role === 'user' ? partsOf(content).flatMap(({ text }) => (text ? [String(text)] : [])) : [],
        ),
        results: contents.flatMap((content) => {
          const found = partsOf(content).flatMap(({ functionResponse }) =>
            functionResponse ? [functionResponse as { name: string; response: Json }] : [],
          )
          return found.length > 0
            ? [found.map(({ name, response }) => ({ name, text: words(response.output ?? response.error), failed: 'error' in response }))]
            : []
        }),
      }
    },
    say(said) {
      const signature = randomUUID()
      signatures.add(signature)
      let signed = false
      const frames = said.flatMap((entry): Frame[] => {
        if ('text' in entry)
          return pieces(entry.text).map((text) => ({ data: { candidates: [{ content: { role: 'model', parts: [{ text }] }, index: 0 }] } }))
        const part = {
          functionCall: { name: entry.call, args: entry.input, id: randomUUID().slice(0, 8) },
          ...(signed ? {} : { thoughtSignature: signature }),
        }
        signed = true
        return [{ data: { candidates: [{ content: { role: 'model', parts: [part] }, index: 0 }] } }]
      })
      return [
        ...frames,
        {
          data: {
            candidates: [{ content: { role: 'model', parts: [{ text: '' }] }, finishReason: 'STOP', index: 0 }],
            usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 150, thoughtsTokenCount: 50, totalTokenCount: 1200 },
          },
        },
      ]
    },
  }
}

interface ChatHabits {
  models: unknown
  known: string[]
  strict?: boolean
  thinks?: boolean
  usage?: 'asked' | 'groq' | 'always'
  whole?: boolean
}

const chatMind = ({ models, known, strict = false, thinks = false, usage = 'always', whole = false }: ChatHabits): Mind => {
  const thoughts = new Set<unknown>()
  return {
    models,
    end: '[DONE]',
    check(_path, body) {
      const strange = extra(body, ['model', 'messages', 'tools', 'stream', ...known])
      if (strange) return `Extra inputs are not permitted: ${strange}`
      const messages = listOf(body.messages)
      if (messages[0]?.role !== 'system') return 'Expected the first message to be the system message'
      if (!['user', 'tool'].includes(String(messages.at(-1)?.role))) return 'Expected last role User or Tool'
      for (const [index, { role, content, tool_calls, reasoning_content }] of messages.entries()) {
        const before = messages[index - 1]
        if (role === 'assistant' && !content && !tool_calls)
          return 'Assistant message must have either content or tool_calls, but not none.'
        if (strict && role === 'user' && before?.role === 'tool') return "Unexpected role 'user' after role 'tool'"
        if (thinks && role === 'assistant' && !thoughts.has(reasoning_content))
          return 'The reasoning_content in the thinking mode must be passed back to the API.'
        const ids = listOf(tool_calls).map(({ id }) => id)
        const answers = messages.slice(index + 1, index + 1 + ids.length)
        if (ids.some((id) => !answers.some((answer) => answer.role === 'tool' && answer.tool_call_id === id)))
          return "An assistant message with 'tool_calls' must be followed by tool messages responding to each 'tool_call_id'."
      }
      return null
    },
    hear(_path, body) {
      const messages = listOf(body.messages)
      const names = new Map(
        messages.flatMap(({ tool_calls }) => listOf(tool_calls).map((call) => [call.id, String((call.function as Json).name)] as const)),
      )
      const results: HeardResult[][] = []
      messages.forEach(({ role, tool_call_id, content }, index) => {
        if (role !== 'tool') return
        if (messages[index - 1]?.role !== 'tool') results.push([])
        results.at(-1)!.push({ name: names.get(tool_call_id) ?? '', text: words(content), failed: words(content).startsWith('Error: ') })
      })
      return {
        model: String(body.model),
        system: words(messages[0]!.content),
        tools: listOf(body.tools).map((tool) => String((tool.function as Json).name)),
        asked: messages.flatMap(({ role, content }) => (role === 'user' ? [words(content)] : [])),
        results,
      }
    },
    say(said, body) {
      const counted = { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200 }
      const shell = { id: 'cmpl-1', object: 'chat.completion.chunk', model: body.model }
      const tools = said.filter((entry) => 'call' in entry)
      const thought = `Gedanke ${randomUUID()}`
      thoughts.add(thought)
      const calls = tools.map((entry, index) => ({
        index,
        id: randomUUID().replaceAll('-', '').slice(0, 9),
        type: 'function',
        function: { name: entry.call, arguments: JSON.stringify(entry.input) },
      }))
      const finish = tools.length > 0 ? 'tool_calls' : 'stop'
      if (whole) {
        const content = said.map((entry) => ('text' in entry ? entry.text : '')).join('')
        return [
          {
            data: {
              ...shell,
              usage: counted,
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content, ...(calls.length > 0 ? { tool_calls: calls } : {}) },
                  finish_reason: finish,
                },
              ],
            },
          },
        ]
      }
      const chunk = (delta: Json, reason: string | null = null, more: Json = {}): Frame => ({
        data: { ...shell, choices: [{ index: 0, delta, finish_reason: reason }], ...more },
      })
      const asked = (body.stream_options as Json | undefined)?.include_usage === true
      return [
        chunk({ role: 'assistant', content: strict ? [{ type: 'thinking', thinking: [{ type: 'text', text: 'Hm' }] }] : '' }),
        ...(thinks ? [chunk({ reasoning_content: thought.slice(0, 10) }), chunk({ reasoning_content: thought.slice(10) })] : []),
        ...said.flatMap((entry) =>
          'text' in entry ? pieces(entry.text).map((text) => chunk({ content: strict ? [{ type: 'text', text }] : text })) : [],
        ),
        ...calls.flatMap((call) =>
          strict
            ? [chunk({ content: '', tool_calls: [call] })]
            : [
                chunk({ tool_calls: [{ ...call, function: { name: call.function.name, arguments: '' } }] }),
                ...pieces(call.function.arguments).map((text) =>
                  chunk({ tool_calls: [{ index: call.index, function: { arguments: text } }] }),
                ),
              ],
        ),
        chunk({}, finish, usage === 'always' ? { usage: counted } : usage === 'groq' ? { x_groq: { usage: counted } } : {}),
        ...(usage === 'asked' && asked ? [{ data: { ...shell, choices: [], usage: counted } }] : []),
      ]
    },
  }
}

const chatModels = (...ids: string[]) => ({
  object: 'list',
  data: ids.map((id, index) => ({ id, object: 'model', created: 1_790_000_000 - index })),
})

const MINDS: [provider: string, base: string, make: () => Mind][] = [
  ['anthropic', 'https://api.anthropic.com/v1/', claudeMind],
  ['openai', 'https://api.openai.com/v1/', openMind],
  ['google', 'https://generativelanguage.googleapis.com/v1beta/', geminiMind],
  [
    'mistral',
    'https://api.mistral.ai/v1/',
    () =>
      chatMind({
        strict: true,
        known: ['max_tokens', 'temperature', 'tool_choice', 'parallel_tool_calls'],
        models: {
          object: 'list',
          data: [
            { id: 'mistral-embed', created: 1_780_000_000, capabilities: { completion_chat: false, function_calling: false } },
            {
              id: 'mistral-large-latest',
              created: 1_790_000_000,
              name: 'Mistral Large',
              capabilities: { completion_chat: true, function_calling: true },
            },
          ],
        },
      }),
  ],
  [
    'deepseek',
    'https://api.deepseek.com/',
    () => chatMind({ thinks: true, known: ['max_tokens'], models: chatModels('deepseek-flash', 'deepseek-v4-pro') }),
  ],
  [
    'groq',
    'https://api.groq.com/openai/v1/',
    () => chatMind({ usage: 'groq', known: ['max_completion_tokens'], models: chatModels('whisper-large-v3', 'openai/gpt-oss-120b') }),
  ],
  [
    'openrouter',
    'https://openrouter.ai/api/v1/',
    () =>
      chatMind({
        usage: 'asked',
        known: ['max_tokens', 'stream_options'],
        models: {
          data: [
            {
              id: 'anthropic/claude-sonnet-5.6',
              name: 'Anthropic: Claude Sonnet 5.6',
              created: 1_790_000_000,
              supported_parameters: ['tools', 'max_tokens'],
            },
            { id: 'probe/ohne-werkzeuge', name: 'Ohne Werkzeuge', created: 1_795_000_000, supported_parameters: ['max_tokens'] },
          ],
        },
      }),
  ],
  [
    'ollama',
    'http://host.docker.internal:11434/v1/',
    () => chatMind({ usage: 'asked', known: ['stream_options'], models: chatModels('gemma4:31b') }),
  ],
  ['custom', 'https://ki.example.com/v1/', () => chatMind({ whole: true, known: [], models: chatModels('hausmodell') })],
  ['custom', 'https://ki.example/v1/', () => chatMind({ known: [], models: chatModels('beispiel') })],
]

const KEYLESS = new Set(['ollama', 'custom'])

export interface Minds {
  brain: Brain
  heard: Heard[]
  pause: number
  fail: ((provider: string) => { status: number; body: unknown } | null) | null
  answer: (url: URL, method: string, body: Json | null, headers: Headers) => Promise<Response | null>
}

export function createMinds(brain: Brain): Minds {
  const minds = MINDS.map(([provider, base, make]) => ({ provider, base, mind: make() }))
  const keyOf = (headers: Headers) =>
    headers.get('x-api-key') ?? headers.get('x-goog-api-key') ?? headers.get('authorization')?.replace(/^Bearer /, '') ?? null
  const state: Minds = {
    brain,
    heard: [],
    pause: 0,
    fail: null,
    async answer(url, method, body, headers) {
      const found = minds.find(({ base }) => url.href.startsWith(base))
      if (!found) return null
      const { provider, base, mind } = found
      const path = url.pathname.slice(new URL(base).pathname.length - 1)
      const listing = method === 'GET' && path === '/models'
      if (!(provider === 'openrouter' && listing) && keyOf(headers) !== MIND_KEY && !(KEYLESS.has(provider) && keyOf(headers) === null))
        return provider === 'google'
          ? refuse(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } })
          : refuse(
              401,
              provider === 'anthropic'
                ? { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }
                : { error: { message: 'Incorrect API key provided', code: 'invalid_api_key' } },
            )
      if (provider === 'anthropic' && !['2023-01-01', '2023-06-01', '2026-10-21'].includes(headers.get('anthropic-version') ?? ''))
        return refuse(400, { type: 'error', error: { type: 'invalid_request_error', message: 'anthropic-version: header is required' } })
      if (listing) return refuse(200, mind.models)
      if (method === 'GET' && provider === 'openrouter' && path === '/key')
        return refuse(200, { data: { label: 'probe', usage: 0, limit: null } })
      const failing = state.fail?.(provider)
      if (failing) return refuse(failing.status, failing.body)
      if (method !== 'POST' || !body) return refuse(404, { error: { message: 'Not found' } })
      const problem = mind.check(path, body)
      if (problem) return refuse(400, { type: 'error', error: { type: 'invalid_request_error', message: problem } })
      const heard: Heard = { provider, ...mind.hear(path, body) }
      state.heard.push(structuredClone(heard))
      const said = await state.brain(heard)
      const frames = mind.say(said, body)
      const only = frames[0]?.data as { choices?: { message?: unknown }[] } | undefined
      return only?.choices?.[0]?.message ? refuse(200, only) : sse(frames, mind.end, state.pause)
    },
  }
  return state
}
