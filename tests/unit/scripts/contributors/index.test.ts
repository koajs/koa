'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const childProcess = require('node:child_process')
const { credits, refreshAuthors, loadSupporters, updateSection, updateContributors, checkReleaseCredits } = require('#contributors/index')
const { mergeCommit } = require('../../../utils/constants.ts')

const readme = [
  'Intro', '<!-- backers:start -->', 'Old backers', '<!-- backers:end -->',
  'Middle', '<!-- sponsors:start -->', 'Old sponsors', '<!-- sponsors:end -->',
  'End', '[backers-image]: old', '[sponsors-image]: old'
].join('\n')

const ada = { type: 'INDIVIDUAL', name: 'Ada', slug: 'ada' }
const org = { type: 'ORGANIZATION', name: 'A & B', slug: 'ab', website: 'https://example.org' }
const fund = { type: 'FUND', name: 'Fund', slug: 'fund' }
const totalDonations = { value: 5 }

function mockCredits (t, original = readme) {
  const files = new Map([['AUTHORS', ''], ['Readme.md', original]])
  const nodes = [ada, org].map(account => ({ account, totalDonations }))
  const page = { offset: 0, totalCount: 2, nodes }
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(page))
  const history = '  1\tAda <ada@example.org>\n'
  const git = { 'rev-parse': 'false', log: '100\n', 'for-each-ref': '', shortlog: history }
  const exec = t.mock.method(childProcess, 'execFileSync', (command, [action], { input }) => {
    const output = action === 'check-mailmap' ? input : git[action]
    return output
  })
  t.mock.method(fs, 'readFileSync', file => files.get(file))
  t.mock.method(fs, 'statSync', () => ({ mode: 0o644 }))
  t.mock.method(fs, 'mkdtempSync', prefix => prefix + 'temp')
  t.mock.method(fs, 'renameSync', (source, target) => {
    files.set(target, files.get(source))
    files.delete(source)
  })
  t.mock.method(fs, 'rmSync', directory => {
    files.delete(directory + '/AUTHORS')
    files.delete(directory + '/Readme.md')
  })
  const write = t.mock.method(fs, 'writeFileSync', (file, value) => {
    files.set(file, value)
  })
  const mocks = { files, fetch, write, exec }
  return mocks
}

describe('Release history', () => {
  it('credits earlier maintenance releases during preversion', async t => {
    const { exec, files } = mockCredits(t)
    const env = { npm_lifecycle_event: 'preversion', npm_config_git_tag_version: 'false' }
    const ref = 'refs/tags/v2.12.0'
    const credit = 'Dev <dev@example.org>\n'
    const fallback = { 'rev-parse': 'false', log: '100\n', 'for-each-ref': `90 ${ref}\n` }
    exec.mock.mockImplementation((command, args, { input }) => {
      if (args[0] === 'check-mailmap') return input
      if (args[0] === 'shortlog') return args.includes(ref) ? `  1\t${credit}` : ''
      return fallback[args[0]]
    })
    await updateContributors(undefined, env)
    assert.equal(files.get('AUTHORS'), credit)
  })

  it('rejects a shallow checkout instead of crediting incomplete history', t => {
    t.mock.method(childProcess, 'execFileSync', () => 'true\n')
    assert.throws(() => refreshAuthors(''), /requires the full Git history/)
  })

  it('credits earlier release branches but excludes tags newer than HEAD', t => {
    const tags = '90 refs/tags/2.0.0\n100 refs/tags/v3.0.0\n110 refs/tags/v4.0.0\n'
    const git = { 'rev-parse': 'false', 'check-mailmap': '', log: '100\n', 'for-each-ref': tags, shortlog: '' }
    const exec = t.mock.method(childProcess, 'execFileSync', (command, args) => git[args[0]])
    refreshAuthors('')
    const shortlog = exec.mock.calls.find(call => call.arguments[1][0] === 'shortlog')
    const args = shortlog.arguments[1]
    assert.deepEqual(args.slice(args.indexOf('HEAD')), ['HEAD', 'refs/tags/2.0.0', 'refs/tags/v3.0.0'])
  })

  it('reads author history and its tag cutoff from the release commit', t => {
    const commit = mergeCommit
    const git = { 'rev-parse': 'false', 'check-mailmap': '', log: '100\n', 'for-each-ref': '', shortlog: '' }
    const exec = t.mock.method(childProcess, 'execFileSync', (command, args) => {
      if (args[1] === '--absolute-git-dir') return '.git\n'
      if (args.includes('check-mailmap') || args.includes('shortlog')) return ''
      return git[args[0]]
    })
    refreshAuthors('', commit)
    const args = exec.mock.calls.map(call => call.arguments[1])
    assert.equal(args.find(([action]) => action === 'log').at(-1), commit)
    const shortlog = args.find(args => args.includes('shortlog'))
    assert.equal(shortlog.at(-1), commit)
    for (const command of [shortlog, args.find(args => args.includes('check-mailmap'))]) {
      assert.ok(command.includes(`mailmap.blob=${commit}:.mailmap`))
    }
  })
})

