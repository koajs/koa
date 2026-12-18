'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const response = require('../../utils/context').response

describe('res.etag=', () => {
  it('should not modify an etag with quotes', () => {
    const res = response()
    res.etag = '"asdf"'
    assert.strictEqual(res.header.etag, '"asdf"')
  })

  it('should not modify a weak etag', () => {
    const res = response()
    res.etag = 'W/"asdf"'
    assert.strictEqual(res.header.etag, 'W/"asdf"')
  })

  it('should add quotes around an etag if necessary', () => {
    const res = response()
    res.etag = 'asdf'
    assert.strictEqual(res.header.etag, '"asdf"')
  })

  it('should add quotes around a weak etag if necessary', () => {
    const res = response()
    res.etag = 'W/asdf'
    assert.strictEqual(res.header.etag, 'W/"asdf"')

    res.etag = 'W/'
    assert.strictEqual(res.header.etag, 'W/""')
  })

  it('should treat lowercase w/ prefix as a strong etag', () => {
    const res = response()
    res.etag = 'w/asdf'
    assert.strictEqual(res.header.etag, '"w/asdf"')
  })
})

describe('res.etag', () => {
  it('should return etag', () => {
    const res = response()
    res.etag = '"asdf"'
    assert.strictEqual(res.etag, '"asdf"')
  })
})
