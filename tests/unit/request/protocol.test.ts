'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const request = require('../../utils/context.ts').request

describe('req.protocol', () => {
  describe('when encrypted', () => {
    it('should return "https"', () => {
      const req = request()
      req.req.socket = { encrypted: true }
      assert.strictEqual(req.protocol, 'https')
    })
  })

  describe('when unencrypted', () => {
    it('should return "http"', () => {
      const req = request()
      req.req.socket = {}
      assert.strictEqual(req.protocol, 'http')
    })
  })

  describe('when X-Forwarded-Proto is set', () => {
    describe('and proxy is trusted', () => {
      it('should be used', () => {
        const req = request()
        req.app.proxy = true
        req.req.socket = {}
        req.header['x-forwarded-proto'] = 'https, http'
        assert.strictEqual(req.protocol, 'https')
      })

      const protocols = ['HTTPS, http', 'Https, http']
      protocols.forEach(proto => {
        it(`should lowercase "${proto}"`, () => {
          const req = request()
          req.app.proxy = true
          req.req.socket = {}
          req.header['x-forwarded-proto'] = proto
          assert.strictEqual(req.protocol, 'https')
          assert.strictEqual(req.secure, true)
        })
      })

      describe('and X-Forwarded-Proto is empty', () => {
        it('should return "http"', () => {
          const req = request()
          req.app.proxy = true
          req.req.socket = {}
          req.header['x-forwarded-proto'] = ''
          assert.strictEqual(req.protocol, 'http')
        })
      })

      it('should ignore empty list elements', () => {
        const req = request()
        req.app.proxy = true
        req.req.socket = {}
        req.header['x-forwarded-proto'] = ', https'
        assert.strictEqual(req.protocol, 'https')
        assert.strictEqual(req.secure, true)
      })

      const invalidProtocols = ['https;', 'ws', 'evil, https', ',']
      invalidProtocols.forEach(proto => {
        it(`should return "http" for "${proto}"`, () => {
          const req = request()
          req.app.proxy = true
          req.req.socket = {}
          req.header['x-forwarded-proto'] = proto
          assert.strictEqual(req.protocol, 'http')
          assert.strictEqual(req.secure, false)
        })
      })
    })

    describe('and proxy is not trusted', () => {
      it('should not be used', () => {
        const req = request()
        req.req.socket = {}
        req.header['x-forwarded-proto'] = 'https, http'
        assert.strictEqual(req.protocol, 'http')
      })
    })
  })
})