describe('Authors', () => {
  it('keeps manual credits and preferred names when backfilling by email', () => {
    const previous = 'Manual <m@example.org>\nPreferred <p@example.org>\n'
    const history = 'Alias <P@example.org>\nAda <a@example.org>\n'
    const authors = credits(previous, history)
    assert.equal(authors, 'Ada <a@example.org>\n' + previous)
    assert.equal(credits(authors, history), authors)
  })

  it('excludes automation without dropping humans with similar names', () => {
    const history = [
      'dependabot[bot] <deps@example.org>',
      'ReadmeCritic <frankensteinbot@gmail.com>',
      'greenkeeperio-bot <support@greenkeeper.io>',
      'Copilot <198982749+Copilot@users.noreply.github.com>',
      'Claude Opus 5.5 <noreply@anthropic.com>',
      'Codex <codex@openai.com>',
      'Claude Martin <claude@example.org>',
      'Abbott <a@example.org>'
    ].join('\n')
    const authors = credits('', history)
    assert.equal(authors, 'Abbott <a@example.org>\nClaude Martin <claude@example.org>\n')
  })

  it('keeps distinct email addresses for the same display name', () => {
    const history = 'Zoë <a@example.org>\nZoë <b@example.org>\n'
    assert.equal(credits('', history), history)
  })

  it('ignores malformed trailers and normalizes line endings', () => {
    const history = 'No address\r\nDev <dev@example.org>\r\n'
    assert.equal(credits('', history), 'Dev <dev@example.org>\n')
  })
})

describe('GitHub profiles', () => {
  it('preserves the profile and aliases in AUTHORS across offline refreshes', async t => {
    const { files, fetch, write } = mockCredits(t)
    const saved = 'Ada (https://github.com/ada) <ada@example.org> <work@example.org>\n'
    files.set('AUTHORS', saved)
    await updateContributors('authors')
    await updateContributors('authors')
    assert.equal(files.get('AUTHORS'), saved)
    assert.equal(write.mock.callCount(), 0)
    assert.equal(fetch.mock.callCount(), 0)
  })

  it('adds the GitHub noreply address alongside existing emails only once', () => {
    const saved = 'Ada (https://github.com/ada) <home@example.org> <work@example.org>\n'
    const history = 'A <HOME@example.org>\nDeveloper <work@example.org>\nAda <42+ada@users.noreply.github.com>\n'
    const authors = credits(saved, history)
    assert.equal(authors, 'Ada (https://github.com/ada) <home@example.org> <work@example.org> <42+ada@users.noreply.github.com>\n')
    assert.equal(credits(authors, history), authors)
  })

  it('matches a former GitHub username listed on the current profile', () => {
    const saved = 'Ada (https://github.com/ada) <42+old@users.noreply.github.com>\n'
    const history = 'A <42+old@users.noreply.github.com>\n'
    assert.equal(credits(saved, history), saved)
  })

  it('credits a GitHub username once across both noreply formats', () => {
    const history = 'Ada <42+Ada@users.noreply.github.com>\nAlias <ada@users.noreply.github.com>\n'
    const authors = credits('', history)
    assert.equal(authors, 'Ada (https://github.com/Ada) <42+Ada@users.noreply.github.com> <ada@users.noreply.github.com>\n')
    assert.equal(credits(authors, history), authors)
  })

  it('keeps a preferred profile name and a separate contributor with the same name', () => {
    const previous = 'Ada (https://github.com/ada)\n'
    const history = 'Alias <42+Ada@users.noreply.github.com>\nAda <other@example.org>\n'
    const expected = 'Ada (https://github.com/ada) <42+Ada@users.noreply.github.com>\nAda <other@example.org>\n'
    assert.equal(credits(previous, history), expected)
  })

  it('keeps a manual credit when the original GitHub account is gone', () => {
    const previous = 'Ada <42+retired@users.noreply.github.com>\n'
    assert.equal(credits(previous, previous), previous)
  })
})

