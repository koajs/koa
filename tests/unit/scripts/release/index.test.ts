'use strict'

const { it } = require('node:test')
const assert = require('node:assert/strict')
const childProcess = require('node:child_process')
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const timers = require('node:timers/promises')
const contributors = require('#contributors/index')
const {
  baseCommit, latestBase, originalCommit, updatedCommit, replacedCommit, mergeCommit,
  releaseUrl, masterRefspec, releasePrView,
  stableVersion, nextMajor, betaVersion, nextBeta,
  prereleasePreviews, tagPreviews, invalidReleaseCommands, prereleaseContinuationPreviews,
  tarball, integrity, npmVisibilityDelayMs, npmVerificationBudgetMs, npmSlowRequestMs
} = require('../../../utils/constants.ts')
const { MERGE_TIMEOUT_MS } = require('../../../../scripts/release/constants.ts')
const { main, runRelease, verifyRelease, publishRelease } = require('../../../../scripts/release/index.ts')
const releaseScript = require.resolve('../../../../scripts/release/index.ts')

function releaseCliFixture (t: import('node:test').TestContext) {
  const coverage = resolve('coverage')
  fs.mkdirSync(coverage, { recursive: true })
  const cwd = fs.mkdtempSync(join(coverage, 'release-cli-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'))
  const setVersion = (version: string) => {
    const fixture = { ...manifest, version }
    fs.writeFileSync(join(cwd, 'package.json'), JSON.stringify(fixture))
  }
  const fixture = { cwd, setVersion }
  return fixture
}

function assertReleasePreview (cwd: string, args: readonly string[], version: string) {
  const command = [releaseScript, ...args, '--dry-run']
  const preview = childProcess.execFileSync(process.execPath, command, { cwd, encoding: 'utf8' })
  const tags = Array.from(preview.matchAll(/Would (?:open release\/|tag the merged release commit )(\S+) and /g), match => match[1])
  const tag = `v${version}`
  assert.deepEqual(tags, [tag, tag], preview)
}

it('runs the release command from the shell and reports invalid input', t => {
  const { cwd, setVersion } = releaseCliFixture(t)
  setVersion(stableVersion)
  for (const [args, version] of prereleasePreviews) {
    assertReleasePreview(cwd, args, version)
  }
  for (const [args, message] of tagPreviews) {
    const preview = childProcess.execFileSync(process.execPath, [releaseScript, ...args, '--dry-run'], { cwd, encoding: 'utf8' })
    assert.ok(preview.includes(message), preview)
  }

  const env = { ...process.env, RELEASE_TAG: '' }
  const options = { cwd, encoding: 'utf8', env }
  for (const [args, message] of invalidReleaseCommands) {
    const result = childProcess.spawnSync(process.execPath, [releaseScript, ...args], options)
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stderr, message)
  }
})

it('continues a prerelease within its version line and starts a new line when requested', t => {
  const { cwd, setVersion } = releaseCliFixture(t)
  for (const [current, args, version] of prereleaseContinuationPreviews) {
    setVersion(current)
    assertReleasePreview(cwd, args, version)
  }
})

function integrationCheck (conclusion?: string) {
  const status = conclusion ? 'COMPLETED' : 'IN_PROGRESS'
  return { name: 'Release package', workflowName: 'Node.js CI', status, conclusion }
}

function snapshot (headRefOid: string, mergeStateStatus: string, mergeSha?: string, statusCheckRollup?: ReturnType<typeof integrationCheck>[]) {
  const state = mergeSha ? 'MERGED' : 'OPEN'
  const merge = mergeSha ? { oid: mergeSha } : null
  return JSON.stringify({ headRefOid, baseRefName: 'master', baseRefOid: baseCommit, state, mergeStateStatus, mergeCommit: merge, statusCheckRollup })
}

