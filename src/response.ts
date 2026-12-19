import { inspect } from 'node:util'
import assert = require('node:assert')
import type { OutgoingHttpHeader } from 'node:http'
import type { Socket } from 'node:net'
import { extname } from 'node:path'
import { isReadable } from 'node:stream'
import contentDisposition = require('content-disposition')
import onFinish = require('on-finished')
import escape = require('escape-html')
import { is as typeis } from 'type-is'
import statuses = require('statuses')
import destroy = require('destroy')
import encodeUrl = require('encodeurl')
import vary = require('vary')
import { contentType as getType } from 'mime-types'

import {
  BODY_TYPE, CLOSE_EVENT, DECIMAL_RADIX, DEFAULT_BACK_URL, ERROR_EVENT, HEADER, HTML_CONTENT_TYPE, HTML_PREFIX,
  HTTP_1_1, HTTP_2, HTTP_URL_PREFIX, INVALID_STATUS_PREFIX, INVALID_STATUS_TYPE, JSON_CONTENT_TYPE, JSON_MEDIA_TYPE,
  JSON_NULL, MAX_STATUS_CODE, METHOD, MIN_STATUS_CODE, QUOTED_ETAG_PREFIX, RESPONSE_JSON_KEYS,
  PROTOCOL_SEPARATOR, REDIRECT_MESSAGE_PREFIX, SET_COOKIE_HEADER, SINGLE_VALUE_REQUIRED, STATUS, TEXT_CONTENT_TYPE
} from './constants.js'
import type { Cleanup, Context, HeaderEntry, HeaderValue, KoaResponse, ResponsePrototype } from './types.js'
import { getMediaType, isFetchResponse, isReadableStream, isStream, normalizeHeader, only, reportStreamError } from './utils.js'

// Node 18's declarations omit the web streams accepted by isReadable.
const isWebStreamReadable = isReadable as (stream: ReadableStream | NodeJS.ReadableStream) => boolean

