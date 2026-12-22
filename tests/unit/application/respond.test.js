'use strict'

const { describe, it } = require('node:test')
const { EventEmitter } = require('node:events')
const { ServerResponse } = require('node:http')
const net = require('node:net')
const { PassThrough, Readable } = require('node:stream')
const { text } = require('node:stream/consumers')
const { setImmediate: nextTurn } = require('node:timers/promises')
const request = require('supertest')
const statuses = require('statuses')
const assert = require('node:assert/strict')
const Koa = require('../../..')
const fs = require('fs')

describe('app.respond', () => {
  it('sends JSON when Fetch globals are unavailable', async t => {
    const { Response, ReadableStream } = globalThis
    t.after(() => Object.assign(globalThis, { Response, ReadableStream }))
    globalThis.Response = undefined
    globalThis.ReadableStream = undefined
    const app = new Koa()
    app.use(ctx => { ctx.body = { ok: true } })
    await request(app.callback()).get('/').expect(200, { ok: true })
  })

  it('removes the length before a later header write fails', async () => {
    const app = new Koa()
    app.use(ctx => {
      ctx.body = 'hello'
      const headers = { 'Transfer-Encoding': 'chunked', 'X-Invalid': 'bad\nvalue' }
      assert.throws(() => ctx.set(headers), { code: 'ERR_INVALID_CHAR' })
    })
    const res = await request(app.callback()).get('/').expect(200, 'hello')
    assert.strictEqual(res.headers['content-length'], undefined)
    assert.strictEqual(res.headers['transfer-encoding'], 'chunked')
  })

  describe('when ctx.respond === false', () => {
    it('should function (ctx)', () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = 'Hello'
        ctx.respond = false

        const res = ctx.res
        res.statusCode = 200
        setImmediate(() => {
          res.setHeader('Content-Type', 'text/plain')
          res.setHeader('Content-Length', '3')
          res.end('lol')
        })
      })

      return request(app.callback())
        .get('/')
        .expect(200)
        .expect('lol')
    })

    it('should ignore set header after header sent', () => {
      const app = new Koa()
      app.use(ctx => {
        ctx.body = 'Hello'
        ctx.respond = false

        const res = ctx.res
        res.statusCode = 200
        res.setHeader('Content-Type', 'text/plain')
        res.setHeader('Content-Length', '3')
        res.end('lol')
        ctx.set('foo', 'bar')
      })

      return request(app.callback())
        .get('/')
        .expect(200)
        .expect('lol')
        .expect(res => {
          assert(!res.headers.foo)
        })
    })

    it('should ignore set status after header sent', () => {
      const app = new Koa()
      app.use(ctx => {
        ctx.body = 'Hello'
        ctx.respond = false

        const res = ctx.res
        res.statusCode = 200
        res.setHeader('Content-Type', 'text/plain')
        res.setHeader('Content-Length', '3')
        res.end('lol')
        ctx.status = 201
      })

      return request(app.callback())
        .get('/')
        .expect(200)
        .expect('lol')
    })
  })

  describe('when this.type === null', () => {
    it('should not send Content-Type header', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = ''
        ctx.type = null
      })

      const res = await request(app.callback())
        .get('/')
        .expect(200)

      assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-type'), false)
    })
  })

  function testUnusedBody (type, createBody) {
    for (const [method, status] of [['head', 200], ['get', 204], ['get', 205], ['get', 304]]) {
      it(`cancels an unused ${type} body on ${method.toUpperCase()} ${status}`, async t => {
        const app = new Koa()
        const cancel = t.mock.fn()
        app.use(ctx => {
          ctx.body = createBody(new ReadableStream({ cancel }))
          ctx.status = status
        })

        await request(app.callback())[method]('/').expect(status)
        assert.strictEqual(cancel.mock.callCount(), 1)
      })
    }
  }

  testUnusedBody('ReadableStream', stream => stream)
  testUnusedBody('Response', stream => new Response(stream))

  function http2Context (stream) {
    const req = { httpVersionMajor: 2, method: 'GET' }
    const res = new ServerResponse(req)
    res.stream = stream
    const closed = stream.closed || stream.destroyed
    res.socket = closed ? undefined : stream
    const ctx = new Koa().createContext(req, res)
    return ctx
  }

  it('destroys a Node body assigned after HTTP/2 close', async () => {
    const stream = new EventEmitter()
    stream.closed = true
    const ctx = http2Context(stream)
    const body = new PassThrough()
    ctx.body = body
    await nextTurn()
    assert.strictEqual(body.destroyed, true)
    assert.strictEqual(stream.listenerCount('close'), 0)
  })

  it('cancels a web body assigned after HTTP/2 stream destruction', async t => {
    const stream = new EventEmitter()
    stream.destroyed = true
    const ctx = http2Context(stream)
    const cancel = t.mock.fn()
    ctx.body = new ReadableStream({ cancel })
    await nextTurn()
    assert.strictEqual(cancel.mock.callCount(), 1)
  })

  it('keeps a Node body open until its HTTP/2 stream closes', () => {
    const stream = new PassThrough()
    const ctx = http2Context(stream)
    const body = new PassThrough()
    ctx.body = body
    assert.strictEqual(body.destroyed, false)
    stream.emit('close')
    assert.strictEqual(body.destroyed, true)
    assert.strictEqual(stream.listenerCount('close'), 0)
  })

  it('cancels an unused Response body once on HTTP/2 close', t => {
    const stream = new PassThrough()
    const ctx = http2Context(stream)
    const cancel = t.mock.fn()
    ctx.body = new Response(new ReadableStream({ cancel }))
    assert.strictEqual(cancel.mock.callCount(), 0)
    stream.emit('close')
    assert.strictEqual(cancel.mock.callCount(), 1)
    assert.strictEqual(stream.listenerCount('close'), 0)
  })

  it('sends a complete HTTP/2 GET body before cleanup', async () => {
    const app = new Koa()
    app.use(ctx => {
      ctx.type = 'text'
      ctx.body = new PassThrough()
      ctx.body.end('complete')
    })

    await request(app.callback(), { http2: true }).get('/').expect(200, 'complete')
  })

  it('cancels an unused HTTP/2 HEAD body after middleware finishes', async () => {
    const app = new Koa()
    const events = []
    const stream = new ReadableStream({ cancel () { events.push('cancel') } })
    app.use(async ctx => {
      ctx.body = new Response(stream)
      await nextTurn()
      events.push('middleware finished')
    })

    await request(app.callback(), { http2: true }).head('/').expect(200)
    assert.deepStrictEqual(events, ['middleware finished', 'cancel'])
  })

  it('reports a cancellation error without changing the HEAD response', async t => {
    const app = new Koa()
    const failure = new Error('cancel failed')
    const onError = t.mock.fn()
    app.on('error', onError)
    app.use(ctx => {
      ctx.body = new ReadableStream({ cancel () { throw failure } })
    })

    await request(app.callback()).head('/').expect(200)
    assert.strictEqual(onError.mock.callCount(), 1)
    assert.strictEqual(onError.mock.calls[0].arguments[0], failure)
  })

  it('cancels an unused body before a queued response gets its socket', async t => {
    const app = new Koa()
    const cancel = t.mock.fn()
    const socket = new EventEmitter()
    const req = { method: 'HEAD', socket }
    const res = new ServerResponse(req)
    app.use(ctx => { ctx.body = new ReadableStream({ cancel }) })

    await app.callback()(req, res)
    assert.strictEqual(res.writableFinished, false)
    assert.strictEqual(cancel.mock.callCount(), 1)
    assert.strictEqual(socket.listenerCount('close'), 0)
  })

  describe('when HEAD is used', () => {
    it('should not respond with the body', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = 'Hello'
      })

      const res = await request(app.callback())
        .head('/')
        .expect(200)

      assert.strictEqual(res.headers['content-type'], 'text/plain; charset=utf-8')
      assert.strictEqual(res.headers['content-length'], '5')
      assert(!res.text)
    })

    it('should keep json headers', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = { hello: 'world' }
      })

      const res = await request(app.callback())
        .head('/')
        .expect(200)

      assert.strictEqual(res.headers['content-type'], 'application/json; charset=utf-8')
      assert.strictEqual(res.headers['content-length'], '17')
      assert(!res.text)
    })

    it('should keep string headers', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = 'hello world'
      })

      const res = await request(app.callback())
        .head('/')
        .expect(200)

      assert.strictEqual(res.headers['content-type'], 'text/plain; charset=utf-8')
      assert.strictEqual(res.headers['content-length'], '11')
      assert(!res.text)
    })

    it('should keep buffer headers', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = Buffer.from('hello world')
      })

      const res = await request(app.callback())
        .head('/')
        .expect(200)

      assert.strictEqual(res.headers['content-type'], 'application/octet-stream')
      assert.strictEqual(res.headers['content-length'], '11')
      assert(!res.text)
    })

    it('should keep stream header if set manually', async () => {
      const app = new Koa()

      const { length } = fs.readFileSync('package.json')

      app.use(ctx => {
        ctx.length = length
        ctx.body = fs.createReadStream('package.json')
      })

      const res = await request(app.callback())
        .head('/')
        .expect(200)

      assert.strictEqual(~~res.header['content-length'], length)
      assert(!res.text)
    })

    it('should respond with a 404 if no body was set', () => {
      const app = new Koa()

      app.use(ctx => {

      })

      return request(app.callback())
        .head('/')
        .expect(404)
    })

    it('should respond with a 200 if body = ""', () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = ''
      })

      return request(app.callback())
        .head('/')
        .expect(200)
    })

    it('should not overwrite the content-type', () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.status = 200
        ctx.type = 'application/javascript'
      })

      return request(app.callback())
        .head('/')
        .expect('content-type', /application\/javascript/)
        .expect(200)
    })
  })

  describe('when no middleware is present', () => {
    it('should 404', () => {
      const app = new Koa()

      return request(app.callback())
        .get('/')
        .expect(404)
    })
  })

  describe('when res has already been written to', () => {
    it('should not cause an app error', () => {
      const app = new Koa()

      app.use((ctx, next) => {
        const res = ctx.res
        ctx.status = 200
        res.setHeader('Content-Type', 'text/html')
        res.write('Hello')
      })

      app.on('error', err => { throw err })

      return request(app.callback())
        .get('/')
        .expect(200)
    })

    it('should send the right body', () => {
      const app = new Koa()

      app.use((ctx, next) => {
        const res = ctx.res
        ctx.status = 200
        res.setHeader('Content-Type', 'text/html')
        res.write('Hello')
        return new Promise(resolve => {
          setTimeout(() => {
            res.end('Goodbye')
            resolve()
          }, 0)
        })
      })

      return request(app.callback())
        .get('/')
        .expect(200)
        .expect('HelloGoodbye')
    })
  })

  describe('when .body is missing', () => {
    describe('with status=400', () => {
      it('sends the status message after a 204 clears the body', async () => {
        const app = new Koa()
        app.use(ctx => {
          ctx.body = false
          ctx.status = 204
          ctx.body = undefined
          ctx.status = 400
        })

        await request(app.callback()).get('/').expect(400, 'Bad Request')
      })

      it('should respond with the associated status message', () => {
        const app = new Koa()

        app.use(ctx => {
          ctx.status = 400
        })

        return request(app.callback())
          .get('/')
          .expect(400)
          .expect('Content-Length', '11')
          .expect('Bad Request')
      })
    })

    describe('with status=204', () => {
      it('should respond without a body', async () => {
        const app = new Koa()

        app.use(ctx => {
          ctx.status = 204
        })

        const res = await request(app.callback())
          .get('/')
          .expect(204)
          .expect('')

        assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-type'), false)
      })
    })

    describe('with status=205', () => {
      it('should respond without a body', async () => {
        const app = new Koa()

        app.use(ctx => {
          ctx.status = 205
        })

        const res = await request(app.callback())
          .get('/')
          .expect(205)
          .expect('')

        assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-type'), false)
      })
    })

    describe('with status=304', () => {
      it('should respond without a body', async () => {
        const app = new Koa()

        app.use(ctx => {
          ctx.status = 304
        })

        const res = await request(app.callback())
          .get('/')
          .expect(304)
          .expect('')

        assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-type'), false)
      })
    })

    describe('with custom status=700', () => {
      it('should respond with the associated status message', async () => {
        const app = new Koa()
        statuses.message['700'] = 'custom status'

        app.use(ctx => {
          ctx.status = 700
        })

        const res = await request(app.callback())
          .get('/')
          .expect(700)
          .expect('custom status')

        assert.strictEqual(res.res.statusMessage, 'custom status')
      })
    })

    describe('with custom statusMessage=ok', () => {
      it('should respond with the custom status message', async () => {
        const app = new Koa()

        app.use(ctx => {
          ctx.status = 200
          ctx.message = 'ok'
        })

        const res = await request(app.callback())
          .get('/')
          .expect(200)
          .expect('ok')

        assert.strictEqual(res.res.statusMessage, 'ok')
      })
    })

    describe('with custom status without message', () => {
      it('should respond with the status code number', () => {
        const app = new Koa()

        app.use(ctx => {
          ctx.res.statusCode = 701
        })

        return request(app.callback())
          .get('/')
          .expect(701)
          .expect('701')
      })
    })
  })

  describe('when .body is a null', () => {
    it('should respond 204 by default', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = null
      })

      const res = await request(app.callback())
        .get('/')
        .expect(204)
        .expect('')

      assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-type'), false)
    })

    it('should respond 204 with status=200', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.status = 200
        ctx.body = null
      })

      const res = await request(app.callback())
        .get('/')
        .expect(204)
        .expect('')

      assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-type'), false)
    })

    it('should respond 205 with status=205', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.status = 205
        ctx.body = null
      })

      const res = await request(app.callback())
        .get('/')
        .expect(205)
        .expect('')

      assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-type'), false)
    })

    it('should respond 304 with status=304', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.status = 304
        ctx.body = null
      })

      const res = await request(app.callback())
        .get('/')
        .expect(304)
        .expect('')

      assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-type'), false)
    })
  })

  describe('when .body is undefined', () => {
    it('should respond 204 by default', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = undefined
      })

      const res = await request(app.callback())
        .get('/')
        .expect(204)
        .expect('')

      assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-type'), false)
    })

    it('should respond 204 with status=200', async () => {
      const app = new Koa()
      app.use(ctx => {
        ctx.status = 200
        ctx.body = undefined
      })

      const res = await request(app.callback())
        .get('/')
        .expect(204)
        .expect('')

      assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-type'), false)
    })
  })

  describe('when .body is a string', () => {
    it('should respond', () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = 'Hello'
      })

      return request(app.callback())
        .get('/')
        .expect('Hello')
    })
  })

  describe('when .body is a Buffer', () => {
    it('should respond', () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = Buffer.from('Hello')
      })

      return request(app.callback())
        .get('/')
        .expect(200)
        .expect(Buffer.from('Hello'))
    })
  })

  describe('when .body is a Blob', () => {
    it('should respond', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = new Blob(['Hello'])
      })

      const expectedBlob = new Blob(['Hello'])

      const res = await request(app.callback())
        .get('/')
        .expect(200)

      assert.deepStrictEqual(res.body, Buffer.from(await expectedBlob.arrayBuffer()))
    })

    it('should keep Blob headers', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = new Blob(['hello world'])
      })

      return request(app.callback())
        .head('/')
        .expect(200)
        .expect('content-type', 'application/octet-stream')
        .expect('content-length', '11')
    })
  })

  describe('when .body is a ReadableStream', () => {
    it('should respond', async () => {
      const app = new Koa()

      app.use(async ctx => {
        ctx.body = new ReadableStream()
      })

      return request(app.callback())
        .head('/')
        .expect(200)
        .expect('content-type', 'application/octet-stream')
        .expect(res => assert.strictEqual(res.headers['content-length'], undefined))
    })

    it('should respond hello', async () => {
      const app = new Koa()

      app.use(async ctx => {
        const blob = new Blob(['hello'])
        ctx.body = blob.stream()
      })

      return request(app.callback())
        .get('/')
        .expect(200)
        .expect('content-type', 'application/octet-stream')
        .expect(Buffer.from('hello'))
    })

    it('should handle ReadableStream with chunks', async () => {
      const app = new Koa()

      app.use(async ctx => {
        const stream = new ReadableStream({
          start (controller) {
            controller.enqueue(new TextEncoder().encode('Hello '))
            controller.enqueue(new TextEncoder().encode('World'))
            controller.close()
          }
        })
        ctx.body = stream
      })

      return request(app.callback())
        .get('/')
        .expect(200)
        .expect('content-type', 'application/octet-stream')
        .expect(Buffer.from('Hello World'))
    })

    it('should handle ReadableStream with custom headers', async () => {
      const app = new Koa()

      app.use(async ctx => {
        ctx.type = 'text/plain'
        ctx.body = new ReadableStream({
          start (controller) {
            controller.enqueue(new TextEncoder().encode('test content'))
            controller.close()
          }
        })
      })

      const res = await request(app.callback())
        .get('/')
        .expect(200)
        .expect('content-type', 'text/plain; charset=utf-8')

      assert.strictEqual(res.text, 'test content')
    })
  })

  describe('when .body is a Response', () => {
    it('should keep Response headers', () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = new Response(null, { status: 201, statusText: 'OK', headers: { 'Content-Type': 'text/plain' } })
      })

      return request(app.callback())
        .head('/')
        .expect(201)
        .expect('content-type', 'text/plain')
        .expect(res => assert.strictEqual(res.headers['content-length'], undefined))
    })

    it('should default to octet-stream', () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = new Response(null, { status: 200, statusText: 'OK' })
      })

      return request(app.callback())
        .get('/')
        .expect(200)
        .expect('content-type', 'application/octet-stream')
        .expect(Buffer.from([]))
    })

    it('should respond with body content', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = new Response('Hello World', { status: 200, headers: { 'Content-Type': 'text/plain' } })
      })

      const res = await request(app.callback())
        .get('/')
        .expect(200)
        .expect('content-type', 'text/plain')

      assert.strictEqual(res.text, 'Hello World')
    })

    it('should handle Response from fetch() with JSON', async () => {
      const app = new Koa()

      app.use(async ctx => {
        const jsonData = JSON.stringify({ message: 'Hello from fetch', timestamp: Date.now() })
        const response = new Response(jsonData, {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-Custom-Header': 'custom-value'
          }
        })
        ctx.body = response
      })

      const res = await request(app.callback())
        .get('/')
        .expect(200)
        .expect('content-type', 'application/json')

      const body = JSON.parse(res.text)
      assert.strictEqual(body.message, 'Hello from fetch')
      assert(body.timestamp)
    })

    it('should handle Response from fetch() with streaming body', async () => {
      const app = new Koa()

      app.use(async ctx => {
        const stream = new ReadableStream({
          start (controller) {
            controller.enqueue(new TextEncoder().encode('Streaming '))
            controller.enqueue(new TextEncoder().encode('response '))
            controller.enqueue(new TextEncoder().encode('from fetch'))
            controller.close()
          }
        })

        const response = new Response(stream, {
          status: 200,
          headers: {
            'Content-Type': 'text/plain'
          }
        })
        ctx.body = response
      })

      const res = await request(app.callback())
        .get('/')
        .expect(200)
        .expect('content-type', 'text/plain')

      assert.strictEqual(res.text, 'Streaming response from fetch')
    })

    it('should handle Response from fetch() with Blob body', async () => {
      const app = new Koa()

      app.use(async ctx => {
        const blob = new Blob(['Hello from Blob'], { type: 'text/plain' })
        const response = new Response(blob, {
          status: 200,
          headers: {
            'Content-Type': 'text/plain'
          }
        })
        ctx.body = response
      })

      const res = await request(app.callback())
        .get('/')
        .expect(200)
        .expect('content-type', 'text/plain')

      assert.strictEqual(res.text, 'Hello from Blob')
    })
  })

  describe('when .body is a Stream', () => {
    it('should respond', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = fs.createReadStream('package.json')
        ctx.set('Content-Type', 'application/json; charset=utf-8')
      })

      const res = await request(app.callback())
        .get('/')
        .expect('Content-Type', 'application/json; charset=utf-8')

      const pkg = require('../../../package')
      assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-length'), false)
      assert.deepStrictEqual(res.body, pkg)
    })

    it('should strip content-length when overwriting', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = 'hello'
        ctx.body = fs.createReadStream('package.json')
        ctx.set('Content-Type', 'application/json; charset=utf-8')
      })

      const res = await request(app.callback())
        .get('/')
        .expect('Content-Type', 'application/json; charset=utf-8')

      const pkg = require('../../../package')
      assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-length'), false)
      assert.deepStrictEqual(res.body, pkg)
    })

    it('should keep content-length if not overwritten', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.length = fs.readFileSync('package.json').length
        ctx.body = fs.createReadStream('package.json')
        ctx.set('Content-Type', 'application/json; charset=utf-8')
      })

      const res = await request(app.callback())
        .get('/')
        .expect('Content-Type', 'application/json; charset=utf-8')

      const pkg = require('../../../package')
      assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-length'), true)
      assert.deepStrictEqual(res.body, pkg)
    })

    it('should keep content-length if overwritten with the same stream',
      async () => {
        const app = new Koa()

        app.use(ctx => {
          ctx.length = fs.readFileSync('package.json').length
          const stream = fs.createReadStream('package.json')
          ctx.body = stream
          ctx.body = stream
          ctx.set('Content-Type', 'application/json; charset=utf-8')
        })

        const res = await request(app.callback())
          .get('/')
          .expect('Content-Type', 'application/json; charset=utf-8')

        const pkg = require('../../../package')
        assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-length'), true)
        assert.deepStrictEqual(res.body, pkg)
      })

    it('should handle errors when no content status', () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.status = 204
        ctx.body = fs.createReadStream('does not exist')
      })

      return request(app.callback())
        .get('/')
        .expect(204)
    })

    it('should report stream errors for HEAD, where the stream is not piped', { timeout: 5000 }, async () => {
      const app = new Koa()
      const reported = new Promise(resolve => app.once('error', resolve))

      app.use(ctx => {
        ctx.body = fs.createReadStream('does not exist')
      })

      await request(app.callback())
        .head('/')
        .expect(200)

      const err = await reported
      assert.strictEqual(err.code, 'ENOENT')
    })

    it('should report stream errors when the response is no longer writable', { timeout: 5000 }, async () => {
      const app = new Koa()
      const reported = new Promise(resolve => app.once('error', resolve))

      app.use(ctx => {
        ctx.body = fs.createReadStream('does not exist')
        ctx.res.end()
      })

      await request(app.callback())
        .get('/')
        .expect(200)

      const err = await reported
      assert.strictEqual(err.code, 'ENOENT')
    })
  })

  describe('when using pipeline for streams', () => {
    it('should handle stream errors when error listener exists', async () => {
      const app = new Koa()
      const PassThrough = require('stream').PassThrough

      let errorCaught = false
      app.once('error', err => {
        assert(err.message === 'stream error')
        errorCaught = true
      })

      app.use(ctx => {
        const stream = new PassThrough()
        ctx.body = stream

        setImmediate(() => {
          stream.emit('error', new Error('stream error'))
        })
      })

      await request(app.callback())
        .get('/')
        .catch(() => {})

      await new Promise(resolve => setTimeout(resolve, 50))
      assert(errorCaught, 'Error should have been caught')
    })

    it('should not crash when stream errors and no error listener exists', async () => {
      const app = new Koa()
      const PassThrough = require('stream').PassThrough

      app.use(ctx => {
        const stream = new PassThrough()
        ctx.body = stream

        setImmediate(() => {
          stream.emit('error', new Error('stream error'))
        })
      })

      await request(app.callback())
        .get('/')
        .catch(() => {})

      await new Promise(resolve => setTimeout(resolve, 50))
    })

    it('should handle ReadableStream errors when error listener exists', async () => {
      const app = new Koa()

      let errorCaught = false
      app.once('error', err => {
        assert(err.message === 'readable stream error')
        errorCaught = true
      })

      app.use(ctx => {
        const readable = new ReadableStream({
          start (controller) {
            controller.enqueue(new TextEncoder().encode('data'))
            controller.error(new Error('readable stream error'))
          }
        })
        ctx.body = readable
      })

      await request(app.callback())
        .get('/')
        .catch(() => {})

      await new Promise(resolve => setTimeout(resolve, 50))
      assert(errorCaught, 'Error should have been caught')
    })

    it('should cleanup streams on client abort', async () => {
      const app = new Koa()
      const PassThrough = require('stream').PassThrough
      const http = require('http')

      let streamDestroyed = false

      app.use(ctx => {
        const stream = new PassThrough()
        stream.on('close', () => {
          streamDestroyed = true
        })
        ctx.body = stream

        setImmediate(() => {
          stream.write('some data')
        })
      })

      const server = app.listen()

      await new Promise((resolve) => {
        const req = http.request({
          port: server.address().port,
          path: '/'
        })

        req.on('response', (res) => {
          res.on('data', () => {
            req.destroy()
            setTimeout(() => {
              server.close()
              resolve()
            }, 50)
          })
        })

        req.end()
      })

      assert(streamDestroyed, 'Stream should be destroyed on client abort')
    })
  })

  describe('when .body is an Object', () => {
    it('should respond with json', () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = { hello: 'world' }
      })

      return request(app.callback())
        .get('/')
        .expect('Content-Type', 'application/json; charset=utf-8')
        .expect('{"hello":"world"}')
    })
    describe('and headers sent', () => {
      it('should respond with json body and headers', () => {
        const app = new Koa()

        app.use(ctx => {
          ctx.length = 17
          ctx.type = 'json'
          ctx.set('foo', 'bar')
          ctx.res.flushHeaders()
          ctx.body = { hello: 'world' }
        })

        return request(app.callback())
          .get('/')
          .expect('Content-Type', 'application/json; charset=utf-8')
          .expect('Content-Length', '17')
          .expect('foo', 'bar')
          .expect('{"hello":"world"}')
      })
    })
  })

  describe('when an error occurs', () => {
    it('should emit "error" on the app', async () => {
      const app = new Koa()
      let errorCaught = false

      app.on('error', err => {
        assert.strictEqual(err.message, 'test error')
        errorCaught = true
      })

      app.use(ctx => {
        throw new Error('test error')
      })

      await request(app.callback())
        .get('/')
        .expect(500)

      assert.strictEqual(errorCaught, true)
    })

    describe('with an .expose property', () => {
      it('should expose the message', () => {
        const app = new Koa()

        app.use(ctx => {
          const err = new Error('sorry!')
          err.status = 403
          err.expose = true
          throw err
        })

        return request(app.callback())
          .get('/')
          .expect(403, 'sorry!')
      })
    })

    describe('with a .status property', () => {
      it('should respond with .status', () => {
        const app = new Koa()

        app.use(ctx => {
          const err = new Error('s3 explodes')
          err.status = 403
          throw err
        })

        return request(app.callback())
          .get('/')
          .expect(403, 'Forbidden')
      })
    })

    it('should respond with 500', () => {
      const app = new Koa()

      app.use(ctx => {
        throw new Error('boom!')
      })

      return request(app.callback())
        .get('/')
        .expect(500, 'Internal Server Error')
    })

    it('should be catchable', () => {
      const app = new Koa()

      app.use((ctx, next) => {
        return next().then(() => {
          ctx.body = 'Hello'
        }).catch(() => {
          ctx.body = 'Got error'
        })
      })

      app.use((ctx, next) => {
        throw new Error('boom!')
      })

      return request(app.callback())
        .get('/')
        .expect(200, 'Got error')
    })
  })

  describe('when status and body property', () => {
    it('should 200', () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.status = 304
        ctx.body = 'hello'
        ctx.status = 200
      })

      return request(app.callback())
        .get('/')
        .expect(200)
        .expect('hello')
    })

    it('should 204', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.status = 200
        ctx.body = 'hello'
        ctx.set('content-type', 'text/plain; charset=utf8')
        ctx.status = 204
      })

      const res = await request(app.callback())
        .get('/')
        .expect(204)

      assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'content-type'), false)
    })
  })

  describe('with explicit null body', () => {
    it('should preserve given status', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = null
        ctx.status = 404
      })

      return request(app.callback())
        .get('/')
        .expect(404)
        .expect('')
        .expect({})
    })
    it('should respond with correct headers', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = null
        ctx.status = 401
      })

      const res = await request(app.callback())
        .get('/')
        .expect(401)
        .expect('')
        .expect({})

      assert.equal(Object.prototype.hasOwnProperty.call(res.headers, 'transfer-encoding'), false)
      assert.equal(Object.prototype.hasOwnProperty.call(res.headers, 'content-type'), false)
      assert.equal(Object.prototype.hasOwnProperty.call(res.headers, 'content-length'), true)
    })

    it('should return content-length equal to 0', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = null
        ctx.status = 401
      })

      const res = await request(app.callback())
        .get('/')
        .expect(401)
        .expect('')
        .expect({})

      assert.equal(res.headers['content-length'], '0')
    })
    it('should not overwrite the content-length', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.body = null
        ctx.length = 10
        ctx.status = 404
      })

      const res = await request(app.callback())
        .get('/')
        .expect(404)
        .expect('')
        .expect({})

      assert.equal(res.headers['content-length'], '0')
    })
  })

  describe('when a Trailer is declared', () => {
    const bodies = [
      ['a string', 'hello', 'hello'],
      ['a Buffer', Buffer.from('hello'), Buffer.from('hello')],
      ['an object', { hello: 'world' }, { hello: 'world' }]
    ]

    bodies.forEach(([name, body, expected]) => {
      it(`should send trailers after ${name} body`, async () => {
        const app = new Koa()

        app.use(ctx => {
          ctx.set('Trailer', 'Server-Timing')
          ctx.body = body
          ctx.res.addTrailers({ 'Server-Timing': 'total;dur=1' })
        })

        const res = await request(app.callback())
          .get('/')
          .expect(200, expected)
          .expect('Transfer-Encoding', 'chunked')

        assert.strictEqual(res.headers['content-length'], undefined)
        assert.strictEqual(res.res.trailers['server-timing'], 'total;dur=1')
      })
    })

    it('should send trailers after the status body', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.set('Trailer', 'Server-Timing')
        ctx.res.addTrailers({ 'Server-Timing': 'total;dur=1' })
      })

      const res = await request(app.callback())
        .get('/')
        .expect(404, 'Not Found')
        .expect('Transfer-Encoding', 'chunked')

      assert.strictEqual(res.res.trailers['server-timing'], 'total;dur=1')
    })

    it('should send trailers after an explicit null body', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.set('Trailer', 'Server-Timing')
        ctx.body = null
        ctx.status = 200
        ctx.res.addTrailers({ 'Server-Timing': 'total;dur=1' })
      })

      const res = await request(app.callback())
        .get('/')
        .expect(200, '')
        .expect('Transfer-Encoding', 'chunked')

      assert.strictEqual(res.res.trailers['server-timing'], 'total;dur=1')
    })

    it('should drop an explicit length when trailers follow a stream body', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.set('Trailer', 'Server-Timing')
        ctx.length = 5
        ctx.body = Readable.from(['hel', 'lo'])
        ctx.res.addTrailers({ 'Server-Timing': 'total;dur=1' })
      })

      const res = await request(app.callback())
        .get('/')
        .expect(200, Buffer.from('hello'))
        .expect('Transfer-Encoding', 'chunked')

      assert.strictEqual(res.headers['content-length'], undefined)
      assert.strictEqual(res.res.trailers['server-timing'], 'total;dur=1')
    })

    it('should send trailers added when a stream body ends', async () => {
      const app = new Koa()

      app.use(ctx => {
        const stream = Readable.from(['hel', 'lo'])
        stream.once('end', () => {
          ctx.res.addTrailers({ 'Server-Timing': 'total;dur=1' })
        })
        ctx.set('Trailer', 'Server-Timing')
        ctx.body = stream
      })

      const res = await request(app.callback())
        .get('/')
        .expect(200, Buffer.from('hello'))

      assert.strictEqual(res.res.trailers['server-timing'], 'total;dur=1')
    })

    const lengthOrders = ['before', 'after']

    lengthOrders.forEach(order => {
      it(`should keep a length set ${order} declaring Trailer on HEAD`, async () => {
        const app = new Koa()

        app.use(ctx => {
          if (order === 'after') ctx.set('Trailer', 'Server-Timing')
          ctx.length = 5
          if (order === 'before') ctx.set('Trailer', 'Server-Timing')
          ctx.body = Readable.from(['hel', 'lo'])
        })

        const res = await request(app.callback())
          .head('/')
          .expect(200)
          .expect('Content-Length', '5')

        assert.strictEqual(res.headers.trailer, undefined)
      })
    })

    const emptyStatuses = [204, 304]

    emptyStatuses.forEach(status => {
      it(`should drop the Trailer header on a ${status} without serializing the body`, async () => {
        const app = new Koa()

        app.use(ctx => {
          const body = {}
          body.self = body
          ctx.status = status
          ctx.body = body
          ctx.set('Trailer', 'Server-Timing')
        })

        const res = await request(app.callback())
          .get('/')
          .expect(status)

        assert.strictEqual(res.headers.trailer, undefined)
      })
    })

    it('should drop the Trailer header before an early flush on a 204', async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.status = 204
        ctx.set('Trailer', 'Server-Timing')
        ctx.flushHeaders()
      })

      const res = await request(app.callback())
        .get('/')
        .expect(204)

      assert.strictEqual(res.headers.trailer, undefined)
    })

    function requestOverHttp (app, version) {
      const server = app.listen()
      const socket = net.connect(server.address().port)
      socket.write(`GET / HTTP/${version}\r\nHost: localhost\r\n\r\n`)
      return text(socket).finally(() => server.close())
    }

    const oldVersions = ['1.0', '0.9']

    oldVersions.forEach(version => {
      it(`should answer HTTP/${version} as if no Trailer was declared`, async () => {
        const app = new Koa()

        app.use(ctx => {
          ctx.set('Trailer', 'Server-Timing')
          ctx.body = 'hello'
          ctx.res.addTrailers({ 'Server-Timing': 'total;dur=1' })
        })

        const [head, body] = (await requestOverHttp(app, version)).split('\r\n\r\n')
        assert.match(head, /^HTTP\/1\.1 200 OK\r\n/)
        assert.match(head, /^content-length: 5$/im)
        assert.doesNotMatch(head, /^trailer:/im)
        assert.strictEqual(body, 'hello')
      })
    })

    it('should answer HTTP/1.0 with a stream body without throwing', async () => {
      const app = new Koa()

      app.use(ctx => {
        const stream = Readable.from(['hel', 'lo'])
        stream.once('end', () => {
          ctx.res.addTrailers({ 'Server-Timing': 'total;dur=1' })
        })
        ctx.set('Trailer', 'Server-Timing')
        ctx.body = stream
      })

      const [head, body] = (await requestOverHttp(app, '1.0')).split('\r\n\r\n')
      assert.match(head, /^HTTP\/1\.1 200 OK\r\n/)
      assert.doesNotMatch(head, /^trailer:/im)
      assert.strictEqual(body, 'hello')
    })
  })
})