describe('Saved author profiles', () => {
  it('merges saved contacts once under the first name for a shared login', async t => {
    const { files, write } = mockCredits(t)
    const first = 'Ada (https://github.com/Ada) <home@example.org> <ada@example.org>\n'
    const second = 'Alias (https://github.com/ada) <ADA@example.org> <work@example.org>\n'
    files.set('AUTHORS', first + second)
    await updateContributors('authors')
    await updateContributors('authors')
    assert.equal(files.get('AUTHORS'), 'Ada (https://github.com/Ada) <home@example.org> <ada@example.org> <work@example.org>\n')
    assert.equal(write.mock.callCount(), 1)
  })

  it('keeps saved profiles separate when their GitHub IDs conflict', () => {
    const first = 'First (https://github.com/shared) <42+shared@users.noreply.github.com>\n'
    const second = 'Second (https://github.com/shared) <99+shared@users.noreply.github.com>\n'
    assert.equal(credits(first + second, ''), first + second)
  })

  it('filters bots by name, login or email without restoring them as plain contacts', () => {
    const saved = [
      'Copilot (https://github.com/Copilot) <198982749+Copilot@users.noreply.github.com>',
      'Claude Code (https://github.com/assistant) <assistant@example.org>',
      'Automation (https://github.com/dependabot)',
      'Assistant (https://github.com/tool) <tool@example.org> <codex@openai.com>',
      'Claude Martin (https://github.com/claudemartin) <claude@example.org>'
    ].join('\n')
    const expected = 'Claude Martin (https://github.com/claudemartin) <claude@example.org>\n'
    const history = 'Copilot <198982749+Copilot@users.noreply.github.com>\nAutomation <42+dependabot@users.noreply.github.com>\n'
    assert.equal(credits(saved, history), expected)
    assert.equal(credits(expected, history), expected)
  })
})

describe('Author identity', () => {
  it('matches each saved profile email through Git mailmap without rewriting the profile', t => {
    const saved = 'Ada (https://github.com/ada) <home@example.org> <work@example.org>\n'
    const git = { 'rev-parse': 'false', log: '100\n', 'for-each-ref': '', shortlog: '  1\tAda <ada@example.org>\n' }
    t.mock.method(childProcess, 'execFileSync', (command, [action], { input }) => {
      const output = action === 'check-mailmap' ? input.replace('Ada <work@example.org>', 'Ada <ada@example.org>') : git[action]
      return output
    })
    assert.equal(refreshAuthors(saved), saved)
  })

  it('keeps separate credits when two GitHub accounts have used the same username', () => {
    const first = 'First <42+shared@users.noreply.github.com>\n'
    const second = 'Second <99+shared@users.noreply.github.com>\n'
    const history = first + second
    assert.equal(credits('', history), history)
    assert.equal(credits(first, second), history)
    assert.equal(credits(history, second + first), history)
  })

  it('does not attach a different account ID to a saved profile', () => {
    const saved = 'First (https://github.com/shared) <42+shared@users.noreply.github.com>\n'
    const second = 'Second <99+shared@users.noreply.github.com>\n'
    assert.equal(credits(saved, second), saved + second)
  })

  it('combines a plain saved credit with its matching legacy address in either order', () => {
    const numbered = '42+ada@users.noreply.github.com'
    const legacy = 'ada@users.noreply.github.com'
    const saved = `Ada <${numbered}>\n`
    const history = `Alias <${legacy}>\n`
    const combined = `Ada (https://github.com/ada) <${numbered}> <${legacy}>\n`
    assert.equal(credits(saved, history), combined)
    assert.equal(credits(combined, saved + history), combined)
    assert.equal(credits(history, saved), `Alias (https://github.com/ada) <${legacy}> <${numbered}>\n`)
  })
})