function mockRelease (t: import('node:test').TestContext, version: string, responses: Record<string, string | string[] | Error>) {
  const read = fs.readFileSync
  t.mock.method(fs, 'readFileSync', (path: string, encoding: BufferEncoding) => {
    if (path === 'package.json') return JSON.stringify({ version })
    return read(path, encoding)
  })
  t.mock.method(childProcess, 'spawnSync', () => ({ status: 1 }))
  t.mock.method(timers, 'setTimeout', async () => undefined)
  t.mock.method(contributors, 'checkReleaseCredits', async () => undefined)
  return t.mock.method(childProcess, 'execFileSync', (command: string, args: string[]) => {
    const label = command === process.execPath ? 'release-it' : command
    const params = command === process.execPath ? args.slice(1) : args
    const createsPr = label === 'gh' && params[0] === 'pr' && params[1] === 'create'
    const body = createsPr ? params.indexOf('--body') : -1
    if (createsPr) assert.ok(body >= 0 && params[body + 1], 'Expected a PR description')
    const keyArgs = body === -1 ? params : params.filter((_, index) => index !== body && index !== body + 1)
    const key = [label, ...keyArgs].join(' ')
    const fixture = responses[key]
    const result = Array.isArray(fixture) ? fixture.shift() : fixture
    if (result instanceof Error) throw result
    assert.notEqual(result, undefined, `Unexpected command ${key}`)
    return result
  })
}

it('previews the first beta and increments an existing beta', async t => {
  await t.test('starts the next major beta', async t => {
    const exec = mockRelease(t, stableVersion, {
      'release-it premajor --preRelease=beta --no-git --release-version': betaVersion,
      [`release-it ${betaVersion} --no-git --ci --dry-run`]: ''
    })
    await runRelease(['beta', '--dry-run'])
    assert.equal(exec.mock.callCount(), 2)
  })
  await t.test('advances the beta on the same version', async t => {
    mockRelease(t, betaVersion, {
      'release-it prerelease --preRelease=beta --no-git --release-version': nextBeta,
      [`release-it ${nextBeta} --no-git --ci --dry-run`]: ''
    })
    await runRelease(['beta', '--dry-run'])
  })
})

it('lets release-it choose the stable version when the current version is a beta', async t => {
  const exec = mockRelease(t, betaVersion, {
    'release-it patch --no-git --release-version': nextMajor,
    'release-it minor --no-git --release-version': nextMajor,
    'release-it major --no-git --release-version': nextMajor,
    [`release-it ${nextMajor} --no-git --ci --dry-run`]: ''
  })
  await runRelease(['patch', '--dry-run'])
  await runRelease(['minor', '--dry-run'])
  await runRelease(['major', '--dry-run'])
  assert.equal(exec.mock.callCount(), 6)
})

function releaseResponses (version: string) {
  const tag = `v${version}`
  const branch = `release/${tag}`
  return {
    'release-it premajor --preRelease=beta --no-git --release-version': version,
    [`release-it ${version} --ci`]: '',
    'git remote get-url origin': 'git@github.com:koajs/koa.git',
    'git remote get-url --push --all origin': 'git@github.com:koajs/koa.git',
    'git branch --show-current': 'master',
    'git status --porcelain': '',
    'gh auth status --active': '',
    [`git fetch origin ${masterRefspec}`]: '',
    'git rev-parse HEAD': originalCommit,
    'git rev-parse origin/master': originalCommit,
    [`git ls-remote --tags origin refs/tags/${tag}`]: '',
    [`git switch --no-track --create ${branch}`]: '',
    [`gh pr create --repo koajs/koa --base master --head ${branch} --title chore(release): ${tag}`]: releaseUrl,
    [`gh pr update-branch ${releaseUrl}`]: '',
    [`gh api repos/koajs/koa/commits/${updatedCommit}`]: JSON.stringify({ parents: [{ sha: originalCommit }, { sha: baseCommit }] }),
    [`git fetch origin ${updatedCommit}`]: '',
    [`gh pr merge ${releaseUrl} --squash --match-head-commit ${updatedCommit}`]: '',
    'git switch master': '',
    [`git pull --ff-only origin ${masterRefspec}`]: '',
    [`git merge-base --is-ancestor ${mergeCommit} origin/master`]: '',
    [`git show ${mergeCommit}:package.json`]: JSON.stringify({ version }),
    [`git tag --annotate ${tag} --message ${tag} ${mergeCommit}`]: '',
    [`git push --no-follow-tags origin refs/tags/${tag}`]: ''
  }
}