const response: ResponsePrototype & ThisType<KoaResponse> = {

  /**
   * Return the request socket.
   * @api public
   */
  get socket () {
    return this.res.socket
  },

  /**
   * Return response header.
   * @api public
   */
  get header () {
    const { res } = this
    return typeof res.getHeaders === 'function'
      ? res.getHeaders()
      : res._headers || {} // Node < 7.7
  },

  /**
   * Return response header, alias as response.header
   * @api public
   */
  get headers () {
    return this.header
  },

  /**
   * Get response status code.
   * @api public
   */
  get status () {
    return this.res.statusCode
  },

  /**
   * Set response status code.
   * @api public
   */
  set status (code: number) {
    if (this.headerSent) return

    assert(Number.isInteger(code), INVALID_STATUS_TYPE)
    assert(code >= MIN_STATUS_CODE && code <= MAX_STATUS_CODE, `${INVALID_STATUS_PREFIX}${code}`)
    this._explicitStatus = true
    this.res.statusCode = code
    if (this.req.httpVersionMajor < HTTP_2) this.res.statusMessage = statuses.message[code]!
    if (this.body == null || !statuses.empty[code]) return

    const explicitNullBody = this._explicitNullBody
    this.body = null
    this._explicitNullBody = explicitNullBody
  },

  /**
   * Get response status message
   * @api public
   */
  get message (): string | undefined {
    const isHttp2OrLater = this.req?.httpVersionMajor >= HTTP_2

    if (isHttp2OrLater) return statuses.message[this.status]

    return this.res.statusMessage || statuses.message[this.status]
  },

  /**
   * Set response status message
   * @api public
   */
  set message (msg: string) {
    if (this.req?.httpVersionMajor >= HTTP_2) return
    this.res.statusMessage = msg
  },

  /**
   * Get response body.
   * @api public
   */
  get body () {
    return this._body
  },

  /**
   * Set a string, Buffer, stream, Blob, Fetch Response, or JSON body.
   * @api public
   */
  set body (val: unknown) {
    const original = this._body
    this._body = val

    // Keep an explicit length set before the first body (e.g. by koa-send).
    const replaced = original != null && original !== val
    if (replaced) this.remove(HEADER.contentLength)

    if (val == null) setEmptyBody(this, val)
    else setBodyHeaders(this, val)

    if (replaced) cleanupPreviousStream(original, val)
  },

  /**
   * Set Content-Length field to `n`.
   * @api public
   */
  set length (n: number) {
    if (!this.has(HEADER.transferEncoding)) {
      this.set(HEADER.contentLength, n)
    }
  },

  /**
   * Return parsed response Content-Length when present.
   * @api public
   */
  get length (): number | undefined {
    if (this.has(HEADER.contentLength)) {
      return Number.parseInt(String(this.get(HEADER.contentLength)), DECIMAL_RADIX) || 0
    }

    const { body } = this
    if (!body || isStream(body)) return undefined
    if (typeof body === 'string') return Buffer.byteLength(body)
    if (Buffer.isBuffer(body)) return body.length
    if (body instanceof Blob) return body.size
    if (isReadableStream(body) || isFetchResponse(body)) return undefined
    return Buffer.byteLength(JSON.stringify(body))
  },

  /**
   * Check if a header has been written to the socket.
   * @api public
   */
  get headerSent () {
    return this.res.headersSent
  },

  /**
   * Vary on `field`.
   * @api public
   */
  vary (field: string | string[]) {
    if (this.headerSent) return

    vary(this.res, field)
  },

  /**
   * Perform a 302 redirect to `url`.
   *
   * Examples:
   *
   *    this.redirect('/login');
   *    this.redirect('http://google.com');
   * @api public
   */
  redirect (url: string) {
    if (HTTP_URL_PREFIX.test(url)) {
      // formatting url again avoid security escapes
      url = new URL(url).toString()
    }
    this.set(HEADER.location, encodeUrl(url))

    // status
    if (!statuses.redirect[this.status]) this.status = STATUS.found

    const html = this.ctx.accepts(BODY_TYPE.html)
    const target = html ? escape(url) : url
    this.type = html ? HTML_CONTENT_TYPE : TEXT_CONTENT_TYPE
    this.body = `${REDIRECT_MESSAGE_PREFIX}${target}.`
  },

  /**
   * Perform a special-cased "back" to provide Referrer support.
   * When Referrer is not present, `alt` or "/" is used.
   *
   * Examples:
   *
   *    ctx.back()
   *    ctx.back('/index.html')
   * @api public
   */
  back (alt?: string) {
    const referrer = this.ctx.get(HEADER.referrer)
    if (referrer && this.ctx.host) {
      // referrer is an absolute URL, check if it's the same origin
      const ctxUrl = new URL(`${this.ctx.protocol}${PROTOCOL_SEPARATOR}${this.ctx.host}`)
      const url = new URL(referrer, ctxUrl)
      if (url.origin === ctxUrl.origin) {
        this.redirect(referrer)
        return
      }
    }

    // no referrer, use alt or '/'
    this.redirect(alt || DEFAULT_BACK_URL)
  },

  /**
   * Set Content-Disposition header to "attachment" with optional `filename`.
   *
   * @param options.type Disposition type, defaults to `attachment`.
   * @param options.fallback Fallback filename or boolean, defaults to `true`.
   * @api public
   */
  attachment (filename?: string, options?: contentDisposition.Options) {
    if (filename && !this.has(HEADER.contentType)) {
      this.type = extname(filename)
    }
    this.set(HEADER.contentDisposition, contentDisposition(filename, options))
  },

  /**
   * Set Content-Type response header with `type` through `mime.lookup()`
   * when it does not contain a charset.
   *
   * Examples:
   *
   *     this.type = '.html';
   *     this.type = 'html';
   *     this.type = 'json';
   *     this.type = 'application/json';
   *     this.type = 'png';
   * @api public
   */
  set type (value: string) {
    const type = getType(value)
    if (type) {
      this.set(HEADER.contentType, type)
    } else {
      this.remove(HEADER.contentType)
    }
  },

  /**
   * Set the Last-Modified date using a string or a Date.
   *
   *     this.response.lastModified = new Date();
   *     this.response.lastModified = '2013-09-13';
   * @api public
   */
  set lastModified (val: string | Date) {
    if (typeof val === 'string') val = new Date(val)
    this.set(HEADER.lastModified, val.toUTCString())
  },

  /**
   * Get the Last-Modified date in Date form, if it exists.
   * @api public
   */
  get lastModified (): Date | undefined {
    const date = this.get(HEADER.lastModified)
    if (date) return new Date(date as string | number)
  },

  /**
   * Set the ETag of a response.
   * This will normalize the quotes if necessary.
   *
   *     this.response.etag = 'md5hashsum';
   *     this.response.etag = '"md5hashsum"';
   *     this.response.etag = 'W/"123456789"';
   * @api public
   */
  set etag (val: string) {
    if (!QUOTED_ETAG_PREFIX.test(val)) val = `"${val}"`
    this.set(HEADER.etag, val)
  },

  /**
   * Get the ETag of a response.
   * @api public
   */
  get etag (): string | undefined {
    return this.get(HEADER.etag) as string | undefined
  },

  /**
   * Return the response mime type void of
   * parameters such as "charset".
   * @api public
   */
  get type () {
    return getMediaType(this.get(HEADER.contentType) as string | undefined)
  },

  /**
   * Check whether the response is one of the listed types.
   * Pretty much the same as `this.request.is()`.
   * @api public
   */
  is (type?: string | string[], ...types: string[]) {
    if (Array.isArray(type)) return typeis(this.type, type)
    if (type === undefined) return typeis(this.type)
    return typeis(this.type, type, ...types)
  },

  /**
   * Return response header.
   *
   * Examples:
   *
   *     this.get('Content-Type');
   *     // => "text/plain"
   *
   *     this.get('content-type');
   *     // => "text/plain"
   *
   * @return The header value, or undefined when unset.
   * @api public
   */
  get (field: string) {
    return this.res.getHeader(field)
  },

  /**
   * Returns true if the header identified by name is currently set in the outgoing headers.
   * The header name matching is case-insensitive.
   *
   * Examples:
   *
   *     this.has('Content-Type');
   *     // => true
   *
   *     this.get('content-type');
   *     // => true
   * @api public
   */
  has (field: string) {
    return typeof this.res.hasHeader === 'function'
      ? this.res.hasHeader(field)
      // Node < 7.7
      : field.toLowerCase() in this.headers
  },

  /**
   * Set header `field` to `val` or pass
   * an object of header fields.
   *
   * Examples:
   *
   *    this.set('Foo', ['bar', 'baz']);
   *    this.set('Accept', 'application/json');
   *    this.set({ Accept: 'text/plain', 'X-API-Key': 'tobi' });
   *
   * @param field Header name or map of headers.
   * @param val Value for a single header.
   * @api public
   */
  set (field: string | Record<string, HeaderValue>, val?: HeaderValue) {
    if (this.headerSent || !field) return

    const entries: HeaderEntry[] = typeof field === 'string' ? [[field, val!]] : Object.entries(field)
    const headers = entries.map(([name, value]) => {
      const header = normalizeHeader(name, value)
      if (!header) assert.fail(`${name} ${SINGLE_VALUE_REQUIRED}`)
      return header
    })

    headers.forEach(([name, value]) => {
      // Node also accepts mixed arrays, such as [0, '10'] after append().
      this.res.setHeader(name, value as OutgoingHttpHeader)
      if (this.has(HEADER.transferEncoding)) this.remove(HEADER.contentLength)
    })
  },

  /**
   * Append additional header `field` with value `val`.
   *
   * Examples:
   *
   * ```
   * this.append('Link', ['<http://localhost/>', '<http://localhost:3000/>']);
   * this.append('Set-Cookie', 'foo=bar; Path=/; HttpOnly');
   * this.append('Warning', '199 Miscellaneous warning');
   * ```
   * @api public
   */
  append (field: string, val: HeaderValue) {
    const prev = this.get(field)
    if (!prev && prev !== 0) return this.set(field, val)
    const values: Array<string | number> = []
    return this.set(field, values.concat(prev, val))
  },

  /**
   * Remove header `field`.
   * @api public
   */
  remove (field: string) {
    if (this.headerSent) return

    this.res.removeHeader(field)
  },

  /**
   * Checks if the request is writable.
   * Tests for the existence of the socket
   * as node sometimes does not set it.
   * @api private
   */
  get writable () {
    // can't write any more after response finished
    // response.writableEnded is available since Node > 12.9
    // https://nodejs.org/api/http.html#http_response_writableended
    // response.finished is undocumented feature of previous Node versions
    // https://stackoverflow.com/questions/16254385/undocumented-response-finished-in-node-js
    if (this.res.writableEnded || this.res.finished) return false

    const socket = this.res.socket
    // There are already pending outgoing res, but still writable
    // https://github.com/nodejs/node/blob/v4.4.7/lib/_http_server.js#L486
    if (!socket) return true
    return socket.writable
  },

  /**
   * Inspect implementation.
   * @api public
   */
  inspect () {
    if (!this.res) return
    return { ...this.toJSON(), body: this.body }
  },

  /**
   * Return JSON representation.
   * @api public
   */
  toJSON () {
    return only(this, RESPONSE_JSON_KEYS)
  },

  _removeConflictingHeaders () {
    if (this.headerSent) return
    if (this.req?.httpVersion !== HTTP_1_1) return
    if (this.req.method === METHOD.head) this.remove(HEADER.trailer)
    const omitLength = this.has(HEADER.trailer) || this.has(HEADER.transferEncoding)
    if (omitLength) this.remove(HEADER.contentLength)
  },

  /**
   * Flush any set headers and begin the body
   */
  flushHeaders () {
    this._removeConflictingHeaders()
    this.res.flushHeaders()
  }
}

