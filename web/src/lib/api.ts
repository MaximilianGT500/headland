import { QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ErrorBody } from '@shared/types.ts'
import { say, t } from './i18n.ts'

const outside = {
  picture: (path: string) => `/api/${path}`,
  save: (path: string) => Object.assign(document.createElement('a'), { href: `/api/${path}`, download: '' }).click(),
  link: (path: string) => `${location.origin}${path}`,
  bytes: async (path: string): Promise<Uint8Array> => {
    const response = await fetch(`/api/${path}`)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return new Uint8Array(await response.arrayBuffer())
  },
}
export const replaceOutside = (next: Partial<typeof outside>) => Object.assign(outside, next)
export const pictureOf = (path: string) => outside.picture(path)
export const saveFile = (path: string) => outside.save(path)
export const linkTo = (path: string) => outside.link(path)
export const bytesOf = (path: string) => outside.bytes(path)

export type QueryParams = Record<string, string | number | undefined>

export class ApiError extends Error {
  readonly status: number
  readonly fields: Record<string, string>

  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(message)
    this.status = status
    this.fields = fields
  }
}

export const fieldsOf = (error: Error | null): Record<string, string> => (error instanceof ApiError ? error.fields : {})

const refused = (status: number, body: Partial<ErrorBody> | null) =>
  new ApiError(
    status,
    say(body?.text ?? body?.error) || t`Der Server antwortet mit HTTP ${status}`,
    Object.fromEntries(Object.entries(body?.fields ?? {}).map(([field, text]) => [field, say(text)])),
  )

async function request<T>(address: string, init: RequestInit): Promise<T> {
  const response = await fetch(address, init).catch((error: unknown) => {
    throw init.signal?.aborted ? error : new Error(t`Der Server ist gerade nicht erreichbar`, { cause: error })
  })
  const body = (await response.json().catch(() => null)) as (T & Partial<ErrorBody>) | null
  if (!response.ok) {
    if (response.status === 401 && address !== '/api/session') void queries.invalidateQueries({ queryKey: ['session'] })
    throw refused(response.status, body)
  }
  return body as T
}

export function get<T>(path: string, params: QueryParams = {}, signal?: AbortSignal): Promise<T> {
  const query = new URLSearchParams(Object.entries(params).flatMap(([key, value]) => (value ? [[key, String(value)]] : [])))
  return request<T>(`/api/${path}${query.size > 0 ? `?${query}` : ''}`, { signal: signal ?? null })
}

export function send<T = { ok: boolean }>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  return request<T>(`/api/${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

export function upload<T>(
  method: 'POST' | 'PUT',
  path: string,
  file: Blob,
  onProgress: (share: number) => void,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise((done, fail) => {
    const call = new XMLHttpRequest()
    call.open(method, `/api/${path}`)
    call.responseType = 'json'
    call.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total)
    call.onload = () => {
      const body = call.response as (T & Partial<ErrorBody>) | null
      if (call.status < 400) return done(body as T)
      if (call.status === 401) void queries.invalidateQueries({ queryKey: ['session'] })
      fail(refused(call.status, body))
    }
    call.onerror = () => fail(new Error(t`Der Server ist gerade nicht erreichbar`))
    call.onabort = () => fail(new Error(t`Abgebrochen`))
    signal?.addEventListener('abort', () => call.abort())
    call.send(file)
  })
}

export const keepUpload = (place: string, file: File, onProgress: (share: number) => void) =>
  upload<{ id: string }>('POST', `${place}${place.includes('?') ? '&' : '?'}name=${encodeURIComponent(file.name)}`, file, onProgress).then(
    ({ id }) => id,
  )

export const queries = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5000,
      retry: (failures, error) => !(error instanceof ApiError && error.status < 500) && failures < 2,
    },
  },
})

const CATALOG = 'catalog/'

export const keepWithin =
  (path: string) =>
  <T>(before: T | undefined, query: { queryKey: readonly unknown[] } | undefined): T | undefined => {
    const from = String(query?.queryKey[0])
    return from === path || (from.startsWith(CATALOG) && path.startsWith(CATALOG)) ? before : undefined
  }

export const forgetAnswers = () => queries.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'session' })

export const useApi = <T>(path: string, params: QueryParams = {}, enabled = true, refetchInterval: number | false = false) =>
  useQuery<T, Error>({
    queryKey: [path, params],
    queryFn: ({ signal }) => get<T>(path, params, signal),
    placeholderData: keepWithin(path),
    enabled,
    refetchInterval,
  })

export const useAsk = <T>(path: string, body: unknown, enabled = true) =>
  useQuery<T, Error>({ queryKey: [path, body], queryFn: () => send<T>('POST', path, body), placeholderData: keepWithin(path), enabled })

const PAGE = 100

export function usePages<T extends { id: number }>(path: string, params: QueryParams = {}) {
  const query = useInfiniteQuery({
    queryKey: [path, params, 'pages'],
    queryFn: ({ pageParam, signal }) => get<T[]>(path, { ...params, before: pageParam }, signal),
    placeholderData: keepWithin(path),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.length === PAGE ? last.at(-1)!.id : null),
  })
  return {
    data: query.data?.pages.flat(),
    error: query.error,
    isPending: query.isPending,
    isPlaceholderData: query.isPlaceholderData,
    refetch: query.refetch,
    loading: query.isFetchingNextPage,
    more: query.hasNextPage ? () => void query.fetchNextPage() : null,
  }
}

export function useSend<TInput = void, TOutput = { ok: boolean }>(
  work: (input: TInput) => Promise<TOutput>,
  touches: string[],
  gone?: string,
) {
  const client = useQueryClient()
  return useMutation<TOutput, Error, TInput>({
    mutationFn: work,
    onSuccess: () => {
      if (gone) client.removeQueries({ queryKey: [gone] })
    },
    onSettled: () =>
      client.invalidateQueries({
        predicate: ({ queryKey }) => touches.some((area) => queryKey[0] === area || String(queryKey[0]).startsWith(`${area}/`)),
      }),
  })
}
