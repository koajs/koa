'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const Koa = require('../../..')
const context = require('../../utils/context')

const invalidSingletons = [
  ['Content-Length', []],
  ['cOnTeNt-LeNgTh', ['5', '9']],
  ['Content-Type', []],
  ['cOnTeNt-TyPe', ['text/plain', 'application/json']]
]
const singletonValues = [
  ['Content-Length', '5', false],
  ['Content-Length', '5', true],
  ['cOnTeNt-TyPe', 'text/plain', false],
  ['cOnTeNt-TyPe', 'text/plain', true]
]
const rejectedPositions = [
  ['first', [['Content-Length', []], ['X-Middle', 'middle'], ['X-Last', 'last']]],
  ['middle', [['X-First', 'first'], ['Content-Length', []], ['X-Last', 'last']]],
  ['last', [['X-First', 'first'], ['X-Middle', 'middle'], ['Content-Length', []]]]
]
const framingCases = [
  ['length first', [['Content-Length', '5'], ['Transfer-Encoding', 'chunked']], true],
  ['length first', [['Content-Length', '5'], ['Transfer-Encoding', 'chunked']], false],
  ['transfer first', [['Transfer-Encoding', 'chunked'], ['Content-Length', '5']], true],
  ['transfer first', [['Transfer-Encoding', 'chunked'], ['Content-Length', '5']], false],
  ['zero length first', [['cOnTeNt-LeNgTh', 0], ['Transfer-Encoding', 'chunked']], true],
  ['zero length first', [['cOnTeNt-LeNgTh', 0], ['Transfer-Encoding', 'chunked']], false],
  ['zero transfer first', [['transfer-encoding', 'chunked'], ['Content-Length', 0]], true],
  ['zero transfer first', [['transfer-encoding', 'chunked'], ['Content-Length', 0]], false]
]
const repeatedFramingUpdates = [
  ['Content-Length', '5'],
  ['Transfer-Encoding', 'chunked'],
  ['Content-Length', 0],
  ['X-Extra', 'value'],
  ['Content-Length', '9']
]

