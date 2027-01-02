import childProcess from 'node:child_process'
import { format, isDeepStrictEqual } from 'node:util'
import {
  GIT, GIT_OPTIONS, SHALLOW_ARGS, SHALLOW_RESULT, MAILMAP_ARGS, COMMIT_DATE_ARGS, SHORTLOG_ARGS, RELEASE_TAG_ARGS,
  LINE_BREAK, AUTHOR_CONTACT, AUTHOR_PROFILE, AUTHOR_EMAILS, SHORTLOG_COUNT_PREFIX, GITHUB_PROFILE, CONTACT_TEMPLATE,
  BOT_NAMES, BOT_EMAILS, BOT_ACCOUNT, GITHUB_BOT_EMAIL, GITHUB_NOREPLY,
  FEED_URL, REQUEST_TIMEOUT_MS, FETCH_OPTIONS, PROFILE_URL, AVATAR_URL, HTTPS, SORT_LOCALE,
  ACCOUNT_TYPES, SPONSORS, GROUPS, NAME_WHITESPACE, PRIVATE_NAME, SLUG,
  MARKERS, BADGES, BADGE_TEMPLATE, AVATAR_SIZE, AVATAR_TEMPLATE, ANONYMOUS_THANKS, HTML_ENTITIES, ERRORS
} from '#contributors/constants'

type Group = typeof GROUPS[number]

interface Account {
  name: string
  slug: string
  type: string
  website?: string | null
}

interface ContributorPage {
  offset: number
  totalCount: number
  nodes: Array<{ account: Account, totalDonations: { value: number } }>
}

export class OpenCollectiveUnavailable extends Error {}

export function refreshAuthors (input: string, commit?: string) {
  const { execFileSync } = childProcess
  const shallow = execFileSync(GIT, SHALLOW_ARGS, GIT_OPTIONS)
  if (shallow.trim() === SHALLOW_RESULT) throw new Error(ERRORS.shallow)

  const mailmap = commit ? commitMailmapArgs(commit) : []
  const { previous, mappedAliases } = mapAuthors(input, mailmap)
  const revision = commit ?? 'HEAD'
  const tags = releaseTags(revision)
  const log = execFileSync(GIT, [...mailmap, ...SHORTLOG_ARGS, revision, ...tags], GIT_OPTIONS)
  const history = log.replace(SHORTLOG_COUNT_PREFIX, '')
  const authors = credits(previous, history, mappedAliases)
  return authors
}

export function credits (previous: string, history: string, mappedAliases = '') {
  const saved = new Set(previous.split(LINE_BREAK))
  const lines = [...saved, ...history.split(LINE_BREAK)]
  const { conflicts, paired } = githubLogins(lines)
  const { authors, aliases } = readProfiles(saved, mappedAliases, conflicts)
  for (const line of lines) {
    const contact = AUTHOR_CONTACT.exec(line)
    if (!contact) continue
    const [, name, email] = contact
    const address = email.toLowerCase()
    const skip = aliases.has(address) || isBotName(name) || isBotEmail(address)
    if (skip) continue
    aliases.add(address)
    const login = profileLogin(email, saved.has(line), conflicts, paired)
    if (!login) {
      authors.set(address, line)
      continue
    }
    const key = login.toLowerCase()
    const profile = authors.get(key) ?? format(GITHUB_PROFILE, name, login)
    authors.set(key, format(CONTACT_TEMPLATE, profile, email))
  }
  const entries = [...authors.values()].sort()
  const result = entries.join('\n') + '\n'
  return result
}

export async function refreshSupporters (readme: string, group?: Group) {
  const accounts = await loadSupporters()
  const groups: readonly Group[] = group ? [group] : GROUPS
  const updated = groups.reduce((text, key) => updateSection(text, key, accounts), readme)
  return updated
}

export async function loadSupporters () {
  const { supporters, slugs, pages } = await readSupporters()
  if (pages === 1) return supporters
  const { supporters: verified, slugs: verifiedSlugs } = await readSupporters()
  const consistent = isDeepStrictEqual(slugs, verifiedSlugs)
  if (!consistent) throw new OpenCollectiveUnavailable(ERRORS.pagination)
  return verified
}

export function updateSection (readme: string, group: Group, accounts: Account[]) {
  const members = accounts.filter(account => ACCOUNT_TYPES[group].has(account.type))
  if (!members.length) throw new OpenCollectiveUnavailable(format(ERRORS.emptyList, group))
  const content = supporterList(members, group)
  const section = replaceSection(readme, group, content)
  if (!BADGES[group].test(section)) throw new Error(format(ERRORS.missingBadge, group))
  const badge = format(BADGE_TEMPLATE, group, group, members.length)
  const result = section.replace(BADGES[group], badge)
  return result
}

