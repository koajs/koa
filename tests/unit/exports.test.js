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
  it('shares the Koa and HttpError classes with CommonJS', async () => {
    const exported = await import('koa')
    assert.strictEqual(exported.default, Koa)
    assert.strictEqual(exported.HttpError, Koa.HttpError)
  })

  it('should match exports own property names', async () => {
    const exported = new Set(Object.getOwnPropertyNames(await import('koa')))
    const required = new Set(Object.getOwnPropertyNames(Koa))

    for (const k of ['prototype', 'length', 'name']) {
      required.delete(k)
    }

    assert.strictEqual(exported.size, required.size)
    assert.strictEqual([...exported].every(property => required.has(property)), true)
  })

  it('CommonJS exports default property', () => {
    assert.strictEqual(Object.prototype.hasOwnProperty.call(Koa, 'default'), true)
  })

  it('CommonJS exports default property referencing self', () => {
    assert.strictEqual(Koa.default, Koa)
  })
})
