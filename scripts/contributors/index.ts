'use strict'

const fs: typeof import('node:fs') = require('node:fs')
const { AUTHORS_PATH, README }: typeof import('#contributors/constants') = require('#contributors/constants')
const utils: typeof import('#contributors/utils') = require('#contributors/utils')

module.exports = { updateContributors, ...utils }

if (require.main === module) {
  updateContributors(process.argv[2]).catch((error: Error) => {
    process.stderr.write(error.message + '\n')
    process.exitCode = 1
  })
}

async function updateContributors (target?: string, env = process.env) {
  const preversion = target === undefined && env.npm_lifecycle_event === 'preversion'
  const gitTagVersion = env.npm_config_git_tag_version || env.NPM_CONFIG_GIT_TAG_VERSION
  const tagging = preversion && gitTagVersion !== 'false'
  const check = target === '--check' || tagging
  const changes = await collectChanges(target, preversion)
  const stale = check && changes.size > 0
  if (stale) {
    const files = [...changes.keys()].join(', ')
    const authorsOnly = changes.size === 1 && changes.has(AUTHORS_PATH)
    const command = authorsOnly ? 'authors' : 'contributors'
    throw new Error(`Stale credits in ${files}. Run npm run ${command} and include the changes in the release commit.`)
  }
  if (changes.size) writeChanges(changes)
}

function writeChanges (changes: Map<string, string>) {
  const directory = fs.mkdtempSync('.contributors-')
  try {
    for (const [file, text] of changes) {
      const mode = fs.statSync(file).mode
      fs.writeFileSync(`${directory}/${file}`, text, { mode })
    }
    for (const file of changes.keys()) fs.renameSync(`${directory}/${file}`, file)
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
}

async function collectChanges (target: string | undefined, preversion: boolean) {
  const group = target === 'backers' || target === 'sponsors'
  const all = target === undefined || target === '--check'
  const authors = all || target === 'authors'
  const invalid = !authors && !group
  if (invalid) throw new Error('Expected authors, backers, sponsors or --check')

  const changes = new Map<string, string>()
  if (authors) await collectFile(changes, AUTHORS_PATH, text => utils.refreshAuthors(text, preversion))
  if (target === 'authors') return changes

  const section = group ? target : undefined
  try {
    await collectFile(changes, README, text => utils.refreshSupporters(text, section))
  } catch (error) {
    const keepCredits = preversion && error instanceof utils.OpenCollectiveUnavailable
    if (!keepCredits) throw error
    console.warn(`Warning: ${error.message}. Keeping existing backers and sponsors.`)
  }
  return changes
}

async function collectFile (
  changes: Map<string, string>,
  file: string,
  refresh: (text: string) => string | Promise<string>
) {
  const original = fs.readFileSync(file, 'utf8')
  const input = original.replaceAll('\r\n', '\n')
  const updated = await refresh(input)
  if (updated === input) return
  const ending = original.includes('\r\n') ? '\r\n' : '\n'
  const output = updated.replaceAll('\n', ending)
  changes.set(file, output)
}