function changeFeedBetweenReads (fetch) {
  const accounts = [ada, org, fund, org]
  accounts.forEach((account, index) => {
    const offset = index % 2
    const nodes = [{ account, totalDonations }]
    const page = { offset, totalCount: 2, nodes }
    fetch.mock.mockImplementationOnce(async () => Response.json(page), index)
  })
}

describe('Open Collective consistency', () => {
  it('rejects a skipped account even when the total is unchanged and no slug repeats', async t => {
    const { fetch, write } = mockCredits(t)
    changeFeedBetweenReads(fetch)
    await assert.rejects(updateContributors(), /changed during pagination/)
    assert.equal(write.mock.callCount(), 0)
  })

  it('retains reviewed supporter credits during preversion when accounts change between reads', async t => {
    const { fetch, files } = mockCredits(t)
    changeFeedBetweenReads(fetch)
    const warn = t.mock.method(console, 'warn', () => {})
    const env = { npm_lifecycle_event: 'preversion', npm_config_git_tag_version: 'false' }
    await updateContributors(undefined, env)
    assert.equal(files.get('Readme.md'), readme)
    assert.match(warn.mock.calls[0].arguments[0], /changed during pagination/)
  })
})

describe('Open Collective pagination', () => {
  it('counts past and current financial contributors once across pages', async t => {
    const nodes = [
      { account: ada, isActive: false, totalDonations },
      { account: org, isActive: true, totalDonations },
      { account: fund, isActive: false, totalDonations },
      { account: ada, isActive: true, totalDonations }
    ]
    t.mock.method(globalThis, 'fetch', async url => {
      const offset = Number(new URL(url).searchParams.get('offset'))
      const page = nodes.slice(offset, offset + 2)
      const response = Response.json({ offset, totalCount: 4, nodes: page })
      return response
    })
    const accounts = await loadSupporters()
    assert.deepEqual(accounts, [ada, org, fund])
  })

  it('rejects a change in contributor count between pages', async t => {
    const nodes = [{ account: ada, totalDonations }]
    const first = { offset: 0, totalCount: 2, nodes }
    const second = { offset: 1, totalCount: 3, nodes }
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(second))
    fetch.mock.mockImplementationOnce(async () => Response.json(first))
    await assert.rejects(loadSupporters(), /changed during pagination/)
  })
})

