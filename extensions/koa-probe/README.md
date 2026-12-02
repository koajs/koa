# koa-probe — run a Koa app without a port

Drive a [Koa](https://github.com/koajs/koa) application in-process against a synthetic request and get the response back — no `listen()`, no port, no socket.

**Why it was needed**: testing Koa middleware normally means starting a server and making a real HTTP request (`supertest`). That is slow, flaky under parallel tests, and impossible in environments without sockets.

## Usage

```js
const Koa = require('koa')
const probe = require('./extensions/koa-probe')

const app = new Koa()
app.use(ctx => { ctx.body = { ok: true } })

const res = await probe(app, { method: 'GET', url: '/users/1?q=x' })
res.status      // 200
res.headers     // { 'content-type': 'application/json; charset=utf-8', ... }
res.text        // '{"ok":true}'
res.json()      // { ok: true }
```

Options: `method`, `url` (path + query), `headers`, `body` (string or Buffer, sets `content-length`).

## How it works

Koa's `app.callback()` needs a Node `IncomingMessage` and `ServerResponse`. The module provides minimal stand-ins:

- `Readable` stream with `method` / `url` / `headers` / `socket` for the request
- `Writable` stream that collects chunks, plus `setHeader` / `getHeader` / `getHeaderNames` / `writeHead` / `statusCode` for the response

One non-obvious detail: Koa's `ctx.writable` delegates to `res.socket.writable`. The mock socket must therefore expose `writable: true` (and `destroyed: false`), otherwise Koa silently drops the body and error handling skips setting a status.

## Verification

```bash
node --test extensions/koa-probe/probe.test.js   # 8 passed
npm test                                   # 573 passed (565 baseline + 8)
```

Covers text and JSON bodies, explicit status/headers, method/URL/query, request headers, reading a raw request body, the default 404, and thrown errors becoming 500 responses.

## License

MIT — same as Koa.
