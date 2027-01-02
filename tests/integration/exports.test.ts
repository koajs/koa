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
import { createFileSystemLayer } from 'typescript/fs'
import { API, ModuleKind } from 'typescript/sync'

const application = `
import assert from 'node:assert/strict'
import http from 'node:http'
import http2 from 'node:http2'
import https from 'node:https'
import Koa, { HttpError, type DefaultContext, type DefaultState, type ParameterizedContext } from 'koa'
import Application, { createHttpError } from 'koa/lib/application'
import { isHttpError } from 'koa/lib/application.js'
import context from 'koa/lib/context'
import contextJs from 'koa/lib/context.js'
import request from 'koa/lib/request'
import requestJs from 'koa/lib/request.js'
import response from 'koa/lib/response'
import responseJs from 'koa/lib/response.js'

declare module 'koa' {
  interface DefaultState {
    reviewUser?: string
  }

  interface DefaultContext {
    compress?: boolean
  }

  interface Request {
    body?: unknown
  }

  interface Response {
    compressed?: boolean
  }
}

interface CompressMiddleware extends Koa.Middleware {
  preferredEncodings: string[]
}

function checkMiddlewareAugmentation (compress: CompressMiddleware) {
  new Koa().use(compress).use(ctx => {
    ctx.compress = false
    ctx.state.reviewUser satisfies string | undefined
    ctx.state.reviewUser?.toUpperCase()
    ctx.body = ctx.request.body
    ctx.response.compressed satisfies boolean | undefined
  })
}

assert.strictEqual(Koa, Application)
assert.strictEqual(Koa.HttpError, HttpError)

const missing = createHttpError(404)
missing.status satisfies 404
assert(missing instanceof HttpError)
assert(isHttpError(missing))
assert.strictEqual(new Koa.createHttpError.NotFound().statusCode, 404)
assert.strictEqual(Koa.createHttpError.NetworkAuthenticationRequired().status, 511)
const wrapped = Koa.createHttpError(404, Koa.createHttpError(403))
assert.strictEqual(wrapped.status, 403)

const errorHeaders = { 'Retry-After': 60, 'Set-Cookie': ['a=1', 'b=2'] }
const limited = createHttpError(429, { headers: errorHeaders })
assert(limited.headers?.['Retry-After'] === 60)
assert.deepStrictEqual(limited.headers['Set-Cookie'], ['a=1', 'b=2'])

function checkErrorTypes (err: Error, ctx: Koa.Context, user?: string) {
  if (isHttpError(err)) {
    err.expose satisfies boolean
    err.headers = errorHeaders
  }
  ctx.assert(user, 401, 'Please log in')
  user.toUpperCase()
  ctx.assert.equal(user, 'koa', 403)
  ctx.throw(404, 'Missing', { expose: true })
}

const middleware: Koa.Middleware = (ctx: Koa.Context) => {
  ctx.request.ip = '127.0.0.1'
  ctx.request.header = {}
  if (ctx.res instanceof http.ServerResponse) ctx.res.writeProcessing()
  if (ctx.req instanceof http2.Http2ServerRequest) ctx.req.stream.id satisfies number | undefined

  ctx.get('Content-Type').toLowerCase()
  ctx.request.get('SET-cookie') satisfies string[] | ''
  ctx.request.headers = { 'x-user-id': ['42'] }
  ctx.response.get('Content-Length') satisfies string | number | undefined
  ctx.response.get('CONTENT-TYPE') satisfies string | undefined
  ctx.response.get('Set-Cookie') satisfies string | string[] | undefined
  ctx.set('Content-Length', [42])
  ctx.set({ ETag: ['"v1"'], 'X-Offsets': [0, '10'] })
  const retryAfter = ctx.response.get('Retry-After')
  if (typeof retryAfter === 'number') retryAfter.toFixed()

  ctx.query = { page: 2 }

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

  ctx.onerror(new Error('failed'))
  ctx.onerror('failed')
  ctx.onerror(null)
  ctx.onerror(undefined)
  ctx.onerror = error => {
    if (error instanceof Error) ctx.body = error.message
  }
}
new Koa().use(middleware)

interface State { userId?: number }
type Context = { greeting(id: number): string }

function checkParameterizedContext (ctx: ParameterizedContext<State, Context, string>) {
  ctx.state.userId satisfies number | undefined
  ctx.greeting(42) satisfies string
  ctx.body satisfies string
  ctx.request.body satisfies unknown
  ctx.response.body satisfies string
  ctx.response.compressed satisfies boolean | undefined
}

const recordMethod: Koa.Middleware<DefaultState, DefaultContext> = (
  ctx: ParameterizedContext<DefaultState, DefaultContext>, next: Koa.Next
) => {
  ctx.assert(ctx.method === 'GET', 405)
  ctx.state.method = ctx.method
  return next()
}

const shared: Koa.Middleware = new Koa().use(recordMethod).middleware[0]
const defaultCompose = new Koa<State, Context>().compose
function compose (stack: Koa.Middleware<State, Context>[]) {
  return defaultCompose([shared, ...stack])
}

function checkForwardingCompose (ctx: Koa.Context) {
  const forward = ([first]: Koa.Middleware[]) => (current: Koa.Context, next: Koa.Next = async () => {}) =>
    Promise.resolve(first?.(current, next))
  new Koa({ compose: forward })
  ctx.app.compose = forward
}

function checkPublicKeys (key: keyof Koa) {
  key satisfies Exclude<keyof Koa, 'createContext' | 'handleRequest' | 'onerror'>
}

const app = new Koa<State, Context>({ compose })
app.context.greeting = id => 'Hello ' + id
assert.strictEqual(app.context.get, context.get)
assert.strictEqual(app.context.set, context.set)
assert.strictEqual(app.request.get, request.get)
assert.strictEqual(app.response.set, response.set)
assert.strictEqual(contextJs, context)
assert.strictEqual(requestJs, request)
assert.strictEqual(responseJs, response)

function checkServerTypes (onListening: () => void) {
  const handler = app.callback()
  http.createServer(handler)
  https.createServer(handler)
  http2.createServer(handler)
  http2.createSecureServer({ allowHTTP1: true }, handler)

  app.listen(onListening)
  app.listen(0, undefined, onListening)
  app.listen(0, '127.0.0.1', undefined, onListening)
  app.listen('koa.sock', undefined, onListening)
}

app.on('error', (err, ctx) => {
  err.message satisfies string
  err.status satisfies number | undefined
  ctx?.state.userId satisfies number | undefined
})

const identify: Koa.Middleware<State, Context> = async (ctx, next) => {
  const header = ctx.get('X-User-Id')
  const id = typeof header === 'string' ? header.trim() : ''
  ctx.assert.ok(id, 401, { headers: { 'WWW-Authenticate': 'Bearer' } })
  ctx.state.userId = Number(id)
  await next()
}

const sendMethod: Koa.Middleware = (ctx, next) => {
  assert.strictEqual(ctx.state.method, 'GET')
  ctx.set('X-Method', ctx.state.method)
  return next()
}

function checkMiddlewareTypes (plain: Koa<State>, extended: Koa<State, Context>) {
  plain.use(shared)
  extended.middleware.push(shared)
  const source = extended.currentContext
  const target = plain.currentContext
  if (source && target) source.app.middleware.push(...target.app.middleware)
}

class Session {
  #id = 42
  get id () { return this.#id }
}

new Koa<Session>().use(ctx => {
  ctx.state = new Session()
  ctx.state satisfies Session
}).use(shared)
new Koa<() => string>().use(ctx => {
  ctx.state = () => 'ready'
  ctx.state() satisfies string
}).use(shared)

app.use(sendMethod).use(identify).use((ctx: Koa.Context<State, Context>) => {
  ctx.app satisfies Koa<State, Context>
  const { userId } = ctx.state
  ctx.assert(userId, 400, 'Invalid user ID')
  ctx.assert.equal(userId, '42', 403)
  ctx.assert.notEqual(userId, 'guest', 403)
  const page: string | string[] | undefined = ctx.request.query.page
  assert.strictEqual(page, undefined)
  assert.strictEqual(ctx.query.empty, '')
  assert.deepStrictEqual(ctx.query.tag, ['a', 'b'])

  ctx.set('Cache-Control', 'private')
  ctx.append('Cache-Control', 'no-cache')
  const policies: string | string[] | undefined = ctx.response.get('CACHE-control')
  assert.deepStrictEqual(policies, ['private', 'no-cache'])

  const message: string = ctx.greeting(userId)
  ctx.body = message
  ctx.type = null
})

export function listen () {
  return app.listen(0, '127.0.0.1')
}
`