describe('Contributor validation', () => {
  it('includes paid collectives in the sponsor list and count', async t => {
    const { files, fetch } = mockCredits(t)
    const collective = { type: 'COLLECTIVE', name: 'Community', slug: 'community' }
    const nodes = [org, collective].map(account => ({ account, totalDonations }))
    const page = { offset: 0, totalCount: 2, nodes }
    fetch.mock.mockImplementation(async () => Response.json(page))
    await updateContributors('sponsors')
    const updated = files.get('Readme.md')
    assert.match(updated, /opencollective\.com\/community"/)
    assert.match(updated, /sponsors-2-/)
  })

  it('preserves the proportions of backer avatars and sponsor logos', () => {
    const backers = updateSection(readme, 'backers', [ada])
    const sponsors = updateSection(readme, 'sponsors', [org])
    assert.match(backers, /<img [^>]*height="40"/)
    assert.match(sponsors, /<img [^>]*height="64"/)
    assert.doesNotMatch(backers + sponsors, /<img [^>]*width=/)
  })

  it('rejects incomplete feeds and missing or duplicate sections', async t => {
    const nodes = []
    const page = { offset: 0, totalCount: 1, nodes }
    t.mock.method(globalThis, 'fetch', async () => Response.json(page))
    await assert.rejects(loadSupporters(), /page/i)
    assert.throws(() => updateSection(readme, 'sponsors', [ada]), /empty/i)
    assert.throws(() => updateSection('Other text', 'backers', [ada]), /marker/i)
    assert.throws(() => updateSection(readme + readme, 'backers', [ada]), /marker/i)
  })

  it('rejects a failed request without using its response as credits', async t => {
    t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }))
    await assert.rejects(loadSupporters(), /HTTP 503/)
  })

  it('rejects invalid profile paths before generating links', async t => {
    const account = { ...org, slug: '../other' }
    const nodes = [{ account, totalDonations }]
    const page = { offset: 0, totalCount: 1, nodes }
    t.mock.method(globalThis, 'fetch', async () => Response.json(page))
    await assert.rejects(loadSupporters(), /invalid/i)
  })
})

describe('README markers', () => {
  it('rejects a targeted update that would erase a nested section', async t => {
    const nested = readme.replace('<!-- backers:end -->', '').replace('End', '<!-- backers:end -->')
    const { files, write } = mockCredits(t, nested)
    await assert.rejects(updateContributors('backers'), /markers for backers/)
    assert.equal(files.get('Readme.md'), nested)
    assert.equal(write.mock.callCount(), 0)
  })

  it('rejects both updates when only one marker crosses a section boundary', () => {
    const crossed = readme.replace('<!-- backers:end -->', '').replace('Old sponsors', '<!-- backers:end -->')
    assert.throws(() => updateSection(crossed, 'backers', [ada]), /markers for backers/)
    assert.throws(() => updateSection(crossed, 'sponsors', [org]), /markers for sponsors/)
  })
})

