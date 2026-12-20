import { URLSearchParams } from 'node:url'
import { QUERY_VALUE_TYPES } from './constants.js'
import type { QueryInput, ParsedQuery } from './types.js'

/**
 * Encode own enumerable string-keyed properties as a query string.
 * Array elements produce repeated keys; unsupported values become empty strings.
 */
export function stringify (obj: QueryInput): string {
  const searchParams = new URLSearchParams()
  Object.entries(obj).forEach(([key, value]) => appendValues(searchParams, key, value))
  const querystring = searchParams.toString()
  return querystring
}

/**
 * Decode query parameters into an ordinary object.
 * Repeated names produce arrays in their original value order.
 */
export function parse (str: string): ParsedQuery {
  const searchParams = new URLSearchParams(str)
  const obj: ParsedQuery = {}
  searchParams.forEach((value, key) => appendParsedValue(obj, key, value))
  return obj
}

/**
 * Append a scalar or each array element under the same parameter name.
 * Mutate params in place, preserving array order; empty arrays add no entries.
 * Unsupported values and empty array slots become empty strings.
 */
function appendValues (params: URLSearchParams, key: string, value: unknown) {
  if (!Array.isArray(value)) {
    params.append(key, stringifyValue(value))
    return
  }

  const { length } = value
  for (let i = 0; i < length; i++) {
    params.append(key, stringifyValue(value[i]))
  }
}

/**
 * Store the first value as a string and collect repeated values in an array.
 * Define new names, including __proto__, as own data properties.
 * Mutate the supplied object and append to existing arrays in place.
 */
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

/**
 * Convert strings, numbers, booleans, and bigints to strings.
 * Replace unsupported values with an empty string.
 */
function stringifyValue (value: unknown): string {
  const supported = QUERY_VALUE_TYPES.has(typeof value)
  const result = supported ? String(value) : ''
  return result
}
