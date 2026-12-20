import { AsyncLocalStorage } from 'node:async_hooks'
import { EventEmitter } from 'node:events'
import { createServer, type Server, type ServerResponse } from 'node:http'
import Stream from 'node:stream'
import { debuglog, format, inspect } from 'node:util'
import { startupSnapshot } from 'node:v8'
import createHttpError from 'http-errors'
import compose from 'koa-compose'
import onFinished from 'on-finished'
import statuses from 'statuses'

import request from './request.js'
import response from './response.js'
import context from './context.js'
import {
  APP_DEFAULTS, APP_JSON_KEYS, BODY_TYPE, DEBUG_LISTEN, DEBUG_NAMESPACE, DEBUG_USE,
  ERROR_EVENT, ERROR_INDENT, ERROR_LINE_START, HEADER, HTTP_2, INVALID_MIDDLEWARE,
  METHOD, NON_ERROR_MESSAGE, NON_ERROR_PREFIX, STATUS, UNNAMED_MIDDLEWARE
} from './constants.js'
import type {
  ApplicationOptions, ComposedMiddleware, Compose, Context as KoaContext, ContextPrototype, DefaultState,
  KoaError, KoaRequest, KoaResponse, ListenArgs, Middleware as KoaMiddleware,
  NodeRequest, NodeResponse, RegisteredMiddleware, RequestListener, RequestPrototype, ResponsePrototype
} from './types.js'
import { isFetchResponse, isNativeError, isReadableStream, isStream, only, reportStreamError } from './utils.js'

Object.defineProperty(createHttpError.HttpError, Symbol.hasInstance, {
  configurable: true,
  value (err: unknown) {
    const matchesPrototype = Function.prototype[Symbol.hasInstance].call(this, err)
    if (matchesPrototype) return true
    if (this !== createHttpError.HttpError) return false
    return isHttpErrorLike(err)
  }
})