describe('README sections', () => {
  it('rejects a missing badge so the count stays in sync with the list', () => {
    const missing = readme.replace('[backers-image]: old', '')
    assert.throws(() => updateSection(missing, 'backers', [ada]), /Missing README badge for backers/)
  })

  it('updates each group independently and keeps results stable across ordering', () => {
    const result = updateSection(readme, 'backers', [ada, org, fund])
    assert.match(result, /href="https:\/\/opencollective.com\/ada"/)
    assert.match(result, /backers-1-/)
    assert.match(result, /Old sponsors/)
    assert.doesNotMatch(result, /Old backers|example\.org/)
    assert.equal(updateSection(result, 'backers', [fund, org, ada]), result)
  })

  it('links sponsor logos to their websites or Open Collective profiles', () => {
    const result = updateSection(readme, 'sponsors', [fund, ada, org])
    assert.match(result, /href="https:\/\/example.org\/"/)
    assert.match(result, /opencollective.com\/fund"/)
    assert.match(result, /alt="A &amp; B"/)
    assert.match(result, /sponsors-2-/)
    assert.match(result, /Old backers/)
    assert.doesNotMatch(result, /Old sponsors|\/ada\//)
    assert.equal(updateSection(result, 'sponsors', [org, fund]), result)
  })

  it('keeps untrusted links and markup out of the README', () => {
    const unsafe = { ...org, website: 'javascript:alert(1)', name: '"><script><br>' }
    const result = updateSection(readme, 'sponsors', [unsafe])
    assert.match(result, /href="https:\/\/opencollective.com\/ab"/)
    assert.doesNotMatch(result, /javascript:|<script>|&lt;br&gt;/)
  })

  it('counts anonymous support without linking a private identity', () => {
    const guest = { ...ada, name: 'Guest', slug: 'private-guest' }
    const result = updateSection(readme, 'backers', [guest, ada])
    assert.match(result, /backers-2-/)
    assert.match(result, /without a public name/)
    assert.doesNotMatch(result, /private-guest/)
  })
})

describe('Release tagging settings', () => {
  it('checks credits when an empty setting could still permit tagging', async t => {
    const { write } = mockCredits(t)
    const env = { npm_lifecycle_event: 'preversion', npm_config_git_tag_version: '' }
    await assert.rejects(updateContributors(undefined, env), /Stale credits/)
    assert.equal(write.mock.callCount(), 0)
  })

  it('respects an uppercase setting and a lowercase override from npm', async t => {
    const { files, write } = mockCredits(t)
    const env = { npm_lifecycle_event: 'preversion', NPM_CONFIG_GIT_TAG_VERSION: 'false' }
    const override = { ...env, npm_config_git_tag_version: 'true' }
    await assert.rejects(updateContributors(undefined, override), /Stale credits/)
    assert.equal(write.mock.callCount(), 0)
    await updateContributors(undefined, env)
    assert.equal(files.get('AUTHORS'), 'Ada <ada@example.org>\n')
  })
})

describe('Release checks', () => {
  it('checks committed credits without reading or changing the worktree copies', async t => {
    const commit = mergeCommit
    const { exec, fetch, files, write } = mockCredits(t)
    fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }))
    files.set('AUTHORS', 'Ada <ada@example.org>\n')
    const git = { 'rev-parse': 'false', log: '100\n', 'for-each-ref': '', shortlog: '  1\tAda <ada@example.org>\n' }
    exec.mock.mockImplementation((command, args, { input }) => {
      const [action, path] = args
      if (path === '--absolute-git-dir') return '.git\n'
      if (args.includes('check-mailmap')) return input
      if (args.includes('shortlog')) return git.shortlog
      if (action === 'show') return path === `${commit}:Readme.md` ? readme : ''
      return git[action]
    })
    await assert.rejects(checkReleaseCredits(commit), /Stale credits in AUTHORS/)
    const reads = exec.mock.calls.map(call => call.arguments[1]).filter(([action]) => action === 'show')
    assert.deepEqual(reads, [['show', `${commit}:AUTHORS`], ['show', `${commit}:Readme.md`]])
    assert.equal(write.mock.callCount(), 0)
  })

  it('checks for stale credits without writing files, including before automatic tagging', async t => {
    const { write } = mockCredits(t)
    await assert.rejects(updateContributors('--check'), /npm run contributors/)
    const env = { npm_lifecycle_event: 'preversion' }
    await assert.rejects(updateContributors(undefined, env), /npm run contributors/)
    assert.equal(write.mock.callCount(), 0)
  })

  it('refreshes all credits from one feed and writes each file once for a manual release', async t => {
    const { files, fetch, write } = mockCredits(t)
    const env = { npm_lifecycle_event: 'preversion', npm_config_git_tag_version: 'false' }
    await updateContributors(undefined, env)
    assert.equal(fetch.mock.callCount(), 1)
    assert.equal(write.mock.callCount(), 2)
    assert.equal(files.get('AUTHORS'), 'Ada <ada@example.org>\n')
    const updated = files.get('Readme.md')
    assert.match(updated, /backers-1-/)
    assert.match(updated, /sponsors-1-/)
    assert.doesNotMatch(updated, /Old backers|Old sponsors/)
    await updateContributors('--check')
    assert.equal(write.mock.callCount(), 2)
  })

  it('leaves both files alone when the second section is invalid', async t => {
    const broken = readme.replace('<!-- sponsors:end -->', '')
    const { write } = mockCredits(t, broken)
    await assert.rejects(updateContributors(), /markers for sponsors/)
    assert.equal(write.mock.callCount(), 0)
  })

  it('leaves both files alone when Open Collective is unavailable', async t => {
    const { fetch, write } = mockCredits(t)
    fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }))
    await assert.rejects(updateContributors(), /HTTP 503/)
    await assert.rejects(updateContributors('--check'), /HTTP 503/)
    await assert.rejects(updateContributors('backers'), /HTTP 503/)
    await assert.rejects(updateContributors('sponsors'), /HTTP 503/)
    assert.equal(write.mock.callCount(), 0)
  })
})

