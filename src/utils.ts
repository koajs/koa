import { Stream, type Readable } from 'node:stream'
import { format, inspect } from 'node:util'
import {
  ERROR_INSPECT_OPTIONS, ERROR_TAG, MEDIA_TYPE_PARAMETER_SEPARATOR, NON_ERROR_MESSAGE,
  NON_ERROR_PREFIX, SINGLE_VALUE_HEADERS, STREAM_FLAGS, STREAM_METHODS
} from './constants.js'
import type { HeaderEntry, HeaderValue, KoaError } from './types.js'

export const createObject: {
  <T extends object>(prototype: T): T
  <T extends object>(prototype: null): Partial<T>
} = Object.create

export function only<T extends object, K extends keyof T> (obj: T, keys: readonly K[]) {
  const result: Partial<Pick<T, K>> = {}
  keys.forEach(key => {
    const value = obj[key]
    if (value != null) result[key] = value
  })
  return result
}

export function normalizeHeader (field: string, value: HeaderValue): HeaderEntry | undefined {
  if (!Array.isArray(value)) return [field, value]
  const singleValue = SINGLE_VALUE_HEADERS.includes(field.toLowerCase())
  if (!singleValue) return [field, value]
  if (value.length !== 1) return
  const item = value[0]
  if (item !== undefined && !Array.isArray(item)) return [field, item]
}

export function getMediaType (contentType: string | undefined): string {
  if (!contentType) return ''
  return contentType.split(MEDIA_TYPE_PARAMETER_SEPARATOR, 1)[0]
}

export function isNativeError (value: unknown): value is Error {
  try {
    if (value instanceof Error) return true
  } catch {}

  try {
    return Object.prototype.toString.call(value) === ERROR_TAG
  } catch {
    return false
  }
}

export function normalizeError (error: unknown): KoaError {
  if (isNativeError(error)) return error
  let message: string
  try {
    message = format(NON_ERROR_MESSAGE, error)
  } catch {
    message = `${NON_ERROR_PREFIX}${inspect(error, ERROR_INSPECT_OPTIONS)}`
  }
  return new Error(message)
}

export function isStream (value: unknown): value is Stream {
  if (value instanceof Stream) return true
  if (value === null || typeof value !== 'object') return false

  const stream: Partial<Readable> = value
  if (stream.readable !== true) return false
  const hasMethods = STREAM_METHODS.every(key => typeof stream[key] === 'function')
  return hasMethods && STREAM_FLAGS.every(key => typeof stream[key] === 'boolean')
}

export function isReadableStream (value: unknown): value is ReadableStream {
  return typeof ReadableStream === 'function' && value instanceof ReadableStream
}

export function isFetchResponse (value: unknown): value is Response {
  return typeof Response === 'function' && value instanceof Response
}