function mergedReleaseResponse (version: string, pulls: unknown[]) {
  const list = `gh pr list --repo koajs/koa --state merged --base master --head release/v${version} --json mergeCommit,isCrossRepository,statusCheckRollup`
  return { [list]: JSON.stringify(pulls) }
}

function mergeCandidate (oid: string, statusCheckRollup: ReturnType<typeof integrationCheck>[]) {
  return { isCrossRepository: false, mergeCommit: { oid }, statusCheckRollup }
}

it('checks the checkout and existing tags before starting a release', async t => {
  const unsafe = [
    ['git remote get-url origin', 'git@github.com:example/koa.git', /Expected origin/],
    ['git remote get-url --push --all origin', 'git@github.com:example/koa.git', /Expected pushes/],
    ['git branch --show-current', 'feature', /Start from master/],
    ['git status --porcelain', ' M package.json', /Working tree must be clean/],
    ['git rev-parse origin/master', mergeCommit, /Update master first/],
    [`git ls-remote --tags origin refs/tags/v${betaVersion}`, mergeCommit, /already exists on origin/]
  ] as const
  for (const [command, response, message] of unsafe) {
    await t.test(message.source, async t => {
      mockRelease(t, stableVersion, { ...releaseResponses(betaVersion), [command]: response })
      await assert.rejects(runRelease(['tag', betaVersion]), message)
    })
  }
})

it('waits for package integration and ignores unrelated failures before merging', async t => {
  const unrelated = { ...integrationCheck('FAILURE'), name: 'build (26.x)' }
  const waiting = [
    snapshot(originalCommit, 'BLOCKED', undefined, [integrationCheck('SUCCESS')]),
    snapshot(originalCommit, 'BEHIND'), snapshot(originalCommit, 'BEHIND'),
    snapshot(updatedCommit, 'UNSTABLE', undefined, [unrelated]),
    snapshot(updatedCommit, 'UNSTABLE', undefined, [unrelated, integrationCheck()])
  ]
  const states = [
    ...waiting,
    snapshot(updatedCommit, 'UNSTABLE', undefined, [unrelated, integrationCheck('SUCCESS')]),
    snapshot(updatedCommit, 'UNSTABLE', undefined, [unrelated, integrationCheck('SUCCESS')]),
    snapshot(updatedCommit, 'UNKNOWN', mergeCommit, [integrationCheck('SUCCESS')])
  ]
  const exec = mockRelease(t, stableVersion, {
    ...releaseResponses(betaVersion),
    'release-it major --preRelease=beta --no-git --release-version': betaVersion,
    [releasePrView]: states,
    [`gh api repos/koajs/koa/commits/${updatedCommit}`]: JSON.stringify({ parents: [{ sha: originalCommit }, { sha: latestBase }] }),
    [`git merge-base --is-ancestor ${baseCommit} ${latestBase}`]: '',
    [`git merge-base --is-ancestor ${latestBase} origin/master`]: '',
    'git show origin/master:package.json': JSON.stringify({ version: stableVersion })
  })
  await runRelease(['major', '--pre=beta'])
  const args = exec.mock.calls.map(call => call.arguments[1])
  const merge = args.findIndex(([command, subcommand]) => command === 'pr' && subcommand === 'merge')
  const checks = args.map(([command, subcommand], index) => command === 'pr' && subcommand === 'view' ? index : -1).filter(index => index >= 0)
  const tag = args.findIndex(([command]) => command === 'tag')
  assert.equal(states.length, 0)
  assert.ok(merge > checks[waiting.length] && merge < checks[waiting.length + 1] && tag > checks.at(-1))
  assert.match(args[tag].at(-1), /^[0-9a-f]{40}$/)
  const creditChecks = contributors.checkReleaseCredits.mock.calls.map(call => call.arguments[0])
  assert.deepEqual(creditChecks, [updatedCommit, mergeCommit])
})

