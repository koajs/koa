'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')

const Koa = require('../../lib/application.js')
const probe = require('./index.js')

function createApp (middleware) {
  const app = new Koa()
  for (const fn of middleware) app.use(fn)
  return app
}

test('returns a text body and content-type', async () => {
  const app = createApp([ctx => { ctx.body = 'hello' }])
  const res = await probe(app, { url: '/hello' })

  assert.equal(res.status, 200)
  assert.equal(res.text, 'hello')
  assert.match(res.headers['content-type'], /text\/plain/)
})

test('serialises objects as JSON', async () => {
  const app = createApp([ctx => { ctx.body = { ok: true, n: 2 } }])
  const res = await probe(app, { url: '/json' })

  assert.match(res.headers['content-type'], /application\/json/)
  assert.deepEqual(res.json(), { ok: true, n: 2 })
})

test('respects an explicit status and headers', async () => {
  const app = createApp([ctx => {
    ctx.status = 201
    ctx.set('X-Test', 'yes')
    ctx.body = 'created'
  }])
  const res = await probe(app, { method: 'POST', url: '/items' })

  assert.equal(res.status, 201)
  assert.equal(res.headers['x-test'], 'yes')
})

test('sees method, url and query', async () => {
  const app = createApp([ctx => {
    ctx.body = { method: ctx.method, path: ctx.path, q: ctx.query.q }
  }])
  const res = await probe(app, { method: 'PUT', url: '/users/1?q=abc' })

  assert.deepEqual(res.json(), { method: 'PUT', path: '/users/1', q: 'abc' })
})

test('exposes request headers', async () => {
  const app = createApp([ctx => { ctx.body = ctx.get('x-token') || 'none' }])
  const res = await probe(app, { url: '/', headers: { 'X-Token': 'secret' } })

  assert.equal(res.text, 'secret')
})

test('can read a raw request body from the stream', async () => {
  const app = createApp([async ctx => {
    const chunks = []
    for await (const chunk of ctx.req) chunks.push(chunk)
    ctx.body = Buffer.concat(chunks).toString('utf8')
  }])
  const res = await probe(app, { method: 'POST', url: '/echo', body: 'payload' })

  assert.equal(res.text, 'payload')
})

test('returns 404 when no middleware sets a body', async () => {
  const app = createApp([])
  const res = await probe(app, { url: '/missing' })

  assert.equal(res.status, 404)
})

test('turns thrown errors into a 500 response', async () => {
  const app = createApp([async () => { throw new Error('boom') }])
  const res = await probe(app, { url: '/' })

  assert.equal(res.status, 500)
  assert.match(res.text, /Internal Server Error/)
})