describe('Open Collective outages during preversion', () => {
  it('warns and allows tagging with current authors when the feed is unavailable', async t => {
    const { files, fetch, write } = mockCredits(t)
    files.set('AUTHORS', 'Ada <ada@example.org>\n')
    fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }))
    const warn = t.mock.method(console, 'warn', () => {})
    await updateContributors(undefined, { npm_lifecycle_event: 'preversion' })
    assert.equal(warn.mock.callCount(), 1)
    assert.match(warn.mock.calls[0].arguments[0], /Open Collective.*503.*backers and sponsors/)
    assert.equal(write.mock.callCount(), 0)
  })

  it('updates only authors when a later page times out during a manual release', async t => {
    const { files, fetch, write } = mockCredits(t)
    const nodes = [{ account: ada, totalDonations }]
    const first = { offset: 0, totalCount: 2, nodes }
    fetch.mock.mockImplementationOnce(async () => Response.json(first))
    fetch.mock.mockImplementation(async () => { throw new DOMException('Timed out', 'TimeoutError') })
    const warn = t.mock.method(console, 'warn', () => {})
    const env = { npm_lifecycle_event: 'preversion', npm_config_git_tag_version: 'false' }
    await updateContributors(undefined, env)
    assert.equal(warn.mock.callCount(), 1)
    assert.equal(write.mock.callCount(), 1)
    assert.equal(files.get('AUTHORS'), 'Ada <ada@example.org>\n')
    assert.equal(files.get('Readme.md'), readme)
  })

  it('still blocks automatic tagging for stale authors and suggests an offline fix', async t => {
    const { fetch, write } = mockCredits(t)
    fetch.mock.mockImplementation(async () => { throw new TypeError('fetch failed') })
    t.mock.method(console, 'warn', () => {})
    const env = { npm_lifecycle_event: 'preversion' }
    await assert.rejects(updateContributors(undefined, env), /Stale credits in AUTHORS\. Run npm run authors/)
    assert.equal(write.mock.callCount(), 0)
  })
})

describe('Preversion validation', () => {
  it('keeps both lists when an entry in the feed is null', async t => {
    const { files, fetch } = mockCredits(t)
    const env = { npm_lifecycle_event: 'preversion', npm_config_git_tag_version: 'false' }
    const nodes = [null]
    const page = { offset: 0, totalCount: 1, nodes }
    fetch.mock.mockImplementation(async () => Response.json(page))
    const warn = t.mock.method(console, 'warn', () => {})
    await updateContributors(undefined, env)
    assert.match(warn.mock.calls[0].arguments[0], /Invalid Open Collective contribution/)
    assert.equal(files.get('Readme.md'), readme)
  })

  it('keeps explicit updates and checks strict for missing or malformed feeds', async t => {
    const { fetch, write } = mockCredits(t)
    fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 404 }))
    await assert.rejects(updateContributors(), /HTTP 404/)
    fetch.mock.mockImplementation(async () => new Response('not JSON'))
    await assert.rejects(updateContributors('--check'), /JSON/)
    assert.equal(write.mock.callCount(), 0)
  })

  it('keeps reviewed credits if the feed disappears, changes or returns invalid data', async t => {
    const { fetch, files, write } = mockCredits(t)
    const warn = t.mock.method(console, 'warn', () => {})
    const env = { npm_lifecycle_event: 'preversion' }
    files.set('AUTHORS', 'Ada <ada@example.org>\n')
    const nodes = [{ account: ada, totalDonations }]
    fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 404 }))
    await updateContributors(undefined, env)
    fetch.mock.mockImplementationOnce(async () => new Response('not JSON'))
    await updateContributors(undefined, env)
    fetch.mock.mockImplementationOnce(async () => Response.json({ offset: 0, totalCount: 2, nodes }))
    fetch.mock.mockImplementationOnce(async () => Response.json({ offset: 1, totalCount: 3, nodes }))
    await updateContributors(undefined, env)
    fetch.mock.mockImplementationOnce(async () => Response.json({ offset: 0, totalCount: 1, nodes }))
    await updateContributors(undefined, env)
    assert.equal(warn.mock.callCount(), 4)
    assert.equal(write.mock.callCount(), 0)
  })
})

