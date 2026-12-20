const { URLSearchParams } = require('url')

/**
 * @typedef {string|number|boolean|bigint} QueryScalar Supported primitives, including NaN and infinities.
 * @typedef {null|undefined|symbol|object} UnsupportedQueryValue Unsupported inputs become empty strings without coercion.
 * @typedef {QueryScalar|UnsupportedQueryValue} QueryValue
 * @typedef {QueryValue|QueryValue[]} QueryInput A value or one level of repeated values.
 * @typedef {Object<string, string|string[]>} ParsedQuery Decoded strings, grouped into arrays for repeated names.
 */

/**
 * Encode own enumerable string-keyed properties as a query string.
 * Array elements produce repeated keys; unsupported values become empty strings.
 *
 * @param {Object<string, QueryInput>} obj Query parameters to encode.
 * @returns {string} Encoded query string without a leading '?'.
 */
const stringify = (obj) => {
  const searchParams = new URLSearchParams()
  Object.entries(obj).forEach(([key, value]) => {
    appendValues(searchParams, key, value)
  })
  const querystring = searchParams.toString()
  return querystring
}

/**
 * Decode query parameters into an ordinary object.
 * Repeated names produce arrays in their original value order.
 *
 * @param {string} str Query string to decode.
 * @returns {ParsedQuery} Decoded names and values.
 */
const parse = (str) => {
  // The URL delimiter is already gone. URLSearchParams strips one leading
  // question mark, so protect it when it belongs to the first key.
  const searchParams = new URLSearchParams(str[0] === '?' ? '?' + str : str)
  /** @type {ParsedQuery} */
  const obj = {}
  for (const [key, value] of searchParams) {
    appendParsedValue(obj, key, value)
  }
  return obj
}

/**
 * Append a scalar or each array element under the same parameter name.
 * Mutate params in place, preserving array order; empty arrays add no entries.
 * Unsupported values and empty array slots become empty strings.
 *
 * @param {URLSearchParams} params Query parameters to update.
 * @param {string} key Parameter name.
 * @param {QueryInput} value Value or array of values, including unsupported inputs.
 * @returns {void}
 */
const appendValues = (params, key, value) => {
  const isArray = Array.isArray(value)
  if (!isArray) {
    const validValue = setValidVal(value)
    params.append(key, validValue)
    return
  }

  const { length } = value
  for (let i = 0; i < length; i++) {
    const validValue = setValidVal(value[i])
    params.append(key, validValue)
  }
}

/**
 * Store the first value as a string and collect repeated values in an array.
 * Define new names, including __proto__, as own data properties.
 * Mutate the supplied object and append to existing arrays in place.
 *
 * @param {ParsedQuery} obj Parsed query parameters to update.
 * @param {string} key Decoded parameter name.
 * @param {string} value Decoded parameter value.
 * @returns {void}
 */
const appendParsedValue = (obj, key, value) => {
  const hasKey = Object.hasOwn(obj, key)
  if (!hasKey) {
    Object.defineProperty(obj, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true
    })
    return
  }
  const previous = obj[key]
  const isArray = Array.isArray(previous)
  if (isArray) {
    previous.push(value)
    return
  }
  obj[key] = [previous, value]
}

/**
 * Convert strings, numbers, booleans, and bigints to strings.
 * Replace unsupported values with an empty string.
 *
 * @param {unknown} v Unvalidated scalar or array element to normalize.
 * @returns {string} The supported value as a string or an empty string.
 */
const setValidVal = (v) => {
  switch (typeof v) {
    case 'number':
    case 'string':
    case 'boolean':
    case 'bigint': {
      const normalizedValue = `${v}`
      return normalizedValue
    }
  }

  return ''
}

module.exports = {
  stringify,
  parse
}
