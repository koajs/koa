import { inspect } from 'node:util'
import { isIP } from 'node:net'
import { URL, format as stringify } from 'node:url'
import type { IncomingHttpHeaders } from 'node:http'
import createAccept = require('accepts')
import contentType = require('content-type')
import parse = require('parseurl')
import typeis = require('type-is')
import fresh = require('fresh')

import {
  DECIMAL_RADIX, DOMAIN_SEPARATOR, HEADER, HEADER_LIST_SEPARATOR, HOST_PORT_SEPARATOR,
  HOST_USERINFO_SEPARATOR, HTTP, HTTPS, HTTP_2, HTTP_ORIGIN_PREFIX, HTTP_URL_PREFIX,
  IDEMPOTENT_METHODS, INVALID_IPV6_HOST_CHARACTERS, IP, IPV6_OPEN_BRACKET, METHOD,
  PROTOCOL_SEPARATOR, QUERY_PREFIX, REFERER_HEADER, REFERRER_HEADER, REQUEST_JSON_KEYS,
  STATUS, VALID_CONTENT_LENGTH
} from './constants.js'
import { parse as parseQuery, stringify as stringifyQuery } from './search-params.js'
import type { KoaRequest, NegotiationArgs, NegotiationMethod, ParsedQuery, QueryInput, RequestPrototype } from './types.js'
import { getMediaType, only } from './utils.js'

const accepts = negotiate('types')
const acceptsEncodings = negotiate('encodings')
const acceptsCharsets = negotiate('charsets')
const acceptsLanguages = negotiate('languages')

