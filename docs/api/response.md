# Response

  A Koa `Response` object is an abstraction on top of Node's vanilla response object,
  providing additional functionality that is useful for every day HTTP server
  development.

## API

### response.header

  Response header object.

### response.headers

  Response header object. Alias as `response.header`.


### response.socket

  Response socket. Points to net.Socket instance as `request.socket`.

### response.status

  Get response status. By default, `response.status` is set to `404` unlike Node's `res.statusCode` which defaults to `200`.

### response.status=

  Set response status via numeric code:

  - 100 "continue"
  - 101 "switching protocols"
  - 102 "processing"
  - 200 "ok"
  - 201 "created"
  - 202 "accepted"
  - 203 "non-authoritative information"
  - 204 "no content"
  - 205 "reset content"
  - 206 "partial content"
  - 207 "multi-status"
  - 208 "already reported"
  - 226 "im used"
  - 300 "multiple choices"
  - 301 "moved permanently"
  - 302 "found"
  - 303 "see other"
  - 304 "not modified"
  - 305 "use proxy"
  - 307 "temporary redirect"
  - 308 "permanent redirect"
  - 400 "bad request"
  - 401 "unauthorized"
  - 402 "payment required"
  - 403 "forbidden"
  - 404 "not found"
  - 405 "method not allowed"
  - 406 "not acceptable"
  - 407 "proxy authentication required"
  - 408 "request timeout"
  - 409 "conflict"
  - 410 "gone"
  - 411 "length required"
  - 412 "precondition failed"
  - 413 "payload too large"
  - 414 "uri too long"
  - 415 "unsupported media type"
  - 416 "range not satisfiable"
  - 417 "expectation failed"
  - 418 "I'm a teapot"
  - 422 "unprocessable entity"
  - 423 "locked"
  - 424 "failed dependency"
  - 426 "upgrade required"
  - 428 "precondition required"
  - 429 "too many requests"
  - 431 "request header fields too large"
  - 500 "internal server error"
  - 501 "not implemented"
  - 502 "bad gateway"
  - 503 "service unavailable"
  - 504 "gateway timeout"
  - 505 "http version not supported"
  - 506 "variant also negotiates"
  - 507 "insufficient storage"
  - 508 "loop detected"
  - 510 "not extended"
  - 511 "network authentication required"

__NOTE__: don't worry too much about memorizing these strings,
if you have a typo an error will be thrown, displaying this list
so you can make a correction.

  Since `response.status` default is set to `404`, to send a response
  without a body and with a different status is to be done like this:

```js
ctx.response.status = 200;

// Or whatever other status
ctx.response.status = 204;
```

### response.message

  Get response status message. By default, `response.message` is
  associated with `response.status`.

### response.message=

  Set response status message to the given value.
  Koa ignores this assignment on HTTP/2 because the protocol has no status message.

### response.length=

  Set the response Content-Length. If the first body is a stream, Koa
  keeps a preset length. Strings, Buffers and Blobs set their own length.
  A Fetch `Response` can supply its own Content-Length header.

  Replacing a body with a different value clears the previous length.
  If you know the size of a replacement stream, set `response.length`
  after assigning it.

### response.length

  Return response Content-Length as a number when present, or deduce
  from `ctx.body` when possible, or `undefined`.

### response.body

  Get response body.

### response.body=

  Set response body to one of the following:

  - `string` written
  - `Buffer` written
  - `Blob` streamed
  - `Stream` piped
  - `Object` || `Array` json-stringified
  - `null` || `undefined` no content by default

The default status is `404` when no body is set. Assigning a body other
than `null` or `undefined` sets the status to `200` unless you already set
one. A Fetch `Response` supplies its own status.

If the response type is already `application/json` and the status allows a
body, assigning `null` or `undefined` produces the JSON value `null` and
keeps the current status, including the default `404`. On the first body
assignment, Koa corrects a preset Content-Length to `4`.

Otherwise, assigning `null` or `undefined` sets the status to `204` unless
it is already `204`, `205` or `304`. To send an empty response with a
different status, set the status after assigning `null`.

