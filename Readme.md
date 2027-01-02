<img src="/docs/logo.png" alt="Koa middleware framework for nodejs"/>

  [![discussions][discussions-image]][discussions-url]
  [![NPM version][npm-image]][npm-url]
  [![build status][github-action-image]][github-action-url]
  [![Test coverage][coveralls-image]][coveralls-url]
  [![OpenCollective Backers][backers-image]](#backers)
  [![OpenCollective Sponsors][sponsors-image]](#sponsors)
  [![PR's Welcome][pr-welcoming-image]][pr-welcoming-url]

  Expressive HTTP middleware framework for node.js to make web applications and APIs more enjoyable to write. Koa's middleware stack flows in a stack-like manner, allowing you to perform actions downstream then filter and manipulate the response upstream.

  Only methods that are common to nearly all HTTP servers are integrated directly into Koa's small ~570 SLOC codebase. This
  includes things like content negotiation, normalization of node inconsistencies, redirection, and a few others.

  Koa is not bundled with any middleware.

> `master` previews Koa v4. For the current npm release, see the [Koa v3 README](https://github.com/koajs/koa/blob/v3.x/Readme.md).

## Installation

Koa v4 targets Node.js 22 and runs its tests on Node.js 22, 24, and 26.
Node.js 18 and 20 may still work, but we no longer test them.

Use Node.js 26 to develop Koa.

Install the current stable release.

```sh
npm install koa
```

To try Koa v4, currently in beta:

```sh
npm install koa@beta
```

## Hello Koa

```js
const Koa = require('koa');
const app = new Koa();

// response
app.use(ctx => {
  ctx.body = 'Hello Koa';
});

app.listen(3000);
```

## Public imports

Use `import Koa from 'koa'` or `const Koa = require('koa')`. Both give you the same class.

Koa v4 also supports four direct imports under `koa/lib/`. Each works with or without `.js`.

- `koa/lib/application` exports the Koa class.
- `koa/lib/context`, `koa/lib/request` and `koa/lib/response` export the prototypes Koa uses for each app.

Use `koa/package` or `koa/package.json` to read the package metadata.
All other paths are private, including `koa/lib/only`, `koa/lib/is-stream`, `koa/lib/utils` and `koa/lib/search-params`.

## TypeScript

Koa v4 includes TypeScript declarations. Use `Koa.Context` and `Koa.Middleware` for the default types.
To describe your app's request state and additions to `app.context`, pass both types to `Koa`.

```ts
import Koa from 'koa';

type State = { userId: number };
type Context = { greeting(id: number): string };

const app = new Koa<State, Context>();
app.context.greeting = id => `Hello ${id}`;

app.use(ctx => {
  ctx.state.userId = 42;
  ctx.body = ctx.greeting(ctx.state.userId);
});
```

## Getting started

 - [Kick-Off-Koa](https://github.com/koajs/kick-off-koa) - An intro to Koa via a set of self-guided workshops.
 - [Guide](docs/guide.md) - Go straight to the docs.

## Middleware

Koa is a middleware framework that can take two different kinds of functions as middleware:

  * async function
  * common function

Here is an example of logger middleware with each of the different functions:

### ___async___ functions (node v7.6+)

```js
app.use(async (ctx, next) => {
  const start = Date.now();
  await next();
  const ms = Date.now() - start;
  console.log(`${ctx.method} ${ctx.url} - ${ms}ms`);
});
```

### Common function

```js
// Middleware normally takes two parameters (ctx, next), ctx is the context for one request,
// next is a function that is invoked to execute the downstream middleware. It returns a Promise with a then function for running code after completion.

app.use((ctx, next) => {
  const start = Date.now();
  return next().then(() => {
    const ms = Date.now() - start;
    console.log(`${ctx.method} ${ctx.url} - ${ms}ms`);
  });
});
```

### Koa v1.x Middleware Signature

The middleware signature changed between v1.x and v2.x.  The older signature is deprecated.

**Old signature middleware support has been removed in v3**

Please see the [Migration Guide from v2.x to v3.x](docs/migration-v2-to-v3.md) for information on upgrading from v2.x to v3.x, and the [Migration Guide from v1.x to v2.x](docs/migration-v1-to-v2.md) for information on upgrading from v1.x to v2.x.

## Context, Request and Response

Each middleware receives a Koa `Context` object that encapsulates an incoming
http message and the corresponding response to that message.  `ctx` is often used
as the parameter name for the context object.

```js
app.use(async (ctx, next) => { await next(); });
```

Koa provides a `Request` object as the `request` property of the `Context`.
Koa's `Request` object provides helpful methods for working with
http requests which delegate to an [IncomingMessage](https://nodejs.org/api/http.html#http_class_http_incomingmessage)
from the node `http` module.

Here is an example of checking that a requesting client supports xml.

```js
app.use(async (ctx, next) => {
  ctx.assert(ctx.request.accepts('xml'), 406);
  // equivalent to:
  // if (!ctx.request.accepts('xml')) ctx.throw(406);
  await next();
});
```

Koa provides a `Response` object as the `response` property of the `Context`.
Koa's `Response` object provides helpful methods for working with
http responses which delegate to a [ServerResponse](https://nodejs.org/api/http.html#http_class_http_serverresponse)
.

Koa's pattern of delegating to Node's request and response objects rather than extending them
provides a cleaner interface and reduces conflicts between different middleware and with Node
itself as well as providing better support for stream handling.  The `IncomingMessage` can still be
directly accessed as the `req` property on the `Context` and `ServerResponse` can be directly
accessed as the `res` property on the `Context`.

Here is an example using Koa's `Response` object to stream a file as the response body.

```js
app.use(async (ctx, next) => {
  await next();
  ctx.response.type = 'xml';
  ctx.response.body = fs.createReadStream('really_large.xml');
});
```

The `Context` object also provides shortcuts for methods on its `request` and `response`.  In the prior
examples,  `ctx.type` can be used instead of `ctx.response.type` and `ctx.accepts` can be used
instead of `ctx.request.accepts`.

For more information on `Request`, `Response` and `Context`, see the [Request API Reference](docs/api/request.md),
[Response API Reference](docs/api/response.md) and [Context API Reference](docs/api/context.md).

## Koa Application

The object created when executing `new Koa()` is known as the Koa application object.

The application object is Koa's interface with node's http server and handles the registration
of middleware, dispatching to the middleware from http, default error handling, as well as
configuration of the context, request and response objects.

Learn more about the application object in the [Application API Reference](docs/api/index.md).

## Documentation

 - [Usage Guide](docs/guide.md)
 - [Error Handling](docs/error-handling.md)
 - [Koa for Express Users](docs/koa-vs-express.md)
 - [FAQ](docs/faq.md)
 - [API documentation](docs/api/index.md)

## Troubleshooting

Check the [Troubleshooting Guide](docs/troubleshooting.md) or [Debugging Koa](docs/guide.md#debugging-koa) in
the general Koa guide.

## Running tests

```
$ npm test
```

## Reporting vulnerabilities

To report a security vulnerability, please do not open an issue, as this notifies attackers of the vulnerability. Instead, please email [dead_horse](mailto:heyiyu.deadhorse@gmail.com), [jonathanong](mailto:me@jongleberry.com), and [niftylettuce](mailto:niftylettuce@gmail.com) to disclose.

## Authors

See [AUTHORS](AUTHORS).

Run `npm run contributors` to refresh `AUTHORS` from Git history and the backer
and sponsor lists below from Open Collective. Run `npm run authors`,
`npm run backers`, or `npm run sponsors` to update one list.

Use a full checkout with release tags to backfill older releases.
`npm version <version>` checks credits against the current branch before tagging.
To refresh credits during a manual release, run
`npm_config_git_tag_version=false npm version <version>`.
Include `AUTHORS` and `Readme.md` in the release commit. Publishing uses the credits in the tag.

If Open Collective is unavailable or returns invalid data, `npm version` warns and keeps
the existing backers and sponsors. It still checks or updates `AUTHORS`.
Run `npm run contributors -- --check` to verify all credits without editing files.

## Community

 - [KoaJS Slack Group](https://join.slack.com/t/koa-js/shared_invite/zt-5pjgthmb-1JeKDbByqqcARtlPbtf~vQ)
 - [Badgeboard](https://koajs.github.io/badgeboard) and list of official modules
 - [Examples](https://github.com/koajs/examples)
 - [Middleware](https://github.com/koajs/koa/wiki) list
 - [Wiki](https://github.com/koajs/koa/wiki)
 - [Reddit Community](https://www.reddit.com/r/koajs)
 - [Mailing list](https://groups.google.com/forum/#!forum/koajs)
 - [中文文档 v1.x](https://github.com/guo-yu/koa-guide)
 - [中文文档 v2.x](https://github.com/demopark/koa-docs-Zh-CN)
 - [GitHub Discussions](https://github.com/koajs/koa/discussions)

## Backers

Thank you to everyone who has backed Koa, past and present. [Become a backer](https://opencollective.com/koajs#support).

<!-- backers:start -->
<a href="https://opencollective.com/__acro" rel="sponsored nofollow"><img src="https://images.opencollective.com/__acro/avatar/80.png" alt="Ondřej Machek" height="40"></a>
<a href="https://opencollective.com/ali-bek" rel="sponsored nofollow"><img src="https://images.opencollective.com/ali-bek/avatar/80.png" alt="Ali Bek" height="40"></a>
<a href="https://opencollective.com/alibek-junisbayev" rel="sponsored nofollow"><img src="https://images.opencollective.com/alibek-junisbayev/avatar/80.png" alt="Alibek Junisbayev" height="40"></a>
<a href="https://opencollective.com/andreyrd1" rel="sponsored nofollow"><img src="https://images.opencollective.com/andreyrd1/avatar/80.png" alt="Andrey Radchishin" height="40"></a>
<a href="https://opencollective.com/andreyvital" rel="sponsored nofollow"><img src="https://images.opencollective.com/andreyvital/avatar/80.png" alt="Andrey Vital" height="40"></a>
<a href="https://opencollective.com/andriikostenko" rel="sponsored nofollow"><img src="https://images.opencollective.com/andriikostenko/avatar/80.png" alt="Andrii Kostenko" height="40"></a>
<a href="https://opencollective.com/b12f" rel="sponsored nofollow"><img src="https://images.opencollective.com/b12f/avatar/80.png" alt="b12f" height="40"></a>
<a href="https://opencollective.com/benchociej" rel="sponsored nofollow"><img src="https://images.opencollective.com/benchociej/avatar/80.png" alt="Ben Chociej" height="40"></a>
<a href="https://opencollective.com/brandon-cheng" rel="sponsored nofollow"><img src="https://images.opencollective.com/brandon-cheng/avatar/80.png" alt="Brandon Cheng" height="40"></a>
<a href="https://opencollective.com/chuafai" rel="sponsored nofollow"><img src="https://images.opencollective.com/chuafai/avatar/80.png" alt="Kieve Chua" height="40"></a>
<a href="https://opencollective.com/clonality" rel="sponsored nofollow"><img src="https://images.opencollective.com/clonality/avatar/80.png" alt="Clonality" height="40"></a>
<a href="https://opencollective.com/davidpassarelli" rel="sponsored nofollow"><img src="https://images.opencollective.com/davidpassarelli/avatar/80.png" alt="David Passarelli" height="40"></a>
<a href="https://opencollective.com/fameviso" rel="sponsored nofollow"><img src="https://images.opencollective.com/fameviso/avatar/80.png" alt="FameViso: Trusted Agency to Buy Instagram Followers" height="40"></a>
<a href="https://opencollective.com/florianb" rel="sponsored nofollow"><img src="https://images.opencollective.com/florianb/avatar/80.png" alt="FlorianB" height="40"></a>
<a href="https://opencollective.com/gold-ira-custodians" rel="sponsored nofollow"><img src="https://images.opencollective.com/gold-ira-custodians/avatar/80.png" alt="Gold IRA Custodians" height="40"></a>
<a href="https://opencollective.com/keithito" rel="sponsored nofollow"><img src="https://images.opencollective.com/keithito/avatar/80.png" alt="Keith Ito" height="40"></a>
<a href="https://opencollective.com/m-doi2" rel="sponsored nofollow"><img src="https://images.opencollective.com/m-doi2/avatar/80.png" alt="Masanori Doizaki" height="40"></a>
<a href="https://opencollective.com/marswong" rel="sponsored nofollow"><img src="https://images.opencollective.com/marswong/avatar/80.png" alt="Mars Wong" height="40"></a>
<a href="https://opencollective.com/mattwelke" rel="sponsored nofollow"><img src="https://images.opencollective.com/mattwelke/avatar/80.png" alt="Matt Welke" height="40"></a>
<a href="https://opencollective.com/mayaskme" rel="sponsored nofollow"><img src="https://images.opencollective.com/mayaskme/avatar/80.png" alt="Maxim Yaskevich" height="40"></a>
<a href="https://opencollective.com/me16" rel="sponsored nofollow"><img src="https://images.opencollective.com/me16/avatar/80.png" alt="Dexter Miguel" height="40"></a>
<a href="https://opencollective.com/michael-rotarius" rel="sponsored nofollow"><img src="https://images.opencollective.com/michael-rotarius/avatar/80.png" alt="Michael Rotarius" height="40"></a>
<a href="https://opencollective.com/ojkelly" rel="sponsored nofollow"><img src="https://images.opencollective.com/ojkelly/avatar/80.png" alt="Owen Kelly" height="40"></a>
<a href="https://opencollective.com/oliver11" rel="sponsored nofollow"><img src="https://images.opencollective.com/oliver11/avatar/80.png" alt="Oliver" height="40"></a>
<a href="https://opencollective.com/p4sca1" rel="sponsored nofollow"><img src="https://images.opencollective.com/p4sca1/avatar/80.png" alt="Pascal Sthamer" height="40"></a>
<a href="https://opencollective.com/pablosichert" rel="sponsored nofollow"><img src="https://images.opencollective.com/pablosichert/avatar/80.png" alt="Pablo Sichert" height="40"></a>
<a href="https://opencollective.com/pajk" rel="sponsored nofollow"><img src="https://images.opencollective.com/pajk/avatar/80.png" alt="Pavel Pokorný" height="40"></a>
<a href="https://opencollective.com/sagivfrankel" rel="sponsored nofollow"><img src="https://images.opencollective.com/sagivfrankel/avatar/80.png" alt="Sagiv Frankel" height="40"></a>
<a href="https://opencollective.com/salakar" rel="sponsored nofollow"><img src="https://images.opencollective.com/salakar/avatar/80.png" alt="Mike Diarmid" height="40"></a>
<a href="https://opencollective.com/shinndo" rel="sponsored nofollow"><img src="https://images.opencollective.com/shinndo/avatar/80.png" alt="shinndo" height="40"></a>
<a href="https://opencollective.com/thiago-lagden-magalhaes" rel="sponsored nofollow"><img src="https://images.opencollective.com/thiago-lagden-magalhaes/avatar/80.png" alt="Thiago Lagden Magalhães" height="40"></a>
<a href="https://opencollective.com/tobiaslins" rel="sponsored nofollow"><img src="https://images.opencollective.com/tobiaslins/avatar/80.png" alt="Tobias Lins" height="40"></a>
<a href="https://opencollective.com/tony-han" rel="sponsored nofollow"><img src="https://images.opencollective.com/tony-han/avatar/80.png" alt="Tony Han" height="40"></a>
<a href="https://opencollective.com/udit1" rel="sponsored nofollow"><img src="https://images.opencollective.com/udit1/avatar/80.png" alt="udit" height="40"></a>
<a href="https://opencollective.com/user-9ba9ba64" rel="sponsored nofollow"><img src="https://images.opencollective.com/user-9ba9ba64/avatar/80.png" alt="Yevhenii Vasiuk" height="40"></a>
<a href="https://opencollective.com/webdesserts" rel="sponsored nofollow"><img src="https://images.opencollective.com/webdesserts/avatar/80.png" alt="Web Desserts" height="40"></a>
<a href="https://opencollective.com/wellthapp" rel="sponsored nofollow"><img src="https://images.opencollective.com/wellthapp/avatar/80.png" alt="Wellth" height="40"></a>
<a href="https://opencollective.com/wskn" rel="sponsored nofollow"><img src="https://images.opencollective.com/wskn/avatar/80.png" alt="Sabato Luca Guadagno" height="40"></a>
<a href="https://opencollective.com/yowainwright" rel="sponsored nofollow"><img src="https://images.opencollective.com/yowainwright/avatar/80.png" alt="Jeff Wainwright" height="40"></a>

We also thank those who contributed without a public name.
<!-- backers:end -->

## Sponsors

Thank you to the organizations and funds that have supported Koa. [Become a sponsor](https://opencollective.com/koajs#support).

<!-- sponsors:start -->
<a href="https://announcekit.app/?utm_source=opencollective&amp;utm_medium=sponsor&amp;utm_campaign=link" rel="sponsored nofollow"><img src="https://images.opencollective.com/announcekit/avatar/128.png" alt="AnnounceKit" height="64"></a>
<a href="https://biletaavioni.al/" rel="sponsored nofollow"><img src="https://images.opencollective.com/bileta-avioni/avatar/128.png" alt="Bileta Avioni" height="64"></a>
<a href="https://www.bmqb.com/a/jobs" rel="sponsored nofollow"><img src="https://images.opencollective.com/bmqb/avatar/128.png" alt="bmqb" height="64"></a>
<a href="https://buonanotteimmagini.org/" rel="sponsored nofollow"><img src="https://images.opencollective.com/buonanotte-immagini/avatar/128.png" alt="buonanotte immagini" height="64"></a>
<a href="https://buongiornoimmagine.net/" rel="sponsored nofollow"><img src="https://images.opencollective.com/buongiorno-immagini/avatar/128.png" alt="buongiorno immagini" height="64"></a>
<a href="https://fameviso.com/instagram-auto-likes/" rel="sponsored nofollow"><img src="https://images.opencollective.com/buy-instagram-auto-likes/avatar/128.png" alt="FameViso: Monthly Auto Likes &amp; Automated Instagram Engagement" height="64"></a>
<a href="https://crawlbase.com/" rel="sponsored nofollow"><img src="https://images.opencollective.com/crawlbase/avatar/128.png" alt="Crawlbase" height="64"></a>
<a href="https://www.duohui.cn/" rel="sponsored nofollow"><img src="https://images.opencollective.com/duohui/avatar/128.png" alt="多会" height="64"></a>
<a href="https://www.g2i.co/" rel="sponsored nofollow"><img src="https://images.opencollective.com/g-2-i-inc/avatar/128.png" alt="G2i Inc" height="64"></a>
<a href="https://horoskopishqip.com/" rel="sponsored nofollow"><img src="https://images.opencollective.com/horoskopi/avatar/128.png" alt="Horoskopi" height="64"></a>
<a href="https://kredibankare.al/" rel="sponsored nofollow"><img src="https://images.opencollective.com/kredi/avatar/128.png" alt="Kredi" height="64"></a>
<a href="https://www.motijavor.com/shqiperi/tirane/" rel="sponsored nofollow"><img src="https://images.opencollective.com/moti-ne-tirane/avatar/128.png" alt="Moti ne tirane" height="64"></a>
<a href="https://qiwu.ai/" rel="sponsored nofollow"><img src="https://images.opencollective.com/qiwu-ai/avatar/128.png" alt="Qiwu.ai" height="64"></a>
<a href="https://restpack.io/?utm_source=opencollective&amp;utm_medium=sponsor&amp;utm_campaign=link" rel="sponsored nofollow"><img src="https://images.opencollective.com/restpack/avatar/128.png" alt="Restpack" height="64"></a>
<a href="https://sentry.io/welcome/" rel="sponsored nofollow"><img src="https://images.opencollective.com/sentry/avatar/128.png" alt="Sentry" height="64"></a>
<a href="https://www.seo25.com/" rel="sponsored nofollow"><img src="https://images.opencollective.com/seo25com/avatar/128.png" alt="Web Traffic Booster" height="64"></a>
<a href="https://www.targetedwebtraffic.com/buy/buy-social-media-traffic-and-increase-social-traffic-to-your-site/" rel="sponsored nofollow"><img src="https://images.opencollective.com/social-traffic/avatar/128.png" alt="Social Traffic -Targeted Social Media Traffic" height="64"></a>
<a href="https://targeted-visitors.com/services/" rel="sponsored nofollow"><img src="https://images.opencollective.com/socialcore/avatar/128.png" alt="T-V Services" height="64"></a>
<a href="https://thenextwe.com/" rel="sponsored nofollow"><img src="https://images.opencollective.com/thenextwe/avatar/128.png" alt="TheNextWe" height="64"></a>
<a href="https://opencollective.com/underdogz" rel="sponsored nofollow"><img src="https://images.opencollective.com/underdogz/avatar/128.png" alt="Underdogz Studio" height="64"></a>
<!-- sponsors:end -->

# License

  [MIT](https://github.com/koajs/koa/blob/master/LICENSE)

[npm-image]: https://img.shields.io/npm/v/koa.svg?style=flat-square
[npm-url]: https://www.npmjs.com/package/koa
[github-action-image]: https://github.com/koajs/koa/actions/workflows/node.js.yml/badge.svg
[github-action-url]: https://github.com/koajs/koa/actions/workflows/node.js.yml
[coveralls-image]: https://img.shields.io/codecov/c/github/koajs/koa.svg?style=flat-square
[coveralls-url]: https://codecov.io/github/koajs/koa?branch=master
[backers-image]: https://img.shields.io/badge/backers-41-blue?style=flat-square
[sponsors-image]: https://img.shields.io/badge/sponsors-20-blue?style=flat-square
[discussions-image]: https://img.shields.io/github/discussions/koajs/koa?style=flat-square
[discussions-url]: https://github.com/koajs/koa/discussions
[pr-welcoming-image]: https://img.shields.io/badge/PRs-welcome-brightgreen.svg?style=flat-square
[pr-welcoming-url]: https://github.com/koajs/koa/pull/new
