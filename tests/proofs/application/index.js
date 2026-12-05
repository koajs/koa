'use strict'

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const request = require('supertest')
const Koa = require('../../..')
const { jsonBody, suppliedLength, serializationError, scenarios, leanCommand, leanArguments, leanOptions } = require('./constants')

function leanLength (header) {
  if (header === undefined) return 'none'
  assert.match(header, /^[0-9]+$/)
  const length = Number(header)
  assert(Number.isSafeInteger(length))
  const expression = `(some ${length})`
  return expression
}

function createBody (observation, throwOnSerialize) {
  const body = {
    toJSON () {
      observation.calls++
      if (throwOnSerialize) throw new Error(serializationError)
      return jsonBody
    }
  }
  return body
}

async function observeHead ({ name, expectedCalls, hasLength, throwOnSerialize }) {
  const observation = { name, expectedCalls, calls: 0 }
  const app = new Koa()
  app.silent = true
  const body = createBody(observation, throwOnSerialize)
  app.use(ctx => {
    ctx.body = body
    if (hasLength) ctx.length = suppliedLength
  })
  const callback = app.callback()
  const response = await request(callback).head('/').timeout(5000)
  observation.status = response.status
  observation.length = leanLength(response.headers['content-length'])
  return observation
}

function observationProof ({ name, expectedCalls, calls, status, length }) {
  const proposition = `ObservedHeadMatches ${expectedCalls} ${suppliedLength} ${calls} ${status} ${length}`
  const source = [
    `theorem ${name} : ${proposition} := by`,
    '  unfold ObservedHeadMatches',
    '  decide'
  ].join('\n')
  return source
}

function proveObservations (observations) {
  const proofs = observations.map(observationProof)
  const source = ['import Application', 'open Koa.Application', ...proofs].join('\n')
  const options = { ...leanOptions, input: source }
  const result = spawnSync(leanCommand, leanArguments, options)
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}

async function main () {
  const results = await Promise.allSettled(scenarios.map(observeHead))
  const failure = results.find(result => result.status === 'rejected')
  if (failure) throw failure.reason
  const observations = results.map(result => result.value)
  const message = JSON.stringify(observations) + '\n'
  process.stdout.write(message)
  proveObservations(observations)
}

main().catch(error => {
  process.stderr.write(`${error.stack}\n`)
  process.exitCode = 1
})