Object.assign(response, { [inspect.custom]: response.inspect })

export = response

function setEmptyBody (response: KoaResponse, value: null | undefined) {
  const emptyStatus = statuses.empty[response.status]
  const sendJsonNull = !emptyStatus && response.type === JSON_CONTENT_TYPE
  if (sendJsonNull) {
    response._body = JSON_NULL
    if (response.has(HEADER.contentLength)) response.length = Buffer.byteLength(JSON_NULL)
    return
  }

  if (!emptyStatus) response.status = STATUS.noContent
  if (value === null) response._explicitNullBody = true
  response.remove(HEADER.contentType)
  response.remove(HEADER.contentLength)
  response.remove(HEADER.transferEncoding)
}

function setBodyHeaders (response: KoaResponse, body: unknown) {
  if (!response._explicitStatus) response.status = STATUS.ok
  const needsType = !response.has(HEADER.contentType)

  if (typeof body === 'string') {
    if (needsType) response.type = HTML_PREFIX.test(body) ? BODY_TYPE.html : BODY_TYPE.text
    response.length = Buffer.byteLength(body)
  } else if (Buffer.isBuffer(body)) {
    if (needsType) response.type = BODY_TYPE.binary
    response.length = body.length
  } else if (isStream(body)) {
    onFinish(response.res, destroy.bind(null, body))
    if (needsType) response.type = BODY_TYPE.binary
  } else {
    setWebOrJsonBody(response, body, needsType)
  }
}

