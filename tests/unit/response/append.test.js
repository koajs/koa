'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const Koa = require('../../..')
const context = require('../../utils/context')

const appendCases = [
  ['absent scalar', undefined, 'next=1', 'next=1'],
  ['absent array', undefined, ['next=1', 'last=2'], ['next=1', 'last=2']],
  ['empty scalar', '', 'next=1', 'next=1'],
  ['empty scalar and array', '', ['next=1', 'last=2'], ['next=1', 'last=2']],
  ['scalar', 'old=1', 'next=2', ['old=1', 'next=2']],
  ['scalar and array', 'old=1', ['next=2', 'last=3'], ['old=1', 'next=2', 'last=3']],
  ['array and scalar', ['first=1', 'second=2'], 'third=3', ['first=1', 'second=2', 'third=3']],
  ['arrays', ['first=1', 'second=2'], ['third=3', 'fourth=4'], ['first=1', 'second=2', 'third=3', 'fourth=4']],
  ['empty array', [], 'next=1', ['next=1']]
]

function nativeContext () {
  const req = new http.IncomingMessage()
  const res = new http.ServerResponse(req)
  const app = new Koa()
  const ctx = app.createContext(req, res)
  return ctx
}

describe('ctx.append(name, val)', () => {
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

appendCases.forEach(([label, previous, value, expected]) => {
  it(`ctx.append followed by ctx.set accumulates then replaces ${label}`, () => {
    const ctx = nativeContext()
    const hasPrevious = previous !== undefined
    if (hasPrevious) ctx.set('Set-Cookie', previous)
    ctx.append('set-cookie', value)
    assert.deepStrictEqual(ctx.response.get('SET-COOKIE'), expected)
    ctx.set('SET-cookie', 'replacement=9')
    assert.strictEqual(ctx.response.get('Set-Cookie'), 'replacement=9')
  })
})
