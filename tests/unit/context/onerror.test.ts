'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const http = require('node:http')
const http2 = require('node:http2')
const { inspect } = require('node:util')
const request = require('supertest')
const Koa = require('../../..')
const context = require('../../utils/context.ts')

describe('ctx.onerror(err)', () => {
  it('should ignore invalid singleton arrays and preserve the original error', async () => {
    const app = new Koa()
    app.use(ctx => {
      ctx.throw(418, 'boom', { headers: { Location: [['/a', '/b']], ETag: [undefined], 'X-Test': 'ok' } })
    })

    const res = await request(app.callback())
      .get('/')
      .timeout({ deadline: 1000 })
      .expect(418, 'boom')
      .expect('X-Test', 'ok')

    assert.strictEqual(res.headers.location, undefined)
    assert.strictEqual(res.headers.etag, undefined)
  })

  it('should respond', () => {
    const app = new Koa()

    app.use((ctx, next) => {
      ctx.body = 'something else'

      ctx.throw(418, 'boom')
    })

    return request(app.callback())
      .get('/')
      .expect(418)
      .expect('Content-Type', 'text/plain; charset=utf-8')
      .expect('Content-Length', '4')
  })

  it('should unset all headers', async () => {
    const app = new Koa()

    app.use((ctx, next) => {
      ctx.set('Vary', 'Accept-Encoding')
      ctx.set('X-CSRF-Token', 'asdf')
      ctx.body = 'response'

      ctx.throw(418, 'boom')
    })

    const res = await request(app.callback())
      .get('/')
      .expect(418)
      .expect('Content-Type', 'text/plain; charset=utf-8')
      .expect('Content-Length', '4')

    assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'vary'), false)
    assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'x-csrf-token'), false)
  })

  it('should set headers specified in the error', async () => {
    const app = new Koa()

    app.use((ctx, next) => {
      ctx.set('Vary', 'Accept-Encoding')
      ctx.set('X-CSRF-Token', 'asdf')
      ctx.body = 'response'

      throw Object.assign(new Error('boom'), {
        status: 418,
        expose: true,
        headers: {
          'Content-Length': ['1', '2'],
          'cOnTeNt-TyPe': ['text/plain', 'application/json'],
          lOcAtIoN: ['/first', '/second'],
          'Last-Modified': [],
          ETag: ['"a,b"'],
          'Set-Cookie': ['first=1', 'second=2'],
          'X-New-Header': 'Value'
        }
      })
    })

    const res = await request(app.callback())
      .get('/')
      .timeout({ deadline: 1000 })
      .expect(418, 'boom')
      .expect('Content-Type', 'text/plain; charset=utf-8')
      .expect('Content-Length', '4')
      .expect('ETag', '"a,b"')
      .expect('X-New-Header', 'Value')

    assert.strictEqual(res.headers.location, undefined)
    assert.strictEqual(res.headers['last-modified'], undefined)
    assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'vary'), false)
    assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'x-csrf-token'), false)
    assert.deepStrictEqual(res.headers['set-cookie'], ['first=1', 'second=2'])
  })

  it('should ignore encoding headers specified in the error', async () => {
    const app = new Koa()

    app.use(ctx => {
      // e.g. an API client that attaches the upstream response headers
      ctx.throw(429, 'slow down', {
        headers: {
          'content-encoding': 'gzip',
          'Transfer-Encoding': 'chunked',
          'Retry-After': '1'
        }
      })
    })

    const res = await request(app.callback())
      .get('/')
      .timeout({ deadline: 1000 })
      .expect(429, 'slow down')
      .expect('Content-Length', '9')
      .expect('Retry-After', '1')

    assert.strictEqual(res.headers['content-encoding'], undefined)
    assert.strictEqual(res.headers['transfer-encoding'], undefined)
  })

  for (const [name, value, message] of [
    ['an Error', new Error('mock error'), 'mock error'],
    ['a BigInt', 1n, 'non-error thrown: 1n']
  ]) {
    it(`should ignore ${name} after headerSent`, async () => {
      const app = new Koa()
      const errors = []

      app.on('error', (err, { res }) => {
        errors.push(err)
        res.end()
      })

      app.use(async ctx => {
        ctx.status = 200
        ctx.set('X-Foo', 'Bar')
        ctx.flushHeaders()
        await Promise.reject(value)
        ctx.body = 'response'
      })

      await request(app.callback())
        .get('/')
        .timeout({ deadline: 1000 })
        .expect('X-Foo', 'Bar')
        .expect(200)

      assert.strictEqual(errors.length, 1)
      assert(errors[0] instanceof Error)
      assert.strictEqual(errors[0].message, message)
      assert.strictEqual(errors[0].headerSent, true)
    })
  }

  it('should set status specified in the error using statusCode', () => {
    const app = new Koa()

    app.use((ctx, next) => {
      ctx.body = 'something else'
      const err = new Error('Not found')
      err.statusCode = 404
      throw err
    })

    return request(app.callback())
      .get('/')
      .expect(404)
      .expect('Content-Type', 'text/plain; charset=utf-8')
      .expect('Not Found')
  })

  describe('when invalid err.statusCode', () => {
    describe('not number', () => {
      it('should respond 500', () => {
        const app = new Koa()

        app.use((ctx, next) => {
          ctx.body = 'something else'
          const err = new Error('some error')
          err.statusCode = 'notnumber'
          throw err
        })

        return request(app.callback())
          .get('/')
          .expect(500)
          .expect('Content-Type', 'text/plain; charset=utf-8')
          .expect('Internal Server Error')
      })
    })
  })

  describe('when invalid err.status', () => {
    describe('not number', () => {
      it('should respond 500', () => {
        const app = new Koa()

        app.use((ctx, next) => {
          ctx.body = 'something else'
          const err = new Error('some error')
          err.status = 'notnumber'
          throw err
        })

        return request(app.callback())
          .get('/')
          .expect(500)
          .expect('Content-Type', 'text/plain; charset=utf-8')
          .expect('Internal Server Error')
      })
    })
    describe('not http status code', () => {
      it('should respond 500', () => {
        const app = new Koa()

        app.use((ctx, next) => {
          ctx.body = 'something else'
          const err = new Error('some error')
          err.status = 9999
          throw err
        })

        return request(app.callback())
          .get('/')
          .expect(500)
          .expect('Content-Type', 'text/plain; charset=utf-8')
          .expect('Internal Server Error')
      })
    })
  })

  describe('when error from another scope thrown', () => {
    it('should handle it like a normal error', async () => {
      const ExternError = require('vm').runInNewContext('Error')

      const app = new Koa()
      const error = Object.assign(new ExternError('boom'), {
        status: 418,
        expose: true
      })
      app.use((ctx, next) => {
        throw error
      })

      const gotRightErrorPromise = new Promise((resolve, reject) => {
        app.on('error', receivedError => {
          try {
            assert.strictEqual(receivedError, error)
            resolve()
          } catch (e) {
            reject(e)
          }
        })
      })

      await request(app.callback())
        .get('/')
        .expect(418)

      await gotRightErrorPromise
    })
  })

  describe('when non-error thrown', () => {
    const circular = { value: 1n }
    circular.self = circular

    for (const [name, value] of [
      ['a BigInt', 1n],
      ['an object containing a BigInt', { value: 1n }],
      ['a circular object containing a BigInt', circular],
      ['an object with a throwing inspection hook', {
        value: 1n,
        [inspect.custom] () {
          throw new Error('custom inspection invoked')
        }
      }]
    ]) {
      it(`should respond when rejecting ${name}`, async () => {
        const app = new Koa()
        const errors = []
        app.on('error', err => errors.push(err))
        app.use(() => Promise.reject(value))

        await request(app.callback())
          .get('/')
          .timeout({ deadline: 1000 })
          .expect(500, 'Internal Server Error')
          .expect('Content-Type', 'text/plain; charset=utf-8')

        assert.strictEqual(errors.length, 1)
        assert(errors[0] instanceof Error)
        assert.match(errors[0].message, /^non-error thrown: /)
        assert.match(errors[0].message, /1n/)
      })
    }

    it('should respond when toJSON throws without calling it again', async () => {
      const app = new Koa()
      const errors = []
      let calls = 0
      const value = {
        toJSON () {
          calls++
          throw new Error('toJSON invoked')
        }
      }
      app.on('error', err => errors.push(err))
      app.use(() => Promise.reject(value))

      await request(app.callback())
        .get('/')
        .timeout({ deadline: 1000 })
        .expect(500, 'Internal Server Error')
        .expect('Content-Type', 'text/plain; charset=utf-8')

      assert.strictEqual(calls, 1)
      assert.strictEqual(errors.length, 1)
      assert(errors[0] instanceof Error)
      assert.match(errors[0].message, /^non-error thrown: /)
    })

    it('should respond when a getter throws without calling it again', async () => {
      const app = new Koa()
      const errors = []
      let calls = 0
      const value = {
        get value () {
          calls++
          throw new Error('getter invoked')
        }
      }
      app.on('error', err => errors.push(err))
      app.use(() => Promise.reject(value))

      await request(app.callback())
        .get('/')
        .timeout({ deadline: 1000 })
        .expect(500, 'Internal Server Error')
        .expect('Content-Type', 'text/plain; charset=utf-8')

      assert.strictEqual(calls, 1)
      assert.strictEqual(errors.length, 1)
      assert(errors[0] instanceof Error)
      assert.match(errors[0].message, /^non-error thrown: /)
    })

    it('should respond with non-error thrown message', () => {
      const app = new Koa()

      app.use((ctx, next) => {
        throw 'string error' // eslint-disable-line no-throw-literal
      })

      return request(app.callback())
        .get('/')
        .expect(500)
        .expect('Content-Type', 'text/plain; charset=utf-8')
        .expect('Internal Server Error')
    })

    it('clears existing headers when the response lacks getHeaderNames()', () => {
      const ctx = context()
      ctx.app.on('error', () => {})
      ctx.res.end = () => {}
      ctx.set('X-Test', 'original')
      ctx.onerror(new Error('boom'))
      assert.strictEqual(ctx.response.has('X-Test'), false)
      assert.strictEqual(ctx.status, 500)
    })

    it('should use res.getHeaderNames() accessor when available', () => {
      let removed = 0
      const ctx = context()

      ctx.app.emit = () => {}
      ctx.res = {
        getHeaderNames: () => ['content-type', 'content-length'],
        removeHeader: () => removed++,
        end: () => {},
        emit: () => {}
      }

      ctx.onerror(new Error('error'))

      assert.strictEqual(removed, 2)
    })

    it('should stringify error if it is an object', async () => {
      const app = new Koa()

      app.on('error', err => {
        let assertionRan = false
        assert.strictEqual(err.message, 'non-error thrown: {"key":"value"}')
        assertionRan = true
        assert(assertionRan, 'assertion was not executed')
      })

      app.use(async ctx => {
        throw { key: 'value' } // eslint-disable-line no-throw-literal
      })

      await request(app.callback())
        .get('/')
        .expect(500)
        .expect('Internal Server Error')
    })
  })

  describe('when HEAD request throws', () => {
    it('should respond without writing a body on HTTP/2', async t => {
      const app = new Koa()
      const appErrors = []
      const streamErrors = []

      app.on('error', err => appErrors.push(err))
      app.use(ctx => {
        ctx.throw(404, 'missing')
      })

      const server = http2.createServer(app.callback())
      server.on('session', session => {
        session.on('stream', stream => {
          stream.on('error', err => streamErrors.push(err))
        })
      })
      server.listen(0)
      await once(server, 'listening')
      const client = http2.connect(`http://127.0.0.1:${server.address().port}`)
      t.after(async () => {
        client.destroy()
        server.close()
        await once(server, 'close')
      })

      const res = await new Promise((resolve, reject) => {
        const req = client.request({ ':method': 'HEAD', ':path': '/' })
        const timer = setTimeout(() => {
          req.destroy()
          reject(new Error('HTTP/2 HEAD error request timed out'))
        }, 1500)
        let headers
        let body = ''
        req.setEncoding('utf8')
        req.on('response', h => { headers = h })
        req.on('data', chunk => { body += chunk })
        req.on('end', () => {
          clearTimeout(timer)
          resolve({ headers, body })
        })
        req.on('error', err => {
          clearTimeout(timer)
          reject(err)
        })
        req.end()
      })

      assert.strictEqual(res.headers[':status'], 404)
      assert.strictEqual(res.headers['content-type'], 'text/plain; charset=utf-8')
      assert.strictEqual(res.headers['content-length'], '7')
      assert.strictEqual(res.body, '')
      assert.strictEqual(appErrors.length, 1)
      assert.strictEqual(appErrors[0].headerSent, undefined)
      assert.deepStrictEqual(streamErrors, [])
    })

    it('should not write a body on HTTP/1.1 when rejectNonStandardBodyWrites is enabled', async t => {
      const app = new Koa()
      app.on('error', () => {})
      app.use(ctx => {
        ctx.throw(404, 'missing')
      })

      const server = http.createServer({ rejectNonStandardBodyWrites: true }, app.callback())
      server.listen(0)
      await once(server, 'listening')
      t.after(async () => {
        server.close()
        await once(server, 'close')
      })

      const res = await new Promise((resolve, reject) => {
        const req = http.request({
          hostname: '127.0.0.1',
          port: server.address().port,
          method: 'HEAD',
          path: '/'
        }, response => {
          let body = ''
          response.setEncoding('utf8')
          response.on('data', chunk => { body += chunk })
          response.on('end', () => resolve({
            statusCode: response.statusCode,
            headers: response.headers,
            body
          }))
        })
        req.setTimeout(1500, () => {
          req.destroy(new Error('HTTP/1.1 HEAD error request timed out'))
        })
        req.on('error', reject)
        req.end()
      })

      assert.strictEqual(res.statusCode, 404)
      assert.strictEqual(res.headers['content-type'], 'text/plain; charset=utf-8')
      assert.strictEqual(res.headers['content-length'], '7')
      assert.strictEqual(res.body, '')
    })
  })
})
