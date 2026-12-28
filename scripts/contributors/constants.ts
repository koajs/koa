export const AUTHORS_PATH = 'AUTHORS'
export const README = 'Readme.md'

export const GIT = 'git'
export const GIT_OPTIONS = { encoding: 'utf8' } as const
export const SHALLOW_ARGS = ['rev-parse', '--is-shallow-repository'] as const
export const SHALLOW_RESULT = 'true'
export const MAILMAP_ARGS = ['check-mailmap', '--stdin'] as const
export const HEAD_DATE_ARGS = ['log', '-1', '--format=%ct', 'HEAD'] as const
export const SHORTLOG_ARGS = [
  'shortlog', '-sne', '--group=author', '--group=trailer:co-authored-by', 'HEAD'
] as const

export const RELEASE_TAG_ARGS = [
  'for-each-ref', '--format=%(creatordate:unix) %(refname)',
  'refs/tags/v[0-9]*', 'refs/tags/[0-9]*'
] as const

export const LINE_BREAK = /\r?\n/
export const AUTHOR_CONTACT = /^([^<>]+) <([^<>\s]+@[^<>\s]+)>$/
export const AUTHOR_PROFILE = /^([^<>]+) \(https:\/\/github\.com\/([a-z0-9-]+)\)(?: <[^<>\s]+@[^<>\s]+>)*$/i
export const AUTHOR_EMAILS = /<([^<>\s]+@[^<>\s]+)>/g
export const GITHUB_NOREPLY = /^(?:(\d+)\+)?([a-z0-9-]+)@users\.noreply\.github\.com$/i
export const GITHUB_PROFILE = '%s (https://github.com/%s)'
export const CONTACT_TEMPLATE = '%s <%s>'
export const SHORTLOG_COUNT_PREFIX = /^ *\d+\t/gm

export const BOT_NAMES: ReadonlySet<string> = new Set([
  'claude code', 'codex', 'copilot', 'dependabot', 'github copilot',
  'greenkeeper', 'openai codex', 'readmecritic'
])
export const BOT_EMAILS: ReadonlySet<string> = new Set([
  'codex@openai.com', 'copilot@github.com', 'noreply@anthropic.com', 'noreply@openai.com'
])
export const BOT_ACCOUNT = /(?:\[bot\]|-bot)$/i
export const GITHUB_BOT_EMAIL = /(?:\[bot\]|^(?:\d+\+)?(?:copilot|codex))@users\.noreply\.github\.com$/

export const FEED_URL = 'https://opencollective.com/v2/koajs/contributors.json?limit=100&offset=%d'
export const REQUEST_TIMEOUT_MS = 15000
export const FETCH_OPTIONS = { redirect: 'error' } as const
export const PROFILE_URL = 'https://opencollective.com/%s'
export const AVATAR_URL = 'https://images.opencollective.com/%s/avatar/%d.png'
export const HTTPS = 'https:'
export const SORT_LOCALE = 'en'
export const SLUG = /^[\w-]+$/
export const PRIVATE_NAME = /^(anonymous|guest|incognito)$/i
export const NAME_WHITESPACE = /(?:\s|<br\s*\/?>)+/gi

export const SPONSORS = 'sponsors'
export const GROUPS = ['backers', SPONSORS] as const
const backerMarkers = { start: '<!-- backers:start -->', end: '<!-- backers:end -->' }
const sponsorMarkers = { start: '<!-- sponsors:start -->', end: '<!-- sponsors:end -->' }
export const MARKERS = { backers: backerMarkers, sponsors: sponsorMarkers }
export const BADGES = {
  backers: /^\[backers-image\]: .+$/m,
  sponsors: /^\[sponsors-image\]: .+$/m
}
export const BADGE_TEMPLATE = '[%s-image]: https://img.shields.io/badge/%s-%d-blue?style=flat-square'
export const AVATAR_TEMPLATE = '<a href="%s" rel="sponsored nofollow"><img src="%s" alt="%s" height="%d"></a>'
export const ANONYMOUS_THANKS = 'We also thank those who contributed without a public name.'
export const HTML_ENTITIES = [
  ['&', '&amp;'], ['"', '&quot;'], ['<', '&lt;'], ['>', '&gt;']
] as const

const backers = new Set(['INDIVIDUAL'])
const sponsors = new Set(['ORGANIZATION', 'FUND', 'COLLECTIVE'])
export const ACCOUNT_TYPES = { backers, sponsors }
export const AVATAR_SIZE = { backers: 40, sponsors: 64 }

export const ERRORS = {
  shallow: 'Updating authors requires the full Git history',
  pagination: 'Open Collective results changed during pagination',
  page: 'Invalid or empty Open Collective page',
  http: 'Open Collective returned HTTP %d',
  json: 'Invalid Open Collective JSON',
  request: 'Open Collective request failed',
  contribution: 'Invalid Open Collective contribution',
  emptyList: 'Refusing to write an empty %s list',
  missingBadge: 'Missing README badge for %s',
  markers: 'Check README markers for %s'
}