const request: RequestPrototype & ThisType<KoaRequest> = {

  /**
   * Return request header.
   * @api public
   */
  get header () {
    return this.req.headers
  },

  /**
   * Set request header.
   * @api public
   */
  set header (val: IncomingHttpHeaders) {
    this.req.headers = val
  },

  /**
   * Return request header, alias as request.header
   * @api public
   */
  get headers () {
    return this.req.headers
  },

  /**
   * Set request header, alias as request.header
   * @api public
   */
  set headers (val: IncomingHttpHeaders) {
    this.req.headers = val
  },

  /**
   * Get request URL.
   * @api public
   */
  get url () {
    return this.req.url!
  },

  /**
   * Set request URL.
   * @api public
   */
  set url (val: string) {
    this.req.url = val
  },

  /**
   * Get the origin header.
   * @api public
   */
  get origin () {
    return this.req.headers.origin || null
  },

  /**
   * Get full request URL.
   * @api public
   */
  get href () {
    const href = getRequestHref(this, this.originalUrl)
    return href
  },

  /**
   * Get request method.
   * @api public
   */
  get method () {
    return this.req.method!
  },

  /**
   * Set request method.
   * @api public
   */
  set method (val: string) {
    this.req.method = val
  },

  /**
   * Get request pathname.
   * @api public
   */
  get path (): string | null {
    return parse(this.req)!.pathname
  },

  /**
   * Set pathname, retaining the query string when present.
   * @api public
   */
  set path (path: string) {
    const url = parse(this.req)!
    if (url.pathname === path) return

    url.pathname = path
    url.path = null

    this.url = stringify(url)
  },

  /**
   * Get parsed query string.
   * @api public
   */
  get query (): ParsedQuery {
    const str = this.querystring
    const c: Record<string, ParsedQuery> = this._querycache ??= Object.create(null)
    return c[str] || (c[str] = parseQuery(str))
  },

  /**
   * Set query string as an object.
   * @api public
   */
  set query (obj: QueryInput) {
    this.querystring = stringifyQuery(obj)
  },

  /**
   * Get query string.
   * @api public
   */
  get querystring () {
    if (!this.req) return ''
    return (parse(this.req)!.query || '') as string
  },

  /**
   * Set query string.
   * @api public
   */
  set querystring (str: string) {
    const url = parse(this.req)!
    if (url.search === (str === '' ? null : `${QUERY_PREFIX}${str}`)) return

    url.search = str
    url.path = null
    this.url = stringify(url)
  },

  /**
   * Get the search string. Same as the query string
   * except it includes the leading ?.
   * @api public
   */
  get search () {
    if (!this.querystring) return ''
    return `${QUERY_PREFIX}${this.querystring}`
  },

  /**
   * Set the search string. Same as
   * request.querystring= but included for ubiquity.
   * @api public
   */
  set search (str: string) {
    this.querystring = str
  },

  /**
   * Parse the "Host" header field host
   * and support X-Forwarded-Host when a
   * proxy is enabled.
   *
   * @return hostname:port
   * @api public
   */
  get host () {
    const proxy = this.app.proxy
    let host = proxy && this.get(HEADER.forwardedHost)
    if (!host) {
      if (this.req.httpVersionMajor >= HTTP_2) host = this.get(HEADER.authority)
      if (!host) host = this.get(HEADER.host)
    }
    if (!host) return ''
    host = splitCommaSeparatedValues(host, 1)[0]
    // Host header may contain userinfo (e.g., "user@host") which is invalid per RFC 7230.
    // Use URL parser to correctly extract the host portion.
    if (host.includes(HOST_USERINFO_SEPARATOR)) {
      try {
        host = new URL(`${HTTP_ORIGIN_PREFIX}${host}`).host
      } catch {
        return ''
      }
    }
    return host
  },

  /**
   * Parse the "Host" header field hostname
   * and support X-Forwarded-Host when a
   * proxy is enabled.
   *
   * @return hostname
   * @api public
   */
  get hostname () {
    const host = this.host
    if (!host) return ''
    const isIPv6 = host[0] === IPV6_OPEN_BRACKET
    const hasInvalidIPv6Characters = isIPv6 && INVALID_IPV6_HOST_CHARACTERS.test(host)
    if (hasInvalidIPv6Characters) return ''
    try {
      if (isIPv6) return new URL(`${HTTP_ORIGIN_PREFIX}${host}`).hostname // IPv6
      return host.split(HOST_PORT_SEPARATOR, 1)[0]
    } catch {
      return ''
    }
  },

  /**
   * Get WHATWG parsed URL.
   * Lazily memoized.
   * @api public
   */
  get URL (): URL | Record<string, never> {
    const cached = this.memoizedURL
    if (cached) return cached
    try {
      const href = getRequestHref(this, this.originalUrl || '')
      this.memoizedURL = new URL(href)
    } catch {
      this.memoizedURL = Object.create(null)
    }
    return this.memoizedURL!
  },

  /**
   * Check if the request is fresh, aka
   * Last-Modified and/or the ETag
   * still match.
   * @api public
   */
  get fresh () {
    const method = this.method
    const status = this.ctx.status

    // GET or HEAD for weak freshness validation only
    if (method !== METHOD.get && method !== METHOD.head) return false

    // 2xx or 304 as per rfc2616 14.26
    if ((status >= STATUS.ok && status < STATUS.multipleChoices) || status === STATUS.notModified) {
      return fresh(this.header, this.response.header)
    }

    return false
  },

  /**
   * Check if the request is stale, aka
   * "Last-Modified" and / or the "ETag" for the
   * resource has changed.
   * @api public
   */
  get stale () {
    return !this.fresh
  },

  /**
   * Check if the request is idempotent.
   * @api public
   */
  get idempotent () {
    return IDEMPOTENT_METHODS.includes(this.method)
  },

  /**
   * Return the request socket.
   * @api public
   */
  get socket () {
    return this.req.socket
  },

  /**
   * Get the request charset, or an empty string when unavailable.
   * @api public
   */
  get charset () {
    try {
      const { parameters } = contentType.parse(this.req)!
      return parameters.charset || ''
    } catch {
      return ''
    }
  },

  /**
   * Return parsed Content-Length when present and valid.
   * Absent or invalid values return undefined.
   * @api public
   */
  get length () {
    const len = this.get(HEADER.contentLength)
    if (len === '') return
    return VALID_CONTENT_LENGTH.test(String(len)) ? Number.parseInt(len, DECIMAL_RADIX) : undefined
  },

  /**
   * Return the protocol string "http" or "https"
   * when requested with TLS. When the proxy setting
   * is enabled the "X-Forwarded-Proto" header
   * field will be trusted. If you're running behind
   * a reverse proxy that supplies https for you this
   * may be enabled.
   * @api public
   */
  get protocol () {
    if (this.socket.encrypted) return HTTPS
    if (!this.app.proxy) return HTTP
    const proto = this.get(HEADER.forwardedProto)
    if (!proto) return HTTP
    // Empty list elements are ignored, so ", https" still means https.
    // Anything other than http or https is not a protocol this getter
    // can return, and passing it through breaks href and URL.
    const forwarded = splitCommaSeparatedValues(proto).find(value => value)
    const normalized = forwarded && forwarded.toLowerCase()
    return normalized === HTTPS || normalized === HTTP ? normalized : HTTP
  },

  /**
   * Shorthand for:
   *
   *    this.protocol == 'https'
   * @api public
   */
  get secure () {
    return this.protocol === HTTPS
  },

  /**
   * When `app.proxy` is `true`, parse
   * the "X-Forwarded-For" ip address list.
   *
   * For example if the value was "client, proxy1, proxy2"
   * you would receive the array `["client", "proxy1", "proxy2"]`
   * where "proxy2" is the furthest down-stream.
   * @api public
   */
  get ips () {
    const proxy = this.app.proxy
    const val = this.get(this.app.proxyIpHeader)
    let ips = proxy && val
      ? splitCommaSeparatedValues(val)
      : []
    if (this.app.maxIpsCount > 0) {
      ips = ips.slice(-this.app.maxIpsCount)
    }
    return ips
  },

  /**
   * Return request's remote address
   * When `app.proxy` is `true`, parse
   * the "X-Forwarded-For" ip address list and return the first one
   * @api public
   */
  get ip () {
    if (!this[IP]) {
      this[IP] = this.ips[0] || this.socket.remoteAddress || ''
    }
    return this[IP]
  },

  set ip (_ip: string) {
    this[IP] = _ip
  },

  /**
   * Return subdomains as an array.
   *
   * Subdomains are the dot-separated parts of the host before the main domain
   * of the app. By default, the domain of the app is assumed to be the last two
   * parts of the host. This can be changed by setting `app.subdomainOffset`.
   *
   * For example, if the domain is "tobi.ferrets.example.com":
   * If `app.subdomainOffset` is not set, this.subdomains is
   * `["ferrets", "tobi"]`.
   * If `app.subdomainOffset` is 3, this.subdomains is `["tobi"]`.
   * @api public
   */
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

  /**
   * Get accept object.
   * Lazily memoized.
   * @api private
   */
  get accept (): createAccept.Accepts {
    if (this._acceptOverride) return this._acceptOverride
    const headers = this.req.headers
    const cached = this._acceptCache
    if (cached && cached.headers === headers) return cached.negotiator
    const negotiator = createAccept(this.req)
    this._acceptCache = { headers, negotiator }
    return negotiator
  },

  /**
   * Set accept object.
   * @api private
   */
  set accept (obj: createAccept.Accepts | null) {
    this._acceptOverride = obj
    this._acceptCache = undefined
  },

  /**
   * Check if the given `type(s)` is acceptable, returning
   * the best match when true, otherwise `false`, in which
   * case you should respond with 406 "Not Acceptable".
   *
   * The `type` value may be a single mime type string
   * such as "application/json", the extension name
   * such as "json" or an array `["json", "html", "text/plain"]`. When a list
   * or array is given the _best_ match, if any is returned.
   *
   * Examples:
   *
   *     // Accept: text/html
   *     this.accepts('html');
   *     // => "html"
   *
   *     // Accept: text/*, application/json
   *     this.accepts('html');
   *     // => "html"
   *     this.accepts('text/html');
   *     // => "text/html"
   *     this.accepts('json', 'text');
   *     // => "json"
   *     this.accepts('application/json');
   *     // => "application/json"
   *
   *     // Accept: text/*, application/json
   *     this.accepts('image/png');
   *     this.accepts('png');
   *     // => false
   *
   *     // Accept: text/*;q=.5, application/json
   *     this.accepts(['html', 'json']);
   *     this.accepts('html', 'json');
   *     // => "json"
   * @api public
   */
  accepts,

  /**
   * Return accepted encodings or best fit based on `encodings`.
   *
   * Given `Accept-Encoding: gzip, deflate`
   * an array sorted by quality is returned:
   *
   *     ['gzip', 'deflate']
   * @api public
   */
  acceptsEncodings,

  /**
   * Return accepted charsets or best fit based on `charsets`.
   *
   * Given `Accept-Charset: utf-8, iso-8859-1;q=0.2, utf-7;q=0.5`
   * an array sorted by quality is returned:
   *
   *     ['utf-8', 'utf-7', 'iso-8859-1']
   * @api public
   */
  acceptsCharsets,

  /**
   * Return accepted languages or best fit based on `langs`.
   *
   * Given `Accept-Language: en;q=0.8, es, pt`
   * an array sorted by quality is returned:
   *
   *     ['es', 'pt', 'en']
   * @api public
   */
  acceptsLanguages,

  /**
   * Check if the incoming request contains the "Content-Type"
   * header field and if it contains any of the given mime `type`s.
   * If there is no request body, `null` is returned.
   * If there is no content type, `false` is returned.
   * Otherwise, it returns the first `type` that matches.
   *
   * Examples:
   *
   *     // With Content-Type: text/html; charset=utf-8
   *     this.is('html'); // => 'html'
   *     this.is('text/html'); // => 'text/html'
   *     this.is('text/*', 'application/json'); // => 'text/html'
   *
   *     // When Content-Type is application/json
   *     this.is('json', 'urlencoded'); // => 'json'
   *     this.is('application/json'); // => 'application/json'
   *     this.is('html', 'application/*'); // => 'application/json'
   *
   *     this.is('html'); // => false
   * @api public
   */
  is (type?: string | string[], ...types: string[]) {
    if (Array.isArray(type)) return typeis(this.req, type)
    if (type === undefined) return typeis(this.req, types)
    return typeis(this.req, type, ...types)
  },

  /**
   * Return the request mime type void of
   * parameters such as "charset".
   * @api public
   */
  get type () {
    return getMediaType(this.get(HEADER.contentType))
  },

  /**
   * Return request header.
   *
   * The `Referrer` header field is special-cased,
   * both `Referrer` and `Referer` are interchangeable.
   *
   * Examples:
   *
   *     this.get('Content-Type');
   *     // => "text/plain"
   *
   *     this.get('content-type');
   *     // => "text/plain"
   *
   *     this.get('Something');
   *     // => ''
   * @api public
   */
  get (field: string) {
    const req = this.req
    const name = field.toLowerCase()
    switch (name) {
      case REFERER_HEADER:
      case REFERRER_HEADER:
        return (req.headers.referrer || req.headers.referer || '') as string
      default:
        return (req.headers[name] || '') as string
    }
  },

  /**
   * Inspect implementation.
   * @api public
   */
  inspect () {
    if (!this.req) return
    return this.toJSON()
  },

  /**
   * Return JSON representation.
   * @api public
   */
  toJSON () {
    return only(this, REQUEST_JSON_KEYS)
  }
}

Object.assign(request, { [inspect.custom]: request.inspect })

export = request

function getRequestHref (request: KoaRequest, originalUrl: string) {
  // Absolute-form requests already include the protocol and host.
  if (HTTP_URL_PREFIX.test(originalUrl)) return originalUrl
  const href = request.protocol + PROTOCOL_SEPARATOR + request.host + originalUrl
  return href
}

function negotiate (method: NegotiationMethod) {
  return function (this: KoaRequest, ...args: NegotiationArgs) {
    const accept = this.accept
    const result = isNegotiationList(args) ? accept[method](args[0]) : accept[method](...args)
    return result
  }
}

function isNegotiationList (args: NegotiationArgs): args is [string[]] {
  const isList = Array.isArray(args[0])
  return isList
}

/**
 * Split a comma-separated value string into an array of values, with an optional limit.
 * All the values are trimmed of whitespace.
 *
 * @param value - The comma-separated value string to split.
 * @param [limit] - The maximum number of values to return.
 * @returns An array of values from the comma-separated string.
 */
function splitCommaSeparatedValues (value: string, limit?: number) {
  return value.split(HEADER_LIST_SEPARATOR, limit).map(v => v.trim())
}
