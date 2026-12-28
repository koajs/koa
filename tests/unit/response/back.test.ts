'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const context = require('../../utils/context.ts')

describe('ctx.back([alt])', () => {
  it('should redirect to Referrer', () => {
    const ctx = context({ url: '/', headers: { host: 'example.com' } })
    ctx.req.headers.referrer = '/login'
    ctx.back()
    assert.equal(ctx.response.header.location, '/login')
  })

  it('should redirect to the same origin referrer', () => {
    const ctx = context()
    ctx.req.socket = { encrypted: true }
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
    ctx.req.socket = { encrypted: true }
    ctx.back()
    assert.equal(ctx.response.header.location, 'https://example.com/login')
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

  it('should redirect to same-host Referer when Host has noncanonical casing or default port', () => {
    const upper = context({ url: '/', headers: { host: 'EXAMPLE.COM', referer: 'http://example.com/return' } })
    upper.back('/fallback')
    assert.equal(upper.response.header.location, 'http://example.com/return')

    const upperRel = context({ url: '/', headers: { host: 'EXAMPLE.COM', referer: '/return' } })
    upperRel.back('/fallback')
    assert.equal(upperRel.response.header.location, '/return')

    const defaultHttpPort = context({ url: '/', headers: { host: 'example.com:80', referer: 'http://example.com/return' } })
    defaultHttpPort.back('/fallback')
    assert.equal(defaultHttpPort.response.header.location, 'http://example.com/return')

    const nonDefaultPort = context({ url: '/', headers: { host: 'example.com:8080', referer: 'http://example.com/return' } })
    nonDefaultPort.back('/fallback')
    assert.equal(nonDefaultPort.response.header.location, '/fallback')
  })

  it('should not redirect to an http Referer from an https request', () => {
    const ctx = context({ url: '/', headers: { host: 'example.com', referer: 'http://example.com/return' } })
    ctx.req.socket = { encrypted: true }
    ctx.back('/fallback')
    assert.equal(ctx.response.header.location, '/fallback')
  })
})
