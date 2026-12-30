'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const request = require('../../utils/context.ts').request

describe('ctx.idempotent', () => {
  describe('when the request method is idempotent', () => {
    it('rejects an override of a read-only GET method', () => {
      const req = request()
      Object.defineProperty(req.req, 'method', { value: 'GET', writable: false })

      assert.throws(() => { req.method = 'POST' }, TypeError)
      assert.strictEqual(req.idempotent, true)
    })

    it('should return true', () => {
      ['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS', 'TRACE'].forEach(check)
      function check (method) {
        const req = request()
        req.method = method
        assert.strictEqual(req.idempotent, true)
      }
    })
  })

  describe('when the request method is not idempotent', () => {
    it('should return false', () => {
      const req = request()
      req.method = 'POST'
      assert.strictEqual(req.idempotent, false)
    })
  })
})