it('stops when another release changes the version on master', async t => {
  const exec = mockRelease(t, stableVersion, {
    ...releaseResponses(betaVersion),
    [releasePrView]: snapshot(originalCommit, 'CLEAN', undefined, [integrationCheck('SUCCESS')]),
    'git show origin/master:package.json': JSON.stringify({ version: nextMajor })
  })
  await assert.rejects(runRelease(['beta']), /Start a new release from master/)
  assert.equal(exec.mock.calls.some(call => call.arguments[1][1] === 'merge'), false)
})

it('rejects a replaced PR head without tagging or pushing', async t => {
  await t.test('before requesting a branch update', async t => {
    mockRelease(t, stableVersion, { ...releaseResponses(betaVersion), [releasePrView]: snapshot(replacedCommit, 'CLEAN') })
    await assert.rejects(runRelease(['beta']), /release PR head changed/)
  })
  await t.test('during a requested branch update', async t => {
    mockRelease(t, stableVersion, {
      ...releaseResponses(betaVersion),
      [releasePrView]: [snapshot(originalCommit, 'BEHIND'), snapshot(updatedCommit, 'CLEAN')],
      [`gh api repos/koajs/koa/commits/${updatedCommit}`]: JSON.stringify({ parents: [{ sha: replacedCommit }, { sha: baseCommit }] })
    })
    await assert.rejects(runRelease(['beta']), /Unexpected release branch update/)
  })
})

it('stops before tagging if the release PR stops being eligible', async t => {
  const open = JSON.parse(snapshot(originalCommit, 'CLEAN'))
  const cases = [
    [{ ...open, baseRefName: 'other' }, /no longer targets master/],
    [{ ...open, state: 'CLOSED' }, /closed without merging/],
    [{ ...open, mergeStateStatus: 'DIRTY' }, /merge conflict/],
    [{ ...open, state: 'MERGED' }, /missing its merge commit/]
  ] as const
  for (const [pr, message] of cases) {
    await t.test(message.source, async t => {
      mockRelease(t, stableVersion, { ...releaseResponses(betaVersion), [releasePrView]: JSON.stringify(pr) })
      await assert.rejects(runRelease(['beta']), message)
    })
  }
})

it('times out an unrecoverable wait without tagging the release', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  mockRelease(t, stableVersion, { ...releaseResponses(betaVersion), [releasePrView]: snapshot(originalCommit, 'BLOCKED') })
  timers.setTimeout.mock.mockImplementation(async () => t.mock.timers.tick(MERGE_TIMEOUT_MS))
  await assert.rejects(runRelease(['beta']), /Timed out waiting for/)
})

it('refuses to tag a merged release PR with the wrong package version', async t => {
  const exec = mockRelease(t, betaVersion, {
    ...releaseResponses(betaVersion),
    ...mergedReleaseResponse(betaVersion, [mergeCandidate(mergeCommit, [integrationCheck('SUCCESS')])]),
    [`git show ${mergeCommit}:package.json`]: JSON.stringify({ version: nextBeta })
  })
  await assert.rejects(runRelease(['tag', betaVersion]), /merged package version differs/)
  assert.equal(exec.mock.calls.some(call => ['tag', 'push'].includes(call.arguments[1][0])), false)
})

it('stops before merging when an update brings in uncredited contributors', async t => {
  const states = [snapshot(originalCommit, 'BEHIND'), snapshot(updatedCommit, 'CLEAN')]
  const exec = mockRelease(t, stableVersion, { ...releaseResponses(betaVersion), [releasePrView]: states })
  contributors.checkReleaseCredits.mock.mockImplementation(async () => { throw new Error('Stale credits') })
  await assert.rejects(runRelease(['beta']), /Stale credits/)
  const calls = exec.mock.calls.map(call => call.arguments[1].slice(0, 2).join(' '))
  assert.ok(calls.includes('pr update-branch'))
  assert.ok(!calls.includes('pr merge'))
  assert.equal(contributors.checkReleaseCredits.mock.calls[0].arguments[0], updatedCommit)
})

