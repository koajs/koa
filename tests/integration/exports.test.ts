/// <reference types="node" />

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import { registerHooks } from 'node:module'
import { join, matchesGlob, resolve, sep } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const application = `
import assert from 'node:assert/strict'
import http from 'node:http'
import http2 from 'node:http2'
import https from 'node:https'
import Koa, { HttpError } from 'koa'
import Application from 'koa/lib/application'
import context from 'koa/lib/context'
import request from 'koa/lib/request'
import response from 'koa/lib/response'

assert.strictEqual(Koa, Application)
assert.strictEqual(Koa.HttpError, HttpError)

const middleware: Koa.Middleware = (ctx: Koa.Context) => {
  // @ts-expect-error HTTP status codes must be numbers
  ctx.status = 'nope'
  // @ts-expect-error Only the request has an IP setter
  ctx.ip = '127.0.0.1'
  // @ts-expect-error Context headers are getter-only
  ctx.headers = {}
  // @ts-expect-error The header alias is also getter-only
  ctx.header = {}
  ctx.request.ip = '127.0.0.1'
  ctx.request.headers = {}
  ctx.request.header = {}
  // @ts-expect-error HTTP/2 does not implement writeProcessing
  ctx.res.writeProcessing()
  if (ctx.res instanceof http.ServerResponse) ctx.res.writeProcessing()
  if (ctx.req instanceof http2.Http2ServerRequest) ctx.req.stream.id satisfies number | undefined

  ctx.get('Content-Type').toLowerCase()
  ctx.request.get('SET-cookie') satisfies string[] | ''
  // @ts-expect-error Incoming cookies are separate header values
  ctx.get('Set-Cookie').split(';')
  ctx.get('X-Request-Id') satisfies string | string[]
  ctx.response.get('Content-Length') satisfies string | number | undefined
  ctx.response.get('CONTENT-TYPE') satisfies string | undefined
  ctx.response.get('Set-Cookie') satisfies string | string[] | undefined
  ctx.set('Content-Length', [42])
  ctx.set({ ETag: ['"v1"'], 'X-Offsets': [0, '10'] })
  // @ts-expect-error ETag must be a string
  ctx.set('ETag', 42)
  // @ts-expect-error Location accepts only one value
  ctx.set({ location: ['/one', '/two'] })
  // @ts-expect-error Appending must preserve the header's value type
  ctx.append('Content-Type', 42)
  // @ts-expect-error Appending another value can make Cache-Control an array
  ctx.response.get('Cache-Control')?.split(',')
  // @ts-expect-error The header map can also contain multiple values
  ctx.response.headers.vary?.split(',')
  const retryAfter = ctx.response.get('Retry-After')
  if (typeof retryAfter === 'number') retryAfter.toFixed()
  if (Array.isArray(retryAfter)) {
    // @ts-expect-error Appending a string preserves the previous number
    retryAfter[0].trim()
  }
  const offsets = ctx.response.get('X-Offsets')
  if (Array.isArray(offsets)) {
    // @ts-expect-error Custom headers can also contain numbers
    offsets[0].trim()
  }

  // @ts-expect-error A query parameter can be missing
  ctx.query.page.length
  ctx.query = { page: 2 }

  // @ts-expect-error A failed URL parse leaves href undefined
  ctx.URL.href.toLowerCase()
  // @ts-expect-error The empty fallback has no prototype
  ctx.request.URL.toString()
  if (ctx.URL instanceof URL) ctx.URL.searchParams.get('page')
  ctx.request.URL.href?.toLowerCase()

  ctx.accept = null
  ctx.accepts().map(type => type.toLowerCase())
  ctx.request.acceptsEncodings() satisfies string[]
  ctx.acceptsCharsets() satisfies string[]
  ctx.acceptsLanguages() satisfies string[]
  ctx.accepts('html', 'json') satisfies 'html' | 'json' | false
  ctx.accepts('html', ctx.request.type) satisfies string | false
  ctx.request.acceptsLanguages(['fr', 'en']) satisfies 'fr' | 'en' | false
  ctx.acceptsEncodings([]) satisfies string[]
  ctx.acceptsCharsets('') satisfies string[]

  ctx.lastModified = '2013-09-13'
  ctx.lastModified?.toISOString()
  // @ts-expect-error Only the getter can return null
  ctx.path = null
  // @ts-expect-error The message setter requires a string
  ctx.message = undefined
  // @ts-expect-error The length setter requires a number
  ctx.length = undefined
  // @ts-expect-error The ETag setter requires a string
  ctx.etag = undefined

  ctx.onerror(new Error('failed'))
  ctx.onerror(null)
  ctx.onerror(undefined)
  // @ts-expect-error A message alone is not an Error
  ctx.onerror('failed')
}
new Koa().use(middleware)

interface State { userId: number }
type Context = { greeting(id: number): string }
const app = new Koa<State, Context>()
app.context.greeting = id => 'Hello ' + id
assert.strictEqual(app.context.get, context.get)
assert.strictEqual(app.context.set, context.set)
assert.strictEqual(app.request.get, request.get)
assert.strictEqual(app.response.set, response.set)
// @ts-expect-error Only live requests have state
app.context.state
// @ts-expect-error A request prototype has no live context
app.request.ctx
// @ts-expect-error A response prototype has no live response
app.response.res

function checkServerTypes (onListening: () => void, req: http.IncomingMessage, res: http2.Http2ServerResponse) {
  const handler = app.callback()
  http.createServer(handler)
  https.createServer(handler)
  http2.createServer(handler)
  http2.createSecureServer({ allowHTTP1: true }, handler)
  // @ts-expect-error An HTTP/1 request cannot use an HTTP/2 response
  handler(req, res)

  app.listen(onListening)
  app.listen(0, undefined, onListening)
  app.listen(0, '127.0.0.1', undefined, onListening)
  app.listen('koa.sock', undefined, onListening)
  // @ts-expect-error The backlog must be a number
  app.listen(0, '127.0.0.1', '100', onListening)
}

app.on('error', (err, ctx) => {
  const status: number | undefined = err.status
  const userId: number | undefined = ctx?.state.userId
  // @ts-expect-error Error messages are strings
  const message: number = err.message
})

const identify: Koa.Middleware<State, Context> = async (ctx, next) => {
  ctx.state.userId = 42
  await next()
}

const shared: Koa.Middleware = (ctx, next) => {
  ctx.set('X-Method', ctx.method)
  return next()
}

// @ts-expect-error This app lacks the context extension required by identify
new Koa<State>().use(identify)

app.use(shared).use(identify).use(ctx => {
  const page: string | string[] | undefined = ctx.request.query.page
  assert.strictEqual(page, undefined)
  assert.strictEqual(ctx.query.empty, '')
  assert.deepStrictEqual(ctx.query.tag, ['a', 'b'])

  ctx.set('Cache-Control', 'private')
  ctx.append('Cache-Control', 'no-cache')
  const policies: string | string[] | undefined = ctx.response.get('CACHE-control')
  assert.deepStrictEqual(policies, ['private', 'no-cache'])

  const message: string = ctx.greeting(ctx.state.userId)
  ctx.body = message
})
assert.strictEqual(app.middleware[0], shared)

export function listen () {
  return app.listen(0, '127.0.0.1')
}
`

