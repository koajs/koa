'use strict'

import type { ExecOptions, MergeInfo, NpmMetadata, Publication, PullRequest, ReleaseCheck, ReleaseProgress } from './types.ts'

const childProcess: typeof import('node:child_process') = require('node:child_process')
const { createHash }: typeof import('node:crypto') = require('node:crypto')
const fs: typeof import('node:fs') = require('node:fs')
const { dirname, resolve }: typeof import('node:path') = require('node:path')
const timers: typeof import('node:timers/promises') = require('node:timers/promises')
const { parseArgs }: typeof import('node:util') = require('node:util')
const {
  REPOSITORY, MASTER_REFSPEC, RELEASE_COMMANDS, ORIGIN_PATTERN, VERSION_PATTERN, COMMIT_PATTERN,
  PULL_REQUEST_FIELDS, RELEASE_PACKAGE_CHECK, POLL_INTERVAL_MS, MERGE_TIMEOUT_MS,
  NPM_PROPAGATION_TIMEOUT_MS, NPM_POLL_INTERVAL_MS, NPM_REQUEST_TIMEOUT_MS, NPM_FINAL_CHECK_TIMEOUT_MS
}: typeof import('./constants.ts') = require('./constants.ts')

const PRERELEASE_ORDER = new Map<string | undefined, number>([
  [undefined, 0],
  ['alpha', 1],
  ['beta', 2]
])

module.exports = { main, runRelease, verifyRelease, publishRelease }

if (require.main === module) {
  main(process.argv.slice(2), process.env).catch((error: unknown) => {
    process.stderr.write(String(error) + '\n')
    process.exitCode = 1
  })
}

async function main (args: string[], env: NodeJS.ProcessEnv) {
  if (args[0] === 'verify') {
    verifyRelease(env)
    return
  }
  if (args[0] === 'publish') {
    await publishRelease(env)
    return
  }
  await runRelease(args)
}