it('checks credits on the squash commit before tagging a recovered release', async t => {
  const exec = mockRelease(t, betaVersion, {
    ...releaseResponses(betaVersion), ...mergedReleaseResponse(betaVersion, [mergeCandidate(mergeCommit, [integrationCheck('SUCCESS')])])
  })
  contributors.checkReleaseCredits.mock.mockImplementation(async () => { throw new Error('Stale credits') })
  await assert.rejects(runRelease(['tag', betaVersion]), /Stale credits/)
  assert.equal(contributors.checkReleaseCredits.mock.calls[0].arguments[0], mergeCommit)
  assert.equal(exec.mock.calls.some(call => ['tag', 'push'].includes(call.arguments[1][0])), false)
})

it('can tag a merged credit fix that follows the release PR', async t => {
  const candidate = mergeCandidate(mergeCommit, [integrationCheck('SUCCESS')])
  const ancestry = `git merge-base --is-ancestor ${mergeCommit} ${updatedCommit}`
  const tag = `v${betaVersion}`
  const responses = {
    ...releaseResponses(betaVersion),
    ...mergedReleaseResponse(betaVersion, [candidate]),
    [ancestry]: '',
    [`git merge-base --is-ancestor ${updatedCommit} origin/master`]: '',
    [`git show ${updatedCommit}:package.json`]: JSON.stringify({ version: betaVersion }),
    [`git tag --annotate ${tag} --message ${tag} ${updatedCommit}`]: ''
  }
  const args = ['tag', betaVersion, '--commit', updatedCommit]

  await t.test('checks credits on the follow-up commit', async t => {
    mockRelease(t, betaVersion, responses)
    await runRelease(args)
    assert.equal(contributors.checkReleaseCredits.mock.calls[0].arguments[0], updatedCommit)
  })

  await t.test('rejects a commit outside the release history', async t => {
    const unrelated = new Error('Commit does not follow the merged release')
    const exec = mockRelease(t, betaVersion, { ...responses, [ancestry]: unrelated })
    await assert.rejects(runRelease(args), unrelated)
    assert.equal(exec.mock.calls.some(call => ['tag', 'push'].includes(call.arguments[1][0])), false)
  })
})

it('recovers only a merged release with a passing package check', async t => {
  const valid = mergeCandidate(mergeCommit, [integrationCheck('SUCCESS')])
  const cases = [
    [[{ ...valid, isCrossRepository: true }], /Expected one merged PR/],
    [[{ ...valid, mergeCommit: null }], /Expected one merged PR/],
    [[mergeCandidate('unknown', valid.statusCheckRollup)], /Expected a release commit SHA/],
    [[mergeCandidate(mergeCommit, [integrationCheck()])], /Wait for the Release package check/],
    [[mergeCandidate(mergeCommit, [integrationCheck('FAILURE')])], /Release package check failed/]
  ] as const
  for (const [pulls, message] of cases) {
    await t.test(message.source, async t => {
      mockRelease(t, betaVersion, { ...releaseResponses(betaVersion), ...mergedReleaseResponse(betaVersion, [...pulls]) })
      await assert.rejects(runRelease(['tag', betaVersion]), message)
    })
  }
})

it('retries pushing the release tag only when the local tag matches the merged commit', async t => {
  const candidate = mergeCandidate(mergeCommit, [integrationCheck('SUCCESS')])
  const exec = mockRelease(t, stableVersion, { ...releaseResponses(betaVersion), ...mergedReleaseResponse(betaVersion, [candidate]) })
  const tag = childProcess.spawnSync.mock

  tag.mockImplementation(() => ({ error: new Error('Git could not start') }))
  await assert.rejects(runRelease(['tag', betaVersion]), /Git could not start/)
  tag.mockImplementation(() => ({ status: 128, stderr: 'Invalid ref' }))
  await assert.rejects(runRelease(['tag', betaVersion]), /Could not read .*Invalid ref/)
  tag.mockImplementation(() => ({ status: 0, stdout: replacedCommit }))
  await assert.rejects(runRelease(['beta']), /already exists locally/)
  await assert.rejects(runRelease(['tag', betaVersion]), /already points to another commit/)
  tag.mockImplementation(() => ({ status: 0, stdout: `${mergeCommit}\n` }))
  await runRelease(['tag', betaVersion])

  const gitWrites = exec.mock.calls.map(call => call.arguments[1][0]).filter(command => ['tag', 'push'].includes(command))
  assert.deepEqual(gitWrites, ['push'])
})