class Application<State = DefaultState, Extension = unknown> extends EventEmitter<{
  error: [err: KoaError, ctx?: Application.Context<State, Extension>]
}> {
  static createHttpError: typeof createHttpError = createHttpError
  static HttpError = createHttpError.HttpError
  static isHttpError = createHttpError.isHttpError

  declare proxy: boolean
  declare subdomainOffset: number
  declare proxyIpHeader: string
  declare maxIpsCount: number
  declare env: string
  declare compose: Compose<Application.Context<State, Extension>>
  declare keys?: ApplicationOptions<Application.Context<State, Extension>>['keys']
  declare middleware: RegisteredMiddleware<Application.Context<State, Extension>>[]
  declare context: ContextPrototype & Extension
  declare request: RequestPrototype
  declare response: ResponsePrototype
  declare silent?: boolean
  declare ctxStorage?: AsyncLocalStorage<Application.Context<State, Extension>> | null
  declare [inspect.custom]: Application['inspect']

  /**
   * Initialize a new `Application`.
   *
   * @param [options] Application options
   * @param [options.env='development'] Environment. Defaults to `NODE_ENV` or `'development'`.
   * @param [options.keys] Signed cookie keys
   * @param [options.proxy] When `true`, proxy header fields will be trusted.
   * @param [options.subdomainOffset] Subdomain offset, defaults to `2`
   * @param [options.proxyIpHeader] Proxy IP header, defaults to `X-Forwarded-For`
   * @param [options.maxIpsCount] Max IPs read from proxy IP header, defaults to `0` (means infinity)
   * @param [options.compose] Function to handle middleware composition
   * @param [options.asyncLocalStorage] Pass `true` or an instance of `AsyncLocalStorage` to enable async local storage.
   * @api public
   */
  constructor (options?: ApplicationOptions<Application.Context<State, Extension>>) {
    super()
    options = options || {}
    this.proxy = options.proxy || APP_DEFAULTS.proxy
    const subdomainOffset = options.subdomainOffset
    this.subdomainOffset = subdomainOffset === 0 ? 0 : subdomainOffset || APP_DEFAULTS.subdomainOffset
    this.proxyIpHeader = options.proxyIpHeader || APP_DEFAULTS.proxyIpHeader
    this.maxIpsCount = options.maxIpsCount || APP_DEFAULTS.maxIpsCount
    this.env = options.env || process.env.NODE_ENV || APP_DEFAULTS.env
    this.compose = options.compose || compose
    if (options.keys) this.keys = options.keys
    this.middleware = []
    this.context = Object.create(context)
    this.request = Object.create(request)
    this.response = Object.create(response)
    this[inspect.custom] = this.inspect
    if (options.asyncLocalStorage) {
      if (startupSnapshot?.isBuildingSnapshot?.()) {
        this.ctxStorage = null
        const snapshot = { app: this, options }
        startupSnapshot.addDeserializeCallback(({ app, options }: typeof snapshot) => {
          app.ctxStorage = getAsyncLocalStorage(options)
        }, snapshot)
      } else {
        this.ctxStorage = getAsyncLocalStorage(options)
      }
    }
  }

  /**
   * Shorthand for:
   *
   *    http.createServer(app.callback()).listen(...)
   * @api public
   */
  listen (...args: ListenArgs): Server {
    debug(DEBUG_LISTEN)
    const server = createServer(this.callback())
    return Reflect.apply(server.listen, server, args)
  }

  /**
   * Serialize only the application settings.
   * @api public
   */
  toJSON () {
    return only(this, APP_JSON_KEYS)
  }

  inspect () {
    return this.toJSON()
  }

  /**
   * Use the given middleware `fn`.
   *
   * @param fn Middleware to append.
   * @return self
   * @api public
   */
  use (fn: Application.Middleware<State, Extension>) {
    if (typeof fn !== 'function') { throw new TypeError(INVALID_MIDDLEWARE) }
    debug(DEBUG_USE, fn._name || fn.name || UNNAMED_MIDDLEWARE)
    this.middleware.push(fn)
    return this
  }

  /**
   * Return a request listener for Node's HTTP, HTTPS, and HTTP/2 servers.
   * @api public
   */
  callback (): RequestListener
  callback () {
    const fn = this.compose(this.middleware)

    if (!this.listenerCount(ERROR_EVENT)) this.on(ERROR_EVENT, this.onerror)

    const handleRequest = (req: NodeRequest, res: NodeResponse) => {
      const ctx = this.createContext(req, res)
      if (!this.ctxStorage) {
        return this.handleRequest(ctx, fn)
      }
      return this.ctxStorage.run(ctx, async () => {
        return await this.handleRequest(ctx, fn)
      })
    }

    return handleRequest
  }

  /**
   * return current context from async local storage
   */
  get currentContext () {
    if (this.ctxStorage) return this.ctxStorage.getStore()
  }

  private handleRequest (
    ctx: Application.Context<State, Extension>,
    fnMiddleware: ComposedMiddleware<Application.Context<State, Extension>>
  ) {
    const res = ctx.res
    res.statusCode = STATUS.notFound
    const handleResponse = () => respond(ctx)
    onFinished(res as ServerResponse, err => {
      if (err) reportStreamError(ctx, err)
    })
    const result = fnMiddleware(ctx).then(handleResponse).catch(err => {
      if (err == null) err = new Error(`${NON_ERROR_PREFIX}${err}`)
      return ctx.onerror(err)
    })
    if (res.socket !== null) return result
    return result.finally(() => {
      if (res.writableEnded) ctx.response._queuedCleanups?.forEach(cleanup => cleanup())
    })
  }

  private createContext (req: NodeRequest, res: NodeResponse): Application.Context<State, Extension> {
    const context: Application.Context<State, Extension> = Object.create(this.context)
    const request: KoaRequest<State, Extension> = Object.create(this.request)
    context.request = request
    const response: KoaResponse<State, Extension> = Object.create(this.response)
    context.response = response
    context.app = request.app = response.app = this
    context.req = request.req = response.req = req
    context.res = request.res = response.res = res
    request.ctx = response.ctx = context
    request.response = response
    response.request = request
    context.originalUrl = request.originalUrl = req.url!
    context.state = {} as State
    return context
  }

  private onerror (err: KoaError) {
    if (!isNativeError(err)) { throw new TypeError(format(NON_ERROR_MESSAGE, err)) }

    if (err.status === STATUS.notFound || err.expose) return
    if (this.silent) return

    const msg = err.stack || err.toString()
    console.error(`\n${msg.replace(ERROR_LINE_START, ERROR_INDENT)}\n`)
  }

  /**
   * Help TS users comply to CommonJS, ESM, bundler mismatch.
   * @see https://github.com/koajs/koa/issues/1513
   */
  static get default () {
    return Application
  }
}

