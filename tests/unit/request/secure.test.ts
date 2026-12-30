'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const request = require('../../utils/context.ts').request

describe('req.secure', () => {
  it('should return true when encrypted', () => {
    const req = request()
    req.req.socket = { encrypted: true }
    assert.strictEqual(req.secure, true)
  })
})
