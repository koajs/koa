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
  PULL_REQUEST_FIELDS, RELEASE_PACKAGE_CHECK, POLL_INTERVAL_MS, MERGE_TIMEOUT_MS
}: typeof import('./constants.ts') = require('./constants.ts')

module.exports = { runRelease, publishRelease }

if (require.main === module) {
  const args = process.argv.slice(2)
  const task = args[0] === 'publish' ? publishRelease(process.env) : runRelease(args)
  task.catch((error: unknown) => {
    process.stderr.write(String(error) + '\n')
    process.exitCode = 1
  })
}

async function runRelease (args: string[]) {
  const { action, dryRun, requestedVersion, followUp } = parseReleaseArgs(args)
  const current = packageVersion(fs.readFileSync('package.json', 'utf8'))
  const version = planVersion(action, current, requestedVersion)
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
  const options = { 'dry-run': { type: 'boolean' as const, default: false }, commit: { type: 'string' as const } }
  const { values, positionals } = parseArgs({ args, options, allowPositionals: true })
  const { 'dry-run': dryRun, commit: followUp } = values
  const defaultAction = dryRun ? 'patch' : ''
  const [action = defaultAction, requestedVersion, extra] = positionals
  if (!RELEASE_COMMANDS.has(action)) throw new Error('Choose patch, minor, major, beta or tag after npm run release --.')
  const unexpectedVersion = requestedVersion !== undefined && action !== 'tag'
  if (extra !== undefined || unexpectedVersion) throw new Error('Only tag accepts one version.')
  if (followUp !== undefined) {
    if (action !== 'tag') throw new Error('Only tag accepts --commit.')
    if (!COMMIT_PATTERN.test(followUp)) throw new Error('Expected a full commit SHA after --commit.')
  }
  return { action, dryRun, requestedVersion, followUp }
}

function planVersion (action: string, current: string, requested?: string) {
  const version = action === 'tag' ? (requested ?? current).replace(/^v/, '') : bumpVersion(action, current)
  if (!VERSION_PATTERN.test(version)) throw new Error('Expected a stable or beta version.')
  return version
}

function bumpVersion (action: string, current: string) {
  const prerelease = current.split('+', 1)[0].includes('-')
  if (prerelease && (action === 'patch' || action === 'minor')) {
    throw new Error('Use npm run release -- major to promote a beta to stable.')
  }
  const increment = prerelease ? 'prerelease' : 'premajor'
  const args = action === 'beta' ? [increment, '--preRelease=beta'] : [action]
  return releaseIt([...args, '--no-git', '--release-version'])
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
  if (!VERSION_PATTERN.test(version)) throw new Error(`Unsupported version on npm: ${version}.`)
  const [major, minor, patch, beta] = version.split(/\.|-beta\./)
  const stable = beta === undefined ? 1n : 0n
  return [BigInt(major), BigInt(minor), BigInt(patch), stable, BigInt(beta ?? '0')]
}

async function npmMetadata (retries = 0) {
  const response = await fetchNpmRegistry(retries)
  if (!response.ok) throw new Error(`Cannot check npm release status (HTTP ${response.status}).`)
  const metadata = await response.json()
  if (!metadata || typeof metadata !== 'object' || !('versions' in metadata) || !('dist-tags' in metadata)) {
    throw new Error('Invalid npm release metadata.')
  }
  return metadata as NpmMetadata
}

async function fetchNpmRegistry (retries: number): Promise<Response> {
  const response = await fetch('https://registry.npmjs.org/koa', {
    headers: { accept: 'application/vnd.npm.install-v1+json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000)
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
  return fetchNpmRegistry(retries - 1)
}

async function waitForNpm (release: Publication) {
  const { version, distTag, integrity } = release
  for (const delay of [0, 5_000, 10_000, 15_000, 20_000]) {
    if (delay) await timers.setTimeout(delay)
    const metadata = await npmMetadata().catch(() => undefined)
    const published = metadata?.versions[version]
    if (published?.dist?.integrity === integrity && metadata?.['dist-tags'][distTag] === version) return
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
