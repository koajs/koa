'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const context = require('../../utils/context.ts')
const parseurl = require('parseurl')

describe('ctx.querystring', () => {
  it('should return the querystring', () => {
    const ctx = context({ url: '/store/shoes?page=2&color=blue' })
    assert.strictEqual(ctx.querystring, 'page=2&color=blue')
  })

  describe('when ctx.req not present', () => {
    it('should return an empty string', () => {
      const ctx = context()
      ctx.request.req = null
      assert.strictEqual(ctx.querystring, '')
    })
  })
})

describe('ctx.querystring=', () => {
  it('should remove a trailing question mark when clearing the querystring', () => {
    const ctx = context({ url: '/store/shoes?' })
    ctx.querystring = ''
    assert.strictEqual(ctx.url, '/store/shoes')
    assert.strictEqual(ctx.originalUrl, '/store/shoes?')
  })

  it('should replace the querystring', () => {
    const ctx = context({ url: '/store/shoes' })
    ctx.querystring = 'page=2&color=blue'
    assert.strictEqual(ctx.url, '/store/shoes?page=2&color=blue')
    assert.strictEqual(ctx.querystring, 'page=2&color=blue')
  })

  it('should update ctx.search and ctx.query', () => {
    const ctx = context({ url: '/store/shoes' })
    ctx.querystring = 'page=2&color=blue'
    assert.strictEqual(ctx.url, '/store/shoes?page=2&color=blue')
    assert.strictEqual(ctx.search, '?page=2&color=blue')
    assert.strictEqual(ctx.query.page, '2')
    assert.strictEqual(ctx.query.color, 'blue')
  })

  it('should change .url but not .originalUrl', () => {
    const ctx = context({ url: '/store/shoes' })
    ctx.querystring = 'page=2&color=blue'
    assert.strictEqual(ctx.url, '/store/shoes?page=2&color=blue')
    assert.strictEqual(ctx.originalUrl, '/store/shoes')
    assert.strictEqual(ctx.request.originalUrl, '/store/shoes')
  })

  it('should not affect parseurl', () => {
    const ctx = context({ url: '/login?foo=bar' })
    ctx.querystring = 'foo=bar'
    const url = parseurl(ctx.req)
    assert.strictEqual(url.path, '/login?foo=bar')
  })
})
