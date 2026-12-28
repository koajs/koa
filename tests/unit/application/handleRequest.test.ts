'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const http2 = require('node:http2')
const { PassThrough } = require('node:stream')
const { setImmediate } = require('node:timers/promises')
const request = require('supertest')
const Koa = require('../../..')

describe('app.handleRequest', () => {
  for (const value of [null, undefined]) {
    for (const mode of ['throw', 'reject']) {
      it(`responds with 500 when middleware ${mode}s ${value}`, async () => {
        const app = new Koa()
        const errors = []
        app.on('error', err => errors.push(err))
        app.use(() => {
          if (mode === 'throw') throw value
          return Promise.reject(value)
        })

        await request(app.callback())
          .get('/')
          .timeout({ deadline: 5000 })
          .expect(500, 'Internal Server Error')

        assert.strictEqual(errors.length, 1)
        assert(errors[0] instanceof Error)
        assert.strictEqual(errors[0].message, `non-error thrown: ${value}`)
      })
    }

    it(`reports a rejection with ${value} after headers have been sent`, async () => {
      const app = new Koa()
      const errors = []
      app.on('error', (err, ctx) => {
        errors.push(err)
        ctx.res.end()
      })
      app.use(async ctx => {
        ctx.status = 200
        ctx.set('X-Sent', 'yes')
        ctx.flushHeaders()
        await Promise.reject(value)
      })

      await request(app.callback())
        .get('/')
        .timeout({ deadline: 5000 })
        .expect('X-Sent', 'yes')
        .expect(200)

      assert.strictEqual(errors.length, 1)
      assert(errors[0] instanceof Error)
      assert.strictEqual(errors[0].message, `non-error thrown: ${value}`)
      assert.strictEqual(errors[0].headerSent, true)
    })
  }

  it('closes the connection when middleware rejects after headers have been sent', async () => {
    const app = new Koa()
    const errors = []
    const body = new PassThrough()
    app.on('error', err => errors.push(err))
    app.use(async ctx => {
      ctx.body = body
      ctx.flushHeaders()
      await setImmediate()
      throw new Error('late failure')
    })

    await assert.rejects(
      request(app.callback()).get('/').timeout({ deadline: 5000 }),
      { message: 'aborted' }
    )
    await setImmediate()

    assert.deepStrictEqual(errors.map(err => err.message), ['late failure'])
    assert.strictEqual(errors[0].headerSent, true)
    assert.strictEqual(body.destroyed, true)
  })

  it('closes the connection when the body cannot be serialized after headers have been sent', async () => {
    const app = new Koa()
    const errors = []
    app.on('error', err => errors.push(err))
    app.use(ctx => {
      const body = {}
      body.self = body
      ctx.body = body
      ctx.flushHeaders()
    })

    await assert.rejects(
      request(app.callback()).get('/').timeout({ deadline: 5000 }),
      { message: 'aborted' }
    )
    await setImmediate()

    assert.strictEqual(errors.length, 1)
    assert(errors[0] instanceof TypeError)
  })

  it('resets the HTTP/2 stream when middleware rejects after headers have been sent', async t => {
    const app = new Koa()
    const errors = []
    app.on('error', err => errors.push(err))
    app.use(async ctx => {
      ctx.status = 200
      ctx.flushHeaders()
      await setImmediate()
      throw new Error('late failure')
    })

    const server = http2.createServer(app.callback()).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`)
    t.after(() => {
      client.destroy()
      server.close()
    })

    const stream = client.request()
    stream.resume()
    const signal = AbortSignal.timeout(5000)
    await assert.rejects(once(stream, 'end', { signal }), { code: 'ERR_HTTP2_STREAM_ERROR' })
    assert.strictEqual(stream.rstCode, http2.constants.NGHTTP2_INTERNAL_ERROR)
    await setImmediate()

    assert.deepStrictEqual(errors.map(err => err.message), ['late failure'])
  })

  it('leaves the response open after a late rejection when ctx.respond is false', async () => {
    const app = new Koa()
    const errors = []
    app.on('error', err => errors.push(err))
    app.use(async ctx => {
      const { res } = ctx
      ctx.respond = false
      res.writeHead(200)
      res.write('first,')
      setTimeout(() => res.end('second'), 20)
      throw new Error('late failure')
    })

    const res = await request(app.callback())
      .get('/')
      .buffer(true)
      .timeout({ deadline: 5000 })
      .expect(200)

    assert.strictEqual(String(res.text || res.body), 'first,second')
    assert.strictEqual(errors.length, 1)
  })

  it('waits for an async ctx.onerror to end the response after headers have been sent', async () => {
    const app = new Koa()
    app.context.onerror = async function (err) {
      if (err == null) return
      await setImmediate()
      this.res.end(err.message)
    }
    app.use(async ctx => {
      ctx.status = 200
      ctx.type = 'text'
      ctx.flushHeaders()
      throw new Error('late failure')
    })

    await request(app.callback())
      .get('/')
      .timeout({ deadline: 5000 })
      .expect(200, 'late failure')
  })

  it('lets ctx.onerror finish streaming after the handler returns', async () => {
    const app = new Koa()
    app.context.onerror = function (err) {
      if (err == null) return
      this.status = 500
      this.type = 'text'
      this.res.write('first,')
      void setImmediate().then(() => {
        this.res.end('second')
      })
    }
    app.use(() => { throw new Error('early failure') })

    await request(app.callback())
      .get('/')
      .timeout({ deadline: 5000 })
      .expect(500, 'first,second')
  })

  const failingErrorHandlers = [
    ['an error listener throws', app => {
      app.on('error', () => { throw new Error('handler failure') })
    }],
    ['ctx.onerror rejects', app => {
      app.context.onerror = async err => {
        if (err != null) throw new Error('handler failure')
      }
    }]
  ]

  for (const [name, setup] of failingErrorHandlers) {
    it(`closes the connection when ${name} after headers have been sent`, async () => {
      const app = new Koa()
      setup(app)
      app.use(async ctx => {
        ctx.status = 200
        ctx.flushHeaders()
        await setImmediate()
        throw new Error('late failure')
      })
      const handle = app.callback()
      let handled

      await assert.rejects(
        request((req, res) => {
          handled = assert.rejects(handle(req, res), { message: 'handler failure' })
        }).get('/').timeout({ deadline: 5000 }),
        { message: 'aborted' }
      )
      await handled
    })
  }

  const unsentFailures = [
    ['ctx.onerror rejects before headers have been sent', async () => {
      throw new Error('handler failure')
    }, 'socket hang up'],
    ['ctx.onerror sends headers and then rejects', async function () {
      this.res.flushHeaders()
      await setImmediate()
      throw new Error('handler failure')
    }, 'aborted']
  ]

  for (const [name, onerror, message] of unsentFailures) {
    it(`closes the connection when ${name}`, async () => {
      const app = new Koa()
      app.context.onerror = async function (err) {
        if (err != null) await onerror.call(this)
      }
      app.use(() => { throw new Error('early failure') })
      const handle = app.callback()
      let handled

      await assert.rejects(
        request((req, res) => {
          handled = assert.rejects(handle(req, res), { message: 'handler failure' })
        }).get('/').timeout({ deadline: 5000 }),
        { message }
      )
      await handled
    })
  }

  it('passes the original rejection to a custom context error handler', async () => {
    const app = new Koa()
    const failure = { status: 422, message: 'invalid input' }
    let received
    app.use(ctx => {
      ctx.onerror = err => {
        if (err == null) return
        received = err
        ctx.status = err.status || 500
        ctx.res.end(err.message)
      }
      return Promise.reject(failure)
    })

    await request(app.callback()).get('/').expect(422, 'invalid input')
    assert.strictEqual(received, failure)
  })

  it('responds with 500 when a rejected value has a throwing Symbol.toStringTag getter', async () => {
    const app = new Koa()
    const errors = []
    const value = {
      get [Symbol.toStringTag] () { throw new Error('tag read failed') }
    }
    app.on('error', err => errors.push(err))
    app.use(() => Promise.reject(value))

    await request(app.callback())
      .get('/')
      .timeout({ deadline: 5000 })
      .expect(500, 'Internal Server Error')

    assert.strictEqual(errors.length, 1)
    assert(errors[0] instanceof Error)
    assert.strictEqual(errors[0].message, 'non-error thrown: {}')
  })

  it('reports the original error when reading its prototype chain throws', async () => {
    const app = new Koa()
    const errors = []
    const error = new Error('middleware failed')
    Object.setPrototypeOf(error, new Proxy(Error.prototype, {
      getPrototypeOf () { throw new Error('prototype read failed') }
    }))
    app.on('error', err => errors.push(err))
    app.use(() => Promise.reject(error))

    await request(app.callback())
      .get('/')
      .timeout({ deadline: 5000 })
      .expect(500, 'Internal Server Error')

    assert.strictEqual(errors.length, 1)
    assert.strictEqual(errors[0], error)
  })

  it('completes a successful response without emitting an error', async () => {
    const app = new Koa()
    const errors = []
    app.on('error', err => errors.push(err))
    app.use(ctx => { ctx.body = 'ok' })

    await request(app.callback()).get('/').expect(200, 'ok')
    await setImmediate()
    assert.deepStrictEqual(errors, [])
  })

  it('keeps nullish context error callbacks as no-ops', async () => {
    const app = new Koa()
    const errors = []
    app.on('error', err => errors.push(err))
    app.use(ctx => {
      ctx.onerror(null)
      ctx.onerror(undefined)
      ctx.body = 'ok'
    })

    await request(app.callback()).get('/').expect(200, 'ok')
    await setImmediate()
    assert.deepStrictEqual(errors, [])
  })
})
