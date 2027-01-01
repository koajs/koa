# Contributing to Koa

## Pull requests

Keep each pull request to [one change](https://testing.googleblog.com/2024/07/in-praise-of-small-pull-requests.html).
[Submit unrelated refactors separately](https://google.github.io/eng-practices/review/developer/small-cls.html#separate-out-refactorings).

Keep descriptions and comments short. Explain what changed and why in a sentence or two.
Link to the issue for background.

Aim for one commit per change, including tests and docs.
Group related review edits into one follow-up commit.
Maintainers can [squash commits when merging](https://docs.github.com/en/pull-requests/reference/pull-request-merges#squash-and-merge-your-commits).

Run `npm test` and `npm run lint`.

## Behavior changes and tests

Before changing a test, link to the docs or a maintainer decision that explains the expected behavior.
Never [change an assertion just to match the implementation](https://testing.googleblog.com/2015/01/testing-on-toilet-change-detector-tests.html).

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

Add code comments only when a human explicitly requests them.

## TypeScript

- Keep types simple and explicit. Prefer repetition when it improves clarity.
- Never use `any`. Narrow an `unknown` value with a check like `typeof value === 'string'`.
- Use only [erasable TypeScript syntax](https://www.typescriptlang.org/tsconfig/erasableSyntaxOnly.html).
  Use `type Protocol = 'http' | 'https'`. An `enum` generates runtime code.

## Major releases

When `master` documents an unreleased major version, add a [preview notice](https://docs.readthedocs.com/platform/stable/versions.html#version-warning-notifications)
above [Installation](../Readme.md#installation) linking to the current npm release's README.
Remove the notice in the release commit.

Run `npm run release:major:prerelease` from a stable version to start the next
major's numeric prerelease series. Run `npm run release:prerelease` to increment
an existing prerelease. Run `npm run release -- major` for a stable major
release. Add `-- --release-version` to preview the version.

release-it updates `package.json` and `package-lock.json` and runs the
contributor hook. Review and merge the release changes into the default
branch. Run `npm run contributors -- --check` on the merged commit. If the
credits are stale, run `npm run contributors`, merge the refresh, and recheck.
Tag the checked commit as `v<version>` and push the tag.

The [npm publish workflow](workflows/npm-publish.yml) tests the release tarball
and publishes it using npm trusted publishing. Prereleases publish to `next`.
Stable versions use npm's publishing configuration for the tagged commit.

After npm publishes, open the draft GitHub release for the tag. Review the
generated notes, highlight any migration steps, and publish the draft.