describe('File writes', () => {
  it('still rejects broken local README markers before a manual release', async t => {
    const { write } = mockCredits(t, readme.replace('<!-- sponsors:end -->', ''))
    const env = { npm_lifecycle_event: 'preversion', npm_config_git_tag_version: 'false' }
    await assert.rejects(updateContributors(undefined, env), /markers for sponsors/)
    assert.equal(write.mock.callCount(), 0)
  })

  it('protects manual credits and removes partial output on a failed write', async t => {
    const { files, write } = mockCredits(t)
    files.set('AUTHORS', 'Manual <manual@example.org>\n')
    const original = new Map(files)
    write.mock.mockImplementationOnce((file, text) => {
      files.set(file, text.slice(0, 4))
      throw new Error('ENOSPC')
    })
    await assert.rejects(updateContributors('authors'), /ENOSPC/)
    assert.deepEqual(files, original)
  })

  it('leaves both originals in place if writing the second file fails', async t => {
    const { files, write } = mockCredits(t)
    const original = new Map(files)
    write.mock.mockImplementationOnce(() => { throw new Error('ENOSPC') }, 1)
    await assert.rejects(updateContributors(), /ENOSPC/)
    assert.deepEqual(files, original)
  })
})

describe('Line endings', () => {
  it('accepts current CRLF credits without rewriting either file', async t => {
    const { files, write } = mockCredits(t)
    await updateContributors()
    files.forEach((text, path) => {
      files.set(path, text.replaceAll('\n', '\r\n'))
    })
    write.mock.resetCalls()
    await updateContributors('--check')
    await updateContributors()
    assert.equal(write.mock.callCount(), 0)
  })

  it('detects real changes and keeps CRLF when writing them', async t => {
    const { files } = mockCredits(t, readme.replaceAll('\n', '\r\n'))
    files.set('AUTHORS', 'Previous <previous@example.org>\r\n')
    await assert.rejects(updateContributors('--check'), /AUTHORS, Readme.md/)
    await updateContributors()
    assert.equal(files.get('AUTHORS'), 'Ada <ada@example.org>\r\nPrevious <previous@example.org>\r\n')
    const updated = files.get('Readme.md')
    assert.match(updated, /sponsors-1-/)
    assert.doesNotMatch(updated.replaceAll('\r\n', ''), /\n/)
  })
})

describe('Individual commands', () => {
  it('reports valid commands and exits with an error for an unknown command', () => {
    const script = require.resolve('#contributors/index')
    const result = childProcess.spawnSync(process.execPath, [script, 'unknown'], { encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Expected authors, backers, sponsors or --check/)
  })

  it('updates authors without contacting Open Collective', async t => {
    const { fetch, files } = mockCredits(t)
    await updateContributors('authors')
    assert.equal(fetch.mock.callCount(), 0)
    assert.equal(files.get('Readme.md'), readme)
    assert.equal(files.get('AUTHORS'), 'Ada <ada@example.org>\n')
  })

  it('updates only the requested supporter section', async t => {
    const { files } = mockCredits(t)
    await updateContributors('backers')
    assert.match(files.get('Readme.md'), /Old sponsors/)
    assert.doesNotMatch(files.get('Readme.md'), /Old backers/)
    files.set('Readme.md', readme)
    await updateContributors('sponsors')
    assert.match(files.get('Readme.md'), /Old backers/)
    assert.doesNotMatch(files.get('Readme.md'), /Old sponsors/)
    assert.equal(files.get('AUTHORS'), '')
  })
})
