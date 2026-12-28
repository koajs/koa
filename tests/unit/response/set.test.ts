'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const context = require('../../utils/context.ts')

for (const [name, value] of [
  ['Location', '/items/a,b'],
  ['ETag', '"a,b"'],
  ['Last-Modified', 'Wed, 21 Oct 2015 07:28:00 GMT']
]) {
  it(`accepts exactly one ${name} value and preserves embedded commas`, () => {
    const ctx = context()
    assert.throws(() => ctx.set(name.toLowerCase(), []), /must contain exactly one value/)
    assert.throws(() => ctx.set({ 'X-Test': 'before', [name]: [value, value] }), /must contain exactly one value/)
    assert.throws(() => ctx.set({ 'X-Test': 'before', [name]: Array(1) }), /must contain exactly one value/)
    assert.strictEqual(ctx.response.has('X-Test'), false)

    ctx.set(name, [value])
    assert.throws(() => ctx.append(name, value), /must contain exactly one value/)
    assert.strictEqual(ctx.response.get(name), value)
  })
}

describe('ctx.set(name, val)', () => {
  it('should set a field value', () => {
    const ctx = context()
    ctx.set('x-foo', 'bar')
    assert.strictEqual(ctx.response.get('x-foo'), 'bar')
  })

  it('should coerce number to string', () => {
    const ctx = context()
    ctx.set('x-foo', 5)
    assert.strictEqual(ctx.response.header['x-foo'], 5)
  })

  it('should coerce undefined to string', () => {
    const ctx = context()
    ctx.set('x-foo', undefined)
    assert.strictEqual(ctx.response.header['x-foo'], undefined)
  })

  it('should set a field value of array', () => {
    const ctx = context()
    ctx.set('x-foo', ['foo', 'bar', 123])
    assert.deepStrictEqual(ctx.response.header['x-foo'], ['foo', 'bar', 123])
  })

  it('should reject nested singleton arrays without changing the existing header', () => {
    const ctx = context()
    ctx.set('Location', ['/original'])
    for (const nested of [[[]], [['/a']], [['/a', '/b']]]) {
      assert.throws(() => ctx.set('Location', nested), /Location must contain exactly one value/)
    }
    assert.strictEqual(ctx.response.get('Location'), '/original')
  })
})

describe('ctx.set(object)', () => {
  const framingHeaders = [
    { 'Content-Length': '5', 'Transfer-Encoding': 'chunked' },
    { 'Transfer-Encoding': 'chunked', 'Content-Length': '5' }
  ]
  framingHeaders.forEach((headers, index) => {
    it(`removes a conflicting length in header order ${index}`, () => {
      const ctx = context()
      ctx.set(headers)
      assert.strictEqual(ctx.response.has('Content-Length'), false)
      assert.strictEqual(ctx.response.get('Transfer-Encoding'), 'chunked')
    })
    it(`removes a conflicting length with separate writes in order ${index}`, () => {
      const ctx = context()
      Object.entries(headers).forEach(([name, value]) => ctx.set(name, value))
      assert.strictEqual(ctx.response.has('Content-Length'), false)
    })
  })

  it('should set multiple fields', () => {
    const ctx = context()

    ctx.set({
      foo: '1',
      bar: '2'
    })

    assert.strictEqual(ctx.response.header.foo, '1')
    assert.strictEqual(ctx.response.header.bar, '2')
  })

  it('should not assign multiple values to singleton headers', () => {
    const ctx = context()

    assert.throws(() => {
      ctx.set('content-length', ['1', '2'])
    }, /content-length must contain exactly one value/)

    assert.throws(() => {
      ctx.set({ 'Content-Length': ['1', '2'] })
    }, /Content-Length must contain exactly one value/)

    assert.throws(() => {
      ctx.set({ 'cOnTeNt-TyPe': ['text/plain', 'application/json'] })
    }, /cOnTeNt-TyPe must contain exactly one value/)
  })

  it('should normalize singleton header arrays', () => {
    const ctx = context()

    ctx.set('Content-Length', ['1'])
    assert.strictEqual(ctx.response.get('Content-Length'), '1')

    ctx.set({ 'Content-Type': ['application/json'] })
    ctx.body = { ok: true }
    assert.strictEqual(ctx.response.get('Content-Type'), 'application/json')

    ctx.set('Content-Type', ['application/json'])
    ctx.body = { ok: true }
    assert.strictEqual(ctx.response.get('Content-Type'), 'application/json')
  })

  it('should reject empty arrays for singleton headers', () => {
    const ctx = context()

    assert.throws(() => ctx.set('Content-Type', []), /must contain exactly one value/)
    assert.throws(() => ctx.set('Content-Length', []), /must contain exactly one value/)
    assert.throws(() => ctx.set({ 'Content-Type': [] }), /must contain exactly one value/)
    assert.throws(() => ctx.set({ 'Content-Length': [] }), /must contain exactly one value/)
  })

  it('should validate every field before assigning any values', () => {
    const ctx = context()

    assert.throws(() => {
      ctx.set({
        'X-Foo': 'bar',
        'Content-Length': ['1', '2']
      })
    }, /Content-Length must contain exactly one value/)

    assert.strictEqual(ctx.response.header['x-foo'], undefined)
  })

  it('should read each field value once', () => {
    const ctx = context()
    let reads = 0
    const fields = {
      get 'Content-Length' () {
        reads++
        return reads === 1 ? '1' : ['1', '2']
      }
    }

    ctx.set(fields)

    assert.strictEqual(reads, 1)
    assert.strictEqual(ctx.response.header['content-length'], '1')
  })
})