function nativeContext () {
  const req = new http.IncomingMessage()
  const res = new http.ServerResponse(req)
  const app = new Koa()
  const ctx = app.createContext(req, res)
  return ctx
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

it('ctx.set(object) ignores input getters and header writes after headers are sent', t => {
  const ctx = nativeContext()
  ctx.set('X-Existing', 'kept')
  ctx.res.writeHead(200)
  const headers = ctx.res.getHeaders()
  const write = t.mock.method(ctx.res, 'setHeader')
  let reads = 0
  const fields = {
    get 'X-Example' () {
      reads++
      throw new Error('unexpected read')
    }
  }
  assert.strictEqual(ctx.headerSent, true)
  assert.doesNotThrow(() => { ctx.set(fields) })
  assert.strictEqual(reads, 0)
  assert.strictEqual(write.mock.callCount(), 0)
  assert.deepStrictEqual(ctx.res.getHeaders(), headers)
})

it('ctx.set(object) reads a throwing input getter before headers are sent', t => {
  const ctx = nativeContext()
  const write = t.mock.method(ctx.res, 'setHeader')
  let reads = 0
  const fields = {
    get 'X-Example' () {
      reads++
      throw new Error('unexpected read')
    }
  }
  assert.strictEqual(ctx.headerSent, false)
  assert.throws(() => { ctx.set(fields) }, /unexpected read/)
  assert.strictEqual(reads, 1)
  assert.strictEqual(write.mock.callCount(), 0)
})

it('ctx.set(object) normalizes its captured value without rereading the getter', () => {
  const ctx = nativeContext()
  const firstLength = ['5']
  const laterLength = ['9']
  let reads = 0
  const fields = {
    get 'Content-Length' () {
      reads++
      const firstRead = reads === 1
      if (firstRead) return firstLength
      return laterLength
    }
  }
  ctx.set(fields)
  assert.strictEqual(ctx.response.get('Content-Length'), '5')
  assert.strictEqual(reads, 1)
})

invalidSingletons.forEach(([field, value]) => {
  const name = `ctx.set(object) rejects ${field} before starting native writes`
  it(name, t => {
    const ctx = nativeContext()
    ctx.set('X-Existing', 'kept')
    const headers = ctx.res.getHeaders()
    const write = t.mock.method(ctx.res, 'setHeader')
    const fields = { 'X-Foo': 'bar', [field]: value }
    assert.strictEqual(ctx.headerSent, false)
    assert.throws(() => { ctx.set(fields) }, /must contain exactly one value/)
    assert.strictEqual(write.mock.callCount(), 0)
    assert.deepStrictEqual(ctx.res.getHeaders(), headers)
  })
})

singletonValues.forEach(([field, value, objectForm]) => {
  const form = objectForm ? 'object' : 'field, value'
  const name = `ctx.set(${form}) unwraps the sole ${field} array element`
  it(name, () => {
    const ctx = nativeContext()
    const values = [value]
    if (objectForm) ctx.set({ [field]: values })
    else ctx.set(field, values)
    assert.strictEqual(ctx.response.get(field), value)
  })
})

invalidSingletons.forEach(([field, value]) => {
  const name = `ctx.set(field, value) rejects invalid ${field} arrays before delegation`
  it(name, t => {
    const ctx = nativeContext()
    const write = t.mock.method(ctx.res, 'setHeader')
    assert.throws(() => { ctx.set(field, value) }, /must contain exactly one value/)
    assert.strictEqual(write.mock.callCount(), 0)
  })
})

it('ctx.set preserves multiple Set-Cookie values in both call forms', () => {
  const ctx = nativeContext()
  const values = ['first=1', 'second=2']
  ctx.set('Set-Cookie', values)
  assert.deepStrictEqual(ctx.response.get('Set-Cookie'), ['first=1', 'second=2'])
  ctx.set({ 'Set-Cookie': values })
  assert.deepStrictEqual(ctx.response.get('Set-Cookie'), ['first=1', 'second=2'])
})

rejectedPositions.forEach(([position, entries]) => {
  const name = `ctx.set(object) aborts bulk normalization for a rejected ${position} field`
  it(name, t => {
    const ctx = nativeContext()
    ctx.set('X-Existing', 'kept')
    const headers = ctx.res.getHeaders()
    const write = t.mock.method(ctx.res, 'setHeader')
    const fields = Object.fromEntries(entries)
    assert.throws(() => { ctx.set(fields) }, /must contain exactly one value/)
    assert.strictEqual(write.mock.callCount(), 0)
    assert.deepStrictEqual(ctx.res.getHeaders(), headers)
  })
})

it('ctx.set(object) writes a fully normalized batch', () => {
  const ctx = nativeContext()
  const length = ['5']
  const fields = { 'X-First': 'first', 'Content-Length': length, 'X-Last': 'last' }
  ctx.set(fields)
  assert.strictEqual(ctx.response.get('X-First'), 'first')
  assert.strictEqual(ctx.response.get('Content-Length'), '5')
  assert.strictEqual(ctx.response.get('X-Last'), 'last')
})

framingCases.forEach(([label, entries, objectForm]) => {
  const form = objectForm ? 'object' : 'separate'
  const name = `ctx.set(${form}) preserves framing for ${label}`
  it(name, () => {
    const ctx = nativeContext()
    const fields = Object.fromEntries(entries)
    if (objectForm) ctx.set(fields)
    else entries.forEach(([field, value]) => { ctx.set(field, value) })
    assert.strictEqual(ctx.response.has('Content-Length'), false)
    assert.strictEqual(ctx.response.get('Transfer-Encoding'), 'chunked')
  })
})

it('ctx.set preserves framing through repeated updates', () => {
  const ctx = nativeContext()
  repeatedFramingUpdates.forEach(([field, value]) => {
    ctx.set(field, value)
    const hasLength = ctx.response.has('Content-Length')
    const hasTransferEncoding = ctx.response.has('Transfer-Encoding')
    const conflicting = hasLength && hasTransferEncoding
    assert.strictEqual(conflicting, false)
  })
  assert.strictEqual(ctx.response.get('Transfer-Encoding'), 'chunked')
})

it('ctx.set(object) retains completed updates when a later native write rejects', () => {
  const ctx = nativeContext()
  ctx.body = 'hello'
  const fields = {
    'X-First': 'written',
    'Transfer-Encoding': 'chunked',
    'X-Invalid': 'bad\nvalue',
    'X-Later': 'unreached'
  }
  assert.throws(() => { ctx.set(fields) }, { code: 'ERR_INVALID_CHAR' })
  assert.strictEqual(ctx.headerSent, false)
  assert.strictEqual(ctx.response.get('X-First'), 'written')
  assert.strictEqual(ctx.response.has('Content-Length'), false)
  assert.strictEqual(ctx.response.get('Transfer-Encoding'), 'chunked')
  assert.strictEqual(ctx.response.has('X-Invalid'), false)
  assert.strictEqual(ctx.response.has('X-Later'), false)
})
