'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const context = require('../../utils/context.ts')

describe('ctx.search=', () => {
  it('should replace the search', () => {
    const ctx = context({ url: '/store/shoes' })
    ctx.search = '?page=2&color=blue'
    assert.strictEqual(ctx.url, '/store/shoes?page=2&color=blue')
    assert.strictEqual(ctx.search, '?page=2&color=blue')
  })

  it('should update ctx.querystring and ctx.query', () => {
    const ctx = context({ url: '/store/shoes' })
    ctx.search = '?page=2&color=blue'
    assert.strictEqual(ctx.url, '/store/shoes?page=2&color=blue')
    assert.strictEqual(ctx.querystring, 'page=2&color=blue')
    assert.strictEqual(ctx.query.page, '2')
    assert.strictEqual(ctx.query.color, 'blue')
  })

  it('should accept a search with or without the delimiter', () => {
    const ctx = context({ url: '/search' })
    ctx.search = 'tag=one'
    assert.strictEqual(ctx.url, '/search?tag=one')
    ctx.search = '??tag=one'
    assert.strictEqual(ctx.url, '/search??tag=one')
    ctx.search = '?'
    assert.strictEqual(ctx.url, '/search?')
    ctx.search = ''
    assert.strictEqual(ctx.url, '/search')
  })

  it('should change .url but not .originalUrl', () => {
    const ctx = context({ url: '/store/shoes' })
    ctx.search = '?page=2&color=blue'
    assert.strictEqual(ctx.url, '/store/shoes?page=2&color=blue')
    assert.strictEqual(ctx.originalUrl, '/store/shoes')
    assert.strictEqual(ctx.request.originalUrl, '/store/shoes')
  })

  describe('when missing', () => {
    it('should return ""', () => {
      const ctx = context({ url: '/store/shoes' })
      assert.strictEqual(ctx.search, '')
    })
  })
})
