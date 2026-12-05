'use strict'

const path = require('node:path')

const jsonBody = { foo: 'bar' }
const serializedBody = JSON.stringify(jsonBody)
const suppliedLength = Buffer.byteLength(serializedBody)
const serializationError = 'HEAD must not serialize a body with a supplied length'
const scenarios = [
  { name: 'supplied_length', hasLength: true, throwOnSerialize: false, expectedCalls: 0 },
  { name: 'throwing_serializer', hasLength: true, throwOnSerialize: true, expectedCalls: 0 },
  { name: 'missing_length_control', hasLength: false, throwOnSerialize: false, expectedCalls: 1 }
]
const leanCommand = 'lake'
const leanArguments = ['env', 'lean', '--stdin']
const workingDirectory = path.resolve(__dirname, '..')
const stdio = ['pipe', 'inherit', 'inherit']
const leanOptions = { cwd: workingDirectory, stdio }

module.exports = { jsonBody, suppliedLength, serializationError, scenarios, leanCommand, leanArguments, leanOptions }