function mockReleaseVerification (t: import('node:test').TestContext, options: {
  version: string, branch: string, configuredTag?: string, taggedCommit?: string
}) {
  const { version, branch, configuredTag, taggedCommit } = options
  const publishConfig = { tag: configuredTag }
  const contents = JSON.stringify({ version, publishConfig })
  const tagTarget = taggedCommit ?? mergeCommit
  t.mock.method(fs, 'readFileSync', () => contents)
  t.mock.method(childProcess, 'execFileSync', (command: string, args: string[]) => {
    assert.equal(command, 'git')
    if (args[1] === 'HEAD') return mergeCommit
    assert.deepEqual(args, ['rev-parse', `refs/tags/v${version}^{commit}`])
    return tagTarget
  })
  t.mock.method(childProcess, 'spawnSync', (command: string, args: string[]) => {
    assert.equal(command, 'git')
    assert.deepEqual(args.slice(0, 3), ['merge-base', '--is-ancestor', mergeCommit])
    const status = args[3] === `refs/remotes/origin/${branch}` ? 0 : 1
    const result = { status }
    return result
  })
  const append = t.mock.method(fs, 'appendFileSync', () => undefined)
  return append
}

function verificationEnv (version: string) {
  const tag = `v${version}`
  const env = { RELEASE_TAG: tag, DEFAULT_BRANCH: 'master', GITHUB_OUTPUT: 'output' }
  return env
}

it('verifies release branches and writes the npm channel to GitHub Actions', async t => {
  const cases = [
    [nextMajor, 'master', undefined, 'latest', false],
    ['2.16.4', 'v2.x', 'latest-2', 'latest-2', false],
    [betaVersion, 'master', undefined, 'beta', true],
    [`${nextMajor}-alpha.0`, 'master', undefined, 'alpha', true],
    [`${nextMajor}-0`, 'master', undefined, 'next', true]
  ] as const
  for (const [version, branch, configuredTag, channel, prerelease] of cases) {
    await t.test(version, t => {
      const append = mockReleaseVerification(t, { version, branch, configuredTag })
      verifyRelease(verificationEnv(version))
      const outputs = `commit=${mergeCommit}\ndist-tag=${channel}\nprerelease=${prerelease}\n`
      assert.deepEqual(append.mock.calls[0].arguments, ['output', outputs])
    })
  }
})

it('rejects invalid release metadata before setting workflow outputs', async t => {
  const cases = [
    [nextMajor, betaVersion, 'master', undefined, mergeCommit, /does not match package version/],
    ['8.0.0-rc.0', '8.0.0-rc.0', 'master', undefined, mergeCommit, /does not match package version/],
    [nextMajor, nextMajor, 'master', 'bad tag', mergeCommit, /Invalid npm dist-tag/],
    [nextMajor, nextMajor, 'master', undefined, replacedCommit, /does not point to the checkout/],
    [betaVersion, betaVersion, 'v8.x', undefined, mergeCommit, /must point to a commit on a release branch/]
  ] as const
  for (const [version, requested, branch, configuredTag, taggedCommit, message] of cases) {
    await t.test(message.source, t => {
      const append = mockReleaseVerification(t, { version, branch, configuredTag, taggedCommit })
      assert.throws(() => verifyRelease(verificationEnv(requested)), message)
      assert.equal(append.mock.callCount(), 0)
    })
  }
})

function npmMetadata (distTag: string, version: string, publishedIntegrity = integrity) {
  return { 'dist-tags': { [distTag]: version }, versions: { [version]: { dist: { integrity: publishedIntegrity } } } }
}