async function runRelease (args: string[]) {
  const { action, dryRun, requestedVersion, followUp, pre } = parseReleaseArgs(args)
  const current = packageVersion(fs.readFileSync('package.json', 'utf8'))
  const version = planVersion(action, current, requestedVersion, pre)
  if (dryRun) return preview(action, version, followUp)

  checkCheckout()
  const tag = `v${version}`
  const branch = `release/${tag}`
  if (git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`)) throw new Error(`${tag} already exists on origin.`)
  if (action !== 'tag' && localTagCommit(tag)) throw new Error(`${tag} already exists locally.`)

  const commit = action === 'tag' ? findMergedRelease(branch, followUp) : await createReleasePr(branch, version, current)
  await tagRelease(commit, tag, version)
}

function parseReleaseArgs (args: string[]) {
  const options = {
    'dry-run': { type: 'boolean' as const, default: false },
    commit: { type: 'string' as const },
    pre: { type: 'string' as const }
  }
  const normalizedArgs = args.map((arg, index) => {
    const next = args[index + 1] ?? '--'
    const nextIsAction = next !== 'beta' && RELEASE_COMMANDS.has(next)
    const barePre = arg === '--pre' && (next.startsWith('-') || nextIsAction)
    return barePre ? '--pre=undefined' : arg
  })
  const { values, positionals } = parseArgs({ args: normalizedArgs, options, allowPositionals: true })
  const { 'dry-run': dryRun, commit: followUp, pre } = values
  const defaultAction = dryRun ? 'patch' : ''
  const [action = defaultAction, requestedVersion, extra] = positionals
  if (!RELEASE_COMMANDS.has(action)) throw new Error('Choose patch, minor, major, beta or tag after npm run release --.')
  const unexpectedVersion = requestedVersion !== undefined && action !== 'tag'
  if (extra !== undefined || unexpectedVersion) throw new Error('Only tag accepts one version.')
  if (followUp !== undefined) {
    if (action !== 'tag') throw new Error('Only tag accepts --commit.')
    if (!COMMIT_PATTERN.test(followUp)) throw new Error('Expected a full commit SHA after --commit.')
  }
  const supportsPre = action !== 'tag' && action !== 'beta'
  if (pre !== undefined && !supportsPre) throw new Error('Only patch, minor and major accept --pre.')
  return { action, dryRun, requestedVersion, followUp, pre }
}

function planVersion (action: string, current: string, requested?: string, pre?: string) {
  const version = action === 'tag' ? (requested ?? current).replace(/^v/, '') : bumpVersion(action, current, pre)
  if (!VERSION_PATTERN.test(version)) throw new Error(`Unsupported release version ${version}.`)
  const missingPrerelease = pre !== undefined && !version.includes('-')
  if (missingPrerelease) throw new Error('Expected release-it to produce a prerelease version.')
  return version
}

function bumpVersion (action: string, current: string, pre?: string) {
  if (pre !== undefined) {
    const label = pre === 'undefined' ? undefined : pre
    const increment = prereleaseIncrement(action, current, label)
    const flag = label === undefined ? '--preRelease' : `--preRelease=${label}`
    const version = releaseIt([increment, flag, '--no-git', '--release-version'])
    return version
  }
  const prerelease = current.split('+', 1)[0].includes('-')
  const increment = prerelease ? 'prerelease' : 'premajor'
  const args = action === 'beta' ? [increment, '--preRelease=beta'] : [action]
  return releaseIt([...args, '--no-git', '--release-version'])
}

function prereleaseIncrement (action: string, current: string, label?: string) {
  const [, , , , currentLabel, revision] = VERSION_PATTERN.exec(current) ?? []
  const currentOrder = prereleaseOrder(currentLabel)
  const requestedOrder = prereleaseOrder(label)
  const canAdvance = revision !== undefined && requestedOrder >= currentOrder
  if (!canAdvance) return action

  const stable = releaseIt([action, '--no-git', '--release-version'])
  const [base] = current.split('-', 1)
  const increment = stable === base ? 'prerelease' : action
  return increment
}

function preview (action: string, version: string, followUp?: string) {
  if (action !== 'tag') {
    releaseIt([version, '--no-git', '--ci', '--dry-run'], { stdio: 'inherit' })
    process.stdout.write(`Would open release/v${version} and squash-merge it after the package integration check passes.\n`)
  }
  const target = followUp === undefined ? 'the merged release commit' : `commit ${followUp}`
  process.stdout.write(`Would tag ${target} v${version} and push it to trigger publishing.\n`)
}

function checkCheckout () {
  if (!ORIGIN_PATTERN.test(git('remote', 'get-url', 'origin'))) throw new Error(`Expected origin to point to ${REPOSITORY}.`)
  const pushUrls = git('remote', 'get-url', '--push', '--all', 'origin').split('\n')
  if (!pushUrls.every(url => ORIGIN_PATTERN.test(url))) throw new Error(`Expected pushes to go to ${REPOSITORY}.`)
  if (git('branch', '--show-current') !== 'master') throw new Error('Start from master.')
  if (git('status', '--porcelain')) throw new Error('Working tree must be clean.')
  gh('auth', 'status', '--active')
  git('fetch', 'origin', MASTER_REFSPEC)
  if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/master')) throw new Error('Update master first.')
}

async function createReleasePr (branch: string, version: string, current: string) {
  git('switch', '--no-track', '--create', branch)
  const env = { ...process.env, NPM_CONFIG_GIT_TAG_VERSION: 'false' }
  releaseIt([version, '--ci'], { env, stdio: 'inherit' })
  const head = git('rev-parse', 'HEAD')
  const body = `Release koa@${version}. The release command waits for the package integration check and tags the squash commit.`
  const url = gh('pr', 'create', '--repo', REPOSITORY, '--base', 'master', '--head', branch, '--title', `chore(release): v${version}`, '--body', body)
  process.stdout.write(`Waiting for GitHub to allow merging ${url}\n`)
  const commit = await waitForReleasePr(url, head, current)
  git('switch', 'master')
  git('pull', '--ff-only', 'origin', MASTER_REFSPEC)
  return commit
}

async function waitForReleasePr (url: string, head: string, current: string) {
  const deadline = Date.now() + MERGE_TIMEOUT_MS
  let progress: ReleaseProgress = { head, submitted: false }
  while (Date.now() < deadline) {
    const pr: PullRequest = JSON.parse(gh('pr', 'view', url, '--json', PULL_REQUEST_FIELDS))
    progress = await confirmReleasePr(pr, progress)
    if (pr.state === 'MERGED') {
      if (!pr.mergeCommit) throw new Error('The release PR is missing its merge commit.')
      if (packageCheckPassed(pr.statusCheckRollup)) return pr.mergeCommit.oid
    } else {
      progress = advanceReleasePr(url, pr, progress, current)
    }
    await timers.setTimeout(POLL_INTERVAL_MS)
  }
  throw new Error(`Timed out waiting for ${url}. See .github/CONTRIBUTING.md for recovery.`)
}

async function confirmReleasePr (pr: PullRequest, progress: ReleaseProgress) {
  if (pr.baseRefName !== 'master') throw new Error('The release PR no longer targets master.')
  if (pr.state !== 'OPEN' && pr.state !== 'MERGED') throw new Error('The release PR closed without merging.')
  if (pr.mergeStateStatus === 'DIRTY') throw new Error('The release PR has a merge conflict.')
  if (pr.headRefOid === progress.head) return progress
  if (!progress.updating) throw new Error('The release PR head changed.')
  confirmBranchUpdate(pr.headRefOid, progress.head, progress.updating)
  if (pr.state === 'OPEN') {
    git('fetch', 'origin', pr.headRefOid)
    await checkReleaseCredits(pr.headRefOid)
  }
  return { ...progress, head: pr.headRefOid, updating: undefined }
}

function confirmBranchUpdate (head: string, previous: string, base: string) {
  const commit: { parents: { sha: string }[] } = JSON.parse(gh('api', `repos/${REPOSITORY}/commits/${head}`))
  if (commit.parents.length !== 2 || commit.parents[0].sha !== previous) throw new Error('Unexpected release branch update.')
  const mergedBase = commit.parents[1].sha
  if (mergedBase === base) return
  git('fetch', 'origin', MASTER_REFSPEC)
  git('merge-base', '--is-ancestor', base, mergedBase)
  git('merge-base', '--is-ancestor', mergedBase, 'origin/master')
}

function advanceReleasePr (url: string, pr: PullRequest, progress: ReleaseProgress, current: string) {
  if (progress.submitted || progress.updating) return progress
  if (pr.mergeStateStatus === 'BEHIND') {
    gh('pr', 'update-branch', url)
    return { ...progress, updating: pr.baseRefOid }
  }
  if (!packageCheckPassed(pr.statusCheckRollup)) return progress
  if (pr.mergeStateStatus === 'CLEAN' || pr.mergeStateStatus === 'UNSTABLE') {
    git('fetch', 'origin', MASTER_REFSPEC)
    const baseVersion = packageVersion(git('show', 'origin/master:package.json'))
    if (baseVersion !== current) throw new Error(`Master changed from ${current} to ${baseVersion}. Start a new release from master.`)
    gh('pr', 'merge', url, '--squash', '--match-head-commit', progress.head)
    return { ...progress, submitted: true }
  }
  return progress
}

function packageCheckPassed (checks: ReleaseCheck[] | null) {
  const { name, workflowName } = RELEASE_PACKAGE_CHECK
  const check = checks?.filter(check => check.name === name && check.workflowName === workflowName).at(-1)
  if (check?.status !== 'COMPLETED') return false
  if (check.conclusion !== 'SUCCESS') throw new Error(`Release package check failed (${check.conclusion}).`)
  return true
}

function findMergedRelease (branch: string, followUp?: string) {
  const fields = 'mergeCommit,isCrossRepository,statusCheckRollup'
  const output = gh('pr', 'list', '--repo', REPOSITORY, '--state', 'merged', '--base', 'master', '--head', branch, '--json', fields)
  const pulls: (MergeInfo & { isCrossRepository: boolean, statusCheckRollup: ReleaseCheck[] | null })[] = JSON.parse(output)
  const candidates = pulls.filter(pr => !pr.isCrossRepository)
  const commit = candidates[0]?.mergeCommit?.oid
  if (candidates.length !== 1 || !commit) throw new Error(`Expected one merged PR for ${branch}.`)
  if (!packageCheckPassed(candidates[0].statusCheckRollup)) throw new Error('Wait for the Release package check to pass before tagging.')
  if (followUp === undefined) return commit
  git('merge-base', '--is-ancestor', commit, followUp)
  return followUp
}

async function tagRelease (commit: string, tag: string, version: string) {
  if (!COMMIT_PATTERN.test(commit)) throw new Error('Expected a release commit SHA.')
  git('merge-base', '--is-ancestor', commit, 'origin/master')
  const mergedVersion = packageVersion(git('show', `${commit}:package.json`))
  if (mergedVersion !== version) throw new Error('The merged package version differs from the release version.')
  await checkReleaseCredits(commit)
  const existing = localTagCommit(tag)
  if (existing && existing !== commit) throw new Error(`${tag} already points to another commit.`)
  if (!existing) git('tag', '--annotate', tag, '--message', tag, commit)
  git('push', '--no-follow-tags', 'origin', `refs/tags/${tag}`)
}

function localTagCommit (tag: string) {
  const result = childProcess.spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`], { encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status === 1) return undefined
  if (result.status !== 0) throw new Error(`Could not read ${tag}. ${result.stderr.trim()}`)
  return result.stdout.trim()
}