declare namespace Application {
  type Context<State = DefaultState, Extension = unknown> = KoaContext<State, Extension> & Extension
  type Middleware<State = DefaultState, Extension = unknown> = KoaMiddleware<Context<State, Extension>>
}

const debug = debuglog(DEBUG_NAMESPACE)

function isHttpErrorLike (err: unknown) {
  if (!err || typeof err !== 'object') return false
  if (!(err instanceof Error)) return false
  const error: KoaError = err
  if (typeof error.expose !== 'boolean') return false
  if (typeof error.statusCode !== 'number') return false

  const hasMatchingStatusCode = error.status === error.statusCode
  return hasMatchingStatusCode
}

function getAsyncLocalStorage<Ctx> (options: ApplicationOptions<Ctx>) {
  if (options.asyncLocalStorage instanceof AsyncLocalStorage) {
    return options.asyncLocalStorage
  }
  const storage = new AsyncLocalStorage<Ctx>()
  return storage
}

function finishStreamWatch (ctx: KoaContext<unknown>) {
  const pending = ctx.response._pendingStream
  if (!pending) return
  delete ctx.response._pendingStream
  if (ctx.writable && ctx.method !== METHOD.head) pending.detach()
  return pending.error
}

function respond (ctx: KoaContext<unknown>) {
  if (ctx.respond === false) return
  const { res } = ctx
  const error = finishStreamWatch(ctx)
  if (error) {
    reportStreamError(ctx, error)
    if (ctx.writable) res.destroy()
    return
  }
  if (!ctx.writable) return res.end()

  const { body, status } = ctx
  if (statuses.empty[status]) {
    ctx.body = null
    return res.end()
  }

  let result
  if (ctx.method === METHOD.head) result = respondHead(ctx)
  else if (body == null) result = respondStatus(ctx, status)
  else result = respondBody(ctx, body)
  return result
}

function respondHead (ctx: KoaContext<unknown>) {
  const { res, response } = ctx
  const needsLength = !res.headersSent && !response.has(HEADER.contentLength)
  if (needsLength) {
    const { length } = response
    const knownLength = length !== undefined && Number.isInteger(length)
    if (knownLength) ctx.length = length
  }
  response._removeConflictingHeaders()
  return res.end()
}

function respondStatus (ctx: KoaContext<unknown>, status: number) {
  const { res, response } = ctx
  if (response._explicitNullBody) {
    response.remove(HEADER.contentType)
    response.remove(HEADER.transferEncoding)
    ctx.length = 0
    return res.end()
  }

  const http2 = ctx.req.httpVersionMajor >= HTTP_2
  const message = http2 ? String(status) : ctx.message || String(status)
  if (!res.headersSent) {
    ctx.type = BODY_TYPE.text
    ctx.length = Buffer.byteLength(message)
  }
  return res.end(message)
}

function respondBody (ctx: KoaContext<unknown>, body: unknown) {
  const { res } = ctx
  if (Buffer.isBuffer(body)) return res.end(body)
  if (typeof body === 'string') {
    ctx.response._removeConflictingHeaders()
    return res.end(body)
  }

  const stream = getResponseStream(body)
  if (stream) {
    return Stream.pipeline(stream, res, err => {
      if (err) reportStreamError(ctx, err)
    })
  }

  const json = JSON.stringify(body)
  if (!res.headersSent) ctx.length = Buffer.byteLength(json)
  res.end(json)
}

function getResponseStream (body: unknown) {
  let stream
  if (body instanceof Blob) stream = Stream.Readable.from(body.stream())
  else if (isReadableStream(body)) stream = Stream.Readable.from(body)
  else if (isFetchResponse(body)) stream = Stream.Readable.from(body.body || '')
  else if (isStream(body)) stream = body as Stream.Readable
  return stream
}

export default Application
