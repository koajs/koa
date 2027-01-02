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

module.exports = { baseCommit, latestBase, originalCommit, updatedCommit, replacedCommit, mergeCommit, releaseUrl }