function packageVersion (text: string) {
  const manifest: { version: string } = JSON.parse(text)
  return manifest.version
}

function checkReleaseCredits (commit: string) {
  const contributors: { checkReleaseCredits: (sha: string) => Promise<void> } = require('#contributors/index')
  return contributors.checkReleaseCredits(commit)
}

function releaseIt (args: string[], options?: ExecOptions) {
  const manifest: { bin: Record<string, string> } = require('release-it/package.json')
  const directory = dirname(require.resolve('release-it/package.json'))
  const binary = resolve(directory, manifest.bin['release-it'])
  return run(process.execPath, [binary, ...args], options)
}

function verifyRelease (env: NodeJS.ProcessEnv) {
  const { RELEASE_TAG: tag, DEFAULT_BRANCH: defaultBranch, GITHUB_OUTPUT: output } = env
  const hasMetadata = tag && defaultBranch && output
  if (!hasMetadata) throw new Error('Missing release verification metadata.')

  const { major, prerelease, distTag } = readReleaseManifest(tag)
  const commit = git('rev-parse', 'HEAD')
  const taggedCommit = git('rev-parse', `refs/tags/${tag}^{commit}`)
  if (commit !== taggedCommit) throw new Error(`Tag ${tag} does not point to the checkout.`)

  const maintenanceBranch = prerelease ? undefined : `v${major}.x`
  if (!isOnReleaseBranch(commit, defaultBranch, maintenanceBranch)) {
    throw new Error(`Tag ${tag} must point to a commit on a release branch.`)
  }
  fs.appendFileSync(output, `commit=${commit}\ndist-tag=${distTag}\nprerelease=${prerelease}\n`)
}