function commitMailmapArgs (commit: string) {
  const directory = childProcess.execFileSync(GIT, ['rev-parse', '--absolute-git-dir'], GIT_OPTIONS).trim()
  return ['-C', directory, '--bare', '-c', 'mailmap.file=', '-c', `mailmap.blob=${commit}:.mailmap`]
}

function mapAuthors (input: string, mailmap: string[]) {
  const profiles = new Map<string, string>()
  const contacts = new Set<string>()
  for (const line of input.split(LINE_BREAK)) {
    const profile = AUTHOR_PROFILE.exec(line)
    if (profile) profiles.set(line, profile[1])
    else if (AUTHOR_CONTACT.test(line)) contacts.add(line)
  }
  const aliases = [...profiles].flatMap(([line, name]) =>
    Array.from(line.matchAll(AUTHOR_EMAILS), ([, email]) => format(CONTACT_TEMPLATE, name, email))
  )
  const addresses = [...contacts, ...aliases].join('\n')
  const options = { ...GIT_OPTIONS, input: addresses }
  const mapped = childProcess.execFileSync(GIT, [...mailmap, ...MAILMAP_ARGS], options).split(LINE_BREAK)
  const previous = [...profiles.keys(), ...mapped.slice(0, contacts.size)].join('\n')
  const mappedAliases = mapped.slice(contacts.size).join('\n')
  const result = { previous, mappedAliases }
  return result
}

function githubLogins (lines: string[]) {
  const ids = new Map<string, string>()
  const legacy = new Set<string>()
  const conflicts = new Set<string>()
  for (const { login, id } of lines.flatMap(githubAddresses)) {
    if (!id) {
      legacy.add(login)
      continue
    }
    const previous = ids.get(login)
    const reused = previous && previous !== id
    if (reused) conflicts.add(login)
    ids.set(login, id)
  }
  const paired = new Set([...legacy].filter(login => ids.has(login)))
  const logins = { conflicts, paired }
  return logins
}

function githubAddresses (line: string) {
  const profile = AUTHOR_PROFILE.exec(line)?.[2]
  const matches = Array.from(line.matchAll(AUTHOR_EMAILS), ([, email]) => GITHUB_NOREPLY.exec(email))
  const addresses = matches.filter(match => match !== null).map(([, id, username]) => {
    const login = (profile ?? username).toLowerCase()
    const address = { login, id }
    return address
  })
  return addresses
}

function profileLogin (email: string, saved: boolean, conflicts: Set<string>, paired: Set<string>) {
  const login = GITHUB_NOREPLY.exec(email)?.[2]
  if (!login) return
  const key = login.toLowerCase()
  const manual = saved && !paired.has(key)
  const keepPlain = manual || conflicts.has(key)
  if (keepPlain) return
  return login
}

function readProfiles (saved: Set<string>, mappedAliases: string, conflicts: Set<string>) {
  const authors = new Map<string, string>()
  const aliases = new Set(Array.from(mappedAliases.matchAll(AUTHOR_EMAILS), match => match[1].toLowerCase()))
  for (const line of saved) {
    const profile = parseProfile(line)
    if (!profile) continue
    const { login, emails, automated } = profile
    emails.forEach(email => {
      aliases.add(email.toLowerCase())
    })
    if (automated) continue
    const key = conflicts.has(login) ? line : login
    const existing = authors.get(key)
    const credit = existing ? mergeContacts(existing, emails) : line
    authors.set(key, credit)
  }
  const profiles = { authors, aliases }
  return profiles
}

function parseProfile (line: string) {
  const match = AUTHOR_PROFILE.exec(line)
  if (!match) return
  const login = match[2].toLowerCase()
  const emails = Array.from(line.matchAll(AUTHOR_EMAILS), match => match[1])
  const automated = isBotName(match[1]) || isBotName(login) || emails.some(isBotEmail)
  const profile = { login, emails, automated }
  return profile
}

function mergeContacts (profile: string, emails: string[]) {
  const known = new Set(Array.from(profile.matchAll(AUTHOR_EMAILS), match => match[1].toLowerCase()))
  let merged = profile
  for (const email of emails) {
    const address = email.toLowerCase()
    if (known.has(address)) continue
    known.add(address)
    merged = format(CONTACT_TEMPLATE, merged, email)
  }
  return merged
}

function releaseTags (commit: string) {
  const { execFileSync } = childProcess
  const timestamp = execFileSync(GIT, [...COMMIT_DATE_ARGS, commit], GIT_OPTIONS)
  const cutoff = Number(timestamp)
  const refs = execFileSync(GIT, RELEASE_TAG_ARGS, GIT_OPTIONS)
  const releases = refs.split(LINE_BREAK).map(line => line.split(' '))
  const earlier = releases.filter(([date, ref]) => ref && Number(date) <= cutoff)
  const tags = earlier.map(([, ref]) => ref)
  return tags
}

