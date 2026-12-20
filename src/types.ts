import type { AsyncLocalStorage } from 'node:async_hooks'
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http'
import type { Http2ServerRequest, Http2ServerResponse, IncomingHttpHeaders, ServerHttp2Stream } from 'node:http2'
import type { ListenOptions, Socket } from 'node:net'
import type { Accepts } from 'accepts'
import type { Options as AttachmentOptions } from 'content-disposition'
import type Cookies from 'cookies'
import type httpAssert from 'http-assert'
import type { UnknownError } from 'http-errors'
import type Application from './application.js'
import type { COOKIES, IP, REQUEST_DELEGATES, RESPONSE_DELEGATES, SingleValueHeader } from './constants.js'

interface RequestHeaders extends IncomingHttpHeaders {
  referrer?: string
  'x-forwarded-for'?: string
  'x-forwarded-host'?: string
  'x-forwarded-proto'?: string
}

type KnownHeaders<T> = {
  [Name in keyof T as string extends Name ? never : Name]: T[Name]
}

type HeaderName<T> = keyof KnownHeaders<T> | (string & {})
type RequestHeader<Name extends string> = NonNullable<RequestHeaders[Lowercase<Name>]> | ''
type ResponseHeaderName = HeaderName<OutgoingHttpHeaders>
export type HeaderValue = string | number | Array<string | number>
export type HeaderEntry = [field: string, value: HeaderValue]

type RepeatableHeader = Exclude<keyof KnownHeaders<OutgoingHttpHeaders>, SingleValueHeader>
type NumericResponseHeader = 'access-control-max-age' | 'age' | 'retry-after'
type ResponseHeaders = Pick<OutgoingHttpHeaders, SingleValueHeader> & {
  [Name in RepeatableHeader]?: Name extends NumericResponseHeader ? HeaderValue : string | string[]
} & Record<string, HeaderValue | undefined>

type HeaderInput<Name extends string, Value = NonNullable<ResponseHeaders[Lowercase<Name>]>> =
  Lowercase<Name> extends SingleValueHeader ? Value | [Value] : Value

export type QueryInput = Record<string, unknown>
export type ParsedQuery = Record<string, string | string[] | undefined>

export type Next = () => Promise<unknown>
export type DefaultState = Record<string, unknown>
export interface Middleware<Ctx> {
  (ctx: Ctx, next: Next): unknown
  _name?: string
}

export interface RegisteredMiddleware<Base> {
  <Ctx extends Base>(ctx: Ctx, next: Next): unknown
  _name?: string
}

export type ComposedMiddleware<Ctx> = (ctx: Ctx, next?: Next) => Promise<unknown>
export type Compose<Base> = <Ctx extends Base>(middleware: Middleware<Ctx>[]) => ComposedMiddleware<Ctx>

export interface ApplicationOptions<Ctx> {
  env?: string
  keys?: Cookies.Option['keys']
  proxy?: boolean
  subdomainOffset?: number
  proxyIpHeader?: string
  maxIpsCount?: number
  compose?: Compose<Ctx>
  asyncLocalStorage?: boolean | AsyncLocalStorage<Ctx>
}

type ListenCallback = (() => void) | undefined
type BacklogAndCallback =
  | [callback?: ListenCallback]
  | [backlog: number | undefined, callback?: ListenCallback]

export type ListenArgs =
  | [callback?: ListenCallback]
  | [options: ListenOptions, callback?: ListenCallback]
  | [path: string, ...BacklogAndCallback]
  | [port: number | undefined, ...BacklogAndCallback]
  | [port: number | undefined, hostname: string | undefined, ...BacklogAndCallback]

export type NodeRequest = IncomingMessage | Http2ServerRequest
export type NodeResponse = ServerResponse | Http2ServerResponse
type RequestPair =
  | [req: IncomingMessage, res: ServerResponse]
  | [req: Http2ServerRequest, res: Http2ServerResponse]

export type RequestListener = <Pair extends RequestPair>(...args: Pair) => Promise<Pair[1] | void>

export interface KoaError extends Error {
  status?: number
  statusCode?: number
  expose?: boolean
  headerSent?: boolean
  headers?: Record<string, HeaderValue>
}

interface HttpContext<State, Extension> {
  app: Application<State, Extension>
  req: NodeRequest & { socket: Socket & { encrypted?: boolean } }
  res: NodeResponse & { stream?: ServerHttp2Stream, _headers?: OutgoingHttpHeaders }
}

export type NegotiationArgs = string[] | [string[]]
export type NegotiationMethod = 'types' | 'encodings' | 'charsets' | 'languages'
type NegotiationResult<Choices extends string[]> =
  Choices[number] | false | ('' extends Choices[0] ? string[] : never)

export interface Negotiate {
  (): string[]
  (choices: readonly []): string[]
  (first: '', ...rest: string[]): string[]
  <Choice extends string>(choices: readonly [Choice, ...Choice[]]): Choice | false
  <const Choices extends [string, ...string[]]>(...choices: Choices): NegotiationResult<Choices>
  (...args: string[] | [readonly string[]]): string[] | string | false
}

