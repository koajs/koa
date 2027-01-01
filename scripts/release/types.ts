import type { ExecFileSyncOptions } from 'node:child_process'

export type ExecOptions = Pick<ExecFileSyncOptions, 'stdio' | 'env'>

export type MergeInfo = { mergeCommit: { oid: string } | null }

export type PullRequest = MergeInfo & {
  headRefOid: string
  baseRefName: string
  baseRefOid: string
  state: string
  mergeStateStatus: string
  statusCheckRollup: ReleaseCheck[] | null
}

export type ReleaseCheck = {
  name?: string
  workflowName?: string
  status?: string
  conclusion?: string
}

export type ReleaseProgress = {
  head: string
  updating?: string
  submitted: boolean
}

export type Publication = {
  version: string
  distTag: string
  integrity: string
}

export type NpmMetadata = {
  'dist-tags': Record<string, string>
  versions: Record<string, { dist?: { integrity?: string } }>
}
