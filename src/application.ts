import { AsyncLocalStorage } from 'node:async_hooks'
import { EventEmitter } from 'node:events'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { ServerHttp2Stream } from 'node:http2'
import Stream from 'node:stream'
import { pipeline } from 'node:stream/promises'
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
  ERROR_EVENT, ERROR_INDENT, ERROR_LINE_START, HEADER, HTTP_2, HTTP_2_INTERNAL_ERROR,
  INVALID_MIDDLEWARE, METHOD, NON_ERROR_MESSAGE, STATUS, UNNAMED_MIDDLEWARE
} from './constants.js'
import type {
  ApplicationOptions, ComposedMiddleware, Compose, Context as KoaContext, ContextPrototype, DefaultState as KoaDefaultState,
  HttpErrorFactory, KoaError, KoaRequest, KoaResponse, ListenArgs, Middleware as KoaMiddleware, Next as KoaNext,
  NodeRequest, NodeResponse, RequestListener, RequestPrototype, ResponsePrototype
} from './types.js'
import { createObject, isFetchResponse, isNativeError, isReadableStream, isStream, normalizeError, only } from './utils.js'

Object.defineProperty(createHttpError.HttpError, Symbol.hasInstance, {
  configurable: true,
  value (this: typeof createHttpError.HttpError, err: unknown) {
    const matchesPrototype = Function.prototype[Symbol.hasInstance].call(this, err)
    if (matchesPrototype) return true
    if (this !== createHttpError.HttpError) return false
    return isHttpErrorLike(err)
  }
})

