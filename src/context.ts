import { inspect } from 'node:util'
import type { IncomingMessage, ServerResponse } from 'node:http'
import createError from 'http-errors'
import httpAssert from 'http-assert'
import delegate from 'delegates'
import statuses from 'statuses'
import Cookies from 'cookies'

import {
  BODY_TYPE, COOKIES, ERROR_EVENT, GENERATED_ERROR_HEADERS, INSPECT_PLACEHOLDERS,
  METHOD, REQUEST_DELEGATES, RESPONSE_DELEGATES, STATUS
} from './constants.js'
import type { Context, ContextMethods, ContextPrototype, HttpErrorArgs, KoaError } from './types.js'
import { normalizeError, normalizeHeader } from './utils.js'

const proto: ContextMethods & ThisType<Context> = {

  inspect () {
    if (this === proto) return this
    return this.toJSON()
  },

  toJSON () {
    return {
      request: this.request.toJSON(),
      response: this.response.toJSON(),
      app: this.app.toJSON(),
      originalUrl: this.originalUrl,
      ...INSPECT_PLACEHOLDERS
    }
  },

  assert: httpAssert as ContextMethods['assert'],

  throw (...args): never {
    const httpError = createError as (...args: HttpErrorArgs) => KoaError
    throw httpError(...args)
  },

  onerror (error) {
    if (error == null) return

    const err = normalizeError(error)
    const headerSent = this.headerSent || !this.writable
    // Error properties may be read-only, so annotating the error is best effort.
    if (headerSent) Reflect.set(err, 'headerSent', true)
    this.app.emit(ERROR_EVENT, err, this)
    if (headerSent) return

    setErrorHeaders(this, err)
    const code = err.status || err.statusCode
    const knownStatus = typeof code === 'number' && statuses.message[code]
    const status = knownStatus ? code : STATUS.internalServerError
    const msg = err.expose ? err.message : statuses.message[status]!
    Reflect.set(err, 'status', status)
    this.status = status
    this.length = Buffer.byteLength(msg)
    const isHead = this.method === METHOD.head
    if (isHead) this.res.end()
    else this.res.end(msg)
  },

  get cookies () {
    if (!this[COOKIES]) {
      this[COOKIES] = new Cookies(this.req as IncomingMessage, this.res as ServerResponse, {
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

export default proto as ContextPrototype

function applyDelegates (spec: typeof REQUEST_DELEGATES | typeof RESPONSE_DELEGATES) {
  const target = delegate(proto, spec.target)
  spec.methods.forEach(name => target.method(name))
  spec.accessors.forEach(name => target.access(name))
  spec.getters.forEach(name => target.getter(name))
}

function setErrorHeaders (ctx: Context, err: KoaError) {
  const { res } = ctx
  if (typeof res.getHeaderNames === 'function') {
    res.getHeaderNames().forEach(name => res.removeHeader(name))
  } else {
    res._headers = {}
  }

  const headers = err.headers || {}
  Object.keys(headers).forEach(name => {
    if (GENERATED_ERROR_HEADERS.includes(name.toLowerCase())) return
    const header = normalizeHeader(name, headers[name])
    if (header) ctx.set(...header)
  })
  ctx.type = BODY_TYPE.text
}