const invalidSetup = `${application}
declare const ctx: Koa.Context
declare const err: Error
declare const req: http.IncomingMessage
declare const res: http2.Http2ServerResponse
declare const plain: Koa<State>
const source = app.currentContext!
const target = plain.currentContext!
const retryAfter = ctx.response.get('Retry-After')
const offsets = ctx.response.get('X-Offsets')`

const invalidUsage = `
new HttpError()
missing.unlisted
createHttpError(404, createHttpError(403)).status satisfies 404
if (isHttpError(err)) err.unlisted
app.on('error', error => { error.message satisfies number })

ctx.status = 'nope'
ctx.ip = '127.0.0.1'
ctx.headers = {}
ctx.header = {}
ctx.path = null
ctx.message = undefined
ctx.length = undefined
ctx.etag = undefined
ctx.onerror = error => { if (error != null) ctx.body = error.message }
ctx.onerror = (error: Error) => { ctx.body = error.message }
ctx.query.page.length
ctx.URL.href.toLowerCase()
ctx.request.URL.toString()
ctx.state.reviewUser = 42

ctx.get('Set-Cookie').split(';')
ctx.get('X-User-Id').trim()
ctx.set('ETag', 42)
ctx.set({ location: ['/one', '/two'] })
ctx.append('Content-Type', 42)
ctx.response.get('Cache-Control')?.split(',')
ctx.response.headers.vary?.split(',')
if (Array.isArray(retryAfter)) retryAfter[0].trim()
if (Array.isArray(offsets)) offsets[0].trim()

ctx.res.writeProcessing()
app.callback()(req, res)
app.listen(0, '127.0.0.1', '100', () => {})
app.context.state
app.request.ctx
app.response.res

plain.use(identify)
plain.middleware.push(...app.middleware)
plain.middleware = app.middleware
target.app.middleware.push(...source.app.middleware)
target.app.middleware = source.app.middleware
ctx.app.compose(ctx.app.middleware)(ctx) satisfies Promise<void>
`.split('\n').filter(Boolean)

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

  const candidate = process.env.KOA_TEST_TARBALL
  const tarball = candidate ? resolve(candidate) : packPackage(project)
  const manifest = join(project, 'package.json')
  writeFileSync(manifest, '{}')
  const install = ['install', '--ignore-scripts', '--no-audit', '--no-fund', tarball]
  execFileSync('npm', install, { cwd: project })
  return project
}

