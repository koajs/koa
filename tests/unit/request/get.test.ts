'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const context = require('../../utils/context.ts')

describe('ctx.get(name)', () => {
  it('preserves custom header arrays assigned by middleware', () => {
    const ctx = context()
    ctx.request.headers = { 'x-user-id': ['42'] }
    assert.deepStrictEqual(ctx.get('X-User-Id'), ['42'])
  })

  it('should return the field value', () => {
    const ctx = context()
    ctx.req.headers.host = 'http://google.com'
    ctx.req.headers.referer = 'http://google.com'
    assert.strictEqual(ctx.get('HOST'), 'http://google.com')
    assert.strictEqual(ctx.get('Host'), 'http://google.com')
    assert.strictEqual(ctx.get('host'), 'http://google.com')
    assert.strictEqual(ctx.get('referer'), 'http://google.com')
    assert.strictEqual(ctx.get('referrer'), 'http://google.com')
  })
})
