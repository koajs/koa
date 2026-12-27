'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const http2 = require('node:http2')
const Koa = require('../../../')
const net = require('net')
const { once } = require('events')

function h2Request (client, headers, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const req = client.request(headers)
    const timer = setTimeout(() => {
      req.destroy()
      reject(new Error(`HTTP/2 request timed out: ${headers[':method']} ${headers[':path']}`))
    }, timeoutMs)
    let resHeaders
    let body = ''
    req.setEncoding('utf8')
    req.on('response', h => { resHeaders = h })
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      clearTimeout(timer)
      resolve({ headers: resHeaders, body })
    })
    req.on('error', err => {
      clearTimeout(timer)
      reject(err)
    })
    req.end()
  })
}

describe('res.writable', () => {
  describe('when continuous requests in one persistent connection', () => {
    it('should always be writable and respond to all requests', async () => {
      const app = new Koa()
      let count = 0
      app.use(ctx => {
        count++
        ctx.body = 'request ' + count + ', writable: ' + ctx.writable
      })

      const server = app.listen()
      const port = server.address().port
      const buf = Buffer.from('GET / HTTP/1.1\r\nHost: localhost:' + port + '\r\nConnection: keep-alive\r\n\r\n')

      const client = net.connect(port)
      const datas = []

      client.on('data', data => datas.push(data))

      await once(client, 'connect')
      client.write(buf)
      client.write(buf)
      client.end()

      await once(client, 'end')
      client.destroy()

      const responses = Buffer.concat(datas).toString()
      assert.strictEqual(/request 1, writable: true/.test(responses), true)
      assert.strictEqual(/request 2, writable: true/.test(responses), true)
      assert.strictEqual(count, 2) // Add assertion for request count

      server.close()
      await once(server, 'close')
    })
  })

  describe('when socket closed before response sent', () => {
    it('should not be writable', async () => {
      const app = new Koa()
      let ctx
      let assertionRan = false
      app.on('error', () => {})

      app.use(c => {
        ctx = c
        assertionRan = true
      })

      const server = app.listen()
      const port = server.address().port
      const buf = Buffer.from('GET / HTTP/1.1\r\nHost: localhost:' + port + '\r\nConnection: keep-alive\r\n\r\n')
      const client = net.connect(port)
      await once(client, 'connect')
      client.write(buf)

      await new Promise(resolve => setTimeout(resolve, 5))
      client.destroy()

      server.close()
      await once(server, 'close')

      assert(ctx)
      assert(assertionRan)
      assert(!ctx.writable)
    })
  })

  describe('when response finished', () => {
    it('should not be writable', async () => {
      const app = new Koa()
      let assertionRan = false

      app.use(ctx => {
        ctx.res.end()
        assert(!ctx.writable)
        assertionRan = true
      })

      const server = app.listen()
      const port = server.address().port
      const buf = Buffer.from('GET / HTTP/1.1\r\nHost: localhost:' + port + '\r\nConnection: keep-alive\r\n\r\n')

      const client = net.connect(port)
      await once(client, 'connect')
      client.write(buf)

      await new Promise(resolve => setTimeout(resolve, 5))

      client.destroy()

      server.close()
      await once(server, 'close')

      assert(assertionRan)
    })
  })

  describe('with HTTP/2', () => {
    it('should be writable for HEAD before headers are sent and keep HEAD response handling', async t => {
      const app = new Koa()
      let writableOnJson
      let writableBeforeFlush
      let writableAfterFlush
      let writableAfterEnd

      app.use(ctx => {
        if (ctx.path === '/json') {
          writableOnJson = ctx.writable
          ctx.body = { hello: 'world' }
        } else if (ctx.path === '/empty') {
          ctx.type = 'json'
          ctx.status = 204
        } else if (ctx.path === '/flush') {
          writableBeforeFlush = ctx.writable
          ctx.status = 200
          ctx.flushHeaders()
          writableAfterFlush = ctx.writable
          ctx.res.end()
          writableAfterEnd = ctx.writable
        }
      })

      const server = http2.createServer(app.callback())
      server.listen(0)
      await once(server, 'listening')
      const client = http2.connect(`http://127.0.0.1:${server.address().port}`)
      t.after(async () => {
        client.destroy()
        server.close()
        await once(server, 'close')
      })

      const jsonRes = await h2Request(client, { ':method': 'HEAD', ':path': '/json' })
      assert.strictEqual(writableOnJson, true)
      assert.strictEqual(jsonRes.headers[':status'], 200)
      assert.strictEqual(jsonRes.headers['content-type'], 'application/json; charset=utf-8')
      assert.strictEqual(jsonRes.headers['content-length'], '17')
      assert.strictEqual(jsonRes.body, '')

      const emptyRes = await h2Request(client, { ':method': 'HEAD', ':path': '/empty' })
      assert.strictEqual(emptyRes.headers[':status'], 204)
      assert.strictEqual(emptyRes.headers['content-type'], undefined)
      assert.strictEqual(emptyRes.headers['content-length'], undefined)
      assert.strictEqual(emptyRes.body, '')

      const flushRes = await h2Request(client, { ':method': 'HEAD', ':path': '/flush' })
      assert.strictEqual(flushRes.headers[':status'], 200)
      assert.strictEqual(writableBeforeFlush, true)
      assert.strictEqual(writableAfterFlush, false)
      assert.strictEqual(writableAfterEnd, false)
    })

    it('should be writable for GET until the response ends', async t => {
      const app = new Koa()
      let writableBeforeFlush
      let writableAfterFlush
      let writableAfterEnd

      app.use(ctx => {
        writableBeforeFlush = ctx.writable
        ctx.status = 200
        ctx.flushHeaders()
        writableAfterFlush = ctx.writable
        ctx.res.end('ok')
        writableAfterEnd = ctx.writable
      })

      const server = http2.createServer(app.callback())
      server.listen(0)
      await once(server, 'listening')
      const client = http2.connect(`http://127.0.0.1:${server.address().port}`)
      t.after(async () => {
        client.destroy()
        server.close()
        await once(server, 'close')
      })

      const res = await h2Request(client, { ':method': 'GET', ':path': '/' })
      assert.strictEqual(res.headers[':status'], 200)
      assert.strictEqual(res.body, 'ok')
      assert.strictEqual(writableBeforeFlush, true)
      assert.strictEqual(writableAfterFlush, true)
      assert.strictEqual(writableAfterEnd, false)
    })

    it('should not be writable after the client resets an HTTP/2 stream', async t => {
      const app = new Koa()
      let writableOnAborted
      let writableOnClose
      let releaseServerReady
      const serverReady = new Promise(resolve => { releaseServerReady = resolve })
      let releaseDone
      const done = new Promise(resolve => { releaseDone = resolve })

      app.on('error', () => {})
      app.use(async ctx => {
        ctx.req.once('aborted', () => {
          writableOnAborted = ctx.writable
        })
        const closed = once(ctx.res, 'close')
        releaseServerReady()
        await closed
        writableOnClose = ctx.writable
        releaseDone()
      })

      const server = http2.createServer(app.callback())
      server.listen(0)
      await once(server, 'listening')
      const client = http2.connect(`http://127.0.0.1:${server.address().port}`)
      t.after(async () => {
        client.destroy()
        server.close()
        await once(server, 'close')
      })

      const req = client.request({ ':method': 'GET', ':path': '/' })
      req.end()
      await serverReady
      req.close(http2.constants.NGHTTP2_CANCEL)
      await done

      assert.strictEqual(writableOnAborted, false)
      assert.strictEqual(writableOnClose, false)
    })
  })
})
