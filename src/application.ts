import { AsyncLocalStorage } from 'node:async_hooks'
import { EventEmitter } from 'node:events'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import Stream = require('node:stream')
import { debuglog, format, inspect } from 'node:util'
import { startupSnapshot } from 'node:v8'
import onFinished = require('on-finished')
import statuses = require('statuses')
import createHttpError = require('http-errors')

import request = require('./request.js')
import response = require('./response.js')
import context = require('./context.js')
import {
  APP_DEFAULTS, APP_JSON_KEYS, BODY_TYPE, DEBUG_LISTEN, DEBUG_NAMESPACE, DEBUG_USE,
  ERROR_EVENT, ERROR_INDENT, ERROR_LINE_START, HEADER, HTTP_2, INVALID_MIDDLEWARE,
  METHOD, NON_ERROR_MESSAGE, NON_ERROR_PREFIX, STATUS, UNNAMED_MIDDLEWARE
} from './constants.js'
import type {
  ApplicationOptions, ComposedMiddleware, Compose, Context, KoaError, KoaRequest,
  KoaResponse, ListenArgs, Middleware
} from './types.js'
import { isFetchResponse, isNativeError, isReadableStream, isStream, only, reportStreamError } from './utils.js'

const compose: Compose = require('koa-compose')

Object.defineProperty(createHttpError.HttpError, Symbol.hasInstance, {
  configurable: true,
  value (err: unknown) {
    const matchesPrototype = Function.prototype[Symbol.hasInstance].call(this, err)
    if (matchesPrototype) return true
    if (this !== createHttpError.HttpError) return false
    return isHttpErrorLike(err)
  }
})

class Application extends EventEmitter {
  static createHttpError: typeof createHttpError = createHttpError
  static HttpError = createHttpError.HttpError
  static isHttpError = createHttpError.isHttpError

  declare proxy: boolean
  declare subdomainOffset: number
  declare proxyIpHeader: string
  declare maxIpsCount: number
  declare env: string
  declare compose: Compose
  declare keys?: ApplicationOptions['keys']
  declare middleware: Middleware[]
  declare context: Context
  declare request: KoaRequest
  declare response: KoaResponse
  declare silent?: boolean
  declare ctxStorage?: AsyncLocalStorage<Context> | null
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
  constructor (options?: ApplicationOptions) {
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
        startupSnapshot.addDeserializeCallback(({ app, options }: { app: Application, options: ApplicationOptions }) => {
          app.ctxStorage = getAsyncLocalStorage(options)
        }, { app: this, options })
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
   * Return JSON representation.
   * We only bother showing settings.
   * @api public
   */
  toJSON () {
    return only(this, APP_JSON_KEYS)
  }

  /**
   * Inspect implementation.
   * @api public
   */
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
  use (fn: Middleware) {
    if (typeof fn !== 'function') { throw new TypeError(INVALID_MIDDLEWARE) }
    debug(DEBUG_USE, fn._name || fn.name || UNNAMED_MIDDLEWARE)
    this.middleware.push(fn)
    return this
  }

  /**
   * Return a request handler callback
   * for node's native http server.
   * @api public
   */
  callback () {
    const fn = this.compose(this.middleware)

    if (!this.listenerCount(ERROR_EVENT)) this.on(ERROR_EVENT, this.onerror)

    const handleRequest = (req: IncomingMessage, res: ServerResponse) => {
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

  /**
   * Handle request in callback.
   * @api private
   */
  handleRequest (ctx: Context, fnMiddleware: ComposedMiddleware) {
    const res = ctx.res
    res.statusCode = STATUS.notFound
    const onerror = (err: unknown) => ctx.onerror(err)
    const handleResponse = () => respond(ctx)
    onFinished(res, onerror)
    const result = fnMiddleware(ctx).then(handleResponse).catch(err => {
      if (err == null) err = new Error(`${NON_ERROR_PREFIX}${err}`)
      return onerror(err)
    })
    if (res.socket !== null) return result
    return result.finally(() => {
      if (res.writableEnded) ctx.response._queuedCleanups?.forEach(cleanup => cleanup())
    })
  }

  /**
   * Initialize a new context.
   * @api private
   */
  createContext (req: IncomingMessage, res: ServerResponse): Context {
    const context: Context = Object.create(this.context)
    const request: KoaRequest = (context.request = Object.create(this.request))
    const response: KoaResponse = (context.response = Object.create(this.response))
    context.app = request.app = response.app = this
    context.req = request.req = response.req = req
    context.res = request.res = response.res = res
    request.ctx = response.ctx = context
    request.response = response
    response.request = request
    context.originalUrl = request.originalUrl = req.url!
    context.state = {}
    return context
  }

  /**
   * Default error handler.
   * @api private
   */
  onerror (err: KoaError) {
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

function getAsyncLocalStorage (options: ApplicationOptions) {
  if (options.asyncLocalStorage instanceof AsyncLocalStorage) {
    return options.asyncLocalStorage
  }
  return new AsyncLocalStorage<Context>()
}

function respond (ctx: Context) {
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

  let result
  if (ctx.method === METHOD.head) result = respondHead(ctx)
  else if (body == null) result = respondStatus(ctx, status)
  else result = respondBody(ctx, body)
  return result
}

function respondHead (ctx: Context) {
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

/**
 * Report errors from a stream body that respond() does not pipe.
 * Without a listener, an `error` event on it would crash the process.
 */
function handleUnpipedStreamErrors (ctx: Context) {
  const { body } = ctx
  if (isStream(body)) body.once(ERROR_EVENT, err => reportStreamError(ctx, err))
}

function respondStatus (ctx: Context, status: number) {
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

function respondBody (ctx: Context, body: unknown) {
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

export = Application
