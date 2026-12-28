'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const childProcess = require('node:child_process')
const { it } = require('node:test')
const { buildRevisions, smoke, calibrate, compareAttempts, render, evidence, profiles, validateMetrics, validateResources, compare } = require('./index.ts')
const http = require('../utils/http.ts')
const applicationFixture = require('./application/index.ts')
const responseFixture = require('./response/index.ts')
const supportsBenchmarkRuntime = Number(process.versions.node.split('.')[0]) >= 20
const skipBenchmark = !supportsBenchmarkRuntime
const benchmarkTest = { skip: skipBenchmark }
const root = path.resolve(__dirname, '../..')

it('uses identical benchmark settings for pull requests and pushes', () => {
  const source = 'process.stdout.write(JSON.stringify(require("./tests/utils/http.ts").settings))'
  const events = ['pull_request', 'push']
  const profiles = require('./index.json')
  events.forEach(event => {
    const env = Object.assign({}, process.env, { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: event })
    const result = childProcess.spawnSync(process.execPath, ['-e', source], { cwd: root, env, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    const settings = JSON.parse(result.stdout)
    assert.deepEqual(settings, profiles.pullRequest)
  })
})

it('normalizes server CPU by completed requests', () => {
  const actual = http.cpuMetrics({ user: 80000, system: 20000 }, 10000)
  const expected = { requests: 10000, userUs: 80000, systemUs: 20000, cpuUsPerRequest: 10 }
  assert.deepEqual(actual, expected)
  assert.equal(http.cpuMetrics({ user: 0, system: 0 }, 1).cpuUsPerRequest, 0)
})

it('rejects invalid CPU counters and request counts', () => {
  const invalidCounters = [-1, NaN, Infinity]
  invalidCounters.forEach(value => {
    assert.throws(() => { http.cpuMetrics({ user: value, system: 0 }, 1) }, assert.AssertionError)
    assert.throws(() => { http.cpuMetrics({ user: 0, system: value }, 1) }, assert.AssertionError)
  })
  const invalidCounts = [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]
  invalidCounts.forEach(requests => {
    assert.throws(() => { http.cpuMetrics({ user: 1, system: 1 }, requests) }, assert.AssertionError)
  })
})

it('builds each TypeScript checkout once and skips JavaScript checkouts', t => {
  const run = t.mock.method(childProcess, 'execFileSync', () => {})
  temporaryDirectory(directory => {
    const base = path.join(directory, 'base')
    fs.mkdirSync(base)
    fs.writeFileSync(path.join(base, 'tsconfig.json'), '{}')
    buildRevisions(base, root, root, directory)
    const calls = run.mock.calls.map(call => call.arguments)
    assert.deepEqual(calls, [base, root].map(cwd => [
      'npm', ['run', 'build'], { cwd: fs.realpathSync(cwd), stdio: 'inherit' }
    ]))
  })
})

it('accepts zero CPU counters in smoke checks', benchmarkTest, async t => {
  t.mock.method(process, 'cpuUsage', () => ({ user: 0, system: 0 }))
  await smoke()
})

it('requires positive CPU metrics for paired comparisons', () => {
  const metrics = { cpuUsPerRequest: 0, p99Ms: 2, requestsPerSec: 5000 }
  const options = { allowZeroCpu: true }
  assert.equal(validateMetrics('response', metrics, options), undefined)
  assert.throws(() => { validateMetrics('response', metrics) }, { message: 'response: invalid cpuUsPerRequest' })
  const invalid = [['cpuUsPerRequest', -1], ['cpuUsPerRequest', NaN], ['cpuUsPerRequest', Infinity], ['p99Ms', 0], ['requestsPerSec', 0]]
  invalid.forEach(([key, value]) => {
    const sample = Object.assign({}, metrics, { cpuUsPerRequest: 1 })
    sample[key] = value
    assert.throws(() => { validateMetrics('response', sample, options) })
  })
})

it('counts warmups and HEAD checks in the CPU window', benchmarkTest, async () => {
  const applicationParameters = { depth: 0 }
  const responseParameters = { headItems: 1 }
  const cases = [
    { fixture: applicationFixture, parameters: applicationParameters, requests: 4 },
    { fixture: responseFixture, parameters: responseParameters, requests: 6 }
  ]
  for (const { fixture, parameters, requests } of cases) {
    const result = await http(root, fixture, parameters, 1)
    assert.equal(result.resources.requests, requests)
    assert.ok(Number.isFinite(result.resources.cpuUsPerRequest))
    assert.ok(result.resources.cpuUsPerRequest >= 0)
    assert.equal(result.metrics.cpuUsPerRequest, result.resources.cpuUsPerRequest)
    assert.ok(result.peakRssMiB > 0)
  }
})

function delayedFinish (app) {
  app.use((ctx, next) => {
    const { res } = ctx
    const emit = res.emit
    res.emit = function (event, ...args) {
      const finishing = event === 'finish'
      if (!finishing) return emit.call(this, event, ...args)
      setTimeout(() => { emit.call(this, event, ...args) }, 250)
      return true
    }
    return next()
  })
  const request = applicationFixture(app, { depth: 0 })
  return request
}

it('waits for response finishes before measuring completed requests', benchmarkTest, async () => {
  const result = await http(root, delayedFinish, {}, 1)
  assert.equal(result.resources.requests, 4)
})

it('calibrates CPU with the throughput and parsing noise limit', () => {
  const ratios = [1.11, 1.02, 1.03, 1.04]
  const rounds = []
  const tolerance = calibrate(['cpuUsPerRequest'], round => {
    rounds.push(round)
    const cpuUsPerRequest = Math.log(ratios[round - 1])
    const control = { cpuUsPerRequest }
    return control
  })
  assert.deepEqual(rounds, [1, 2, 3, 4])
  assert.equal(tolerance.cpuUsPerRequest, Math.log(1.11))
})

function cpuPair (headUs) {
  const base = { cpuUsPerRequest: 10 }
  const head = { cpuUsPerRequest: headUs }
  const cpuUsPerRequest = Math.log(headUs / 10)
  const changes = { cpuUsPerRequest }
  const pair = { base, head, changes }
  return pair
}

it('confirms CPU regressions in both run orders before failing', () => {
  const tolerance = { cpuUsPerRequest: Math.log(1.1) }
  const regression = compareAttempts(tolerance, () => cpuPair(12))
  assert.equal(regression.verdict.cpuUsPerRequest, 'fail')
  assert.deepEqual(regression.votes.cpuUsPerRequest, [true, true])
  const balanced = compareAttempts(tolerance, round => cpuPair(round % 2 ? 12 : 9))
  assert.equal(balanced.verdict.cpuUsPerRequest, 'pass')
  const noisy = compareAttempts({ cpuUsPerRequest: null }, () => cpuPair(12))
  assert.equal(noisy.verdict.cpuUsPerRequest, 'inconclusive')
})

it('validates HTTP resource samples', () => {
  const resources = { requests: 10000, userUs: 80000, systemUs: 20000, cpuUsPerRequest: 10 }
  const sample = { resources, peakRssMiB: 64 }
  assert.equal(validateResources('application', sample), undefined)
  assert.throws(() => { validateResources('request', { peakRssMiB: 64 }) }, { message: 'request: invalid resources' })
  const invalidPeaks = [0, -1, NaN, Infinity, undefined]
  invalidPeaks.forEach(peakRssMiB => {
    assert.throws(() => { validateResources('request', { resources, peakRssMiB }) })
  })
  const invalidResources = [['cpuUsPerRequest', 12], ['requests', 0], ['userUs', -1], ['systemUs', Infinity]]
  invalidResources.forEach(([key, value]) => {
    const resourcesWithError = Object.assign({}, resources)
    resourcesWithError[key] = value
    const invalidSample = { resources: resourcesWithError, peakRssMiB: 64 }
    assert.throws(() => { validateResources('request', invalidSample) })
  })
  const parsingMetrics = { parseUs: 1 }
  assert.equal(validateResources('search-params', { metrics: parsingMetrics }), undefined)
})

function assertCpuChanges ({ orders }) {
  orders.forEach(({ base, head, changes }) => {
    const expected = Math.log(head.cpuUsPerRequest / base.cpuUsPerRequest)
    assert.equal(changes.cpuUsPerRequest, expected)
  })
}

it('includes CPU in control, comparison and release metrics', benchmarkTest, () => {
  temporaryDirectory(directory => {
    const parameters = { size: 8, kind: 'distinct', maxRequestsPerPhase: 1 }
    const workload = { name: 'request', parameters }
    const entry = compare({ base: root, head: root, release: root }, workload, directory)
    const lines = fs.readFileSync(path.join(directory, 'samples.jsonl'), 'utf8').trim().split('\n')
    const records = lines.map(line => JSON.parse(line))
    assert.ok(records.some(record => record.phase === 'control'))
    records.forEach(({ result }) => {
      assert.equal(result.metrics.cpuUsPerRequest, result.resources.cpuUsPerRequest)
    })
    assert.deepEqual(Object.keys(entry.tolerance).sort(), ['cpuUsPerRequest', 'p99Ms', 'requestsPerSec'])
    assert.ok(['pass', 'fail', 'inconclusive'].includes(entry.verdict.cpuUsPerRequest))
    entry.attempts.forEach(assertCpuChanges)
    assert.ok(entry.attempts[0].base.cpuUsPerRequest > 0)
    assert.ok(entry.attempts[0].head.cpuUsPerRequest > 0)
    assert.ok(entry.release.metrics.cpuUsPerRequest > 0)
  })
})

it('omits resource values for a failed release', benchmarkTest, () => {
  temporaryDirectory(directory => {
    const release = path.join(directory, 'release')
    fs.mkdirSync(path.join(release, 'lib'), { recursive: true })
    fs.writeFileSync(path.join(release, 'package.json'), '{ "version": "0.0.0" }')
    fs.writeFileSync(path.join(release, 'lib/application.js'), "throw new Error('release unavailable')\n")
    const parameters = { size: 8, kind: 'distinct', maxRequestsPerPhase: 1 }
    const workload = { name: 'request', parameters }
    const entry = compare({ base: root, head: root, release }, workload, directory)
    assert.match(entry.release.error, /release unavailable/)
    assert.equal(entry.release.metrics, undefined)
    assert.equal(Object.hasOwn(entry.peakRssMiB, 'release'), false)
  })
})

function renderEntry (entry) {
  const keys = Object.keys(entry.verdict)
  const metrics = Object.fromEntries(keys.map(key => [key, key === 'requestsPerSec' ? 5000 : 2]))
  const head = Object.assign({}, metrics)
  if (keys.includes('cpuUsPerRequest')) {
    metrics.cpuUsPerRequest = 10
    head.cpuUsPerRequest = 12
  }
  const attempts = [{ base: metrics, head }]
  const votes = Object.fromEntries(keys.map(key => [key, [false]]))
  const tolerance = Object.fromEntries(keys.map(key => [key, 0]))
  const result = Object.assign({}, entry, { attempts, votes, tolerance })
  if (entry.workload.name === 'search-params') return result
  result.peakRssMiB = { base: 64, head: 68 }
  return result
}

it('renders CPU verdicts alongside informational memory comparisons', () => {
  const entry = renderEntry(reportEntries()[0])
  const summary = render({}, [entry])
  assert.match(summary, /\| CPU \(µs\/request\) \| 10 \| 12 \| \+20% \| 0% \| 1 \| pass \|/)
  assert.match(summary, /\| Peak benchmark worker RSS \(MiB\) \| 64 \| 68 \| \+6\.25% \| — \| — \| info \|/)
})

it('renders unavailable and zero release CPU baselines', () => {
  const entry = renderEntry(reportEntries()[0])
  entry.attempts[0].base.cpuUsPerRequest = 0
  const metrics = { p99Ms: 2, requestsPerSec: 5000, cpuUsPerRequest: 0 }
  entry.release = { version: '3.3.0', metrics }
  const zero = render({}, [entry])
  assert.ok(zero.includes('| CPU (µs/request) | 0 | 0 | 12 | — | — | 0% | 1 | pass |'))
  entry.release = { version: '3.3.0', error: 'release unavailable' }
  const unavailable = render({}, [entry])
  assert.ok(unavailable.includes('| CPU (µs/request) | unavailable | 0 | 12 | — | unavailable | 0% | 1 | pass |'))
})

it('renders resource rows for every configured HTTP workload', () => {
  const report = reportEntries().map(renderEntry)
  const summary = render({}, report)
  const rows = summary.split('\n').filter(line => line.startsWith('| ')).slice(2)
  assert.equal(rows.length, 37)
  const counts = {}
  rows.forEach(row => {
    const [, metric] = row.split(' | ')
    counts[metric] = (counts[metric] ?? 0) + 1
  })
  assert.deepEqual(counts, { 'p99 from scheduled start (ms)': 8, 'Requests/s': 8, 'CPU (µs/request)': 8, 'Peak benchmark worker RSS (MiB)': 8, 'Parse (µs)': 5 })
  const parsing = report.filter(entry => entry.workload.name === 'search-params')
  parsing.forEach(entry => {
    assert.equal(entry.cpuUsPerRequest, undefined)
    assert.equal(entry.peakRssMiB, undefined)
  })
})

it('fails suite checks for confirmed CPU regressions', () => {
  const report = reportEntries().map(renderEntry)
  report.filter(entry => entry.workload.name !== 'search-params').forEach(entry => {
    entry.peakRssMiB = { base: 64, head: 640 }
  })
  const accepted = checkReport(report)
  assert.equal(accepted.status, 0, accepted.stderr)
  report[0].verdict.cpuUsPerRequest = 'fail'
  const rejected = checkReport(report)
  assert.equal(rejected.status, 1)
  assert.match(rejected.stdout, /CPU \(µs\/request\).*1 failed/)
})

it('requires conclusive CPU evidence across HTTP workloads', () => {
  const report = reportEntries()
  report.filter(entry => entry.workload.name !== 'search-params').forEach(entry => {
    entry.verdict.cpuUsPerRequest = 'inconclusive'
  })
  const rejected = checkReport(report)
  assert.equal(rejected.status, 1)
  assert.match(rejected.stdout, /Insufficient evidence for CPU \(µs\/request\)/)
})

function temporaryDirectory (run) {
  const output = path.resolve(__dirname, '../../coverage')
  fs.mkdirSync(output, { recursive: true })
  const directory = fs.mkdtempSync(path.join(output, 'bench-test-'))
  try {
    const result = run(directory)
    return result
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
}

function reportEntries (p99Ms = 'pass') {
  const names = ['application', 'request', 'response', 'search-params']
  const entries = names.flatMap(name => {
    const parameters = require('./' + name + '/index.json')
    const verdict = name === 'search-params' ? { parseUs: 'pass' } : { p99Ms, requestsPerSec: 'pass', cpuUsPerRequest: 'pass' }
    const group = parameters.map(parameters => ({ workload: { name, parameters }, verdict: { ...verdict } }))
    return group
  })
  return entries
}

function checkReport (report) {
  const result = temporaryDirectory(directory => {
    const names = new Set(report.map(entry => entry.workload.name))
    names.forEach(name => {
      const run = path.join(directory, 'run-' + name)
      fs.mkdirSync(run)
      const entries = report.filter(entry => entry.workload.name === name)
      fs.writeFileSync(path.join(run, 'report.json'), JSON.stringify(entries))
    })
    const executable = path.join(__dirname, 'index.ts')
    const result = childProcess.spawnSync(process.execPath, [executable, '--check', directory], { encoding: 'utf8' })
    return result
  })
  return result
}

it('defers inconclusive component evidence without accepting confirmed regressions', () => {
  const noisy = { p99Ms: { pass: 0, fail: 0, inconclusive: 3 } }
  assert.equal(evidence(noisy, false)[0].failed, false)
  assert.equal(evidence(noisy)[0].failed, true)
  const regression = { p99Ms: { pass: 1, fail: 1, inconclusive: 1 } }
  assert.equal(evidence(regression, false)[0].failed, true)
})

it('checks conclusive evidence across the complete benchmark suite', () => {
  const report = reportEntries()
  report.slice(0, 3).forEach(entry => { entry.verdict.p99Ms = 'inconclusive' })
  const accepted = checkReport(report)
  assert.equal(accepted.status, 0, accepted.stderr)
  const noisy = checkReport(reportEntries('inconclusive'))
  assert.equal(noisy.status, 1)
  assert.match(noisy.stdout, /Insufficient evidence/)
  report[1].verdict.requestsPerSec = 'fail'
  const regression = checkReport(report)
  assert.equal(regression.status, 1)
  assert.match(regression.stdout, /1 failed/)
})

it('rejects missing or duplicate benchmark workload reports', () => {
  const report = reportEntries()
  for (const entries of [report.slice(1), report.concat(report[0])]) {
    const rejected = checkReport(entries)
    assert.equal(rejected.status, 1)
    assert.match(rejected.stderr, /Missing or duplicate benchmark workloads/)
  }
})

it('rejects benchmark reports with absent or invalid verdicts', () => {
  const report = reportEntries()
  report[0].verdict = {}
  const missing = checkReport(report)
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /Missing benchmark verdicts/)
  report[0].verdict = { p99Ms: 'unknown', requestsPerSec: 'pass', cpuUsPerRequest: 'pass' }
  const invalid = checkReport(report)
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /Invalid benchmark verdict/)
})

it('writes usable CPU profiles for both revisions', { skip: !supportsBenchmarkRuntime }, () => {
  temporaryDirectory(directory => {
    const root = path.resolve(__dirname, '../..')
    const roots = { base: root, head: root }
    const workload = { name: 'search-params', parameters: { size: 8, kind: 'distinct' } }
    profiles(roots, workload, directory, 0)
    for (const side of ['base', 'head']) {
      const filename = path.join(directory, 'search-params-0-' + side + '.cpuprofile')
      const profile = JSON.parse(fs.readFileSync(filename, 'utf8'))
      assert.ok(profile.nodes.length > 0)
      assert.ok(profile.samples.length > 0)
      assert.ok(profile.endTime > profile.startTime)
    }
  })
})

function p99Pair (headMs) {
  const base = { p99Ms: 100 }
  const head = { p99Ms: headMs }
  const p99Ms = Math.log(headMs / 100)
  const changes = { p99Ms }
  const pair = { base, head, changes }
  return pair
}

it('includes noisy controls in the limit once three quiet controls are available', () => {
  const ratios = [1.296, 1 / 1.594, 1.101, 1.01, 1.02]
  const controls = ratios.map(Math.log).map(p99Ms => ({ p99Ms }))
  const tolerance = calibrate(['p99Ms'], round => controls[round - 1])
  assert.equal(tolerance.p99Ms, Math.abs(Math.log(ratios[1])))
  const withinNoise = compareAttempts(tolerance, () => p99Pair(150))
  assert.equal(withinNoise.verdict.p99Ms, 'pass')
  const regression = compareAttempts(tolerance, () => p99Pair(170))
  assert.equal(regression.verdict.p99Ms, 'fail')
  assert.deepEqual(regression.votes.p99Ms, [true, true])
})

it('reports inconclusive when fewer than three controls are quiet', () => {
  const quiet = { p99Ms: 0 }
  const p99Ms = Math.log(1.5)
  const noisy = { p99Ms }
  const tolerance = calibrate(['p99Ms'], round => round <= 2 ? quiet : noisy)
  assert.equal(tolerance.p99Ms, null)
  const result = compareAttempts(tolerance, () => p99Pair(180))
  assert.equal(result.verdict.p99Ms, 'inconclusive')
})

it('renders both order deltas and compares the mean candidate with the release', () => {
  const tolerance = { p99Ms: 0 }
  const orders = [p99Pair(90), p99Pair(130)]
  const result = compareAttempts(tolerance, round => orders[round - 1])
  const [attempt] = result.attempts
  assert.equal(attempt.base.p99Ms, 100)
  assert.equal(attempt.head.p99Ms, 110)
  assert.deepEqual(attempt.orders, orders)
  assert.deepEqual(result.votes.p99Ms, [false])
  const parameters = { depth: 0 }
  const workload = { name: 'application', parameters }
  const metrics = { p99Ms: 100 }
  const release = { version: '3.3.0', metrics }
  const entry = Object.assign({ workload, tolerance, release }, result)
  const summary = render({}, [entry])
  assert.ok(summary.includes('| 100 | 100 | 110 | -10% / +30% | +10% | 0% | 1 | pass |'))
  entry.release = { version: '3.3.0', error: 'unsupported fixture' }
  assert.ok(render({}, [entry]).includes('| unavailable | 100 | 110 | -10% / +30% | unavailable | 0% | 1 | pass |'))
})