function isBotEmail (email: string) {
  const address = email.toLowerCase()
  const login = GITHUB_NOREPLY.exec(address)?.[2]
  const botLogin = login !== undefined && isBotName(login)
  const automated = BOT_EMAILS.has(address) || GITHUB_BOT_EMAIL.test(address) || botLogin
  return automated
}

function isBotName (name: string) {
  const automated = BOT_ACCOUNT.test(name) || BOT_NAMES.has(name.toLowerCase())
  return automated
}

async function readSupporters () {
  const accounts = new Map<string, Account>()
  const slugs: string[] = []
  let pages = 0
  let total: number | undefined
  do {
    const page = await loadPage(slugs.length)
    total ??= page.totalCount
    const changed = total !== page.totalCount || page.offset + page.nodes.length > total
    if (changed) throw new OpenCollectiveUnavailable(ERRORS.pagination)
    collectAccounts(page, accounts, slugs)
    pages++
  } while (slugs.length < total)
  const supporters = [...accounts.values()]
  const result = { supporters, slugs, pages }
  return result
}

async function loadPage (offset: number) {
  const url = new URL(format(FEED_URL, offset))
  const page = await requestPage(url)
  const valid = page?.offset === offset && Number.isSafeInteger(page.totalCount)
  const missing = !Array.isArray(page?.nodes) || !page.nodes.length
  const incomplete = !valid || missing
  if (incomplete) throw new OpenCollectiveUnavailable(ERRORS.page)
  return page
}

async function requestPage (url: URL) {
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  const response = await fetch(url, { ...FETCH_OPTIONS, signal }).catch(requestFailed)
  if (!response.ok) throw new OpenCollectiveUnavailable(format(ERRORS.http, response.status))
  const page = await response.json().catch(requestFailed) as ContributorPage
  return page
}

function requestFailed (cause: unknown): never {
  const message = cause instanceof SyntaxError ? ERRORS.json : ERRORS.request
  throw new OpenCollectiveUnavailable(message, { cause })
}

function collectAccounts (page: ContributorPage, accounts: Map<string, Account>, slugs: string[]) {
  for (const [index, contribution] of page.nodes.entries()) {
    const { account, totalDonations } = contribution ?? {}
    const validName = typeof account?.name === 'string' && account.name.trim()
    const validSlug = typeof account?.slug === 'string' && SLUG.test(account.slug)
    const validType = typeof account?.type === 'string'
    const validAmount = Number.isFinite(totalDonations?.value)
    const valid = validName && validSlug && validType && validAmount
    if (!valid) throw new OpenCollectiveUnavailable(ERRORS.contribution)
    slugs[page.offset + index] = account.slug
    if (totalDonations.value > 0) accounts.set(account.slug, account)
  }
}

function supporterList (members: Account[], group: Group) {
  const named = members.filter(account => !PRIVATE_NAME.test(account.name.trim()))
  const sorted = [...named].sort((a, b) => a.slug.localeCompare(b.slug, SORT_LOCALE))
  const items = sorted.map(account => avatar(account, group))
  const logos = items.join('\n')
  if (named.length === members.length) return logos
  const list = logos + '\n\n' + ANONYMOUS_THANKS
  return list
}

function replaceSection (readme: string, group: Group, content: string) {
  const { start, end } = MARKERS[group]
  const first = readme.indexOf(start)
  const last = readme.indexOf(end)
  const missing = first < 0 || last < first
  const repeated = first !== readme.lastIndexOf(start) || last !== readme.lastIndexOf(end)
  const current = readme.slice(first + start.length, last)
  const markers = Object.values(MARKERS).flatMap(Object.values)
  const nested = markers.some(marker => current.includes(marker))
  const invalid = missing || repeated || nested
  if (invalid) throw new Error(format(ERRORS.markers, group))
  const before = readme.slice(0, first + start.length)
  const after = readme.slice(last)
  const section = [before, content, after].join('\n')
  return section
}

function avatar (account: Account, group: Group) {
  const displayName = account.name.replace(NAME_WHITESPACE, ' ').trim()
  const name = escapeHtml(displayName)
  const profile = format(PROFILE_URL, account.slug)
  const link = group === SPONSORS ? sponsorLink(account.website, profile) : profile
  const size = AVATAR_SIZE[group]
  const image = format(AVATAR_URL, account.slug, size * 2)
  const item = format(AVATAR_TEMPLATE, escapeHtml(link), image, name, size)
  return item
}

function sponsorLink (website: Account['website'], fallback: string) {
  const invalid = typeof website !== 'string' || !URL.canParse(website)
  if (invalid) return fallback
  const url = new URL(website)
  const unsafe = url.protocol !== HTTPS || url.username || url.password
  if (unsafe) return fallback
  const link = url.href
  return link
}

function escapeHtml (value: string) {
  const text = HTML_ENTITIES.reduce((text, [char, entity]) => text.replaceAll(char, entity), value)
  return text
}
