'use strict'

const { describe, it } = require('node:test')
const request = require('../../utils/context.ts').request
const assert = require('node:assert/strict')

describe('req.hostname', () => {
  it('should return hostname void of port', () => {
    const req = request()
    req.header.host = 'foo.com:3000'
    assert.strictEqual(req.hostname, 'foo.com')
  })

  describe('with no host present', () => {
    it('should return ""', () => {
      const req = request()
      assert.strictEqual(req.hostname, '')
    })
  })

  describe('with IPv6 in host', () => {
    it('should parse localhost void of port', () => {
      const req = request()
      req.header.host = '[::1]'
      assert.strictEqual(req.hostname, '[::1]')
    })

    it('should parse localhost with port 80', () => {
      const req = request()
      req.header.host = '[::1]:80'
      assert.strictEqual(req.hostname, '[::1]')
    })

    it('should parse localhost with non-special schema port', () => {
      const req = request()
      req.header.host = '[::1]:1337'
      assert.strictEqual(req.hostname, '[::1]')
    })

    it('should reduce IPv6 with non-special schema port as hostname', () => {
      const req = request()
      req.header.host = '[2001:cdba:0000:0000:0000:0000:3257:9652]:1337'
      assert.strictEqual(req.hostname, '[2001:cdba::3257:9652]')
    })

    it('should parse IPv6 hosts independently of absolute-form targets', () => {
      const req = request({ url: 'http://example.com/foo' })
      req.header.host = '[::1]:3000'
      req.header['x-forwarded-host'] = '[2001:db8:0:0:0:0:0:1]:3000, [::2]'
      assert.strictEqual(req.URL.hostname, 'example.com')
      assert.strictEqual(req.hostname, '[::1]')

      req.app.proxy = true
      assert.strictEqual(req.hostname, '[2001:db8::1]')

      req.app.proxy = false
      req.header.host = '[invalidIPv6]'
      assert.strictEqual(req.hostname, '')
    })

    it('should return empty string when invalid', () => {
      const req = request()
      req.header.host = '[invalidIPv6]'
      assert.strictEqual(req.hostname, '')
    })
  })

  describe('with non-authority IPv6 hosts', () => {
    const invalidHosts = [
      '[::1]/foo',
      '[::1]:3000/',
      '[::1]?query=value',
      '[::1]?',
      '[::1]#fragment',
      '[::1]#',
      '[::1]\\foo',
      '[::1]\t:3000'
    ]
    invalidHosts.forEach(host => {
      it(`should reject non-authority IPv6 host ${JSON.stringify(host)}`, () => {
        const req = request({ url: 'http://example.com/foo' })
        req.header.host = host
        assert.strictEqual(req.hostname, '')

        req.app.proxy = true
        req.header['x-forwarded-host'] = `${host}, [::2]`
        assert.strictEqual(req.hostname, '')
      })
    })
  })

  describe('with URL delimiters in host', () => {
    const invalidHosts = [
      'evil.com\\.trusted.com',
      'evil.com/.trusted.com',
      'evil.com?.trusted.com',
      'evil.com#.trusted.com',
      'evil.com:443\\.trusted.com',
      'evil.com\\@trusted.com',
      'evil.com .trusted.com',
      'evil.com%2f.trusted.com',
      'evil.com%5c.trusted.com',
      'evil.com%3f.trusted.com',
      'evil.com%23.trusted.com',
      'evil.com%20.trusted.com'
    ]
    invalidHosts.forEach(host => {
      it(`should reject ${JSON.stringify(host)}`, () => {
        const req = request({ url: '/reset' })
        req.header.host = host
        assert.strictEqual(req.host, '')
        assert.strictEqual(req.hostname, '')
        assert.deepStrictEqual(req.subdomains, [])

        req.header.host = 'trusted.com'
        req.app.proxy = true
        req.header['x-forwarded-host'] = `${host}, trusted.com`
        assert.strictEqual(req.host, '')
        assert.strictEqual(req.hostname, '')
      })
    })

    it('should reject delimiters in :authority on HTTP/2', () => {
      const req = request({ httpVersionMajor: 2, httpVersion: '2.0' })
      req.header[':authority'] = 'evil.com\\.trusted.com'
      req.header.host = 'trusted.com'
      assert.strictEqual(req.hostname, '')
    })
  })

  describe('when X-Forwarded-Host is present', () => {
    describe('and proxy is not trusted', () => {
      it('should be ignored', () => {
        const req = request()
        req.header['x-forwarded-host'] = 'bar.com'
        req.header.host = 'foo.com'
        assert.strictEqual(req.hostname, 'foo.com')
      })
    })

    describe('and proxy is trusted', () => {
      it('should be used', () => {
        const req = request()
        req.app.proxy = true
        req.header['x-forwarded-host'] = 'bar.com, baz.com'
        req.header.host = 'foo.com'
        assert.strictEqual(req.hostname, 'bar.com')
      })
    })
  })

  describe('with Host header containing @', () => {
    it('should correctly parse hostname from userinfo@host format', () => {
      const req = request()
      req.header.host = 'evil.com:fake@legitimate.com'
      assert.strictEqual(req.hostname, 'legitimate.com')
    })

    it('should correctly parse hostname from user@host format', () => {
      const req = request()
      req.header.host = 'user@example.com'
      assert.strictEqual(req.hostname, 'example.com')
    })

    it('should correctly parse hostname with port from userinfo@host:port format', () => {
      const req = request()
      req.header.host = 'user:pass@example.com:8080'
      assert.strictEqual(req.hostname, 'example.com')
    })

    it('should correctly parse @ in X-Forwarded-Host when proxy is trusted', () => {
      const req = request()
      req.app.proxy = true
      req.header['x-forwarded-host'] = 'evil.com:fake@legitimate.com'
      req.header.host = 'foo.com'
      assert.strictEqual(req.hostname, 'legitimate.com')
    })
  })
})