function setWebOrJsonBody (response: KoaResponse, body: unknown, needsType: boolean) {
  if (isReadableStream(body)) {
    onWebStreamFinish(response, () => cancelUnusedStream(response.ctx, body))
    if (needsType) response.type = BODY_TYPE.binary
  } else if (body instanceof Blob) {
    if (needsType) response.type = body.type || BODY_TYPE.binary
    response.length = body.size
  } else if (isFetchResponse(body)) {
    setFetchResponse(response, body, needsType)
  } else {
    response.remove(HEADER.contentLength)
    if (!JSON_MEDIA_TYPE.test(response.type)) response.type = BODY_TYPE.json
  }
}

function setFetchResponse (response: KoaResponse, body: Response, needsType: boolean) {
  onWebStreamFinish(response, () => cancelUnusedStream(response.ctx, body.body))
  response.status = body.status
  if (needsType) response.type = BODY_TYPE.binary

  const { headers } = body
  /**
   * Joining Set-Cookie values breaks cookies containing commas in Expires.
   * Early Node 18 releases lack getSetCookie().
   */
  const canSplitCookies = typeof headers.getSetCookie === 'function'
  for (const key of headers.keys()) {
    const splitCookies = canSplitCookies && key === SET_COOKIE_HEADER
    const value = splitCookies ? headers.getSetCookie() : headers.get(key)!
    response.set(key, value)
  }
}

function cleanupPreviousStream (previous: unknown, next: unknown) {
  if (!isStream(previous)) return
  previous.once(ERROR_EVENT, () => {})
  // A replacement stream may wrap the previous one.
  if (!isStream(next)) destroy(previous)
}

function onWebStreamFinish (response: KoaResponse, cleanup: Cleanup) {
  const { req, res } = response
  const isHttp2Head = req.httpVersionMajor === HTTP_2 && req.method === METHOD.head
  const stream = isHttp2Head && res.stream
  if (stream) {
    const closed = stream.closed || stream.destroyed
    if (closed) setImmediate(cleanup)
    else stream.once(CLOSE_EVENT, cleanup)
    return
  }

  const socket = res.socket === null ? req.socket : null
  const closed = socket && (res.closed || socket.destroyed)
  if (!socket) onFinish(res, cleanup)
  else if (closed) setImmediate(cleanup)
  else queueStreamCleanup(response, socket, cleanup)
}

function queueStreamCleanup (response: KoaResponse, socket: Socket, cleanup: Cleanup) {
  const { res } = response
  const done = () => {
    response._queuedCleanups?.delete(done)
    res.off(CLOSE_EVENT, done)
    socket.off(CLOSE_EVENT, done)
    cleanup()
  }
  response._queuedCleanups ??= new Set()
  response._queuedCleanups.add(done)
  res.once(CLOSE_EVENT, done)
  socket.once(CLOSE_EVENT, done)
}

function cancelUnusedStream (ctx: Context, stream: ReadableStream | null) {
  const skip = ctx.respond === false || !stream
  if (skip) return
  const unused = isWebStreamReadable(stream) && !stream.locked
  if (unused) stream.cancel().catch(err => reportStreamError(ctx, err))
}
