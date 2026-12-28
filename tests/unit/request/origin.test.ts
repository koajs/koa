'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const Stream = require('stream')
const context = require('../../utils/context.ts')

describe('ctx.origin', () => {
  it('should return null when the Origin header is absent or empty', () => {
    for (const origin of [{}, { origin: '' }]) {
      const ctx = context({ url: '/users', headers: { host: 'api.example.com', ...origin } })
      assert.strictEqual(ctx.origin, null)
      assert.strictEqual(ctx.URL.origin, 'http://api.example.com')
    }
  })

  it('should preserve the literal null Origin header', () => {
    assert.strictEqual(context({ headers: { origin: 'null' } }).origin, 'null')
  })

  it('should return the Origin header', () => {
    const socket = new Stream.Duplex()
    const req = {
      url: '/users/1?next=/dashboard',
      headers: {
        host: 'localhost',
        origin: 'http://example.com'
      },
      socket,
      __proto__: Stream.Readable.prototype
    }
    const ctx = context(req)
    assert.strictEqual(ctx.origin, 'http://example.com')

    // change it also work
    ctx.url = '/foo/users/1?next=/dashboard'
    assert.strictEqual(ctx.origin, 'http://example.com')
  })
})
