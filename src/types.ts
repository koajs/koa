import type { AsyncLocalStorage } from 'node:async_hooks'
import type { IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeader, OutgoingHttpHeaders, ServerResponse } from 'node:http'
import type { ServerHttp2Stream } from 'node:http2'
import type { ListenOptions, Socket } from 'node:net'
import type { Accepts } from 'accepts'
import type { Options as AttachmentOptions } from 'content-disposition'
import type Cookies = require('cookies')
import type httpAssert = require('http-assert')
import type { UnknownError } from 'http-errors'
import type Application = require('./application.js')
import type { COOKIES, IP, REQUEST_DELEGATES, RESPONSE_DELEGATES } from './constants.js'

export type HeaderValue = string | number | Array<string | number>
export type HeaderEntry = [field: string, value: HeaderValue]

export type QueryInput = Record<string, unknown>
export type ParsedQuery = Record<string, string | string[]>

export type Next = () => Promise<unknown>
export interface Middleware {
  (ctx: Context, next: Next): unknown
  _name?: string
}

export type ComposedMiddleware = (ctx: Context, next?: Next) => Promise<unknown>
export type Compose = (middleware: Middleware[]) => ComposedMiddleware

export interface ApplicationOptions {
  env?: string
  keys?: Cookies.Option['keys']
  proxy?: boolean
  subdomainOffset?: number
  proxyIpHeader?: string
  maxIpsCount?: number
  compose?: Compose
  asyncLocalStorage?: boolean | AsyncLocalStorage<Context>
}

type ListenCallback = () => void
export type ListenArgs =
  | [port?: number, callback?: ListenCallback]
  | [port: number, hostname: string, callback?: ListenCallback]
  | [port: number, hostname: string, backlog: number, callback?: ListenCallback]
  | [port: number, backlog: number, callback?: ListenCallback]
  | [path: string, callback?: ListenCallback]
  | [path: string, backlog: number, callback?: ListenCallback]
  | [options: ListenOptions, callback?: ListenCallback]

export interface KoaError extends Error {
  status?: number
  statusCode?: number
  expose?: boolean
  headerSent?: boolean
  headers?: Record<string, HeaderValue>
}

interface HttpContext {
  app: Application
  req: IncomingMessage & { socket: Socket & { encrypted?: boolean } }
  res: ServerResponse & { stream?: ServerHttp2Stream, _headers?: OutgoingHttpHeaders }
}

export type NegotiationArgs = string[] | [string[]]
export type NegotiationMethod = 'types' | 'encodings' | 'charsets' | 'languages'
type Negotiate = (...args: NegotiationArgs) => string[] | string | false
type RequestURL = URL | Record<string, never>

export interface RequestPrototype {
  header: IncomingHttpHeaders
  headers: IncomingHttpHeaders
  url: string
  readonly origin: string | null
  readonly href: string
  method: string
  get path (): string | null
  set path (value: string)
  get query (): ParsedQuery
  set query (value: QueryInput)
  querystring: string
  search: string
  readonly host: string
  readonly hostname: string
  readonly URL: RequestURL
  readonly fresh: boolean
  readonly stale: boolean
  readonly idempotent: boolean
  readonly socket: Socket & { encrypted?: boolean }
  readonly charset: string
  readonly length: number | undefined
  readonly protocol: 'http' | 'https'
  readonly secure: boolean
  readonly ips: string[]
  ip: string
  readonly subdomains: string[]
  get accept (): Accepts
  set accept (value: Accepts | null)
  accepts: Negotiate
  acceptsEncodings: Negotiate
  acceptsCharsets: Negotiate
  acceptsLanguages: Negotiate
  is (type?: string | string[], ...types: string[]): string | false | null
  readonly type: string
  get (field: string): string
  inspect (): object | undefined
  toJSON (): object
}

export interface KoaRequest extends HttpContext, RequestPrototype {
  ctx: Context
  response: KoaResponse
  originalUrl: string
  memoizedURL?: RequestURL
  _querycache?: Record<string, ParsedQuery>
  _acceptOverride?: Accepts | null
  _acceptCache?: { headers: IncomingHttpHeaders, negotiator: Accepts }
  [IP]?: string
}

export type Cleanup = () => void
export interface ResponsePrototype {
  readonly socket: Socket | null
  readonly header: OutgoingHttpHeaders
  readonly headers: OutgoingHttpHeaders
  status: number
  get message (): string | undefined
  set message (value: string)
  body: unknown
  get length (): number | undefined
  set length (value: number)
  readonly headerSent: boolean
  vary (field: string | string[]): void
  redirect (url: string): void
  back (alt?: string): void
  attachment (filename?: string, options?: AttachmentOptions): void
  type: string
  get lastModified (): Date | undefined
  set lastModified (value: string | Date)
  get etag (): string | undefined
  set etag (value: string)
  is (type?: string | string[], ...types: string[]): string | false
  get (field: string): OutgoingHttpHeader | undefined
  has (field: string): boolean
  set (field: string, value: HeaderValue): void
  set (headers: Record<string, HeaderValue>): void
  append (field: string, value: HeaderValue): void
  remove (field: string): void
  readonly writable: boolean
  inspect (): object | undefined
  toJSON (): object
  _removeConflictingHeaders (): void
  flushHeaders (): void
}

export interface KoaResponse extends HttpContext, ResponsePrototype {
  ctx: Context
  request: KoaRequest
  _body?: unknown
  _explicitStatus?: boolean
  _explicitNullBody?: boolean
  _queuedCleanups?: Set<Cleanup>
}

type DelegateKeys<T extends Record<'methods' | 'accessors' | 'getters', readonly string[]>> =
  T['methods' | 'accessors' | 'getters'][number]
type RequestDelegates = Pick<KoaRequest, DelegateKeys<typeof REQUEST_DELEGATES>>
type ResponseDelegates = Pick<KoaResponse, DelegateKeys<typeof RESPONSE_DELEGATES>>

export interface ContextPrototype {
  inspect (): object
  toJSON (): object
  assert: typeof httpAssert
  throw (...args: [number, ...UnknownError[]] | UnknownError[]): never
  onerror (error: unknown): void
  cookies: Cookies
}

export interface Context extends HttpContext, ContextPrototype, RequestDelegates, ResponseDelegates {
  request: KoaRequest
  response: KoaResponse
  originalUrl: string
  state: Record<string, unknown>
  respond?: boolean
  [COOKIES]?: Cookies
}
