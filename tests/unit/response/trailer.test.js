'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const context = require('../../utils/context')

function flushWithTrailer ({ version = '1.1', method = 'GET', status = 200 } = {}) {
  const [major, minor] = version.split('.').map(Number)
  const req = { method, httpVersion: version, httpVersionMajor: major, httpVersionMinor: minor }
  const ctx = context(req, { flushHeaders () {} })
  ctx.status = status
  ctx.set('Trailer', 'Server-Timing')
  ctx.set('Content-Length', '5')
  ctx.flushHeaders()
  return ctx.response
}

describe('ctx.flushHeaders() with a Trailer header', () => {
  it('should keep Trailer and drop Content-Length when HTTP/1.1 can chunk the body', () => {
    const res = flushWithTrailer()
    assert.strictEqual(res.get('Trailer'), 'Server-Timing')
    assert.strictEqual(res.has('Content-Length'), false)
  })

  const withoutTrailers = [
    ['HEAD', { method: 'HEAD' }],
    ['a 1xx status', { status: 103 }],
    ['a 204 status', { status: 204 }],
    ['a 304 status', { status: 304 }],
    ['HTTP/1.0', { version: '1.0' }],
    ['HTTP/0.9', { version: '0.9' }]
  ]

  withoutTrailers.forEach(([name, options]) => {
    it(`should drop Trailer and keep Content-Length for ${name}`, () => {
      const res = flushWithTrailer(options)
      assert.strictEqual(res.has('Trailer'), false)
      assert.strictEqual(res.get('Content-Length'), '5')
    })
  })

  it('should leave HTTP/2 headers alone', () => {
    const res = flushWithTrailer({ version: '2.0', method: 'HEAD' })
    assert.strictEqual(res.get('Trailer'), 'Server-Timing')
    assert.strictEqual(res.get('Content-Length'), '5')
  })
})
