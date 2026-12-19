import { format, inspect } from 'node:util'
import createError = require('http-errors')
import httpAssert = require('http-assert')
import delegate = require('delegates')
import statuses = require('statuses')
import Cookies = require('cookies')

import {
  BODY_TYPE, COOKIES, ERROR_EVENT, ERROR_INSPECT_OPTIONS, GENERATED_ERROR_HEADERS, INSPECT_PLACEHOLDERS,
  NON_ERROR_MESSAGE, NON_ERROR_PREFIX, REQUEST_DELEGATES, RESPONSE_DELEGATES, STATUS
} from './constants.js'
import type { Context, ContextPrototype, KoaError } from './types.js'
import { isNativeError, normalizeHeader } from './utils.js'

const proto: ContextPrototype & ThisType<Context> = {

  /**
   * util.inspect() implementation, which
   * just returns the JSON output.
   * @api public
   */
  inspect () {
    if (this === proto) return this
    return this.toJSON()
  },

  /**
   * Return JSON representation.
   *
   * Here we explicitly invoke .toJSON() on each
   * object, as iteration will otherwise fail due
   * to the getters and cause utilities such as
   * clone() to fail.
   * @api public
   */
  toJSON () {
    return {
      request: this.request.toJSON(),
      response: this.response.toJSON(),
      app: this.app.toJSON(),
      originalUrl: this.originalUrl,
      ...INSPECT_PLACEHOLDERS
    }
  },

  /**
   * Similar to .throw(), adds assertion.
   *
   *    this.assert(this.user, 401, 'Please login!');
   *
   * See: https://github.com/jshttp/http-assert
   * @api public
   */
  assert: httpAssert,

  /**
   * Throw an error with `status` (default 500) and
   * `msg`. Note that these are user-level
   * errors, and the message may be exposed to the client.
   *
   *    this.throw(403)
   *    this.throw(400, 'name required')
   *    this.throw('something exploded')
   *    this.throw(new Error('invalid'))
   *    this.throw(400, new Error('invalid'))
   *
   * See: https://github.com/jshttp/http-errors
   *
   * Note: `status` should only be passed as the first parameter.
   *
   * @param args Optional status, error or message, and additional properties.
   * @api public
   */
  throw (...args: [number, ...createError.UnknownError[]] | createError.UnknownError[]): never {
    throw Reflect.apply(createError, undefined, args)
  },

  /**
   * Default error handling.
   * @api private
   */
  onerror (error: unknown) {
    // Node-style callbacks pass null on success.
    if (error == null) return

    const err = normalizeError(error)
    const headerSent = this.headerSent || !this.writable
    if (headerSent) err.headerSent = true
    this.app.emit(ERROR_EVENT, err, this)
    if (headerSent) return

    setErrorHeaders(this, err)
    const code = err.status || err.statusCode
    const knownStatus = typeof code === 'number' && statuses.message[code]
    const status = knownStatus ? code : STATUS.internalServerError
    const msg = err.expose ? err.message : statuses.message[status]!
    err.status = status
    this.status = status
    this.length = Buffer.byteLength(msg)
    this.res.end(msg)
  },

  get cookies () {
    if (!this[COOKIES]) {
      this[COOKIES] = new Cookies(this.req, this.res, {
        keys: this.app.keys,
        secure: this.request.secure
      })
    }
    return this[COOKIES]
  },

  set cookies (_cookies: Cookies) {
    this[COOKIES] = _cookies
  }
}

Object.assign(proto, { [inspect.custom]: proto.inspect })
applyDelegates(RESPONSE_DELEGATES)
applyDelegates(REQUEST_DELEGATES)

export = proto

function applyDelegates (spec: typeof REQUEST_DELEGATES | typeof RESPONSE_DELEGATES) {
  const target = delegate(proto, spec.target)
  spec.methods.forEach(name => target.method(name))
  spec.accessors.forEach(name => target.access(name))
  spec.getters.forEach(name => target.getter(name))
}

function normalizeError (error: unknown): KoaError {
  if (isNativeError(error)) return error
  let message
  try {
    message = format(NON_ERROR_MESSAGE, error)
  } catch {
    message = `${NON_ERROR_PREFIX}${inspect(error, ERROR_INSPECT_OPTIONS)}`
  }
  const normalized = new Error(message)
  return normalized
}

function setErrorHeaders (ctx: Context, err: KoaError) {
  const { res } = ctx
  /* istanbul ignore else */
  if (typeof res.getHeaderNames === 'function') {
    res.getHeaderNames().forEach(name => res.removeHeader(name))
  } else {
    res._headers = {} // Node < 7.7
  }

  const headers = err.headers || {}
  Object.keys(headers).forEach(name => {
    if (GENERATED_ERROR_HEADERS.includes(name.toLowerCase())) return
    const header = normalizeHeader(name, headers[name])
    if (header) ctx.set(...header)
  })
  ctx.type = BODY_TYPE.text
}
