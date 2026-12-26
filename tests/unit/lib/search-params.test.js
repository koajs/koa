const { describe, it } = require('node:test')
const sp = require('../../../lib/search-params')
const assert = require('node:assert/strict')

describe('search-params', () => {
  describe('stringify', () => {
    it('Should stringify a simple object', () => {
      assert.deepStrictEqual(sp.stringify({ a: 1, b: 'b' }), 'a=1&b=b')
      assert.strictEqual(sp.stringify({ a: true, b: false }), 'a=true&b=false')
    })

    it('Should stringify BigInt values', () => {
      assert.strictEqual(sp.stringify({ id: 9007199254740993n }), 'id=9007199254740993')
      assert.strictEqual(sp.stringify({ a: [1n, 'x', 0n] }), 'a=1&a=x&a=0')
    })

    it('Should preserve non-finite numbers as strings', () => {
      const values = [NaN, Infinity, -Infinity]
      assert.strictEqual(sp.stringify({ a: NaN, b: Infinity, c: -Infinity }), 'a=NaN&b=Infinity&c=-Infinity')
      assert.strictEqual(sp.stringify({ a: values }), 'a=NaN&a=Infinity&a=-Infinity')
    })

    it('Should stringify an object with an array', () => {
      assert.deepStrictEqual(sp.stringify({ a: [1, 2] }), 'a=1&a=2')
      assert.strictEqual(sp.stringify({ a: [true, false, 0, '', true] }), 'a=true&a=false&a=0&a=&a=true')
    })

    it('Should preserve numeric values in arrays without losing BigInt precision', () => {
      const values = [0, -0, 1.5, 0n, -1n, 9007199254740993n]
      assert.strictEqual(sp.stringify({ a: values }), 'a=0&a=0&a=1.5&a=0&a=-1&a=9007199254740993')
    })

    it('Should omit parameters with empty arrays', () => {
      assert.strictEqual(sp.stringify({ a: [] }), '')
      assert.strictEqual(sp.stringify({ a: [], b: 'b', c: [] }), 'b=b')
    })

    it('Should stringify an object with an array with a single value', () => {
      assert.deepStrictEqual(sp.stringify({ a: [1] }), 'a=1')
    })

    it('Stringify an object with an array with a single empty value', () => {
      assert.deepStrictEqual(sp.stringify({ a: [''] }), 'a=')
    })

    it('Should not stringify an object with a nested object', () => {
      assert.deepStrictEqual(sp.stringify({ a: { b: 1 } }), 'a=')
    })

    it('Should serialize unsupported values without invoking object coercion', () => {
      const object = {
        toString () {
          throw new Error('Unexpected query value coercion')
        }
      }
      const symbol = Symbol('value')
      const obj = { a: null, b: undefined, c: symbol, d: object }
      const values = [null, undefined, symbol, object]
      assert.strictEqual(sp.stringify(obj), 'a=&b=&c=&d=')
      assert.strictEqual(sp.stringify({ a: values }), 'a=&a=&a=&a=')
    })

    it('Should preserve empty slots in sparse arrays as empty values', () => {
      const values = new Array(3)
      values[1] = 1
      assert.strictEqual(sp.stringify({ a: values }), 'a=&a=1&a=')
    })

    it('Should evaluate getters before serializing their values', () => {
      const values = [1]
      const obj = {
        a: values,
        get b () {
          values.push(2)
          return 'x'
        }
      }
      assert.strictEqual(sp.stringify(obj), 'a=1&a=2&b=x')
    })

    it('Should stringify only own enumerable string-keyed properties', () => {
      const obj = Object.create({ inherited: 'skip' })
      obj.own = 'keep'
      Object.defineProperty(obj, 'hidden', { value: 'skip' })
      obj[Symbol('hidden')] = 'skip'
      assert.strictEqual(sp.stringify(obj), 'own=keep')
    })
  })

  describe('parse', () => {
    it('Should parse a simple query string', () => {
      assert.deepStrictEqual(sp.parse('a=1&b=2'), { a: '1', b: '2' })
    })

    it('Should ignore a leading question mark delimiter', () => {
      assert.deepStrictEqual(sp.parse('?a=1&b=2'), { a: '1', b: '2' })
    })

    it('Should parse a query string with same key and multiple values', () => {
      assert.deepEqual(sp.parse('a=1&a=2'), { a: ['1', '2'] })
    })

    it('Should preserve interleaved values after decoding their keys', () => {
      const query = sp.parse('tag=&other=one&ta%67=two+words&tag=%E4%B8%89&=first&flag&=last')
      assert.deepStrictEqual(query, {
        tag: ['', 'two words', '三'],
        other: 'one',
        '': ['first', 'last'],
        flag: ''
      })
      assert.deepStrictEqual(Object.keys(query), ['tag', 'other', '', 'flag'])
    })

    it('Should retain every value in a long repeated query', () => {
      const values = Array.from({ length: 1024 }, (_, i) => String(i))
      const query = sp.parse(values.map(value => `tag=${value}`).join('&'))
      assert.deepStrictEqual(query, { tag: values })
    })

    it('Should parse a query string with an array with a single empty value', () => {
      assert.deepStrictEqual(sp.parse('a='), { a: '' })
    })
  })
})

describe('parse prototype keys', () => {
  const prototypeKeys = ['__proto__', '%5F%5Fproto%5F%5F', 'constructor', 'prototype', 'toString', 'hasOwnProperty']

  prototypeKeys.forEach(key => {
    it(`Should preserve repeated ${key} as an own property`, () => {
      const query = sp.parse(`${key}=a&${key}=b&x=1&${key}=c`)
      const name = decodeURIComponent(key)
      assert.strictEqual(Object.getPrototypeOf(query), Object.prototype)
      assert.strictEqual(Object.hasOwn(query, name), true)
      assert.deepStrictEqual(query[name], ['a', 'b', 'c'])
      assert.deepStrictEqual(Object.keys(query), [name, 'x'])
      for (const field in query) {
        assert.strictEqual(Object.hasOwn(query, field), true)
      }
      assert.strictEqual(query.x, '1')
    })
  })

  it('Should preserve a single __proto__ value as a mutable own property', () => {
    const query = sp.parse('__proto__=a')
    const name = '__proto__'
    assert.deepStrictEqual(Object.getOwnPropertyDescriptor(query, name), {
      value: 'a',
      writable: true,
      enumerable: true,
      configurable: true
    })
    query[name] = 'b'
    assert.strictEqual(query[name], 'b')
    assert.strictEqual(Object.getPrototypeOf(query), Object.prototype)
    assert.strictEqual(delete query[name], true)
    assert.strictEqual(Object.hasOwn(query, name), false)
  })
})