const skip = process.env.npm_lifecycle_event === 'test' && 'Run with npm run test:integration'

void test('the installed package exports Koa and its types', { skip }, async t => {
  const project = installPackage(t)
  compileApplication(project)
  const hooks = registerHooks({
    load (url, context, nextLoad) {
      if (url.startsWith('file:')) assertProjectFile(project, fileURLToPath(url))
      return nextLoad(url, context)
    }
  })
  t.after(() => hooks.deregister())
  await t.test('CommonJS', () => checkApplication(join(project, 'application.cjs')))
  await t.test('ES modules', () => checkApplication(join(project, 'application.mjs')))
})

function assertProjectFile (project: string, file: string) {
  assert(file.startsWith(project + sep), `Loaded a file outside the installed project: ${file}`)
}

function installPackage (t: TestContext) {
  const output = resolve('coverage')
  mkdirSync(output, { recursive: true })
  const project = mkdtempSync(join(output, 'integration-'))
  t.after(() => rmSync(project, { recursive: true, force: true }))

  execFileSync('npm', ['pack', '--silent', '--pack-destination', project])
  const [tarball] = readdirSync(project)
  const manifest = join(project, 'package.json')
  writeFileSync(manifest, '{}')
  const install = ['install', '--ignore-scripts', '--no-audit', '--no-fund', `./${tarball}`]
  execFileSync('npm', install, { cwd: project })
  return project
}

function compileApplication (project: string) {
  const files = ['application.cts', 'application.mts']
  files.forEach(file => writeFileSync(join(project, file), application))
  const options = ['--ignoreConfig', '--strict', '--module', 'nodenext', '--types', 'node', '--listFiles']
  const inputs = execFileSync('tsc', options.concat(files), { cwd: project, encoding: 'utf8' })
  inputs.trim().split(/\r?\n/).forEach(file => {
    if (matchesGlob(file, '**/node_modules/@typescript/typescript-*/lib/lib.*.d.ts')) return
    assertProjectFile(project, file)
  })
}

async function checkApplication (file: string) {
  const { listen }: { listen: () => Server } = await import(pathToFileURL(file).href)
  const server = listen()
  try {
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address !== 'string')
    const response = await fetch(`http://127.0.0.1:${address.port}/?empty=&tag=a&tag=b`)
    assert.strictEqual(response.status, 200)
    assert.strictEqual(response.headers.get('X-Method'), 'GET')
    assert.strictEqual(await response.text(), 'Hello 42')
  } finally {
    server.close()
  }
}
