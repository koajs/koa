export const HEADER = Object.freeze({
  authority: ':authority',
  contentDisposition: 'Content-Disposition',
  contentEncoding: 'Content-Encoding',
  contentLength: 'Content-Length',
  contentType: 'Content-Type',
  etag: 'ETag',
  forwardedFor: 'X-Forwarded-For',
  forwardedHost: 'X-Forwarded-Host',
  forwardedProto: 'X-Forwarded-Proto',
  host: 'Host',
  lastModified: 'Last-Modified',
  location: 'Location',
  referer: 'Referer',
  referrer: 'Referrer',
  setCookie: 'Set-Cookie',
  trailer: 'Trailer',
  transferEncoding: 'Transfer-Encoding'
})

export const STATUS = Object.freeze({
  ok: 200,
  noContent: 204,
  multipleChoices: 300,
  found: 302,
  notModified: 304,
  notFound: 404,
  internalServerError: 500
})

export const MIN_STATUS_CODE = 100
export const MAX_STATUS_CODE = 999
export const HTTP_1_1 = '1.1'
export const HTTP_2 = 2
export const HTTP_2_INTERNAL_ERROR = 2
export const HTTP = 'http'
export const HTTPS = 'https'
export const PROTOCOL_SEPARATOR = '://'
export const HTTP_ORIGIN_PREFIX = HTTP + PROTOCOL_SEPARATOR
export const HOST_USERINFO_SEPARATOR = '@'
export const IPV6_OPEN_BRACKET = '['
export const HOST_PORT_SEPARATOR = ':'
export const DOMAIN_SEPARATOR = '.'
export const QUERY_PREFIX = '?'
export const QUERY_VALUE_TYPES: ReadonlySet<string> = new Set(['string', 'number', 'boolean', 'bigint'])
export const HEADER_LIST_SEPARATOR = ','
export const MEDIA_TYPE_PARAMETER_SEPARATOR = ';'
export const DECIMAL_RADIX = 10
export const METHOD = Object.freeze({ get: 'GET', head: 'HEAD' })

export const BODY_TYPE = Object.freeze({
  binary: 'bin',
  html: 'html',
  json: 'json',
  text: 'text'
})

export const JSON_CONTENT_TYPE = 'application/json'
export const HTML_CONTENT_TYPE = 'text/html; charset=utf-8'
export const TEXT_CONTENT_TYPE = 'text/plain; charset=utf-8'
export const JSON_NULL = 'null'
export const DEFAULT_BACK_URL = '/'
export const REDIRECT_MESSAGE_PREFIX = 'Redirecting to '
export const DEBUG_NAMESPACE = 'koa:application'
export const DEBUG_LISTEN = 'listen'
export const DEBUG_USE = 'use %s'
export const UNNAMED_MIDDLEWARE = '-'

export const APP_DEFAULTS = Object.freeze({
  env: 'development',
  proxy: false,
  proxyIpHeader: HEADER.forwardedFor,
  maxIpsCount: 0,
  subdomainOffset: 2
})

export const APP_JSON_KEYS = Object.freeze(['subdomainOffset', 'proxy', 'env'] as const)
export const REQUEST_JSON_KEYS = Object.freeze(['method', 'url', 'header'] as const)
export const RESPONSE_JSON_KEYS = Object.freeze(['status', 'message', 'header'] as const)

export const INSPECT_PLACEHOLDERS = Object.freeze({
  req: '<original node req>',
  res: '<original node res>',
  socket: '<original node socket>'
})

export const IP = Symbol('context#ip')
export const COOKIES = Symbol('context#cookies')
export const ERROR_EVENT = 'error'
export const CLOSE_EVENT = 'close'
export const ERROR_TAG = '[object Error]'
export const STREAM_METHODS = ['pipe', 'read', 'destroy'] as const
export const STREAM_FLAGS = ['readableObjectMode', 'destroyed'] as const
export const ERROR_LINE_START = /^/gm
export const ERROR_INDENT = '  '
export const NON_ERROR_PREFIX = 'non-error thrown: '
export const NON_ERROR_MESSAGE = NON_ERROR_PREFIX + '%j'
export const ERROR_INSPECT_OPTIONS = Object.freeze({ customInspect: false })
export const INVALID_MIDDLEWARE = 'middleware must be a function!'
export const INVALID_STATUS_TYPE = 'status code must be a number'
export const INVALID_STATUS_PREFIX = 'invalid status code: '
export const SINGLE_VALUE_REQUIRED = 'must contain exactly one value'

export const HTTP_URL_PREFIX = /^https?:\/\//i
export const INVALID_IPV6_HOST_CHARACTERS = /[/?#\\\s]/
export const VALID_CONTENT_LENGTH = /^[ \t]*\d+[ \t]*$/
export const HTML_PREFIX = /^\s*</
export const JSON_MEDIA_TYPE = /\bjson\b/i
export const QUOTED_ETAG_PREFIX = /^(W\/)?"/

export const IDEMPOTENT_METHODS = Object.freeze([METHOD.get, METHOD.head, 'PUT', 'DELETE', 'OPTIONS', 'TRACE'])
export const REFERER_HEADER = HEADER.referer.toLowerCase()
export const REFERRER_HEADER = HEADER.referrer.toLowerCase()
export const SET_COOKIE_HEADER = HEADER.setCookie.toLowerCase()

// These describe the body, which onerror() writes itself.
const generatedErrorHeaders = [
  HEADER.contentType, HEADER.contentLength, HEADER.contentEncoding, HEADER.transferEncoding
]
const singleValueHeaders = [HEADER.contentType, HEADER.contentLength, HEADER.location, HEADER.etag, HEADER.lastModified] as const

export type SingleValueHeader = Lowercase<typeof singleValueHeaders[number]>
export const GENERATED_ERROR_HEADERS = Object.freeze(generatedErrorHeaders.map(name => name.toLowerCase()))
export const SINGLE_VALUE_HEADERS = Object.freeze(singleValueHeaders.map(name => name.toLowerCase()))

export const RESPONSE_DELEGATES = {
  target: 'response',
  methods: ['attachment', 'redirect', 'remove', 'vary', 'has', 'set', 'append', 'flushHeaders', 'back'],
  accessors: ['status', 'message', 'body', 'length', 'type', 'lastModified', 'etag'],
  getters: ['headerSent', 'writable']
} as const

export const REQUEST_DELEGATES = {
  target: 'request',
  methods: ['acceptsLanguages', 'acceptsEncodings', 'acceptsCharsets', 'accepts', 'get', 'is'],
  accessors: ['querystring', 'idempotent', 'socket', 'search', 'method', 'query', 'path', 'url', 'accept'],
  getters: [
    'origin', 'href', 'subdomains', 'protocol', 'host', 'hostname', 'URL',
    'header', 'headers', 'secure', 'stale', 'fresh', 'ips', 'ip'
  ]
} as const
