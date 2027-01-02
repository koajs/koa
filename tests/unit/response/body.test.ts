'use strict'

const { describe, it } = require('node:test')
const response = require('../../utils/context.ts').response
const CustomStream = require('../../utils/stream.ts')
const assert = require('node:assert/strict')
const fs = require('fs')
const Stream = require('stream')
const { setImmediate: nextTurn } = require('node:timers/promises')

describe('res.body=', () => {
  describe('when Content-Type is set', () => {
    it('should not override', () => {
      const res = response()
      res.type = 'png'
      res.body = Buffer.from('something')
      assert.strictEqual('image/png', res.header['content-type'])
    })

    describe('when body is an object', () => {
      it('should override as json', () => {
        const res = response()

        res.body = '<em>hey</em>'
        assert.strictEqual('text/html; charset=utf-8', res.header['content-type'])

        res.body = { foo: 'bar' }
        assert.strictEqual('application/json; charset=utf-8', res.header['content-type'])
      })
    })

    it('should override length', () => {
      const res = response()
      res.type = 'html'
      res.body = 'something'
      assert.strictEqual(res.length, 9)
    })
  })

  describe('when a string is given', () => {
    it('should default to text', () => {
      const res = response()
      res.body = 'Tobi'
      assert.strictEqual('text/plain; charset=utf-8', res.header['content-type'])
    })

    it('should set length', () => {
      const res = response()
      res.body = 'Tobi'
      assert.strictEqual(4, res.header['content-length'])
    })

    describe('and contains a non-leading <', () => {
      it('should default to text', () => {
        const res = response()
        res.body = 'aklsdjf < klajsdlfjasd'
        assert.strictEqual('text/plain; charset=utf-8', res.header['content-type'])
      })
    })
  })

  describe('when an html string is given', () => {
    it('should default to html', () => {
      const res = response()
      res.body = '<h1>Tobi</h1>'
      assert.strictEqual('text/html; charset=utf-8', res.header['content-type'])
    })

    it('should set length', () => {
      const string = '<h1>Tobi</h1>'
      const res = response()
      res.body = string
      assert.strictEqual(res.length, Buffer.byteLength(string))
    })

    it('should set length when body is overridden', () => {
      const string = '<h1>Tobi</h1>'
      const res = response()
      res.body = string
      res.body = string + string
      assert.strictEqual(res.length, 2 * Buffer.byteLength(string))
    })

    describe('when it contains leading whitespace', () => {
      it('should default to html', () => {
        const res = response()
        res.body = '    <h1>Tobi</h1>'
        assert.strictEqual('text/html; charset=utf-8', res.header['content-type'])
      })
    })
  })

  describe('when an xml string is given', () => {
    it('should default to html', () => {
      /**
       * ctx test is to show that we're not going
       * to be stricter with the html sniff
       * or that we will sniff other string types.
       * You should `.type=` if ctx simple test fails.
       */

      const res = response()
      res.body = '<?xml version="1.0" encoding="UTF-8"?>\n<俄语>данные</俄语>'
      assert.strictEqual('text/html; charset=utf-8', res.header['content-type'])
    })
  })

  describe('when a stream is given', () => {
    it('should default to an octet stream', () => {
      const res = response()
      res.body = fs.createReadStream('LICENSE')
      assert.strictEqual('application/octet-stream', res.header['content-type'])
    })

    it('should support custom stream', () => {
      const res = response()
      res.body = new CustomStream.Readable()
      assert.strictEqual('application/octet-stream', res.header['content-type'])
    })

    it('should not add error handler to stream (handled by pipeline)', () => {
      const res = response()
      const body = new Stream.PassThrough()
      assert.strictEqual(body.listenerCount('error'), 0)
      res.body = body
      assert.strictEqual(body.listenerCount('error'), 0)
      res.body = body
      assert.strictEqual(body.listenerCount('error'), 0)
    })

    it('should NOT cleanup original stream when replaced by new stream (to support wrapping middleware)', () => {
      const res = response()
      const stream1 = new Stream.PassThrough()
      const stream2 = new Stream.PassThrough()

      res.body = stream1
      res.body = stream2

      assert.strictEqual(stream1.destroyed, false)
      assert.strictEqual(stream2.destroyed, false)
    })

    it('should cleanup original stream when replaced by null', () => {
      const res = response()
      const stream = new Stream.PassThrough()

      res.body = stream
      res.body = null

      assert.strictEqual(stream.destroyed, true)
    })

    it('should cleanup a JSON stream when replaced by null', () => {
      const res = response()
      const stream = new Stream.PassThrough()

      res.type = 'json'
      res.body = stream
      res.body = null

      assert.strictEqual(res.body, 'null')
      assert.strictEqual(res.status, 200)
      assert.strictEqual(res.type, 'application/json')
      assert.strictEqual(stream.destroyed, true)
    })

    it('should cleanup a JSON stream when replaced by undefined', () => {
      const res = response()
      const stream = new Stream.PassThrough()

      res.type = 'json'
      res.body = stream
      res.body = undefined

      assert.strictEqual(res.body, 'null')
      assert.strictEqual(res.status, 200)
      assert.strictEqual(res.type, 'application/json')
      assert.strictEqual(stream.destroyed, true)
    })

    it('should not throw unhandled errors when replacing failing stream', async () => {
      const res = response()

      const stream1 = new Stream.Readable({
        read () {
        }
      })

      const stream2 = new Stream.PassThrough()

      res.body = stream1
      res.body = stream2

      await new Promise((resolve) => {
        process.nextTick(() => {
          stream1.emit('error', new Error('stream1 error'))
          setTimeout(resolve, 10)
        })
      })
    })

    it('should handle multiple sequential stream replacements', () => {
      const res = response()
      const stream1 = new Stream.PassThrough()
      const stream2 = new Stream.PassThrough()
      const stream3 = new Stream.PassThrough()

      res.body = stream1
      res.body = stream2
      res.body = stream3

      assert.strictEqual(stream1.destroyed, false)
      assert.strictEqual(stream2.destroyed, false)
      assert.strictEqual(stream3.destroyed, false)
    })

    it('should handle four sequential stream replacements', () => {
      const res = response()
      const stream1 = new Stream.PassThrough()
      const stream2 = new Stream.PassThrough()
      const stream3 = new Stream.PassThrough()
      const stream4 = new Stream.PassThrough()

      res.body = stream1
      res.body = stream2
      res.body = stream3
      res.body = stream4

      assert.strictEqual(stream1.destroyed, false)
      assert.strictEqual(stream2.destroyed, false)
      assert.strictEqual(stream3.destroyed, false)
      assert.strictEqual(stream4.destroyed, false)
    })

    it('should cleanup stream when replaced by string', () => {
      const res = response()
      const stream = new Stream.PassThrough()

      res.body = stream
      res.body = 'hello'

      assert.strictEqual(stream.destroyed, true)
    })

    it('should cleanup stream when replaced by buffer', () => {
      const res = response()
      const stream = new Stream.PassThrough()

      res.body = stream
      res.body = Buffer.from('hello')

      assert.strictEqual(stream.destroyed, true)
    })

    it('should cleanup stream when replaced by object', () => {
      const res = response()
      const stream = new Stream.PassThrough()

      res.body = stream
      res.body = { foo: 'bar' }

      assert.strictEqual(stream.destroyed, true)
    })

    it('should support wrapping stream middleware (like koa-compress)', async () => {
      const res = response()
      const sourceStream = new Stream.Readable({
        read () {
          this.push('hello world')
          this.push(null)
        }
      })

      res.body = sourceStream

      const wrappedStream = new Stream.PassThrough()
      sourceStream.pipe(wrappedStream)
      res.body = wrappedStream

      assert.strictEqual(sourceStream.destroyed, false)
      assert.strictEqual(wrappedStream.destroyed, false)

      const chunks = []
      for await (const chunk of wrappedStream) {
        chunks.push(chunk)
      }
      const result = Buffer.concat(chunks).toString()
      assert.strictEqual(result, 'hello world')
    })
  })

  describe('when a buffer is given', () => {
    it('should default to an octet stream', () => {
      const res = response()
      res.body = Buffer.from('hey')
      assert.strictEqual('application/octet-stream', res.header['content-type'])
    })

    it('should set length', () => {
      const res = response()
      res.body = Buffer.from('Tobi')
      assert.strictEqual(4, res.header['content-length'])
    })
  })

  describe('when an object is given', () => {
    it('should default to json', () => {
      const res = response()
      res.body = { foo: 'bar' }
      assert.strictEqual('application/json; charset=utf-8', res.header['content-type'])
    })
  })

  describe('when a ReadableStream is given', () => {
    it('cancels a queued body if the request socket already closed', async () => {
      const res = response()
      res.res.socket = null
      res.req.socket.destroy()
      let cancelled = false
      res.body = new ReadableStream({ cancel () { cancelled = true } })
      await nextTurn()
      assert.strictEqual(cancelled, true)
    })

    it('should default to an octet stream', () => {
      const res = response()
      res.body = new ReadableStream()
      assert.strictEqual('application/octet-stream', res.header['content-type'])
    })

    it('should remove stale Content-Length when replacing a body', () => {
      const res = response()
      res.body = 'hello'
      assert.strictEqual(5, res.length)
      res.body = new ReadableStream()
      assert.strictEqual(undefined, res.header['content-length'])
    })

    it('should remove a Content-Length copied from a replaced Response', () => {
      const res = response()
      res.body = new Response('short', { headers: { 'Content-Length': '5' } })
      assert.strictEqual(5, res.length)
      res.body = new ReadableStream()
      assert.strictEqual(undefined, res.header['content-length'])
    })

    it('should keep an explicit Content-Length set before the body', () => {
      const res = response()
      res.length = 11
      res.body = new ReadableStream()
      assert.strictEqual(11, res.length)
    })

    it('should keep an explicit Content-Length when the same stream is set again', () => {
      const res = response()
      const stream = new ReadableStream()
      res.body = stream
      res.length = 11
      res.body = stream
      assert.strictEqual(11, res.length)
    })
  })

  describe('when a Blob is given', () => {
    it('should default to an octet stream', () => {
      const res = response()
      res.body = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/octet-stream' })
      assert.strictEqual('application/octet-stream', res.header['content-type'])
    })

    it('should set length', () => {
      const res = response()
      res.body = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/octet-stream' })
      assert.strictEqual(3, res.header['content-length'])
    })

    it('should keep the Blob content type', () => {
      const res = response()
      res.body = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
      assert.strictEqual('image/png', res.header['content-type'])
    })

    it('should not override an explicit content type', () => {
      const res = response()
      res.type = 'application/json'
      res.body = new Blob(['x'], { type: 'image/png' })
      assert.strictEqual('application/json; charset=utf-8', res.header['content-type'])
    })
  })

  describe('when a response is given', () => {
    it('should set the status', () => {
      const res = response()
      res.body = new Response(null, { status: 201 })
      assert.strictEqual(201, res.status)
    })

    it('should set headers', () => {
      const res = response()
      res.body = new Response(null, { status: 200, headers: { 'x-fizz': 'buzz', 'x-foo': 'bar' } })
      assert.strictEqual('buzz', res.header['x-fizz'])
      assert.strictEqual('bar', res.header['x-foo'])
    })

    it('should keep each Set-Cookie header separate', () => {
      const res = response()
      const headers = new Headers()
      headers.append('Set-Cookie', 'a=1; Path=/; Expires=Wed, 21 Oct 2015 07:28:00 GMT')
      headers.append('Set-Cookie', 'b=2; Path=/')
      res.body = new Response(null, { status: 200, headers })
      assert.deepStrictEqual(res.header['set-cookie'], [
        'a=1; Path=/; Expires=Wed, 21 Oct 2015 07:28:00 GMT',
        'b=2; Path=/'
      ])
    })

    it('should fall back to the joined Set-Cookie value without getSetCookie', () => {
      const res = response()
      const body = new Response(null, { status: 200, headers: { 'Set-Cookie': 'a=1; Path=/' } })
      Object.defineProperty(body.headers, 'getSetCookie', { value: undefined })
      res.body = body
      assert.strictEqual(res.header['set-cookie'], 'a=1; Path=/')
    })

    it('should keep cookies set before the Response', () => {
      const res = response()
      res.set('Set-Cookie', 'sid=1; Path=/')
      const headers = new Headers()
      headers.append('Set-Cookie', 'a=1; Path=/')
      headers.append('Set-Cookie', 'b=2; Path=/')
      res.body = new Response(null, { status: 200, headers })
      assert.deepStrictEqual(res.header['set-cookie'], ['sid=1; Path=/', 'a=1; Path=/', 'b=2; Path=/'])
    })

    it('should not repeat cookies when the same Response is set again', () => {
      const res = response()
      res.set('Set-Cookie', 'sid=1; Path=/')
      const body = new Response(null, { status: 200, headers: { 'Set-Cookie': 'a=1; Path=/' } })
      res.body = body
      res.body = body
      assert.deepStrictEqual(res.header['set-cookie'], ['sid=1; Path=/', 'a=1; Path=/'])
    })

    it('should redirect', () => {
      const res = response()
      res.body = Response.redirect('https://www.example.com/', 301)
      assert.strictEqual(301, res.status)
      assert.strictEqual('https://www.example.com/', res.header.location)
    })

    it('should remove stale Content-Length when replacing a body', () => {
      const res = response()
      res.body = 'hello'
      assert.strictEqual(5, res.length)
      res.body = new Response('different body')
      assert.strictEqual(undefined, res.header['content-length'])
    })

    it('should keep the Content-Length of the Response replacing a body', () => {
      const res = response()
      res.body = 'hello'
      res.body = new Response('hello world', { headers: { 'Content-Length': '11' } })
      assert.strictEqual(11, res.length)
    })
  })

  describe('when null replaces a JSON body', () => {
    it('should replace the stale Content-Length with the size of JSON null', () => {
      const res = response()
      res.type = 'json'
      res.body = '{"hello":"world"}'
      assert.strictEqual(17, res.length)
      res.body = null
      assert.strictEqual(res.body, 'null')
      assert.strictEqual(4, res.header['content-length'])
      assert.strictEqual(4, res.length)
    })
  })
})
