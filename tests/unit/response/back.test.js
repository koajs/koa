'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const context = require('../../utils/context')

describe('ctx.back([alt])', () => {
  it('should redirect to Referrer', () => {
    const ctx = context({ url: '/', headers: { host: 'example.com' } })
    ctx.req.headers.referrer = '/login'
    ctx.back()
    assert.equal(ctx.response.header.location, '/login')
  })

  it('should redirect to the same origin referrer', () => {
    const ctx = context()
    ctx.req.headers.host = 'example.com'
    ctx.req.headers.referrer = 'https://example.com/login'
    ctx.back()
    assert.equal(ctx.response.header.location, 'https://example.com/login')
  })

  it('should redirect to root if the same origin referrer is not present', () => {
    const ctx = context()
    ctx.req.headers.host = 'example.com'
    ctx.req.headers.referrer = 'https://other.com/login'
    ctx.back()
    assert.equal(ctx.response.header.location, '/')
  })

  it('should redirect to Referer to a relative path', () => {
    const ctx = context({ url: '/', headers: { host: 'example.com' } })
    ctx.req.headers.referer = '/login'
    ctx.back()
    assert.equal(ctx.response.header.location, '/login')
  })

  it('should redirect to Referer to a same origin url', () => {
    const ctx = context({ url: '/', headers: { host: 'example.com', referer: 'https://example.com/login' } })
    ctx.back()
    assert.equal(ctx.response.header.location, 'https://example.com/login')
  })

  it('should redirect to the same origin referrer when the Host header is uppercase', () => {
    const ctx = context({ url: '/', headers: { host: 'EXAMPLE.COM', referer: 'http://example.com/return' } })
    ctx.back('/fallback')
    assert.equal(ctx.response.header.location, 'http://example.com/return')
  })

  it('should redirect to the same origin referrer when the Host header carries the default port', () => {
    const ctx = context({ url: '/', headers: { host: 'example.com:80', referer: 'http://example.com/return' } })
    ctx.back('/fallback')
    assert.equal(ctx.response.header.location, 'http://example.com/return')
  })

  it('should redirect to a relative referer when the Host header is uppercase', () => {
    const ctx = context({ url: '/', headers: { host: 'EXAMPLE.COM', referer: '/return' } })
    ctx.back('/fallback')
    assert.equal(ctx.response.header.location, '/return')
  })

  it('should default to alt when the referrer port differs from the Host port', () => {
    const ctx = context({ url: '/', headers: { host: 'example.com:8080', referer: 'http://example.com/return' } })
    ctx.back('/fallback')
    assert.equal(ctx.response.header.location, '/fallback')
  })

  it('should default to alt when the request target names a host other than the Host header', () => {
    const ctx = context({ url: 'http://evil.com/', headers: { host: 'example.com', referer: 'http://evil.com/login' } })
    ctx.back('/fallback')
    assert.equal(ctx.response.header.location, '/fallback')
  })

  it('should default to alt when there is no Host header', () => {
    const ctx = context({ url: '/', headers: { referer: 'http://example.com/return' } })
    ctx.back('/fallback')
    assert.equal(ctx.response.header.location, '/fallback')
  })

  it('should default to alt when the referrer scheme carries no authority', () => {
    const ctx = context({ url: '/', headers: { host: 'localhost', referer: 'file:///etc/passwd', 'x-forwarded-proto': 'file' } })
    ctx.app.proxy = true
    ctx.back('/fallback')
    assert.equal(ctx.response.header.location, '/fallback')
  })

  it('should default to alt when the referrer scheme rejects the port the Host header carries', () => {
    const ctx = context({ url: '/', headers: { host: 'localhost:3000', referer: 'file://otherhost/x' } })
    ctx.back('/fallback')
    assert.equal(ctx.response.header.location, '/fallback')
  })

  it('should default to alt when the referrer drops a port the Host header states', () => {
    const ctx = context({ url: '/', headers: { host: 'example.com:443', referer: 'http://example.com/x', 'x-forwarded-proto': 'https' } })
    ctx.app.proxy = true
    ctx.back('/fallback')
    assert.equal(ctx.response.header.location, '/fallback')
  })

  it('should default to alt', () => {
    const ctx = context()
    ctx.back('/index.html')
    assert.equal(ctx.response.header.location, '/index.html')
  })

  it('should default redirect to /', () => {
    const ctx = context()
    ctx.back()
    assert.equal(ctx.response.header.location, '/')
  })

  it('should fix Trailing Double-Slash security issue', () => {
    const ctx = context({ url: '/', headers: { host: 'example.com' } })
    ctx.req.headers.referrer = '//evil.com/login/'
    ctx.back()
    assert.equal(ctx.response.header.location, '/')

    ctx.back('/home')
    assert.equal(ctx.response.header.location, '/home')
  })
})