function mockPublish (t: import('node:test').TestContext, ...responses: unknown[]) {
  t.mock.method(fs, 'readFileSync', () => tarball)
  t.mock.method(globalThis, 'fetch', async () => {
    assert.ok(responses.length, 'Unexpected registry request')
    const response = responses.shift()
    if (response instanceof Error) throw response
    return response instanceof Response ? response : Response.json(response)
  })
  return t.mock.method(childProcess, 'execFileSync', (command: string) => {
    if (command === 'gh') return mergeCommit
    assert.equal(command, 'npm')
    return ''
  })
}

function publication (version: string, distTag: string) {
  return { RELEASE_TAG: `v${version}`, RELEASE_COMMIT: mergeCommit, DIST_TAG: distTag, TARBALL: 'koa.tgz', INTEGRITY: integrity }
}

it('publishes stable and prerelease versions to their own npm channels', async t => {
  const cases = [
    ['latest', '3.9.0', 'latest', '3.10.0'],
    ['latest', '3.3.1', 'beta', '4.0.0-beta.0'],
    ['beta', '4.0.0-beta.9', 'beta', '4.0.0-beta.10'],
    ['alpha', '4.0.0-alpha.9', 'alpha', '4.0.0-alpha.10'],
    ['next', '4.0.0-9', 'next', '4.0.0-10']
  ]
  for (const [currentTag, current, tag, version] of cases) {
    await t.test(version, async t => {
      const exec = mockPublish(t, npmMetadata(currentTag, current), npmMetadata(tag, version))
      await publishRelease(publication(version, tag))
      const [command, args] = exec.mock.calls[1].arguments
      assert.equal(command, 'npm')
      assert.equal(args[0], 'publish')
      assert.deepEqual(args.slice(-2), ['--tag', tag])
    })
  }
})

it('skips republishing the same artifact and rejects a different one', async t => {
  const release = publication('4.0.0', 'latest')
  const exec = mockPublish(t, npmMetadata('latest', '4.0.0'), npmMetadata('latest', '4.0.0', 'sha512-other'))
  await main(['publish'], release)
  await assert.rejects(publishRelease(release), /differs from the release tarball/)
  assert.deepEqual(exec.mock.calls.map(call => call.arguments[0]), ['gh', 'gh'])
})

it('finishes an already published release only when its npm channel has caught up', async t => {
  const release = publication(nextBeta, 'beta')
  const published = npmMetadata('beta', nextBeta)
  const stale = { ...published, 'dist-tags': { beta: betaVersion } }
  const missing = { ...published, 'dist-tags': {} }
  const ahead = { ...published, 'dist-tags': { beta: `${nextMajor}-beta.2` } }
  const exec = mockPublish(t, stale, missing, ahead)

  await assert.rejects(publishRelease(release), /Update the npm dist-tag beta/)
  await assert.rejects(publishRelease(release), /Update the npm dist-tag beta/)
  await publishRelease(release)
  assert.deepEqual(exec.mock.calls.map(call => call.arguments[0]), ['gh', 'gh', 'gh'])
})

it('refuses to publish a beta over a newer beta', async t => {
  const exec = mockPublish(t, npmMetadata('beta', '4.0.0-beta.10'))
  await assert.rejects(publishRelease(publication('4.0.0-beta.9', 'beta')), /Refusing to move beta/)
  assert.equal(exec.mock.callCount(), 1)
})

it('retries an unavailable registry before publishing', async t => {
  t.mock.method(timers, 'setTimeout', async () => undefined)
  const unavailable = new Response('', { status: 503 })
  const offline = new TypeError('Registry is unreachable')
  const exec = mockPublish(t, unavailable, offline, npmMetadata('latest', stableVersion), offline, npmMetadata('latest', nextMajor))
  await publishRelease(publication(nextMajor, 'latest'))
  assert.deepEqual(exec.mock.calls.map(call => call.arguments[0]), ['gh', 'npm'])
})

it('rejects invalid release tags and changed artifacts before contacting npm', async t => {
  const release = publication(betaVersion, 'beta')
  const exec = mockPublish(t)
  await assert.rejects(publishRelease({ ...release, RELEASE_TAG: betaVersion }), /Invalid release tag/)
  await assert.rejects(publishRelease({ ...release, INTEGRITY: `${integrity}-incorrect` }), /tarball differs/)
  exec.mock.mockImplementation(() => replacedCommit)
  await assert.rejects(publishRelease(release), /no longer points to the tested commit/)
  assert.deepEqual(exec.mock.calls.map(call => call.arguments[0]), ['gh'])
})

