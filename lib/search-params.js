const URLSearchParams = require('url').URLSearchParams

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
  stringify: (obj) => {
    const searchParams = new URLSearchParams()
    const addKey = (k, v, params) => {
      const val = setValidVal(v)
      params.append(k, val)
    }

    for (const [key, value] of Object.entries(obj)) {
      if (Array.isArray(value)) {
        const lgth = value.length
        for (let i = 0; i < lgth; i++) {
          addKey(key, value[i], searchParams)
        }
      } else {
        addKey(key, value, searchParams)
      }
    }
    return searchParams.toString()
  },

  parse: (str) => {
    const searchParams = new URLSearchParams(str)
    const obj = {}
    for (const [key, value] of searchParams) {
      if (Object.hasOwn(obj, key)) {
        const previous = obj[key]
        if (Array.isArray(previous)) previous.push(value)
        else obj[key] = [previous, value]
      } else {
        Object.defineProperty(obj, key, {
          value,
          writable: true,
          enumerable: true,
          configurable: true
        })
      }
    }
    return obj
  }
}