class Application<State = Application.DefaultState, Extension = Application.DefaultContext> extends EventEmitter<{
  error: [err: KoaError, ctx?: Application.Context<State, Extension>]
}> {
  static createHttpError: HttpErrorFactory = createHttpError as typeof createHttpError & HttpErrorFactory
  static HttpError: HttpErrorFactory['HttpError'] = createHttpError.HttpError
  static isHttpError: HttpErrorFactory['isHttpError'] = createHttpError.isHttpError

  declare proxy: boolean
  declare subdomainOffset: number
  declare proxyIpHeader: string
  declare maxIpsCount: number
  declare env: string
  declare compose: Compose<Application.Context<State, Extension>>
  declare keys?: ApplicationOptions<Application.Context<State, Extension>>['keys']
  declare middleware: Application.Middleware<State, Extension>[]
  declare context: ContextPrototype & Extension
  declare request: RequestPrototype
  declare response: ResponsePrototype
  declare silent?: boolean
  declare ctxStorage?: AsyncLocalStorage<Application.Context<State, Extension>> | null
  declare [inspect.custom]: Application['inspect']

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
    this.context = createObject(context) as ContextPrototype & Extension
    this.request = createObject(request)
    this.response = createObject(response)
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

  listen (...args: ListenArgs): Server {
    debug(DEBUG_LISTEN)
    const server = createServer(this.callback())
    const listen = server.listen as (...args: ListenArgs) => Server
    return listen.apply(server, args)
  }

  toJSON () {
    return only(this, APP_JSON_KEYS)
  }

  inspect () {
    return this.toJSON()
  }

  use (fn: Application.Middleware<State, Extension>) {
    if (typeof fn !== 'function') { throw new TypeError(INVALID_MIDDLEWARE) }
    debug(DEBUG_USE, fn._name || fn.name || UNNAMED_MIDDLEWARE)
    this.middleware.push(fn)
    return this
  }

  callback (): RequestListener {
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
    let aborted = false
    onFinished(res as ServerResponse, err => {
      if (!aborted) ctx.onerror(err)
    })
    const result = fnMiddleware(ctx).then(handleResponse).catch(async (reason: unknown) => {
      let shouldEnd = res.headersSent
      try {
        const handled: unknown = ctx.onerror(reason ?? normalizeError(reason))
        await handled
      } catch (err) {
        // Nothing else will finish the response, even if no headers were sent.
        shouldEnd = true
        throw err
      } finally {
        const unfinished = shouldEnd && !res.writableEnded && ctx.respond !== false
        if (unfinished) {
          aborted = true
          abortResponse(res)
        }
      }
    })
    if (res.socket !== null) return result
    return result.finally(() => {
      if (res.writableEnded) ctx.response._queuedCleanups?.forEach(cleanup => cleanup())
    })
  }

  private createContext (req: NodeRequest, res: NodeResponse): Application.Context<State, Extension> {
    const context = createObject(this.context) as Application.Context<State, Extension>
    const request = createObject(this.request) as Application.Request<State, Extension>
    context.request = request
    const response = createObject(this.response) as Application.Response<State, Extension>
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

  static get default () {
    return Application
  }
}

declare namespace Application {
  interface DefaultState extends KoaDefaultState {}
  interface DefaultContext {}
  interface Request<State = DefaultState, Extension = DefaultContext> extends KoaRequest<State, Extension> {}
  interface Response<State = DefaultState, Extension = DefaultContext> extends KoaResponse<State, Extension> {}
  type Context<State = DefaultState, Extension = DefaultContext> = KoaContext<State, Extension> & Extension
  type ParameterizedContext<State = DefaultState, Extension = DefaultContext, Body = unknown> =
    Context<State, Extension> & { body: Body, response: { body: Body } }
  type Middleware<State = DefaultState, Extension = DefaultContext> = KoaMiddleware<Context<State, Extension>>
  type Next = KoaNext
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

function abortResponse (res: NodeResponse & { stream?: ServerHttp2Stream }) {
  if (res.stream) res.stream.close(HTTP_2_INTERNAL_ERROR)
  else res.destroy()
}

function handleUnpipedStreamErrors<State> (ctx: KoaContext<State>) {
  const { body } = ctx
  if (!isStream(body)) return
  body.once(ERROR_EVENT, (err: Error) => {
    if (ctx.app.listenerCount(ERROR_EVENT)) ctx.onerror(err)
  })
}

function respond<State> (ctx: KoaContext<State>) {
  if (ctx.respond === false) return
  const { res } = ctx
  if (!ctx.writable) {
    handleUnpipedStreamErrors(ctx)
    return res.end()
  }

  const { body, status } = ctx
  if (statuses.empty[status]) {
    ctx.body = null
    return res.end()
  }

  if (ctx.method === METHOD.head) return respondHead(ctx)
  if (body == null) return respondStatus(ctx, status)
  return respondBody(ctx, body)
}

function respondHead<State> (ctx: KoaContext<State>) {
  const { res, response } = ctx
  const needsLength = !res.headersSent && !response.has(HEADER.contentLength)
  if (needsLength) {
    const { length } = response
    const knownLength = length !== undefined && Number.isInteger(length)
    if (knownLength) ctx.length = length
  }
  handleUnpipedStreamErrors(ctx)
  response._removeConflictingHeaders()
  return res.end()
}

function respondStatus<State> (ctx: KoaContext<State>, status: number) {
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

function respondBody<State> (ctx: KoaContext<State>, body: unknown) {
  const { res } = ctx
  if (Buffer.isBuffer(body)) return res.end(body)
  if (typeof body === 'string') {
    ctx.response._removeConflictingHeaders()
    return res.end(body)
  }

  const stream = getResponseStream(body)
  if (stream) {
    // `end: false` keeps the response open when the stream fails, so that
    // ctx.onerror() can still send an error response if nothing was written yet
    pipeline(stream, res, { end: false }).then(() => res.end(), err => {
      const hasListener = ctx.app.listenerCount(ERROR_EVENT) > 0
      // closing the socket reports the error through onFinished()
      const isReported = res.headersSent && res.socket && !res.destroyed
      if (res.headersSent || !hasListener) res.destroy(err)
      if (hasListener && !isReported) ctx.onerror(err)
    })
    return
  }

  const json = JSON.stringify(body)
  if (!res.headersSent) ctx.length = Buffer.byteLength(json)
  res.end(json)
}

function getResponseStream (body: unknown) {
  if (body instanceof Blob) return Stream.Readable.from(body.stream())
  if (isReadableStream(body)) return Stream.Readable.from(body)
  if (isFetchResponse(body)) return Stream.Readable.from(body.body || '')
  if (isStream(body)) return body as Stream.Readable
}

export default Application