function readReleaseManifest (tag: string) {
  const text = fs.readFileSync('package.json', 'utf8')
  const { version, publishConfig }: { version: string, publishConfig?: { tag?: unknown } } = JSON.parse(text)
  const parts = VERSION_PATTERN.exec(version)
  const validRelease = parts && tag === `v${version}`
  if (!validRelease) throw new Error(`Tag ${tag} does not match package version ${version}.`)

  const [, major, , , label, revision] = parts
  const prerelease = revision !== undefined
  // The v2.x branch publishes patches to latest-2 so npm install koa stays on the current major.
  const stableTag = publishConfig?.tag ?? 'latest'
  const prereleaseTag = label ?? 'next'
  const distTag = prerelease ? prereleaseTag : stableTag
  const tagIsString = typeof distTag === 'string'
  const validTag = tagIsString && distTag.length > 0 && !/\s/.test(distTag)
  if (!validTag) throw new Error(`Invalid npm dist-tag: ${JSON.stringify(distTag)}`)
  const release = { major, prerelease, distTag }
  return release
}

function isOnReleaseBranch (commit: string, defaultBranch: string, maintenanceBranch?: string) {
  const branches = maintenanceBranch ? [defaultBranch, maintenanceBranch] : [defaultBranch]
  const onReleaseBranch = branches.some(branch => {
    const ref = `refs/remotes/origin/${branch}`
    const result = childProcess.spawnSync('git', ['merge-base', '--is-ancestor', commit, ref], { stdio: 'ignore' })
    const isAncestor = result.status === 0
    return isAncestor
  })
  return onReleaseBranch
}

async function publishRelease (env: NodeJS.ProcessEnv) {
  const { RELEASE_TAG: tag, RELEASE_COMMIT: commit, DIST_TAG: distTag, TARBALL: tarball, INTEGRITY: integrity } = env
  if (!tag || !commit || !distTag || !tarball || !integrity) throw new Error('Missing release metadata.')
  const version = tag.slice(1)
  if (!tag.startsWith('v') || !VERSION_PATTERN.test(version)) throw new Error(`Invalid release tag ${tag}.`)

  const digest = createHash('sha512').update(fs.readFileSync(tarball)).digest('base64')
  if (`sha512-${digest}` !== integrity) throw new Error('The tarball differs from the tested package.')
  const current = gh('api', `repos/${REPOSITORY}/commits/refs/tags/${tag}`, '--jq', '.sha')
  if (current !== commit) throw new Error(`${tag} no longer points to the tested commit.`)

  const release = { version, distTag, integrity }
  const metadata = await npmMetadata(3)
  if (alreadyPublished(metadata, release)) return
  run('npm', ['publish', resolve(tarball), '--ignore-scripts', '--tag', distTag], { stdio: 'inherit' })
  await waitForNpm(release)
}