```js
ctx.body = null;
ctx.status = 200;
```


Koa doesn't guard against everything that could be put as a response body -- a function doesn't serialise meaningfully, returning a boolean may make sense based on your application, and while an error works, it may not work as intended as some properties of an error are not enumerable.  We recommend adding middleware in your app that asserts body types per app.  A sample middleware might be:

```js
app.use(async (ctx, next) => {
  await next()

  ctx.assert.equal('object', typeof ctx.body, 500, 'some dev did something wrong')
})
```

#### String

  The Content-Type is defaulted to text/html or text/plain, both with
  a default charset of utf-8. The Content-Length field is also set.

#### Buffer

  The Content-Type is defaulted to application/octet-stream, and Content-Length
  is also set.

#### Blob

  Content-Type defaults to the Blob's `type`, or application/octet-stream if empty;
  an existing Content-Type is preserved. Content-Length is set to the Blob's `size`
  unless Transfer-Encoding is set.

#### Stream

  The Content-Type is defaulted to application/octet-stream.

  Assigning a stream to `ctx.body` does not add an `error` listener. Koa waits
  for all middleware to finish, including work after `await next()`, before
  piping the stream to the response with `stream.pipeline()`. Koa passes pipeline
  errors to `ctx.onerror` only if the app has an `error` listener at that time.

  Koa skips piping for `HEAD` requests, when the response is no longer writable,
  or when `ctx.respond` is `false`. Attach your own `error` listener to the stream
  in these cases and whenever the stream can fail before piping starts.
  An unhandled `error` event can terminate the Node.js process.

  Koa destroys the stream when the response finishes or the connection closes
  early. In a proxy, destroying the upstream HTTP stream can also
  [close the underlying connection](https://github.com/koajs/koa/pull/612).
  To keep Koa from destroying the source stream, use a `PassThrough` as the body.

```js
const PassThrough = require('stream').PassThrough;

app.use(async ctx => {
  ctx.body = someHTTPStream.on('error', (err) => ctx.onerror(err)).pipe(PassThrough());
});
```

#### Object

  The Content-Type is defaulted to application/json. This includes plain objects `{ foo: 'bar' }` and arrays `['foo', 'bar']`.

### response.get(field)

  Get a response header field value with case-insensitive `field`.

```js
const etag = ctx.response.get('ETag');
```

### response.has(field)

  Returns `true` if the header identified by name is currently set in the outgoing headers.
  The header name matching is case-insensitive.

```js
const rateLimited = ctx.response.has('X-RateLimit-Limit');
```

### response.set(field, value)

  Set response header `field` to `value`:

```js
ctx.set('Cache-Control', 'no-cache');
```

  Header names are case-insensitive. For `Content-Type`, `Content-Length`,
  `Location`, `ETag` and `Last-Modified`, Koa unwraps arrays containing exactly
  one value. Empty, nested and multi-value arrays throw an assertion
  error. After headers are sent, calls are ignored without validation.

  Use `ctx.remove()` to clear a header and `ctx.set()` to replace its value.
  For example, `ctx.remove('Location')` clears the redirect destination and
  `ctx.set('Location', '/next')` replaces it without appending a second value.

### response.append(field, value)
  Append additional header `field` with value `val`.

```js
ctx.append('Link', '<http://127.0.0.1/>');
```

  An existing empty string is treated as absent. The `response.set()` validation
  and headers-sent rules apply.

### response.set(fields)

  Set several response header `fields` with an object:

```js
ctx.set({
  'Etag': '1234',
  'Last-Modified': date
});
```

This delegates to [setHeader](https://nodejs.org/dist/latest/docs/api/http.html#http_request_setheader_name_value) which sets or updates headers by specified keys and doesn't reset the entire header.

The validation and headers-sent rules of `response.set(field, value)` also apply.

### response.remove(field)

  Remove header `field`.

### response.type

  Get response `Content-Type` void of parameters such as "charset".

```js
const ct = ctx.type;
// => "image/png"
```

### response.type=

  Set response `Content-Type` via mime string or file extension.

```js
ctx.type = 'text/plain; charset=utf-8';
ctx.type = 'image/png';
ctx.type = '.png';
ctx.type = 'png';
```

  Note: when appropriate a `charset` is selected for you, for
  example `response.type = 'html'` will default to "utf-8". If you need to overwrite `charset`,
  use `ctx.set('Content-Type', 'text/html')` to set response header field to value directly.

### response.is(types...)

  Very similar to `ctx.request.is()`.
  Check whether the response type is one of the supplied types.
  This is particularly useful for creating middleware that
  manipulate responses.

  For example, this is a middleware that minifies
  all HTML responses except for streams.

```js
const minify = require('html-minifier');

app.use(async (ctx, next) => {
  await next();

  if (!ctx.response.is('html')) return;

  let body = ctx.body;
  if (!body || body.pipe) return;

  if (Buffer.isBuffer(body)) body = body.toString();
  ctx.body = minify(body);
});
```

### response.redirect(url)

  Perform a [302] redirect to `url`.

```js
ctx.redirect('/login');
ctx.redirect('http://google.com');
```

  To alter the default status of `302`, simply assign the status
  before or after this call. To alter the body, assign it after this call:

```js
ctx.status = 301;
ctx.redirect('/cart');
ctx.body = 'Redirecting to shopping cart';
```

### response.back(url)

  Similar to `.redirect(url)`, but first checks the `referer` header to redirect.
  This is new in v3 as `.redirect(url, alt)` removes the special case `url = 'back'` option.

### response.attachment([filename], [options])

  Set `Content-Disposition` to "attachment" to signal the client
  to prompt for download. Optionally specify the `filename` of the
  download and some [options](https://github.com/jshttp/content-disposition#options).

### response.headerSent

  Check if a response header has already been sent. Useful for seeing
  if the client may be notified on error.

### response.lastModified

  Return the `Last-Modified` header as a `Date`, if it exists.

### response.lastModified=

  Set the `Last-Modified` header as an appropriate UTC string.
  You can either set it as a `Date` or date string.

```js
ctx.response.lastModified = new Date();
```

### response.etag

  Return the `ETag` header, or `undefined` if it is unset.

### response.etag=

  Set the ETag of a response including the wrapped `"`s.

```js
ctx.response.etag = crypto.createHash('md5').update(ctx.body).digest('hex');
```

### response.vary(field)

  Vary on `field`.

### response.flushHeaders()

  Flush any set headers to the client. This is a proxy for [`res.flushHeaders()`](https://nodejs.org/api/http.html#requestflushheaders)

### response.writable

  A boolean that indicates whether the response is still writable. 

## Trailers

  Trailer fields are sent after the body. Declare them with the `Trailer`
  header, then add them with
  [`ctx.res.addTrailers()`](https://nodejs.org/api/http.html#responseaddtrailersheaders)
  before the response ends. For a stream body, add them in the stream's `end`
  handler when their values depend on the whole body:

```js
app.use(ctx => {
  const start = performance.now();
  const stream = fs.createReadStream('report.csv');
  stream.once('end', () => {
    const dur = (performance.now() - start).toFixed(1);
    ctx.res.addTrailers({ 'Server-Timing': `total;dur=${dur}` });
  });
  ctx.set('Trailer', 'Server-Timing');
  ctx.body = stream;
});
```

  Over HTTP/1.1, trailers can only follow a chunked body. When a response that
  declares `Trailer` is sent, Koa sends it chunked and leaves out
  `Content-Length`. HTTP/2 sends trailers in a final HEADERS frame, so Koa
  leaves those headers as they are.

  Over HTTP/1, HEAD responses, 1xx statuses, statuses without a body such as
  204 and 304, and responses to HTTP/1.0 requests can't carry trailers. Koa
  removes the `Trailer` header from those responses, also when headers are
  flushed early, and sends them as if it was never set.
