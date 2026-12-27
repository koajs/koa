import { URLSearchParams } from 'node:url'
import { QUERY_VALUE_TYPES } from './constants.js'
import type { QueryInput, ParsedQuery } from './types.js'

export function stringify (obj: QueryInput): string {
  const searchParams = new URLSearchParams()
  Object.entries(obj).forEach(([key, value]) => appendValues(searchParams, key, value))
  const querystring = searchParams.toString()
  return querystring
}

export function parse (str: string): ParsedQuery {
  const searchParams = new URLSearchParams(str)
  const obj: ParsedQuery = {}
  searchParams.forEach((value, key) => appendParsedValue(obj, key, value))
  return obj
}

function appendValues (params: URLSearchParams, key: string, value: unknown) {
  if (!Array.isArray(value)) {
    params.append(key, stringifyValue(value))
    return
  }

  const values: readonly QueryInput[string][] = value
  const { length } = values
  for (let i = 0; i < length; i++) {
    params.append(key, stringifyValue(values[i]))
  }
}

function appendParsedValue (obj: ParsedQuery, key: string, value: string) {
  const previous = Object.hasOwn(obj, key) ? obj[key] : undefined
  if (previous === undefined) {
    const property = { value, writable: true, enumerable: true, configurable: true }
    Object.defineProperty(obj, key, property)
    return
  }
  if (Array.isArray(previous)) previous[previous.length] = value
  else obj[key] = [previous, value]
}

function stringifyValue (value: unknown): string {
  const supported = QUERY_VALUE_TYPES.has(typeof value)
  const result = supported ? String(value) : ''
  return result
}
