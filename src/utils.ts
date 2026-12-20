import { Stream, type Readable } from 'node:stream'
import { ERROR_EVENT, ERROR_TAG, MEDIA_TYPE_PARAMETER_SEPARATOR, SINGLE_VALUE_HEADERS, STREAM_FLAGS, STREAM_METHODS } from './constants.js'
import type { Context, HeaderEntry, HeaderValue } from './types.js'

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

// Errors from another realm can fail instanceof Error. See koajs/koa#1466.
export function isNativeError (value: unknown): value is Error {
  return Object.prototype.toString.call(value) === ERROR_TAG || value instanceof Error
}

// The pipeline and on-finished can report the same error on a single request.
const streamErrors = new WeakMap<object, Error>()

export function reportStreamError<State, Extension> (ctx: Context<State, Extension>, error: Error) {
  if (streamErrors.get(ctx) === error || !ctx.app.listenerCount(ERROR_EVENT)) return
  streamErrors.set(ctx, error)
  ctx.onerror(error)
}

export function isStream (value: unknown): value is Stream {
  if (value instanceof Stream) return true
  if (value === null || typeof value !== 'object') return false

  // Custom streams can implement the readable interface without extending Stream.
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
