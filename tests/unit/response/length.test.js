'use strict'

const { describe, it } = require('node:test')
const response = require('../../utils/context').response
const assert = require('node:assert/strict')
const fs = require('fs')

describe('res.length', () => {
  describe('when Content-Length is defined', () => {
    it('honors an explicit length for a Blob', () => {
      const res = response()
      res.body = new Blob(['hello'])
      res.set('Content-Length', '9')
      assert.strictEqual(res.length, 9)
    })

    it('honors the length supplied by a Response', () => {
      const res = response()
      res.body = new Response('hello', { headers: { 'Content-Length': '5' } })
      assert.strictEqual(res.length, 5)
    })

    it('should return a number', () => {
      const res = response()
      res.set('Content-Length', '1024')
      assert.strictEqual(res.length, 1024)
    })

    describe('but not number', () => {
      it('should return 0', () => {
        const res = response()
        res.set('Content-Length', 'hey')
        assert.strictEqual(res.length, 0)
      })
    })
  })

  describe('when Content-Length is not defined', () => {
    it('leaves the length of a ReadableStream or Response unknown', () => {
      for (const body of [new Blob(['hello']).stream(), new Response('hello')]) {
        const res = response()
        res.body = body
        assert.strictEqual(res.length, undefined)
      }
    })

    describe('and a .body is set', () => {
      it('should use the Blob size when the header is removed', () => {
        const res = response()
        res.body = new Blob(['hello'])
        res.remove('Content-Length')
        assert.strictEqual(res.length, 5)
      })

      it('should return a number', () => {
        const res = response()

        res.body = null
        assert.strictEqual(res.length, undefined)

        res.body = 'foo'
        res.remove('Content-Length')
        assert.strictEqual(res.length, 3)

        res.body = 'foo'
        assert.strictEqual(res.length, 3)

        res.body = Buffer.from('foo bar')
        res.remove('Content-Length')
        assert.strictEqual(res.length, 7)

        res.body = Buffer.from('foo bar')
        assert.strictEqual(res.length, 7)

        res.body = { hello: 'world' }
        res.remove('Content-Length')
        assert.strictEqual(res.length, 17)

        res.body = { hello: 'world' }
        assert.strictEqual(res.length, 17)

        res.body = fs.createReadStream('package.json')
        assert.strictEqual(res.length, undefined)

        res.body = null
        assert.strictEqual(res.length, undefined)
      })
    })

    describe('and .body is not', () => {
      it('should return undefined', () => {
        const res = response()
        assert.strictEqual(res.length, undefined)
      })
    })
  })

  describe('and a .type is set to json', () => {
    describe('and a .body is set to null', () => {
      it('should return a number', () => {
        const res = response()

        res.type = 'json'
        res.body = null
        assert.strictEqual(res.length, 4)
      })
    })
  })
})

describe('res.length=', () => {
  it('should not set Content-Length while a Trailer is declared', () => {
    const res = response()
    res.set('Trailer', 'Server-Timing')
    res.length = 5
    assert.strictEqual(res.has('Content-Length'), false)
  })
})
