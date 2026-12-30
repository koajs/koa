const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const Koa = require('koa')

describe('Public imports', () => {
  const app = new Koa()
  const context = Object.getPrototypeOf(app.context)
  const request = Object.getPrototypeOf(app.request)
  const response = Object.getPrototypeOf(app.response)
  const modules = { application: Koa, context, request, response }

  Object.entries(modules).forEach(([name, expected]) => {
    it(`loads koa/lib/${name} with and without .js`, async () => {
      assert.strictEqual(require(`koa/lib/${name}`), expected)
      assert.strictEqual(require(`koa/lib/${name}.js`), expected)
      assert.strictEqual((await import(`koa/lib/${name}`)).default, expected)
      assert.strictEqual((await import(`koa/lib/${name}.js`)).default, expected)
    })
  })

  it('loads package.json through both aliases', () => {
    const pkg = require('../../package.json')
    assert.strictEqual(require('koa/package'), pkg)
    assert.strictEqual(require('koa/package.json'), pkg)
  })
})

describe('Private modules', () => {
  const modules = ['constants', 'is-stream', 'only', 'search-params', 'types', 'utils']

  modules.forEach(name => {
    it(`keeps koa/lib/${name} private`, () => {
      const error = { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' }
      assert.throws(() => require(`koa/lib/${name}`), error)
      assert.throws(() => require(`koa/lib/${name}.js`), error)
    })
  })
})

describe('ES modules and CommonJS', () => {
  for (const path of ['koa', 'koa/lib/application', 'koa/lib/application.js']) {
    it(`shares the application and HTTP error exports through ${path}`, async () => {
      const { default: Application, HttpError, createHttpError, isHttpError } = await import(path)
      assert.strictEqual(Application, Koa)
      assert.strictEqual(HttpError, Koa.HttpError)
      assert.strictEqual(createHttpError, Koa.createHttpError)
      assert.strictEqual(isHttpError, Koa.isHttpError)
    })
  }

  it('CommonJS exports default property referencing self', () => {
    assert.strictEqual(Koa.default, Koa)
  })
})