function alreadyPublished (metadata: NpmMetadata, release: Publication) {
  const { version, distTag, integrity } = release
  const published = metadata.versions[version]
  const tagged = metadata['dist-tags'][distTag]
  if (published) {
    if (published.dist?.integrity !== integrity) throw new Error(`koa@${version} differs from the release tarball.`)
    const channelIsCurrent = tagged === version || (tagged && isNewer(tagged, version))
    if (!channelIsCurrent) throw new Error(`Update the npm dist-tag ${distTag} to ${version} before retrying.`)
    process.stdout.write(`koa@${version} is already published with the expected integrity.\n`)
    return true
  }
  if (tagged && !isNewer(version, tagged)) throw new Error(`Refusing to move ${distTag} from ${tagged} to ${version}.`)
  return false
}

function isNewer (version: string, current: string) {
  const candidate = versionParts(version)
  const tagged = versionParts(current)
  const difference = candidate.findIndex((part, index) => part !== tagged[index])
  return difference !== -1 && candidate[difference] > tagged[difference]
}

function versionParts (version: string) {
  const parts = VERSION_PATTERN.exec(version)
  if (!parts) throw new Error(`Unsupported version on npm: ${version}.`)
  const [, major, minor, patch, label, revision] = parts
  const order = revision === undefined ? PRERELEASE_ORDER.size : prereleaseOrder(label)
  return [BigInt(major), BigInt(minor), BigInt(patch), BigInt(order), BigInt(revision ?? '0')]
}

function prereleaseOrder (label?: string) {
  const order = PRERELEASE_ORDER.get(label) ?? -1
  return order
}

async function npmMetadata (retries = 0, timeout = NPM_REQUEST_TIMEOUT_MS) {
  const response = await fetchNpmRegistry(retries, timeout)
  if (!response.ok) throw new Error(`Cannot check npm release status (HTTP ${response.status}).`)
  const metadata = await response.json()
  if (!metadata || typeof metadata !== 'object' || !('versions' in metadata) || !('dist-tags' in metadata)) {
    throw new Error('Invalid npm release metadata.')
  }
  return metadata as NpmMetadata
}

async function fetchNpmRegistry (retries: number, timeout: number): Promise<Response> {
  const signal = AbortSignal.timeout(timeout)
  const response = await fetch('https://registry.npmjs.org/koa', {
    headers: { accept: 'application/vnd.npm.install-v1+json' },
    cache: 'no-store',
    signal
  }).catch((error: unknown) => {
    if (retries === 0) throw error
  })
  if (response) {
    const { status } = response
    const transient = status === 408 || status === 429 || status >= 500
    if (retries === 0 || !transient) return response
    await response.body?.cancel().catch(() => undefined)
  }
  await timers.setTimeout(1_000)
  const nextResponse = fetchNpmRegistry(retries - 1, timeout)
  return nextResponse
}

async function waitForNpm (release: Publication) {
  const { version, distTag, integrity } = release
  const deadline = Date.now() + NPM_PROPAGATION_TIMEOUT_MS
  const finalCheckAt = deadline - NPM_FINAL_CHECK_TIMEOUT_MS
  let remaining = NPM_PROPAGATION_TIMEOUT_MS
  while (remaining > 0) {
    const finalCheck = remaining <= NPM_FINAL_CHECK_TIMEOUT_MS
    const budget = finalCheck ? remaining : remaining - NPM_FINAL_CHECK_TIMEOUT_MS
    const timeout = Math.min(budget, NPM_REQUEST_TIMEOUT_MS)
    const metadata = await npmMetadata(0, timeout).catch(() => undefined)
    const published = metadata?.versions[version]
    if (published?.dist?.integrity === integrity && metadata?.['dist-tags'][distTag] === version) return

    if (finalCheck) break
    const delay = Math.min(finalCheckAt - Date.now(), NPM_POLL_INTERVAL_MS)
    if (delay > 0) await timers.setTimeout(delay)
    remaining = deadline - Date.now()
  }
  throw new Error(`npm has not reported the expected tarball on ${distTag} at ${version}.`)
}

function git (...args: string[]) {
  return run('git', args)
}

function gh (...args: string[]) {
  return run('gh', args)
}

function run (command: string, args: string[], options?: ExecOptions) {
  const result = childProcess.execFileSync(command, args, { encoding: 'utf8', ...options })
  return result?.trim() ?? ''
}
