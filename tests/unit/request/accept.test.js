'use strict'

const { describe, it } = require('node:test')
const Accept = require('accepts')
const assert = require('node:assert/strict')
const context = require('../../utils/context')

describe('ctx.accept', () => {
  it('should return an Accept instance', () => {
    const ctx = context()
    ctx.req.headers.accept = 'application/*;q=0.2, image/jpeg;q=0.8, text/html, text/plain'
    assert(ctx.accept instanceof Accept)
  })

  it('should negotiate with the current request headers', () => {
    const ctx = context()
    assert.strictEqual(ctx.accepts('html', 'json'), 'html')

    ctx.request.headers = { accept: 'application/json' }
    assert.strictEqual(ctx.accepts('html', 'json'), 'json')
    assert.strictEqual(ctx.accepts('html'), false)

    const accept = ctx.accept
    ctx.request.header.accept = 'text/plain'
    assert.strictEqual(ctx.accept, accept)
    assert.strictEqual(ctx.accepts('html', 'text'), 'text')

    ctx.request.header = {}
    assert.strictEqual(ctx.accepts('html', 'text'), 'html')
  })
})

describe('ctx.accept=', () => {
  it('should replace the accept object', () => {
    const ctx = context()
    ctx.req.headers.accept = 'text/plain'
    assert.deepStrictEqual(ctx.accepts(), ['text/plain'])

    const request = context.request()
    request.req.headers.accept = 'application/*;q=0.2, image/jpeg;q=0.8, text/html, text/plain'
    ctx.accept = Accept(request.req)
    assert.deepStrictEqual(ctx.accepts(), ['text/html', 'text/plain', 'image/jpeg', 'application/*'])

    ctx.request.headers = { accept: 'application/json' }
    assert.strictEqual(ctx.accepts('json', 'html'), 'html')

    ctx.accept = null
    assert.strictEqual(ctx.accepts('html', 'json'), 'json')
  })
})