type RequestURL = URL | { [Key in keyof URL]?: undefined }

interface RequestAccessors {
  url: string
  method: string
  get path (): string | null
  set path (value: string)
  get query (): ParsedQuery
  set query (value: QueryInput)
  querystring: string
  search: string
  readonly idempotent: boolean
  readonly socket: Socket & { encrypted?: boolean }
  get accept (): Accepts
  set accept (value: Accepts | null)
}

export interface RequestPrototype extends RequestAccessors {
  header: RequestHeaders
  headers: RequestHeaders
  readonly origin: string | null
  readonly href: string
  readonly host: string
  readonly hostname: string
  readonly URL: RequestURL
  readonly fresh: boolean
  readonly stale: boolean
  readonly charset: string
  readonly length: number | undefined
  readonly protocol: 'http' | 'https'
  readonly secure: boolean
  readonly ips: string[]
  ip: string
  readonly subdomains: string[]
  accepts: Negotiate
  acceptsEncodings: Negotiate
  acceptsCharsets: Negotiate
  acceptsLanguages: Negotiate
  is (type?: string | string[], ...types: string[]): string | false | null
  readonly type: string
  get<Name extends HeaderName<RequestHeaders>> (field: Name): RequestHeader<Name>
  inspect (): object | undefined
  toJSON (): object
}

export interface KoaRequest<State = DefaultState, Extension = unknown> extends HttpContext<State, Extension>, RequestPrototype {
  ctx: Application.Context<State, Extension>
  response: KoaResponse<State, Extension>
  originalUrl: string
  memoizedURL?: RequestURL
  _querycache?: Record<string, ParsedQuery>
  _acceptOverride?: Accepts | null
  _acceptCache?: { headers: IncomingHttpHeaders, negotiator: Accepts }
  [IP]?: string
}

export type Cleanup = () => void

interface ResponseAccessors {
  status: number
  get message (): string | undefined
  set message (value: string)
  body: unknown
  get length (): number | undefined
  set length (value: number)
  type: string
  get lastModified (): Date | undefined
  set lastModified (value: string | Date)
  get etag (): string | undefined
  set etag (value: string)
}

export interface ResponsePrototype extends ResponseAccessors {
  readonly socket: Socket | null
  readonly header: ResponseHeaders
  readonly headers: ResponseHeaders
  readonly headerSent: boolean
  vary (field: string | string[]): void
  redirect (url: string): void
  back (alt?: string): void
  attachment (filename?: string, options?: AttachmentOptions): void
  is (type?: string | string[], ...types: string[]): string | false
  get<Name extends ResponseHeaderName> (field: Name): ResponseHeaders[Lowercase<Name>]
  has (field: ResponseHeaderName): boolean
  set<Name extends ResponseHeaderName> (field: Name, value: HeaderInput<Name>): void
  set<Name extends string> (headers: { [Field in Name]: HeaderInput<Field> }): void
  append<Name extends ResponseHeaderName> (field: Name, value: HeaderInput<Name>): void
  remove (field: ResponseHeaderName): void
  readonly writable: boolean
  inspect (): object | undefined
  toJSON (): object
  _removeConflictingHeaders (): void
  flushHeaders (): void
}

export interface KoaResponse<State = DefaultState, Extension = unknown> extends HttpContext<State, Extension>, ResponsePrototype {
  ctx: Application.Context<State, Extension>
  request: KoaRequest<State, Extension>
  _body?: unknown
  _explicitStatus?: boolean
  _explicitNullBody?: boolean
  _pendingStream?: { detach: Cleanup, error?: Error }
  _queuedCleanups?: Set<Cleanup>
}

type Delegates<T, Spec extends Record<'methods' | 'accessors' | 'getters', readonly (keyof T)[]>> =
  Pick<T, Spec['methods'][number]> & Readonly<Pick<T, Spec['getters'][number]>>

type RequestDelegates = RequestAccessors & Delegates<KoaRequest, typeof REQUEST_DELEGATES>
type ResponseDelegates = ResponseAccessors & Delegates<KoaResponse, typeof RESPONSE_DELEGATES>

export interface ContextMethods {
  inspect (): object
  toJSON (): object
  assert: typeof httpAssert
  throw (...args: [number, ...UnknownError[]] | UnknownError[]): never
  onerror (error: KoaError | null | undefined): void
  cookies: Cookies
}

export type ContextPrototype = ContextMethods & RequestDelegates & ResponseDelegates

export interface Context<State = DefaultState, Extension = unknown> extends HttpContext<State, Extension>, ContextPrototype {
  request: KoaRequest<State, Extension>
  response: KoaResponse<State, Extension>
  originalUrl: string
  state: { [Key in keyof State]: State[Key] }
  respond?: boolean
  [COOKIES]?: Cookies
}
