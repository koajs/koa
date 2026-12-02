'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const { inspect } = require('node:util')
const request = require('supertest')
const Koa = require('../../..')
const context = require('../../utils/context')

describe('ctx.onerror(err)', () => {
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
      .expect('X-New-Header', 'Value')

    assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'vary'), false)
    assert.strictEqual(Object.prototype.hasOwnProperty.call(res.headers, 'x-csrf-token'), false)
    assert.deepStrictEqual(res.headers['set-cookie'], ['first=1', 'second=2'])
  })

  for (const [description, name, value, http2] of [
    ['an invalid name', 'X Invalid', 'value', false],
    ['an invalid value', 'X-Invalid', '\u2014', false],
    ['an HTTP/2 connection-specific header', 'Keep-Alive', 'timeout=5', true]
  ]) {
    it(`should skip ${description} in error headers`, async () => {
      const app = new Koa()

      app.use(ctx => {
        ctx.throw(418, 'boom', {
          headers: { [name]: value, 'X-Valid': 'value' }
        })
      })

      const callback = app.callback()
      const res = await request((req, res) => {
        callback(req, res).catch(() => res.destroy())
      }, { http2 })
        .get('/')
        .timeout({ deadline: 2000 })
        .expect(418, 'boom')
        .expect('Content-Type', 'text/plain; charset=utf-8')
        .expect('X-Valid', 'value')

      assert.strictEqual(res.headers[name.toLowerCase()], undefined)
    })
  }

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
})
