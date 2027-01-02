'use strict'

const { createHash } = require('node:crypto')

const commitId = (label: string) => createHash('sha1').update(label).digest('hex')

const baseCommit = commitId('base')
const latestBase = commitId('advanced base')
const originalCommit = commitId('original release head')
const updatedCommit = commitId('updated release head')
const replacedCommit = commitId('replaced release head')
const mergeCommit = commitId('merged release')
const releaseUrl = 'https://github.com/koajs/koa/pull/1'
const masterRefspec = 'refs/heads/master:refs/remotes/origin/master'
const releasePrView = `gh pr view ${releaseUrl} --json headRefOid,baseRefName,baseRefOid,state,mergeStateStatus,mergeCommit,statusCheckRollup`

const stableVersion = '7.6.5'
const nextMajor = '8.0.0'
const betaVersion = `${nextMajor}-beta.0`
const nextBeta = `${nextMajor}-beta.1`

const prereleasePreviews = [
  [['major', '--pre=beta'], betaVersion],
  [['major', '--pre', 'beta'], betaVersion],
  [['minor', '--pre=alpha'], '7.7.0-alpha.0'],
  [['major', '--pre'], `${nextMajor}-0`],
  [['--pre', 'major'], `${nextMajor}-0`],
  [['patch', '--pre=undefined'], '7.6.6-0']
] as const

const tagPreviews = [
  [['tag'], `Would tag the merged release commit v${stableVersion}`],
  [['tag', '--commit', updatedCommit], `Would tag commit ${updatedCommit} v${stableVersion}`]
] as const

const invalidReleaseCommands = [
  [[], /Choose patch, minor, major, beta or tag/],
  [['patch', stableVersion], /Only tag accepts one version/],
  [['tag', 'invalid', '--dry-run'], /Unsupported release version invalid/],
  [['major', '--pre=rc'], /Unsupported release version .*rc/],
  [['major', '--pre=false'], /Expected release-it to produce a prerelease version/],
  [['tag', '--pre=beta'], /Only patch, minor and major accept --pre/],
  [['beta', '--commit', updatedCommit], /Only tag accepts --commit/],
  [['tag', '--commit', 'HEAD'], /Expected a full commit SHA/],
  [['verify'], /Missing release verification metadata/],
  [['publish'], /Missing release metadata/]
] as const

const prereleaseContinuationPreviews = [
  ['4.0.0-alpha.0', ['major', '--pre=alpha'], '4.0.0-alpha.1'],
  ['4.0.0-alpha.3', ['major', '--pre=beta'], '4.0.0-beta.0'],
  ['4.0.0-alpha.0', ['major', '--pre'], '5.0.0-0'],
  ['4.0.0-0', ['major', '--pre'], '4.0.0-1'],
  ['4.0.0-0', ['major', '--pre=alpha'], '4.0.0-alpha.0'],
  ['4.0.0-beta.3', ['major', '--pre=alpha'], '5.0.0-alpha.0'],
  ['4.1.0-alpha.0', ['major', '--pre=beta'], '5.0.0-beta.0'],
  ['4.1.0-alpha.0', ['major', '--pre=alpha'], '5.0.0-alpha.0'],
  ['4.0.0-rc.0', ['major', '--pre=alpha'], '5.0.0-alpha.0']
] as const

const tarball = Buffer.from('tested tarball')
const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`
const npmVisibilityDelayMs = 175_000
const npmVerificationBudgetMs = 180_000
const npmSlowRequestMs = 9_500

module.exports = {
  baseCommit, latestBase, originalCommit, updatedCommit, replacedCommit, mergeCommit,
  releaseUrl, masterRefspec, releasePrView,
  stableVersion, nextMajor, betaVersion, nextBeta,
  prereleasePreviews, tagPreviews, invalidReleaseCommands, prereleaseContinuationPreviews,
  tarball, integrity, npmVisibilityDelayMs, npmVerificationBudgetMs, npmSlowRequestMs
}
