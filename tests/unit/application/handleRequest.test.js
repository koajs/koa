'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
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
