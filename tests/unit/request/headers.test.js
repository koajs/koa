'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const http2 = require('node:http2')
const Koa = require('../../..')
const request = require('../../utils/context').request

describe('req.headers', () => {
  it('should return the request header object', () => {
    const req = request()
    assert.deepStrictEqual(req.headers, req.req.headers)
  })

  it('should set the request header object', () => {
    const req = request()
    req.headers = { 'X-Custom-Headerfield': 'Its one header, with headerfields' }
    assert.deepStrictEqual(req.headers, req.req.headers)
  })

  it('replaces HTTP/2 headers without losing the method or path', async t => {
    const app = new Koa()
    app.use(ctx => {
      const headers = ctx.request.headers
      ctx.request.headers = headers
      const before = ctx.accepts('html', 'json')
      ctx.request.header = { accept: 'application/json' }
      const after = ctx.accepts('html', 'json')
      ctx.body = [before, after, ctx.get('x-old'), ctx.method, ctx.path]
    })

    const server = http2.createServer(app.callback()).listen(0, '127.0.0.1')
    t.after(() => server.close())
    await once(server, 'listening')
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`)
    t.after(() => client.destroy())
    const req = client.request({ ':path': '/test', accept: 'text/html', 'x-old': 'old' })
    req.end()
    const body = await req.toArray()
    assert.deepStrictEqual(JSON.parse(Buffer.concat(body)), ['html', 'json', '', 'GET', '/test'])
  })
})
