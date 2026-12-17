'use strict'

function isSingleValueHeader (field) {
  const name = field.toLowerCase()
  return name === 'content-type' || name === 'content-length' ||
    name === 'location' || name === 'etag' || name === 'last-modified'
}

// Leave the caller to decide whether to reject or skip an invalid header.
module.exports = function normalizeHeader (field, value) {
  if (!Array.isArray(value) || !isSingleValueHeader(field)) return [field, value]
  if (value.length !== 1) return
  const item = value[0]
  if (!Array.isArray(item)) return [field, item]
}
