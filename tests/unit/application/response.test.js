'use strict'

const { describe, it } = require('node:test')
const request = require('supertest')
const assert = require('node:assert/strict')
const Koa = require('../../..')

describe('app.response', () => {
  const app1 = new Koa()
  app1.response.msg = 'hello'
  const app2 = new Koa()
  const app3 = new Koa()
  const app4 = new Koa()
  const app5 = new Koa()
  const app6 = new Koa()
  const app7 = new Koa()
  const app8 = new Koa()

  it('should merge properties', () => {
    app1.use((ctx, next) => {
      assert.strictEqual(ctx.response.msg, 'hello')
      ctx.status = 204
    })

    return request(app1.callback())
      .get('/')
      .expect(204)
  })

  it('should not affect the original prototype', () => {
    app2.use((ctx, next) => {
      assert.strictEqual(ctx.response.msg, undefined)
      ctx.status = 204
    })

    return request(app2.callback())
      .get('/')
      .expect(204)
  })

  it('should not include status message in body for http2', async () => {
    app3.use((ctx, next) => {
      ctx.req.httpVersionMajor = 2
      ctx.status = 404
    })
    const response = await request(app3.callback())
      .get('/')
      .expect(404)
    assert.strictEqual(response.text, '404')
  })

  it('should set ._explicitNullBody correctly', async () => {
    app4.use((ctx, next) => {
      ctx.body = null
      assert.strictEqual(ctx.response._explicitNullBody, true)
    })

    return request(app4.callback())
      .get('/')
      .expect(204)
  })

  it('should not set ._explicitNullBody incorrectly', async () => {
    app5.use((ctx, next) => {
      ctx.body = undefined
      assert.strictEqual(ctx.response._explicitNullBody, undefined)
      ctx.body = ''
      assert.strictEqual(ctx.response._explicitNullBody, undefined)
      ctx.body = false
      assert.strictEqual(ctx.response._explicitNullBody, undefined)
    })

    return request(app5.callback())
      .get('/')
      .expect(204)
  })

  it('should add Content-Length when Transfer-Encoding is not defined', () => {
    app6.use((ctx, next) => {
      ctx.body = 'hello world'
    })

    return request(app6.callback())
      .get('/')
      .expect('Content-Length', '11')
      .expect(200)
  })

  it('should not add Content-Length when Transfer-Encoding is defined', () => {
    app7.use((ctx, next) => {
      ctx.set('Transfer-Encoding', 'chunked')
      ctx.body = 'hello world'
      assert.strictEqual(ctx.response.get('Content-Length'), undefined)
    })

    return request(app7.callback())
      .get('/')
      .expect('Transfer-Encoding', 'chunked')
      .expect(200)
  })

  function testStreamReplacement (name, createBody, expectedLength) {
    it(`uses the replacement length for GET and HEAD when a ${name} replaces a string`, async () => {
      const app = new Koa()
      app.use(ctx => {
        ctx.body = 'short'
        ctx.body = createBody('hello world')
      })

      const client = request(app.callback())
      const get = await client.get('/').expect(200, 'hello world')
      assert.strictEqual(get.headers['content-length'], expectedLength)

      const head = await client.head('/').expect(200)
      assert.strictEqual(head.headers['content-length'], expectedLength)
      assert(!head.text)
    })
  }

  testStreamReplacement('ReadableStream', text => new Blob([text]).stream())
  testStreamReplacement('Response', text => new Response(text))
  testStreamReplacement('Response with its own length', text => {
    return new Response(text, { headers: { 'Content-Length': '11' } })
  }, '11')

  it('sends the complete JSON null replacement on GET and its length on HEAD', async () => {
    const app = new Koa()
    app.use(ctx => {
      ctx.type = 'json'
      ctx.body = '0'
      ctx.body = null
    })

    const client = request(app.callback())
    await client.get('/').expect(200, 'null').expect('Content-Length', '4')
    const head = await client.head('/').expect(200).expect('Content-Length', '4')
    assert(!head.text)
  })

  for (const value of [null, undefined]) {
    it(`preserves a mixed-case JSON media type when the body is ${value}`, async () => {
      const app = new Koa()
      app.use(ctx => {
        ctx.status = 200
        ctx.set('Content-Type', 'Application/JSON; charset=utf-8')
        ctx.body = value
      })

      await request(app.callback()).get('/')
        .expect(200, 'null')
        .expect('Content-Type', 'Application/JSON; charset=utf-8')
    })
  }

  it('corrects a preset length without changing the default JSON null status', () => {
    const app = new Koa()
    app.use(ctx => {
      ctx.type = 'json'
      ctx.length = 12
      ctx.body = null
    })

    return request(app.callback()).get('/').expect('Content-Length', '4').expect(404, 'null')
  })

  const trailerCases = [
    ['Koa', 'before'],
    ['Koa', 'after'],
    ['Node', 'before'],
    ['Node', 'after'],
    ['Koa', 'after', true],
    ['Node', 'after', true]
  ]
  trailerCases.forEach(([api, order, flush]) => {
    const timing = flush ? ' with an early flush' : ''
    it(`sends trailers set by ${api} ${order} a JSON null body${timing}`, async () => {
      const app = new Koa()
      app.use(ctx => {
        ctx.status = 200
        ctx.type = 'json'
        ctx.length = 12
        const setHeader = api === 'Koa' ? ctx.set.bind(ctx) : ctx.res.setHeader.bind(ctx.res)
        if (order === 'before') setHeader('Trailer', 'Server-Timing')
        ctx.body = null
        if (order === 'after') setHeader('Trailer', 'Server-Timing')
        ctx.res.addTrailers({ 'Server-Timing': 'total;dur=1' })
        if (flush) ctx.flushHeaders()
      })

      const res = await request(app.callback()).get('/').expect(200, 'null')
      assert.strictEqual(res.headers['content-length'], undefined)
      assert.strictEqual(res.headers['transfer-encoding'], 'chunked')
      assert.strictEqual(res.res.trailers['server-timing'], 'total;dur=1')
    })
  })

  it('drops a preset length when Node sets chunked encoding after a JSON null body', async () => {
    const app = new Koa()
    app.use(ctx => {
      ctx.type = 'json'
      ctx.length = 12
      ctx.body = undefined
      ctx.res.setHeader('Transfer-Encoding', 'chunked')
    })

    const res = await request(app.callback()).get('/').expect(404, 'null')
    assert.strictEqual(res.headers['content-length'], undefined)
    assert.strictEqual(res.headers['transfer-encoding'], 'chunked')
  })

  it('keeps the JSON null length and omits trailers on HEAD', async () => {
    const app = new Koa()
    app.use(ctx => {
      ctx.type = 'json'
      ctx.length = 12
      ctx.body = null
      ctx.set('Trailer', 'Server-Timing')
    })

    const res = await request(app.callback()).head('/').expect(404).expect('Content-Length', '4')
    assert.strictEqual(res.headers.trailer, undefined)
  })

  it('should not assign multiple content-type for response header', () => {
    app8.use((ctx, next) => {
      assert.throws(() => {
        ctx.set('Content-Type', ['image/jpg', 'application/json'])
      }, Error)
      ctx.body = {}
    })

    return request(app8.callback())
      .get('/')
      .expect(200)
  })
})