function packPackage (project: string) {
  execFileSync('npm', ['pack', '--silent', '--pack-destination', project])
  const [tarball] = readdirSync(project)
  return join(project, tarball)
}

function compileApplication (project: string) {
  const files = ['application.cts', 'application.mts'].map(file => join(project, file))
  files.forEach(file => writeFileSync(file, application))
  const options = ['--ignoreConfig', '--strict', '--module', 'nodenext', '--types', 'node']
  const inputs = execFileSync('tsc', [...options, '--listFiles', ...files], { cwd: project, encoding: 'utf8' })
  inputs.trim().split(/\r?\n/).forEach(file => {
    if (matchesGlob(file, '**/node_modules/@typescript/typescript-*/lib/lib.*.d.ts')) return
    assertProjectFile(project, file)
  })
  checkInvalidUsage(project, files)
}

function checkInvalidUsage (project: string, rootFiles: string[]) {
  const source = [invalidSetup, ...invalidUsage].join('\n')
  const fileSystem = createFileSystemLayer(rootFiles.map(file => [file, source]))
  const compilerOptions = { module: ModuleKind.NodeNext, strict: true, types: ['node'] }
  const api = new API({ cwd: project })
  try {
    const snapshot = api.createSnapshot({ fileSystem, createPrograms: [{ rootFiles, compilerOptions }] })
    const [program] = snapshot.operation.createdPrograms
    for (const file of rootFiles) {
      assert.deepStrictEqual(program.getSyntacticDiagnostics(file), [])
      const errors = program.getSemanticDiagnostics(file)
      const rejected = errors.map(error => error.sourceLines?.[0].text.trim())
      assert.deepStrictEqual(rejected, invalidUsage, file)
    }
  } finally {
    api.close()
  }
}

async function checkApplication (file: string) {
  const module = import(pathToFileURL(file).href) as Promise<{ listen: () => Server }>
  const { listen } = await module
  const server = listen()
  try {
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address !== 'string')
    const url = `http://127.0.0.1:${address.port}/?empty=&tag=a&tag=b`
    const unauthorized = await fetch(url)
    assert.strictEqual(unauthorized.status, 401)
    assert.strictEqual(unauthorized.headers.get('WWW-Authenticate'), 'Bearer')
    assert.strictEqual(await unauthorized.text(), 'Unauthorized')

    const response = await fetch(url, { headers: { 'X-User-Id': '42' } })
    assert.strictEqual(response.status, 200)
    assert.strictEqual(response.headers.get('X-Method'), 'GET')
    assert.strictEqual(response.headers.get('Content-Type'), null)
    assert.strictEqual(await response.text(), 'Hello 42')
  } finally {
    server.close()
  }
}