it('fails before publishing when the registry response cannot be trusted', async t => {
  const cases = [
    [new Response('', { status: 403 }), /HTTP 403/],
    [null, /Invalid npm release metadata/],
    [{ 'dist-tags': {} }, /Invalid npm release metadata/],
    [{ versions: {} }, /Invalid npm release metadata/],
    [npmMetadata('beta', `${nextMajor}-rc.0`), /Unsupported version on npm/]
  ] as const
  for (const [response, message] of cases) {
    await t.test(message.source, async t => {
      const exec = mockPublish(t, response)
      await assert.rejects(publishRelease(publication(betaVersion, 'beta')), message)
      assert.deepEqual(exec.mock.calls.map(call => call.arguments[0]), ['gh'])
    })
  }
})

function mockPropagationClock (t: import('node:test').TestContext) {
  const apis: ['Date'] = ['Date']
  t.mock.timers.enable({ apis, now: 0 })
  t.mock.method(timers, 'setTimeout', (delay: number) => {
    t.mock.timers.tick(delay)
  })
}

it('waits for a delayed npm dist-tag after publishing once', async t => {
  mockPropagationClock(t)
  const before = npmMetadata('beta', betaVersion)
  const published = npmMetadata('beta', nextBeta)
  const staleChannel = { ...published, 'dist-tags': before['dist-tags'] }
  const exec = mockPublish(t)
  globalThis.fetch.mock.mockImplementation(() => {
    const metadata = Date.now() >= npmVisibilityDelayMs ? published : staleChannel
    const response = Promise.resolve(Response.json(metadata))
    return response
  })
  const initialResponse = Promise.resolve(Response.json(before))
  globalThis.fetch.mock.mockImplementationOnce(() => initialResponse)

  await publishRelease(publication(nextBeta, 'beta'))
  assert.deepEqual(exec.mock.calls.map(call => call.arguments[0]), ['gh', 'npm'])
})

it('fails when npm accepts the tarball but the requested channel never moves', async t => {
  mockPropagationClock(t)
  const before = npmMetadata('latest', stableVersion)
  const staleChannel = { ...npmMetadata('latest', nextMajor), 'dist-tags': before['dist-tags'] }
  const exec = mockPublish(t)
  globalThis.fetch.mock.mockImplementation(async () => Response.json(staleChannel))
  globalThis.fetch.mock.mockImplementationOnce(async () => Response.json(before))
  await assert.rejects(publishRelease(publication(nextMajor, 'latest')), /npm has not reported the expected tarball on latest/)
  assert.deepEqual(exec.mock.calls.map(call => call.arguments[0]), ['gh', 'npm'])
})

it('counts slow registry requests against the npm verification budget', async t => {
  mockPropagationClock(t)
  let requestTimeout = 0
  t.mock.method(AbortSignal, 'timeout', (delay: number) => {
    requestTimeout = delay
    const { signal } = new AbortController()
    return signal
  })
  const before = npmMetadata('latest', stableVersion)
  const initialResponse = Promise.resolve(Response.json(before))
  const timeoutError = new Error('Registry request timed out')
  const exec = mockPublish(t)
  globalThis.fetch.mock.mockImplementation(() => {
    const elapsed = Math.min(requestTimeout, npmSlowRequestMs)
    t.mock.timers.tick(elapsed)
    const response = Promise.reject(timeoutError)
    return response
  })
  globalThis.fetch.mock.mockImplementationOnce(() => initialResponse)

  await assert.rejects(publishRelease(publication(nextMajor, 'latest')), /npm has not reported the expected tarball on latest/)
  assert.equal(Date.now(), npmVerificationBudgetMs)
  assert.ok(requestTimeout < npmSlowRequestMs)
  assert.deepEqual(exec.mock.calls.map(call => call.arguments[0]), ['gh', 'npm'])
})
