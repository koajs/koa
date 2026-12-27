'use strict'

const { describe, it, mock } = require('node:test')
const assert = require('node:assert/strict')
const Koa = require('../../..')

describe('app.onerror(err)', () => {
  it('should throw an error if a non-error is given', () => {
    const app = new Koa()

    assert.throws(() => {
      app.onerror('foo')
    }, TypeError, 'non-error thrown: foo')
  })

  it('should accept errors coming from other scopes', () => {
    const ExternError = require('vm').runInNewContext('Error')

    const app = new Koa()
    const error = Object.assign(new ExternError('boom'), {
      status: 418,
      expose: true
    })

    assert.doesNotThrow(() => app.onerror(error))
  })

  it('should do nothing if status is 404', () => {
    const app = new Koa()
    const err = new Error()

    err.status = 404

    const spy = mock.method(console, 'error', () => {})
    app.onerror(err)
    assert.strictEqual(spy.mock.calls.length, 0)
    spy.mock.restore()
  })

  it('should fall back to statusCode for a frozen error without a status', t => {
    const app = new Koa()
    const spy = t.mock.method(console, 'error', () => {})

    app.onerror(Object.freeze(Object.assign(new Error('missing'), { statusCode: 404 })))
    assert.strictEqual(spy.mock.calls.length, 0)

    app.onerror(Object.freeze(Object.assign(new Error('failed'), { status: 500, statusCode: 404 })))
    assert.strictEqual(spy.mock.calls.length, 1)
  })

  it('should do nothing if .silent', () => {
    const app = new Koa()
    app.silent = true
    const err = new Error()

    const spy = mock.method(console, 'error', () => {})
    app.onerror(err)
    assert.strictEqual(spy.mock.calls.length, 0)
    spy.mock.restore()
  })

  it('logs the message when the error has no stack', t => {
    const app = new Koa()
    const err = new Error('boom')
    err.stack = undefined
    const spy = t.mock.method(console, 'error', () => {})
    app.onerror(err)
    assert.strictEqual(spy.mock.calls[0].arguments[0].trim(), 'Error: boom')
  })

  it('should log the error to stderr', () => {
    const app = new Koa()
    app.env = 'dev'

    const err = new Error()
    err.stack = 'Foo'

    const spy = mock.method(console, 'error', () => {})
    app.onerror(err)
    assert.notStrictEqual(spy.mock.calls.length, 0)
    spy.mock.restore()
  })
})
