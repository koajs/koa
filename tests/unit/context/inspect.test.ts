'use strict'

const { describe, it } = require('node:test')
const prototype = require('../../../lib/context')
const assert = require('node:assert/strict')
const util = require('util')
const Koa = require('../../..')
const context = require('../../utils/context.ts')

describe('ctx.inspect()', () => {
  it('should return a json representation', () => {
    const ctx = context()
    const toJSON = ctx.toJSON(ctx)

    assert.deepStrictEqual(toJSON, ctx.inspect())
    assert.deepStrictEqual(util.inspect(toJSON), util.inspect(ctx))
  })

  // console.log(require.cache) will call prototype.inspect()
  it('should not crash when called on the prototype', () => {
    assert.deepStrictEqual(prototype, prototype.inspect())
    assert.deepStrictEqual(util.inspect(prototype.inspect()), util.inspect(prototype))
  })

  it('should not crash when called on app.context', () => {
    const app = new Koa()
    app.context.db = 'db'

    assert.strictEqual(app.context.inspect(), app.context)
    assert.strictEqual(util.inspect(app.context), "{ db: 'db' }")
  })
})
