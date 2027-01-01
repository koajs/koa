import { inspect } from 'node:util'
import { isIP } from 'node:net'
import { URL, format as stringify } from 'node:url'
import type { IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders } from 'node:http'
import createAccept from 'accepts'
import contentType from 'content-type'
import parse from 'parseurl'
import typeis from 'type-is'
import fresh from 'fresh'

import {
  DECIMAL_RADIX, DOMAIN_SEPARATOR, HEADER, HEADER_LIST_SEPARATOR, HOST_PORT_SEPARATOR,
  HOST_USERINFO_SEPARATOR, HTTP, HTTPS, HTTP_2, HTTP_ORIGIN_PREFIX, HTTP_URL_PREFIX,
  IDEMPOTENT_METHODS, INVALID_IPV6_HOST_CHARACTERS, IP, IPV6_OPEN_BRACKET, METHOD,
  PROTOCOL_SEPARATOR, QUERY_PREFIX, REFERER_HEADER, REFERRER_HEADER, REQUEST_JSON_KEYS,
  STATUS, VALID_CONTENT_LENGTH
} from './constants.js'
import { parse as parseQuery, stringify as stringifyQuery } from './search-params.js'
import type { EmptyURL, KoaRequest, Negotiate, NegotiationArgs, NegotiationMethod, NodeRequest, ParsedQuery, QueryInput, RequestPrototype } from './types.js'
import { createObject, getMediaType, only } from './utils.js'

const accepts = negotiate('types')
const acceptsEncodings = negotiate('encodings')
const acceptsCharsets = negotiate('charsets')
const acceptsLanguages = negotiate('languages')

