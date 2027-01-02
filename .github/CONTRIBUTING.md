# Contributing to Koa

Hello, thanks for your interest in Koa! Glad to have you here.

## Methodology

- Less is more. Start with a problem or use case you can show. Use what Koa already has and make the smallest change that helps. [YAGNI](https://martinfowler.com/bliki/Yagni.html)
- Read the existing code and ask why it works the way it does. Show what improved with a test that now passes, a benchmark, or a concrete before-and-after example. [Pragmatic optimization](https://arxiv.org/abs/1912.02071)
- **Parse, Don’t Validate.** Parse raw input once and pass the result through. If several paths check the same header, URL, or option, give them a parsed value they can use directly. Keep state changes explicit and avoid unnecessary mutation. [TypeScript examples](https://cekrem.github.io/posts/parse-dont-validate-typescript/)
- Back up security concerns by describing the affected behavior and its impact.

## Pull requests

Keep each pull request to [one change](https://testing.googleblog.com/2024/07/in-praise-of-small-pull-requests.html).
[Submit unrelated refactors separately](https://google.github.io/eng-practices/review/developer/small-cls.html#separate-out-refactorings).

Keep descriptions and comments short and readable for human. Explain what changed and why in a sentence or two.
Don't flood users with links or code comments. Your work should justify itself.

Aim for one commit per change, including tests. Less is more.
Group related review edits into one follow-up commit.
Maintainers can [squash commits when merging](https://docs.github.com/en/pull-requests/reference/pull-request-merges#squash-and-merge-your-commits).

Run `npm test` and `npm run lint`.

## Behavior changes and tests

Before changing a test, link to the docs or a maintainer decision that explains the expected behavior.
Test observable behavior and skip [change-detector tests](https://testing.googleblog.com/2015/01/testing-on-toilet-change-detector-tests.html).
Use deterministic fixtures and derive time-sensitive dates from a controlled test clock. [Node.js date mocks](https://nodejs.org/api/test.html#dates)
Keep the inputs and expected outcomes that matter visible in each test.

Use [test-driven development (TDD)](https://martinfowler.com/bliki/TestDrivenDevelopment.html) for one behavior at a time.

1. Write the test first. Confirm it fails for the expected reason.
2. Make the smallest fix. Verify the test passes without editing it.
3. Refactor, rerun the tests and update any affected docs.

Include the test command and both results. This example is based on [#2122](https://github.com/koajs/koa/pull/2122).

> Clearing `ctx.querystring` left a trailing `?` in `ctx.url`. The fix removes it and preserves `ctx.originalUrl`.
>
> `npm test -- tests/unit/request/querystring.test.ts` failed before the fix (`/store/shoes?`) and passed after (`/store/shoes`).

## Code

Aim for a 1:1 match by module across `src/`, `lib/` and `tests/unit/`.
For example, edit `src/request.ts` and test it in `tests/unit/request/`.
`npm test` generates `lib/request.js`. Never edit `lib/` by hand.

Probably never add code comments.
You should rarely need to update docs for your change.

## TypeScript

- Keep types simple and explicit. Prefer repetition when it improves clarity.
- Never use `any`. Narrow an `unknown` value with a check like `typeof value === 'string'`.
- Use only [erasable TypeScript syntax](https://www.typescriptlang.org/tsconfig/erasableSyntaxOnly.html).
  Use `type Protocol = 'http' | 'https'`. An `enum` generates runtime code.

## Releasing

Start on a clean, up-to-date `master` with `gh` signed in and `origin` set to
`koajs/koa`. Use a [Node.js version supported by release-it](https://github.com/release-it/release-it#installation).

```sh
npm run release -- major --pre=beta --dry-run
npm run release -- major --pre=beta
```

Use `patch`, `minor`, or `major` with `--pre=beta`, `--pre=alpha`, or
`--pre`. Bare `--pre` starts at a numeric suffix such as `4.0.0-0`.
Repeat the same bump and `--pre` option to advance a prerelease on that version line.
On that line, `--pre=beta` promotes an alpha to its first beta.
Omit `--pre` for a stable release.
Remove any preview notice from the README before releasing the stable major.

The command opens the release PR, waits for the package integration check, and tags the merge.
[Publishing](workflows/npm-publish.yml) puts prereleases on `koa@beta`, `koa@alpha`, or `koa@next`.
Stable releases go live on npm before you review and publish the GitHub draft.

If the command stops, finish the PR from `release/v<version>`. Refresh credits
with `npm run contributors` if the check flags them. From updated `master`, run
`npm run release -- tag <version>` after it merges. If a follow-up PR fixes
credits, append `--commit <sha>` with its merge commit.
