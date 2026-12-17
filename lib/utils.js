'use strict'

const singleValueHeaders = ['content-type', 'content-length', 'location', 'etag', 'last-modified']

function normalizeHeader (field, value) {
  if (!Array.isArray(value) || !singleValueHeaders.includes(field.toLowerCase())) return [field, value]
  if (value.length !== 1) return
  const item = value[0]
  if (item !== undefined && !Array.isArray(item)) return [field, item]
}

module.exports = { normalizeHeader }
