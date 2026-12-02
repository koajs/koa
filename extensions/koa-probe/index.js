'use strict'

const { Readable, Writable } = require('node:stream')

/**
 * Minimal ServerResponse stand-in that collects the body instead of writing it
 * to a socket. Koa only needs statusCode, headers, writeHead and a stream to
 * end, so this is enough to drive `app.callback()` without a real server.
 */
class MockResponse extends Writable {
  constructor () {
    super()
    this.statusCode = 200
    this.headers = Object.create(null)
    this.chunks = []
    this.headersSent = false
    this.socket = { destroy () {}, remoteAddress: '127.0.0.1', writable: true, destroyed: false }
  }

  setHeader (name, value) {
    this.headers[String(name).toLowerCase()] = value
  }

  getHeader (name) {
    return this.headers[String(name).toLowerCase()]
  }

  removeHeader (name) {
    delete this.headers[String(name).toLowerCase()]
  }

  getHeaderNames () {
    return Object.keys(this.headers)
  }

  getHeaders () {
    return { ...this.headers }
  }

  writeHead (statusCode, headers) {
    this.statusCode = statusCode
    this.headersSent = true
    if (headers) {
      if (Array.isArray(headers)) {
        for (let i = 0; i < headers.length; i += 2) {
          this.setHeader(headers[i], headers[i + 1])
        }
      } else {
        for (const [name, value] of Object.entries(headers)) {
          this.setHeader(name, value)
        }
      }
    }
    return this
  }

  _write (chunk, encoding, callback) {
    this.chunks.push(Buffer.from(chunk))
    callback()
  }

  end (chunk, encoding, callback) {
    if (typeof chunk === 'function') {
      callback = chunk
      chunk = undefined
    }
    if (chunk) this.chunks.push(Buffer.from(chunk))
    return super.end(callback)
  }
}

/**
 * Minimal IncomingMessage stand-in.
 */
function mockRequest ({ method, url, headers, body }) {
  const stream = Readable.from(body ? [Buffer.from(body)] : [])
  stream.method = method
  stream.url = url
  stream.originalUrl = url
  stream.headers = headers
  stream.httpVersion = '1.1'
  stream.httpVersionMajor = 1
  stream.httpVersionMinor = 1
  stream.socket = { remoteAddress: '127.0.0.1', encrypted: false }
  stream.connection = stream.socket
  return stream
}

/**
 * Run a Koa app against a synthetic request, without opening a port.
 *
 * ```js
 * const res = await probe(app, { method: 'GET', url: '/users/1' })
 * res.status   // 200
 * res.text     // '...'
 * ```
 */
async function probe (app, options = {}) {
  const method = (options.method || 'GET').toUpperCase()
  const url = options.url || '/'
  const headers = Object.fromEntries(
    Object.entries(options.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
  )

  if (options.body && headers['content-length'] === undefined) {
    headers['content-length'] = String(Buffer.byteLength(options.body))
  }

  const req = mockRequest({ method, url, headers, body: options.body })
  const res = new MockResponse()
  const callback = app.callback()

  await callback(req, res)

  const collected = () => Buffer.concat(res.chunks)

  return {
    status: res.statusCode,
    headers: res.headers,
    body: collected(),
    get text () {
      return collected().toString('utf8')
    },
    json () {
      return JSON.parse(collected().toString('utf8'))
    }
  }
}

module.exports = probe
module.exports.probe = probe
module.exports.MockResponse = MockResponse
