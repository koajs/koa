'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const request = require('../../utils/context').request

describe('req.ips', () => {
  describe('when X-Forwarded-For is present', () => {
    describe('and proxy is not trusted', () => {
      it('should be ignored', () => {
        const req = request()
        req.app.proxy = false
        req.header['x-forwarded-for'] = '127.0.0.1,127.0.0.2'
        assert.deepStrictEqual(req.ips, [])
      })
    })

    describe('and proxy is trusted', () => {
      it('should be used', () => {
        const req = request()
        req.app.proxy = true
        req.header['x-forwarded-for'] = '127.0.0.1,127.0.0.2'
        assert.deepStrictEqual(req.ips, ['127.0.0.1', '127.0.0.2'])
      })

      it('should ignore empty list elements', () => {
        const req = request()
        req.app.proxy = true
        req.header['x-forwarded-for'] = ', 127.0.0.1,, 127.0.0.2 ,'
        assert.deepStrictEqual(req.ips, ['127.0.0.1', '127.0.0.2'])
        assert.strictEqual(req.ip, '127.0.0.1')
      })
    })
  })

  describe('when options.proxyIpHeader is present', () => {
    describe('and proxy is not trusted', () => {
      it('should be ignored', () => {
        const req = request()
        req.app.proxy = false
        req.app.proxyIpHeader = 'x-client-ip'
        req.header['x-client-ip'] = '127.0.0.1,127.0.0.2'
        assert.deepStrictEqual(req.ips, [])
      })
    })

    describe('and proxy is trusted', () => {
      it('should be used', () => {
        const req = request()
        req.app.proxy = true
        req.app.proxyIpHeader = 'x-client-ip'
        req.header['x-client-ip'] = '127.0.0.1,127.0.0.2'
        assert.deepStrictEqual(req.ips, ['127.0.0.1', '127.0.0.2'])
      })
    })
  })

  describe('when options.maxIpsCount is present', () => {
    describe('and proxy is not trusted', () => {
      it('should be ignored', () => {
        const req = request()
        req.app.proxy = false
        req.app.maxIpsCount = 1
        req.header['x-forwarded-for'] = '127.0.0.1,127.0.0.2'
        assert.deepStrictEqual(req.ips, [])
      })
    })

    describe('and proxy is trusted', () => {
      it('should be used', () => {
        const req = request()
        req.app.proxy = true
        req.app.maxIpsCount = 1
        req.header['x-forwarded-for'] = '127.0.0.1,127.0.0.2'
        assert.deepStrictEqual(req.ips, ['127.0.0.2'])
      })

      it('should not count empty list elements', () => {
        const req = request()
        req.app.proxy = true
        req.app.maxIpsCount = 2
        req.header['x-forwarded-for'] = '127.0.0.1,127.0.0.2, ,'
        assert.deepStrictEqual(req.ips, ['127.0.0.1', '127.0.0.2'])
      })
    })
  })
})
