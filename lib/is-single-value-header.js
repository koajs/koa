'use strict'

module.exports = function isSingleValueHeader (field) {
  const name = field.toLowerCase()
  return name === 'content-type' || name === 'content-length' ||
    name === 'location' || name === 'etag' || name === 'last-modified'
}
