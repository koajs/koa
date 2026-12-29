'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const response = require('../../utils/context.ts').response

describe('res.lastModified', () => {
  it('should set the header as a UTCString', () => {
    const res = response()
    const date = new Date()
    res.lastModified = date
    assert.strictEqual(res.header['last-modified'], date.toUTCString())
  })

  it('should work with date strings', () => {
    const res = response()
    const date = new Date()
    res.lastModified = date.toString()
    assert.strictEqual(res.header['last-modified'], date.toUTCString())
  })

  it('should get the header as a Date', () => {
    // Note: Date() removes milliseconds, but it's practically important.
    const res = response()
    const date = new Date()
    res.lastModified = date
    assert.strictEqual((res.lastModified.getTime() / 1000), Math.floor(date.getTime() / 1000))
  })

  describe('when lastModified not set', () => {
    it('should get undefined', () => {
      const res = response()
      assert.strictEqual(res.lastModified, undefined)
    })
  })

  describe('when set to an invalid date', () => {
    it('should remove the header instead of sending "Invalid Date"', () => {
      const res = response()
      res.lastModified = new Date(0)
      res.lastModified = 'not-a-date'
      assert.strictEqual(res.header['last-modified'], undefined)
      assert.strictEqual(res.lastModified, undefined)
    })

    it('should remove the header for an invalid Date object', () => {
      const res = response()
      res.lastModified = new Date(0)
      res.lastModified = new Date(NaN)
      assert.strictEqual(res.header['last-modified'], undefined)
    })

    it('should not be fooled by an overridden getTime', () => {
      const res = response()
      const valid = new Date(0)
      valid.getTime = () => { throw new Error('overridden') }
      res.lastModified = valid
      assert.strictEqual(res.header['last-modified'], new Date(0).toUTCString())

      const invalid = new Date(NaN)
      invalid.getTime = () => 0
      res.lastModified = invalid
      assert.strictEqual(res.header['last-modified'], undefined)
    })

    it('should remove the header for null', () => {
      const res = response()
      res.lastModified = new Date(0)
      res.lastModified = null
      assert.strictEqual(res.header['last-modified'], undefined)
    })
  })

  describe('when the header holds an invalid date', () => {
    it('should get undefined', () => {
      const res = response()
      res.set('Last-Modified', 'not-a-date')
      assert.strictEqual(res.lastModified, undefined)
    })

    it('should get undefined for a numeric header value', () => {
      const res = response()
      res.set('Last-Modified', 1)
      assert.strictEqual(res.lastModified, undefined)
    })
  })
})
