'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const response = require('../../utils/context').response

describe('res.message', () => {
  it('should return the response status message', () => {
    const res = response()
    res.status = 200
    assert.strictEqual(res.message, 'OK')
  })

  it('looks up the HTTP/2 status without reading the native status message', () => {
    const res = response({ httpVersionMajor: 2 })
    res.status = 201
    Object.defineProperty(res.res, 'statusMessage', {
      get: () => assert.fail('HTTP/2 responses do not have a status message')
    })

    assert.strictEqual(res.message, 'Created')
    assert.strictEqual(res.toJSON().message, 'Created')
  })

  describe('when res.message not present', () => {
    it('should look up in statuses', () => {
      const res = response()
      res.res.statusCode = 200
      assert.strictEqual(res.message, 'OK')
    })
  })
})

describe('res.message=', () => {
  it('should set response status message', () => {
    const res = response()
    res.status = 200
    res.message = 'ok'
    assert.strictEqual(res.res.statusMessage, 'ok')
    assert.strictEqual(res.inspect().message, 'ok')
  })
})