const request: RequestPrototype & ThisType<KoaRequest> = {

  get header () {
    return this.req.headers
  },

  set header (val: IncomingHttpHeaders) {
    this.headers = val
  },

  get headers () {
    return this.req.headers
  },

  set headers (val: IncomingHttpHeaders) {
    const { req } = this
    const entries = Object.entries(val)
    const normalized = new Map<string, { name: string, value: string | string[] | undefined }>()
    entries.forEach(([name, value]) => normalized.set(name.toLowerCase(), { name, value }))

    if (!('stream' in req) || req.headers === val) {
      entries.forEach(([name]) => {
        if (name.toLowerCase() !== name) delete val[name]
      })
      normalized.forEach(({ name: source, value }, name) => {
        if (source === name) return
        if ('stream' in req && name.startsWith(':')) return
        Object.defineProperty(val, name, { value, writable: true, enumerable: true, configurable: true })
      })
      req.headers = val
      if ('stream' in req) delete this._acceptCache
      return
    }

    const headers = req.headers
    Object.keys(headers).forEach(name => {
      if (!name.startsWith(':')) delete headers[name]
    })
    normalized.forEach(({ value }, name) => {
      if (!name.startsWith(':')) headers[name] = value
    })
    delete this._acceptCache
  },

  get url () {
    return this.req.url!
  },

  set url (val: string) {
    this.req.url = val
  },

  get origin () {
    return this.req.headers.origin || null
  },

  get href () {
    const href = getRequestHref(this, this.originalUrl)
    return href
  },

  get method () {
    return this.req.method!
  },

  set method (val: string) {
    const updated = Reflect.set(this.req, 'method', val)
    if (!updated) throw new TypeError('Cannot set request method')
  },

  get path (): string | null {
    return parseRequest(this.req).pathname
  },

  set path (path: string) {
    const url = parseRequest(this.req)
    if (url.pathname === path) return

    url.pathname = path
    url.path = null

    this.url = stringify(url)
  },

  get query (): ParsedQuery {
    const str = this.querystring
    const cache = this._querycache ??= createObject<Record<string, ParsedQuery>>(null)
    return cache[str] || (cache[str] = parseQuery(str))
  },

  set query (obj: QueryInput) {
    this.querystring = stringifyQuery(obj)
  },

  get querystring () {
    if (!this.req) return ''
    return (parseRequest(this.req).query || '') as string
  },

  set querystring (str: string) {
    const url = parseRequest(this.req)
    if (url.search === (str === '' ? null : `${QUERY_PREFIX}${str}`)) return

    url.search = str
    url.path = null
    this.url = stringify(url)
  },

  get search () {
    if (!this.querystring) return ''
    return `${QUERY_PREFIX}${this.querystring}`
  },

  set search (str: string) {
    this.querystring = str
  },

  get host () {
    const proxy = this.app.proxy
    let host = proxy && this.get(HEADER.forwardedHost)
    if (!host) {
      if (this.req.httpVersionMajor >= HTTP_2) host = this.get(HEADER.authority)
      if (!host) host = this.get(HEADER.host)
    }
    if (!host) return ''
    host = splitCommaSeparatedValues(host, 1)[0]
    if (host.includes(HOST_USERINFO_SEPARATOR)) {
      try {
        host = new URL(`${HTTP_ORIGIN_PREFIX}${host}`).host
      } catch {
        return ''
      }
    }
    return host
  },

  get hostname () {
    const host = this.host
    if (!host) return ''
    const isIPv6 = host[0] === IPV6_OPEN_BRACKET
    const hasInvalidIPv6Characters = isIPv6 && INVALID_IPV6_HOST_CHARACTERS.test(host)
    if (hasInvalidIPv6Characters) return ''
    try {
      if (isIPv6) return new URL(`${HTTP_ORIGIN_PREFIX}${host}`).hostname
      return host.split(HOST_PORT_SEPARATOR, 1)[0]
    } catch {
      return ''
    }
  },

  get URL () {
    const cached = this.memoizedURL
    if (cached) return cached
    try {
      const href = getRequestHref(this, this.originalUrl || '')
      this.memoizedURL = new URL(href)
    } catch {
      this.memoizedURL = createObject<EmptyURL>(null)
    }
    return this.memoizedURL
  },

  get fresh () {
    const method = this.method
    const status = this.ctx.status

    if (method !== METHOD.get && method !== METHOD.head) return false

    if ((status >= STATUS.ok && status < STATUS.multipleChoices) || status === STATUS.notModified) {
      const validators: Pick<OutgoingHttpHeaders, 'etag' | 'last-modified'> = this.response.header
      return fresh(this.header, validators)
    }

    return false
  },

  get stale () {
    return !this.fresh
  },

  get idempotent () {
    return IDEMPOTENT_METHODS.includes(this.method)
  },

  get socket () {
    return this.req.socket
  },

  get charset () {
    try {
      const { parameters } = contentType.parse(this.req)
      return parameters.charset || ''
    } catch {
      return ''
    }
  },

  get length () {
    const len = this.get(HEADER.contentLength)
    if (len === '') return
    return VALID_CONTENT_LENGTH.test(String(len)) ? Number.parseInt(len, DECIMAL_RADIX) : undefined
  },

  get protocol () {
    if (this.socket.encrypted) return HTTPS
    if (!this.app.proxy) return HTTP
    const proto = this.get(HEADER.forwardedProto)
    if (!proto) return HTTP
    const forwarded = splitCommaSeparatedValues(proto).find(value => value)
    const normalized = forwarded && forwarded.toLowerCase()
    return normalized === HTTPS || normalized === HTTP ? normalized : HTTP
  },

  get secure () {
    return this.protocol === HTTPS
  },

  get ips () {
    const proxy = this.app.proxy
    const val = this.get(this.app.proxyIpHeader) as string
    let ips = proxy && val
      ? splitCommaSeparatedValues(val)
      : []
    if (this.app.maxIpsCount > 0) {
      ips = ips.slice(-this.app.maxIpsCount)
    }
    return ips
  },

  get ip () {
    if (!this[IP]) {
      this[IP] = this.ips[0] || this.socket.remoteAddress || ''
    }
    return this[IP]
  },

  set ip (_ip: string) {
    this[IP] = _ip
  },

  get subdomains () {
    const offset = this.app.subdomainOffset
    const hostname = this.hostname
    const domain = hostname.endsWith(DOMAIN_SEPARATOR) ? hostname.slice(0, -1) : hostname
    if (!domain) return []
    const isIPv6 = domain[0] === IPV6_OPEN_BRACKET
    const ip = isIPv6 ? domain.slice(1, -1) : domain
    if (isIP(ip)) return []
    const subdomains = domain
      .split(DOMAIN_SEPARATOR)
      .reverse()
      .slice(offset)
    return subdomains
  },

  get accept (): createAccept.Accepts {
    if (this._acceptOverride) return this._acceptOverride
    const headers = this.req.headers
    const cached = this._acceptCache
    if (cached && cached.headers === headers) return cached.negotiator
    const negotiator = createAccept(this.req as IncomingMessage)
    this._acceptCache = { headers, negotiator }
    return negotiator
  },

  set accept (obj: createAccept.Accepts | null) {
    this._acceptOverride = obj
    this._acceptCache = undefined
  },

  accepts,
  acceptsEncodings,
  acceptsCharsets,
  acceptsLanguages,

  is (type?: string | string[], ...types: string[]) {
    const req = this.req as IncomingMessage
    const singleList = Array.isArray(type) && types.length === 0
    if (singleList) return typeis(req, type)
    if (typeof type === 'string') return typeis(req, type, ...types)
    return typeis(req, types)
  },

  get type () {
    return getMediaType(this.get(HEADER.contentType))
  },

  get (field: string) {
    const req = this.req
    const name = field.toLowerCase()
    switch (name) {
      case REFERER_HEADER:
      case REFERRER_HEADER:
        return req.headers.referrer || req.headers.referer || ''
      default:
        return req.headers[name] || ''
    }
  },

  inspect () {
    if (!this.req) return
    return this.toJSON()
  },

  toJSON () {
    return only(this, REQUEST_JSON_KEYS)
  }
}

Object.assign(request, { [inspect.custom]: request.inspect })

export default request

function parseRequest (req: NodeRequest) {
  return parse(req as IncomingMessage)!
}

function getRequestHref (request: KoaRequest, originalUrl: string) {
  if (HTTP_URL_PREFIX.test(originalUrl)) return originalUrl
  const href = request.protocol + PROTOCOL_SEPARATOR + request.host + originalUrl
  return href
}

function negotiate (method: NegotiationMethod) {
  return function (this: KoaRequest, ...args: NegotiationArgs) {
    if (isNegotiationList(args)) return this.accept[method](args[0])
    return this.accept[method](...args)
  } as Negotiate
}

function isNegotiationList (args: NegotiationArgs): args is [string[]] {
  return Array.isArray(args[0])
}

function splitCommaSeparatedValues (value: string, limit?: number) {
  return value.split(HEADER_LIST_SEPARATOR, limit).map(v => v.trim())
}
