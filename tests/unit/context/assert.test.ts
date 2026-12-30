'use strict'

const { describe, it } = require('node:test')
const context = require('../../utils/context.ts')
const assert = require('node:assert/strict')
const httpAssert = require('http-assert')
const httpAssertCreateError = require(require.resolve('http-errors', { paths: [require.resolve('http-assert')] }))
const Koa = require('../../..')

const ASSERT_METHOD_FAILURES = [
  { method: 'fail', args: [400, 'custom message'] },
  { method: 'equal', args: [1, 2, 400, 'custom message'] },
  { method: 'notEqual', args: [1, '1', 400, 'custom message'] },
  { method: 'ok', args: [false, 400, 'custom message'] },
  { method: 'strictEqual', args: [1, '1', 400, 'custom message'] },
  { method: 'notStrictEqual', args: [1, 1, 400, 'custom message'] },
  { method: 'deepEqual', args: [{ ok: true }, { ok: false }, 400, 'custom message'] },
  { method: 'notDeepEqual', args: [{ ok: true }, { ok: true }, 400, 'custom message'] }
]

function captureError (fn) {
  let caught

  try {
    fn()
  } catch (err) {
    caught = err
  }

  assert(caught)
  return caught
}

describe('ctx.assert(value, status)', () => {
  it('should throw an error', () => {
    const ctx = context()

    let assertionRan = false
    try {
      ctx.assert(false, 404, 'custom message')
      throw new Error('should not reach here')
    } catch (err) {
      assertionRan = true
      assert.strictEqual(err.status, 404)
      assert.strictEqual(err.message, 'custom message')
      assert.strictEqual(err.expose, true)
    }
    assert(assertionRan)
  })

  it('should throw an error that is instanceof Koa.HttpError', () => {
    const ctx = context()
    const err = captureError(() => ctx.assert(false, 404, 'custom message'))

    assert.strictEqual(err instanceof Koa.HttpError, true)
    assert.strictEqual(Koa.isHttpError(err), true)
    assert.strictEqual(err.status, 404)
    assert.strictEqual(err.statusCode, 404)
    assert.strictEqual(err.message, 'custom message')
    assert.strictEqual(err.expose, true)
  })

  it('should preserve the original http-assert error', () => {
    const ctx = context()
    const err = captureError(() => ctx.assert(false, 401, 'custom message'))

    assert.strictEqual(ctx.assert, httpAssert)
    assert.strictEqual(err instanceof httpAssertCreateError.HttpError, true)
    assert.strictEqual(err.constructor, httpAssertCreateError.Unauthorized)
    assert.strictEqual(err instanceof Koa.HttpError, true)
  })

  it('should preserve custom error options', () => {
    const ctx = context()
    const err = captureError(() => {
      ctx.assert(false, 401, 'custom message', {
        code: 'AUTH_REQUIRED',
        headers: {
          'www-authenticate': 'Bearer'
        }
      })
    })

    assert.strictEqual(err.code, 'AUTH_REQUIRED')
    assert.deepStrictEqual(err.headers, {
      'www-authenticate': 'Bearer'
    })
  })

  it('should not throw when value is truthy', () => {
    const ctx = context()

    ctx.assert(true, 404, 'custom message')
    ctx.assert(1, 404)
    ctx.assert('ok', 404)
  })
})

describe('Koa.HttpError instanceof', () => {
  it('should use prototype checks for HttpError subclasses', () => {
    class AppError extends Koa.HttpError {}
    const unrelated = new Koa.createHttpError.NotFound()
    const related = Object.create(AppError.prototype)

    assert.strictEqual(unrelated instanceof AppError, false)
    assert.strictEqual(related instanceof AppError, true)
  })

  it('should still match an HttpError whose status was reassigned', () => {
    const err = new Koa.createHttpError.NotFound()
    err.status = 418

    assert.notStrictEqual(err.status, err.statusCode)
    assert.strictEqual(err instanceof Koa.HttpError, true)
  })

  it('requires an Error with a numeric status code', () => {
    const fields = { expose: true, status: 400, statusCode: 400 }
    const err = Object.assign(new Error('bad request'), fields)
    assert.strictEqual(null instanceof Koa.HttpError, false)
    assert.strictEqual(fields instanceof Koa.HttpError, false)
    assert.strictEqual(err instanceof Koa.HttpError, true)
    err.statusCode = '400'
    assert.strictEqual(err instanceof Koa.HttpError, false)
  })

  it('should not match a plain Error', () => {
    assert.strictEqual(new Error('boom') instanceof Koa.HttpError, false)
  })
})

describe('ctx.assert named methods', () => {
  ASSERT_METHOD_FAILURES.forEach(({ method, args }) => {
    it(`ctx.assert.${method}() should throw an error that is instanceof Koa.HttpError`, () => {
      const ctx = context()
      const err = captureError(() => ctx.assert[method](...args))

      assert.strictEqual(err instanceof Koa.HttpError, true)
      assert.strictEqual(Koa.isHttpError(err), true)
      assert.strictEqual(err.status, 400)
      assert.strictEqual(err.message, 'custom message')
    })
  })
})
