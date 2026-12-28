'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const context = require('../../utils/context.ts')

describe('ctx.append(name, val)', () => {
  it('should keep a first scalar value as a scalar', () => {
    const ctx = context()
    ctx.append('X-Offsets', '10')
    assert.strictEqual(ctx.response.get('X-Offsets'), '10')
  })

  it('should append multiple headers', () => {
    const ctx = context()
    ctx.append('x-foo', 'bar1')
    ctx.append('x-foo', 'bar2')
    assert.deepStrictEqual(ctx.response.header['x-foo'], ['bar1', 'bar2'])
  })

  it('should accept array of values', () => {
    const ctx = context()

    ctx.append('Set-Cookie', ['foo=bar', 'fizz=buzz'])
    ctx.append('Set-Cookie', 'hi=again')
    assert.deepStrictEqual(ctx.response.header['set-cookie'], ['foo=bar', 'fizz=buzz', 'hi=again'])
  })

  it('should preserve an existing numeric zero', () => {
    const ctx = context()
    ctx.set('X-Offsets', 0)
    ctx.append('X-Offsets', '10')
    assert.deepStrictEqual(ctx.response.get('X-Offsets'), [0, '10'])
  })

  it('should append arrays in order without changing the previous array', () => {
    const ctx = context()
    const previous = ['0', '10']
    ctx.set('X-Offsets', previous)
    ctx.append('X-Offsets', ['20', '30'])
    assert.deepStrictEqual(ctx.response.get('X-Offsets'), ['0', '10', '20', '30'])
    assert.deepStrictEqual(previous, ['0', '10'])
  })

  it('should replace an existing empty string', () => {
    const ctx = context()
    ctx.set('X-Offsets', '')
    ctx.append('X-Offsets', '10')
    assert.strictEqual(ctx.response.get('X-Offsets'), '10')
  })

  it('should get reset by res.set(field, val)', () => {
    const ctx = context()

    ctx.append('Link', '<http://localhost/>')
    ctx.append('Link', '<http://localhost:80/>')

    ctx.set('Link', '<http://127.0.0.1/>')

    assert.strictEqual(ctx.response.header.link, '<http://127.0.0.1/>')
  })

  it('should work with res.set(field, val) first', () => {
    const ctx = context()

    ctx.set('Link', '<http://localhost/>')
    ctx.append('Link', '<http://localhost:80/>')

    assert.deepStrictEqual(ctx.response.header.link, ['<http://localhost/>', '<http://localhost:80/>'])
  })
})
