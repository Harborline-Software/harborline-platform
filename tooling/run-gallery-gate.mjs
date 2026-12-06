#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { get } from 'node:http'
import { dirname, resolve } from 'node:path'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

import { expectedChecks, observeGalleryRun, reconcileChecks, tabWalkByShard } from './gallery-observations.mjs'
import { registeredFlakeRecords, unregisteredFlakes, validateFlakeRegistry } from './flake-registry.mjs'
import { readBaselineCaptures, recordGalleryBaselines, unionShardBaselineCaptures, writeBaselineCaptures } from './gallery-baseline-store.mjs'
import { prepareGalleries } from './prepare-galleries.mjs'
import { mergeShardReports } from './gallery-shard-merge.mjs'
import { resolveCommand, runnerEnvironment, stepBudgetMs } from './resolve-command.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const galleryModules = readdirSync(resolve(root, 'gallery/scenarios'))
  .filter(name => /^hlp\.ui\..+\.json$/.test(name))
  .sort()
  .map(name => {
  const catalogPath = `gallery/scenarios/${name}`
  const catalog = JSON.parse(readFileSync(resolve(root, catalogPath), 'utf8'))
  const quality = JSON.parse(readFileSync(resolve(root, catalog.qualityFixture), 'utf8'))
  return {
    moduleId: catalog.moduleId,
    scenarios: catalog.scenarios,
    scenarioCount: catalog.scenarios.length,
    visualParityScenarios: catalog.scenarios.filter(scenario =>
      scenario.sourceQualityCaseIds?.some(id => id.endsWith('.quality.visual-parity'))).length,
    reflowScenarios: catalog.scenarios.filter(scenario =>
      scenario.sourceQualityCaseIds?.some(id => id.endsWith('.quality.reflow'))).length,
    locales: Object.keys(quality.locales ?? {}).length,
    themes: (quality.themes ?? []).length,
    qualityCases: quality.accessibilityCases.length + quality.internationalizationCases.length + quality.themingCases.length + (quality.dismissalCases ?? []).length,
  }
})
const scenarioCount = galleryModules.reduce((total, module) => total + module.scenarioCount, 0)
const localeCount = galleryModules.reduce((total, module) => total + module.locales, 0)
const qualityCaseCount = galleryModules.reduce((total, module) => total + module.qualityCases, 0)
const results = []
const servers = []
let interrupted = false
// Ticket 254: the ports are overridable so a measurement run can coexist with a gate holding
// 6106/6107. The DEFAULTS are unchanged, so the ordinary gate is byte-for-byte what it was.
const reactPort = Number(process.env.HARBORLINE_GALLERY_REACT_PORT ?? 6106) || 6106
const blazorPort = Number(process.env.HARBORLINE_GALLERY_BLAZOR_PORT ?? 6107) || 6107
const reactGalleryUrl = `http://127.0.0.1:${reactPort}`
const blazorGalleryUrl = `http://127.0.0.1:${blazorPort}`
const detached = process.platform !== 'win32'
const focusedPattern = process.env.GALLERY_GREP
// Ticket 098: "Selection reduces work; sharding reduces wall-clock. Both are required." Default 1
// keeps the ordinary gate unchanged; set GALLERY_SHARDS to split the suite across that many
// concurrent Playwright invocations.
const shardCount = Math.max(1, Number(process.env.GALLERY_SHARDS ?? 1) || 1)
// T-349. The two halves of a MATRIX shard run, where each shard is its own hosted runner rather
// than another process on this one. The distinction is the whole point: runShardedGallery below
// DIVIDES one host's worker budget (`workersPerShard = totalWorkers / shardCount`), so on the
// two-core ubuntu runner two in-process shards are two one-worker Playwright runs and buy nothing
// -- measured, six consecutive validate runs killed at 942-954s against a 900s budget. A matrix
// job is separate capacity, so each shard gets the whole PW_WORKERS budget to itself.
//
//   --shard=<i>/<n>  PRODUCER. Prepares and builds exactly as the ordinary gate does, runs only
//                    shard i of the suite, and emits its step outcomes with its Playwright report
//                    inline. It deliberately does NOT observe or reconcile: one shard has run a
//                    fraction of the catalog, and reconciling a fraction against the whole is the
//                    fabricated observation control ticket 100 exists to remove.
//   --merge=<dir>    COLLECTOR. Runs no browsers. Reads every producer report in <dir>, refuses
//                    unless all n are present and every one passed all nine steps, merges their
//                    Playwright reports and then runs the SAME observation and reconciliation the
//                    unsharded gate runs, emitting the same schema-3 report. Nothing downstream
//                    (the phase-4 counts, the receipt, validate-repository) can tell the
//                    difference, which is the property that makes this safe to land.
// Every argument is one of these, exactly. A typo or a space-separated value (`--record-add a,b`,
// `--record-ad=...`) used to be ignored, and an ignored --record-add turned an intended additive
// recording into a full re-record of every baseline (b19 review). Now it is refused before anything runs.
const FLAG_ARGUMENTS = new Set(['--packages-ready', '--record', '--capture'])
const VALUE_ARGUMENTS = ['--shard=', '--merge=', '--record-add=']
export function argumentProblems(argv) {
  const problems = []
  for (const argument of argv) {
    if (argument.startsWith('--record-add')) {
      if (!/^--record-add=\S+$/.test(argument) || argument.slice('--record-add='.length).split(',').every(id => id === '')) {
        problems.push(`malformed ${JSON.stringify(argument)}: expected --record-add=<scenarioId>[,<scenarioId>...] in one argument`)
      }
      continue
    }
    if (FLAG_ARGUMENTS.has(argument)) continue
    const value = VALUE_ARGUMENTS.find(prefix => argument.startsWith(prefix))
    if (value && argument.length > value.length) continue
    problems.push(`unknown or malformed argument ${JSON.stringify(argument)}; expected ${[...FLAG_ARGUMENTS, ...VALUE_ARGUMENTS.map(prefix => `${prefix}<value>`)].join(', ')}`)
  }
  return problems
}
if (import.meta.main) {
  const problems = argumentProblems(process.argv.slice(2))
  if (problems.length > 0) throw new Error(`run-gallery-gate: ${problems.join('; ')}`)
}
const shardArgument = process.argv.find(argument => argument.startsWith('--shard='))?.slice('--shard='.length)
const shardAssignment = parseShardAssignment(shardArgument)
const mergeDirectory = process.argv.find(argument => argument.startsWith('--merge='))?.slice('--merge='.length)

export function parseShardAssignment(value) {
  if (!value) return undefined
  const match = /^(\d+)\/(\d+)$/.exec(value)
  if (!match) throw new Error(`--shard expects <index>/<total>, got ${JSON.stringify(value)}`)
  const index = Number(match[1])
  const total = Number(match[2])
  if (index < 1 || total < 1 || index > total) throw new Error(`--shard=${value} is out of range`)
  return {index, total}
}

// The nine ids a shard must report, aggregated across every shard: a step is passed only if EVERY
// shard passed it, and its duration is the slowest shard's. Reconstructing the array this way is
// what lets the collector reuse the unsharded `gatePassed` check verbatim instead of growing a
// second, differently-worded notion of a complete gallery run.
export function aggregateShardResults(shardReports, requiredIds) {
  return requiredIds.map(id => {
    const entries = shardReports.map(report => (report.results ?? []).find(entry => entry.id === id))
    const failed = entries.filter(entry => !entry?.passed)
    return {
      id,
      passed: entries.length > 0 && failed.length === 0,
      durationMs: Math.max(0, ...entries.map(entry => entry?.durationMs ?? 0)),
      shards: shardReports.map((report, position) => ({shard: report.shard ?? position + 1, passed: Boolean(entries[position]?.passed)})),
      failureOutput: failed.length === 0 ? undefined
        : failed.map((entry, position) => `--- shard ${shardReports[position]?.shard ?? '?'} ---\n${entry?.failureOutput ?? 'step absent from the shard report'}`).join('\n'),
    }
  })
}

// Fails CLOSED on an absent shard, which is the property T-349 asks to be proved rather than
// assumed. Three ways a shard can go missing and all three land here: its artifact was never
// uploaded (no file), its job died before the suite (passed:false), or it uploaded a report for a
// different total (inconsistent `shards`). Note this is belt to mergeShardReports's braces --
// even if this check were removed, a missing shard's specs are absent from the merge and
// observeGalleryRun reports them as declared-but-not-run.
export function collectShardReports(reports) {
  if (reports.length === 0) throw new Error('no gallery shard reports were found; the matrix produced nothing')
  const totals = [...new Set(reports.map(report => report.shards))]
  if (totals.length !== 1) throw new Error(`gallery shard reports disagree on the shard total: ${JSON.stringify(totals)}`)
  const total = totals[0]
  const indices = reports.map(report => report.shard)
  const duplicated = [...new Set(indices.filter((index, position) => indices.indexOf(index) !== position))]
  if (duplicated.length > 0) throw new Error(`gallery shard reports repeat shard ${duplicated.join(', ')}; each index must appear once`)
  const byIndex = new Map(reports.map(report => [report.shard, report]))
  const missing = Array.from({length: total}, (_, position) => position + 1).filter(shard => !byIndex.has(shard))
  if (missing.length > 0) {
    throw new Error(`gallery shard reports are incomplete: ${missing.length} of ${total} missing (shards ${missing.join(', ')})`)
  }
  return Array.from({length: total}, (_, position) => byIndex.get(position + 1))
}
// --record is allowed on both halves of a MATRIX run. The unsharded step is one Playwright run of the
// whole suite under one step budget, and on a host where that exceeds the budget a recording could
// never be made at all. A recording shard captures the PNGs of exactly the scenarios it ran and ships
// them inline in its report; the recording collector (--merge with --record) refuses unless EVERY
// shard recorded, unions them, and hands the union to the same recordGalleryBaselines an unsharded
// run uses -- which refuses any capture set that is not exactly the catalog. What stays refused is a
// deliberate subset: GALLERY_GREP with --record or --shard. --record-add=<id,...> makes the recording
// additive (see recordGalleryBaselines).
export function gateArgumentProblem({record, recordAdditions, focusedPattern, shard, merge, env = process.env}) {
  if (shard && merge) return '--shard and --merge are the two halves of a matrix run; pass one'
  if (record && focusedPattern) return '--record requires the complete gallery gate; GALLERY_GREP is not allowed'
  // A shard of a subset is not a shard of the suite the collector will reconcile against the catalog.
  if (shard && focusedPattern) return '--shard requires the complete gallery gate; GALLERY_GREP is not allowed'
  if (recordAdditions && !record) return '--record-add requires --record'
  // Provenance (b19 review): a recording shard names the run it belongs to, so the collector can
  // refuse shards from different runs. The id has to come from outside: shards are separate processes.
  if (record && shard && !env.HARBORLINE_GALLERY_RUN_ID) {
    return '--shard with --record requires HARBORLINE_GALLERY_RUN_ID, one value shared by every shard of the recording matrix'
  }
  return undefined
}

// Where, from what source, and in which run a shard was produced. Carried by every shard report; a
// recording collector refuses a matrix whose shards disagree on any of it.
export function shardProvenance({env = process.env, head = gitHead()} = {}) {
  return {
    galleryHostKey: galleryHostKey(),
    sourceHead: head,
    runId: env.HARBORLINE_GALLERY_RUN_ID ?? env.GITHUB_RUN_ID ?? `local-${process.pid}-${Date.now()}`,
  }
}

export function recordingProvenanceProblem(reports) {
  for (const field of ['galleryHostKey', 'sourceHead', 'runId']) {
    const values = [...new Set(reports.map(report => report.provenance?.[field] ?? null))]
    if (values.includes(null)) return `a recording matrix needs ${field} on every shard; shard(s) ${reports.filter(report => !report.provenance?.[field]).map(report => report.shard).join(', ')} carry none`
    if (values.length > 1) return `recording shards disagree on ${field}: ${values.map(value => JSON.stringify(value)).join(' vs ')}`
  }
  return undefined
}

// Same naming as gallery.spec.ts galleryHostKey and the parity registers.
function galleryHostKey() {
  const os = process.platform
  const cpu = process.arch
  return os === 'win32' ? `windows-11-${cpu}` : os === 'darwin' ? (cpu === 'x64' ? 'macos-x64-intel' : `macos-${cpu}`) : `${os}-${cpu}`
}

function gitHead() {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'})
  return result.status === 0 ? result.stdout.trim() : null
}

// Both screenshot runs -- review capture and React baseline recording -- scroll the page to take
// their pictures, and gallery.spec.ts declines per-scenario reflow on such a page; the expectation
// has to describe the run that happens. On a matrix run the collector holds the same --record flag
// as its shards.
export function screenshotsPerturbLayout({captureGallery, recordBaselines}) {
  return Boolean(captureGallery || recordBaselines)
}

const recordBaselines = process.argv.includes('--record')
const recordAdditionsArgument = process.argv.find(argument => argument.startsWith('--record-add='))?.slice('--record-add='.length)
const recordAdditions = recordAdditionsArgument === undefined ? undefined
  : recordAdditionsArgument.split(',').map(id => id.trim()).filter(Boolean)
const captureGallery = process.argv.includes('--capture') || /^(1|true)$/i.test(process.env.HARBORLINE_CAPTURE_GALLERY ?? '')
{
  const problem = gateArgumentProblem({record: recordBaselines, recordAdditions, focusedPattern, shard: shardAssignment, merge: mergeDirectory})
  if (problem) throw new Error(problem)
}
const baselineCaptureRoot = recordBaselines ? mkdtempSync(resolve(tmpdir(), 'hlp-gallery-baselines-')) : undefined
const captureRunId = new Date().toISOString().replaceAll(':', '-').replace(/\.\d{3}Z$/, 'Z')
const galleryCaptureRoot = captureGallery
  ? resolve(process.env.HARBORLINE_GALLERY_CAPTURE_DIR ?? resolve(root, 'artifacts/gallery-screenshots', captureRunId))
  : undefined
if (galleryCaptureRoot) mkdirSync(galleryCaptureRoot, { recursive: true })

// Ticket 098 phase 3, the SHARDING half. Playwright --shard splits the suite across independent
// invocations; run concurrently they use cores that `workers` alone leaves idle, because a single
// invocation is capped by its own worker pool.
//
// Off by default (GALLERY_SHARDS unset or 1) so the ordinary gate is byte-for-byte what it was. When
// set, each shard writes its OWN json report and they are merged before observation -- which is not
// bookkeeping: reconciliation demands every declared scenario be observed, so a shard that silently
// failed to run shows up as declared-but-not-run rather than as a smaller, quietly passing suite.
export function runShardedGallery(id, cwd, extraEnv, shardCount, {spawnChild = spawn, stop = stopServers} = {}) {
  if (interrupted) throw new Error('gallery gate interrupted')
  const started = performance.now()
  process.stderr.write(`gallery step ${id} started (${shardCount} shards, budget ${stepBudgetMs()}ms)\n`)
  // Shards DIVIDE a worker budget, they do not multiply one. Four shards at the config's four
  // workers put sixteen browsers plus two gallery servers on sixteen cores: the suite got faster
  // (9.0 -> 5.2 min) and grew fourteen flaky tests and one failure that did not reproduce alone.
  // A gate that wins wall-clock by becoming unreliable has traded the thing it exists to provide.
  const totalWorkers = Math.max(1, Number(process.env.PW_WORKERS ?? 8) || 8)
  const workersPerShard = Math.max(1, Math.floor(totalWorkers / shardCount))
  const shards = Array.from({length: shardCount}, (_, index) => {
    const shard = index + 1
    const reportPath = `test-results/results-shard-${shard}.json`
    return new Promise(resolveShard => {
      const server = start(`${id}-shard-${shard}`, 'npm', ['test', '--', `--shard=${shard}/${shardCount}`], cwd, {
        ...extraEnv,
        PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath,
        PW_WORKERS: String(workersPerShard),
      }, spawnChild)
      const {child, output} = server
      let timedOut = false
      let error
      const finish = (code, cleanupError) => resolveShard({
        shard, code, output: output.join(''), reportPath, timedOut, error: cleanupError ?? error,
      })
      const budget = setTimeout(async () => {
        timedOut = true
        // A timeout settles after group cleanup, even if a failed cleanup cannot close
        // the leader's pipes. A close event during cleanup must not finish the step early.
        try { await stop([server]); finish(child.exitCode) }
        catch (cleanupError) { finish(child.exitCode, cleanupError) }
      }, stepBudgetMs())
      child.once('error', spawnError => { error = spawnError })
      child.once('close', code => {
        clearTimeout(budget)
        // Retain completed shard groups for final cleanup too: a leader can exit while
        // descendants still run.
        if (!timedOut) finish(code)
      })
    })
  })

  return Promise.all(shards).then(finished => {
    const failed = finished.filter(shardResult => shardResult.code !== 0 || shardResult.timedOut || shardResult.error)
    // Merge every shard's report into the single file the observation path already reads, so
    // sharding changes how the suite RUNS and nothing about how it is judged.
    const merged = mergeShardReports(finished.map(shardResult => {
      const full = resolve(cwd, shardResult.reportPath)
      return existsSync(full) ? JSON.parse(readFileSync(full, 'utf8')) : null
    }))
    writeFileSync(resolve(cwd, 'test-results/results.json'), `${JSON.stringify(merged)}\n`)

    const entry = {
      id,
      exitCode: failed.length === 0 ? 0 : (failed[0].code || 1),
      durationMs: Math.round(performance.now() - started),
      passed: failed.length === 0,
      shards: finished.map(shardResult => ({shard: shardResult.shard, exitCode: shardResult.code})),
      failureOutput: failed.length === 0 ? undefined
        : failed.map(shardResult => `--- shard ${shardResult.shard}/${shardCount}${shardResult.timedOut ? ` (exceeded ${stepBudgetMs()}ms budget)` : ''} ---\n${shardResult.error?.message ?? ''}\n${shardResult.output}`)
            .join('\n').trimEnd().split('\n').slice(-120).join('\n'),
    }
    results.push(entry)
    if (!entry.passed) throw new Error(`${id} failed:\n${entry.failureOutput}`)
  })
}

// Ticket 275: unbounded steps (npm ci, dotnet restore --no-cache, playwright install) made a
// wedge and a slow-but-fine step look identical -- no output, no CPU. The breadcrumb makes the
// silence attributable to a step id; the budget turns "forever" into a named, diagnosable failure.
// Keep the event loop available to signal handlers while gallery servers are live.
export async function run(id, executable, args, cwd = root, extraEnv = {}) {
  const started = performance.now()
  process.stderr.write(`gallery step ${id} started (budget ${stepBudgetMs()}ms)\n`)
  const server = start(id, executable, args, cwd, extraEnv)
  const result = await new Promise(resolveStep => {
    let timedOut = false
    let error
    const finish = (status, cleanupError) => resolveStep({status, error, cleanupError, stdout: server.output.join(''), stderr: ''})
    const budget = setTimeout(async () => {
      timedOut = true
      error = Object.assign(new Error('step timed out'), {code: 'ETIMEDOUT'})
      try { await stopServers([server]); finish(server.child.exitCode) }
      catch (cleanupError) { finish(server.child.exitCode, cleanupError) }
    }, stepBudgetMs())
    server.child.once('error', spawnError => { if (!timedOut) error = spawnError })
    server.child.once('close', async status => {
      clearTimeout(budget)
      if (timedOut) return
      try { await stopServers([server]); finish(status) }
      catch (cleanupError) { finish(status, cleanupError) }
    })
  })
  if (!result.cleanupError) servers.splice(servers.indexOf(server), 1)
  if (result.error?.code === 'ETIMEDOUT') {
    throw new Error(`${id} exceeded its ${stepBudgetMs()}ms budget and was killed: ${[executable, ...args].join(' ')}`, {cause: result.cleanupError})
  }
  if (result.cleanupError) throw result.cleanupError
  const entry = {
    id,
    exitCode: result.status,
    durationMs: Math.round(performance.now() - started),
    passed: result.status === 0,
    failureOutput: result.status === 0 ? undefined : `${result.stdout}\n${result.stderr}`.trimEnd().split('\n').slice(-120).join('\n'),
  }
  results.push(entry)
  if (!entry.passed) throw new Error(`${id} failed:\n${entry.failureOutput}`)
}

function start(id, executable, args, cwd, extraEnv = {}, spawnChild = spawn) {
  if (interrupted) throw new Error('gallery gate interrupted')
  const output = []
  const resolved = resolveCommand(executable, args)
  const child = spawnChild(resolved.executable, resolved.args, {
    cwd,
    detached,
    env: { ...process.env, ...runnerEnvironment, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', chunk => output.push(chunk.toString()))
  child.stderr.on('data', chunk => output.push(chunk.toString()))
  const server = { id, child, output, exited: false }
  child.once('exit', () => { server.exited = true })
  child.on('error', error => output.push(error.message))
  servers.push(server)
  return server
}

// Ticket 254: a FLAT 120s budget is not a measurement of anything. Measured on this machine, the
// Storybook dev server answers in 4.0-7.5s and the Blazing Story host in 1.4-2.7s (quiet and with
// a concurrent React suite). QUIET_STARTUP_MS is the slowest observed start rounded up to roughly
// twice it, so a cold Vite prebundle still fits, and the budget is that times
// READY_BUDGET_MULTIPLE. The elapsed time is printed on every wait, success or failure, so the
// next person tuning this has the measurement rather than a number somebody once typed.
const READY_BUDGET_MULTIPLE = 8
const QUIET_STARTUP_MS = {react: 15_000, blazor: 5_000}

async function waitFor(label, url, timeoutMs = QUIET_STARTUP_MS[label] * READY_BUDGET_MULTIPLE) {
  const started = performance.now()
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (interrupted) throw new Error('gallery gate interrupted')
    try {
      if (await probeUrl(url)) {
        process.stderr.write(`${label} gallery ready at ${url} after ${Math.round(performance.now() - started)}ms (budget ${timeoutMs}ms)\n`)
        return
      }
    } catch {
      // Server is still starting.
    }
    await new Promise(resolveWait => setTimeout(resolveWait, 300))
  }
  throw new Error(`timed out waiting for ${url} after ${Math.round(performance.now() - started)}ms (budget ${timeoutMs}ms)`)
}

function probeUrl(url) {
  return new Promise((resolveProbe, rejectProbe) => {
    const request = get(url, response => {
      response.resume()
      response.once('end', () => resolveProbe(response.statusCode >= 200 && response.statusCode < 400))
    })
    request.once('error', rejectProbe)
    request.setTimeout(5_000, () => request.destroy(new Error(`timed out probing ${url}`)))
  })
}

export async function assertPortAvailable(port, {platform = process.platform, inspect = spawnSync} = {}) {
  await new Promise((resolvePort, rejectPort) => {
    const probe = createServer()
    probe.unref()
    probe.once('error', error => {
      const owner = platform === 'darwin' || platform === 'linux'
        ? inspect('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], {encoding: 'utf8', timeout: 2000})
        : undefined
      rejectPort(new Error(`gallery port ${port} is unavailable: ${error.message}`
        + (owner?.stdout?.trim() ? `\nListening process (command and PID):\n${owner.stdout.trim()}` : '')))
    })
    probe.listen(port, '127.0.0.1', () => probe.close(resolvePort))
  })
}

// /proc stat fields after comm are state, parent PID, then process group ID.
export function linuxGroupHasRunningMembers(groupId, {list = readdirSync, read = readFileSync} = {}) {
  return list('/proc').filter(name => /^\d+$/.test(name)).some(pid => {
    let stat
    try { stat = read(`/proc/${pid}/stat`, 'utf8') }
    catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ESRCH') return false
      // Foreign records may be inaccessible (hidepid). An unreadable owned leader
      // cannot prove the group gone; keep waiting and let cleanup escalate.
      return Number(pid) === groupId
    }
    const end = stat.lastIndexOf(')')
    const fields = stat.slice(end + 2).trim().split(/\s+/)
    if (end < 0 || !/^\d+$/.test(fields[2] ?? '')) return Number(pid) === groupId
    if (Number(fields[2]) !== groupId) return false
    if (!/^[A-Z]$/.test(fields[0] ?? '')) throw new Error(`invalid /proc/${pid}/stat for owned group ${groupId}`)
    return fields[0] !== 'Z'
  })
}

export async function stopServers(owned = servers, {
  platform = process.platform, kill = process.kill, treeKill = spawnSync, timeoutMs = 5000,
  groupRunning = linuxGroupHasRunningMembers,
} = {}) {
  const signalGroup = (server, signal) => {
    const pid = server.child.pid
    try { kill(platform === 'win32' ? pid : -pid, signal) }
    catch (error) {
      if (error.code === 'ESRCH') throw error
      throw Object.assign(new Error(`gallery process group ${pid} signal ${signal} failed: ${error.code ?? 'unknown'} (child exit observed: ${server.exited === true})`, {cause: error}), {code: error.code})
    }
  }
  const waitUntilGone = async (server, denied) => {
    const pid = server.child.pid
    denied.error = undefined
    const deadline = Date.now() + timeoutMs
    do {
      try { signalGroup(server, 0) }
      catch (error) {
        if (error.code === 'ESRCH') return true
        if (platform === 'win32' || error.code !== 'EPERM') throw error
        denied.error = error
        await new Promise(resolveWait => setTimeout(resolveWait, 50))
        continue
      }
      denied.error = undefined
      if (platform === 'linux' && !groupRunning(pid)) return true
      await new Promise(resolveWait => setTimeout(resolveWait, 50))
    } while (Date.now() < deadline)
    return false
  }
  const outcomes = await Promise.allSettled(owned.map(async server => {
    const {child} = server
    if (!child.pid) return
    try {
      if (platform === 'win32') {
        // Windows needs the whole tree, not just the direct child.
        treeKill('taskkill', ['/pid', String(child.pid), '/T', '/F'], {stdio: 'ignore'})
      } else signalGroup(server, 'SIGTERM')
    } catch (error) {
      if (error.code === 'ESRCH') return
      throw error
    }
    const denied = {}
    if (await waitUntilGone(server, denied)) return
    if (platform !== 'win32') {
      try { signalGroup(server, 'SIGKILL') }
      catch (error) { if (error.code === 'ESRCH') return; throw error }
    }
    if (!await waitUntilGone(server, denied)) throw denied.error ?? new Error(`gallery process group ${child.pid} did not exit`)
  }))
  const failures = outcomes.filter(outcome => outcome.status === 'rejected')
  if (failures.length) throw new AggregateError(failures.map(outcome => outcome.reason), 'gallery server cleanup failed')
}

export async function withServerCleanup(work, {stop = stopServers, host = process} = {}) {
  let stopping
  const cleanup = () => stopping ??= Promise.resolve().then(stop)
  const removeHandlers = () => { for (const [signal, handler] of handlers) host.removeListener(signal, handler) }
  const handlers = new Map(['SIGINT', 'SIGTERM', 'SIGHUP'].map((signal, index) => [signal, () => {
    interrupted = true
    void cleanup().then(() => { removeHandlers(); host.exit([130, 143, 129][index]) }, error => {
      removeHandlers()
      const details = (error.errors ?? []).map(item => item.message)
      host.stderr.write(`gallery cleanup failed: ${error.message}${details.length ? `: ${details.join('; ')}` : ''}\n`)
      host.exit(1)
    })
  }]))
  for (const [signal, handler] of handlers) host.on(signal, handler)
  let workError
  try { return await work() }
  catch (error) { workError = error; throw error }
  finally {
    try { await cleanup() }
    catch (error) {
      const details = [workError?.message, ...(error.errors ?? []).map(item => item.message)].filter(Boolean)
      if (details.length) throw new Error(`${error.message}: ${details.join('; ')}`, {cause: error})
      throw error
    }
    finally { removeHandlers() }
  }
}

// A failed Playwright process can still leave a complete JSON report. Those observations are
// evidence too: suppressing them turned a long browser run into browserTests=0 and hid whether the
// browser launched, how many specs ran, and which outcome failed.
export function observeCompletedGalleryRun({ results, reportPath, scenarioIds }) {
  if (!results.some(result => result.id === 'gallery-accessibility-and-parity')) return undefined
  const raw = JSON.parse(readFileSync(reportPath, 'utf8'))
  return observeGalleryRun(raw, scenarioIds)
}


// Ticket 275: the gate body runs only as the entry point. Everything above is definitions, so a
// self-test can import run() and drive it past a tiny budget; before the guard, importing this
// module probed ports, prepared galleries and started servers, and the export bought nothing.
//
// Was `results.length === 8`. A bare count cannot say WHICH step is missing or out of order, and
// eight is exactly the kind of hand-maintained literal control ticket 100 exists to remove.
// Module scope since T-349: the collector rebuilds the array from its shards' reports and needs
// the same list, so a tenth step cannot be added to one half of a matrix run and not the other.
export const requiredGalleryStepIds = [
  'gallery-structure', 'react-gallery-typecheck', 'react-storybook-build', 'blazor-gallery-clean',
  'blazor-gallery-build', 'gallery-tests-typecheck', 'playwright-browser', 'playwright-browser-launch',
  'gallery-accessibility-and-parity',
]
const shardReportName = shardAssignment ? `test-results/results-shard-${shardAssignment.index}.json` : undefined

export async function main({stop = stopServers} = {}) {
  let prepared
  let failure
  // Set by the collector; the observation below reads it instead of a results.json this job never
  // produced, because the collector runs no browsers.
  let mergedShardReport
  // T-962: each producer's step and suite wall clock and tab-walk share, taken before the merge
  // drops `config` and `stats.duration`.
  let shardTiming
  try {
  await withServerCleanup(async () => {
    if (mergeDirectory) {
      const shardReports = readdirSync(mergeDirectory, {recursive: true, withFileTypes: true})
        .filter(entry => entry.isFile() && /^gallery-shard-\d+\.json$/.test(entry.name))
        .map(entry => JSON.parse(readFileSync(resolve(entry.parentPath ?? entry.path, entry.name), 'utf8')))
        .sort((left, right) => left.shard - right.shard)
      const complete = collectShardReports(shardReports)
      shardTiming = tabWalkByShard(complete)
      results.push(...aggregateShardResults(complete, requiredGalleryStepIds))
      // A missing shard has already thrown above. A shard that RAN and failed is recorded as a
      // failed step rather than thrown, so its failure text reaches the report.
      const brokenStep = results.find(entry => !entry.passed)
      if (brokenStep) failure = `${brokenStep.id} failed:\n${brokenStep.failureOutput}`
      mergedShardReport = mergeShardReports(complete.map(report => report.playwrightReport ?? null))
      // Only a matrix whose every step passed carries captures worth unioning; a broken one has
      // already set `failure`, and recording below requires none.
      if (recordBaselines && !brokenStep) {
        const provenanceProblem = recordingProvenanceProblem(complete)
        if (provenanceProblem) throw new Error(provenanceProblem)
        writeBaselineCaptures(baselineCaptureRoot, unionShardBaselineCaptures(complete))
      }
    } else {
    await Promise.all([assertPortAvailable(reactPort), assertPortAvailable(blazorPort)])
    prepared = prepareGalleries({ packagesReady: process.argv.includes('--packages-ready') })
    await run('gallery-structure', process.execPath, ['tooling/validate-gallery.mjs'])
    await run('react-gallery-typecheck', 'npm', ['run', 'typecheck'], prepared.reactGallery)
    await run('react-storybook-build', 'npm', ['run', 'build'], prepared.reactGallery)
    await run('blazor-gallery-clean', prepared.dotnet.executable, [
      'clean', prepared.blazorProject, '--configuration', 'Release', '-v:quiet',
    ])
    await run('blazor-gallery-build', prepared.dotnet.executable, [
      'build', prepared.blazorProject, '--configuration', 'Release', '--no-restore', '-v:minimal',
    ])
    await run('gallery-tests-typecheck', 'npm', ['run', 'typecheck'], prepared.galleryTests)
    await run('playwright-browser', 'npm', ['exec', '--', 'playwright', 'install', 'chromium'], prepared.galleryTests)
    // Installation success only says the package manager completed. Prove the executable can launch
    // under this host's headless/sandbox conditions before a 529-spec run turns that cause into 529
    // indistinguishable failures.
    await run('playwright-browser-launch', process.execPath, ['verify-browser.mjs'], prepared.galleryTests)
  
    await assertPortAvailable(reactPort)
    start('react-storybook', 'npm', [
      'run', 'dev', '--', '--host', '127.0.0.1',
      ...(reactPort === 6106 ? [] : ['--port', String(reactPort)]),
    ], prepared.reactGallery)
    await assertPortAvailable(blazorPort)
    start('blazor-blazing-story', prepared.dotnet.executable, [
      'run', '--project', prepared.blazorProject,
      '--configuration', 'Release', '--no-build', '--no-restore',
      '--urls', blazorGalleryUrl,
    ], resolve(prepared.blazorProject, '..'))
    await Promise.all([waitFor('react', reactGalleryUrl), waitFor('blazor', blazorGalleryUrl)])
    const galleryEnv = {
      ...(reactPort === 6106 ? {} : {REACT_GALLERY_URL: reactGalleryUrl}),
      ...(blazorPort === 6107 ? {} : {BLAZOR_GALLERY_URL: blazorGalleryUrl}),
      ...(baselineCaptureRoot ? { GALLERY_BASELINE_CAPTURE_DIR: baselineCaptureRoot } : {}),
      ...(galleryCaptureRoot ? { HARBORLINE_GALLERY_CAPTURE_DIR: galleryCaptureRoot } : {}),
    }
    // Sharding is refused alongside --grep: a grep already runs a deliberate subset, and splitting a
    // subset across shards would leave most of them with nothing to do.
    if (shardAssignment) {
      // MATRIX producer. One shard, alone on this runner, so it takes the whole PW_WORKERS budget
      // -- the opposite of runShardedGallery, which divides one budget among co-resident shards.
      await run(
        'gallery-accessibility-and-parity',
        'npm',
        ['test', '--', `--shard=${shardAssignment.index}/${shardAssignment.total}`],
        prepared.galleryTests,
        {...galleryEnv, PLAYWRIGHT_JSON_OUTPUT_NAME: shardReportName},
      )
    } else if (shardCount > 1 && !focusedPattern && !recordBaselines) {
      await runShardedGallery('gallery-accessibility-and-parity', prepared.galleryTests, galleryEnv, shardCount)
    } else {
      await run(
        'gallery-accessibility-and-parity',
        'npm',
        focusedPattern ? ['test', '--', '--grep', focusedPattern] : ['test'],
        prepared.galleryTests,
        galleryEnv,
      )
    }
    }
  }, {stop})
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  }
  
  if (failure) {
    for (const server of servers) {
      results.push({
        id: `${server.id}-server-log`,
        passed: false,
        failureOutput: server.output.join('').split('\n').slice(-80).join('\n'),
      })
    }
  }
  
  const gatePassed = !failure
    && results.length === requiredGalleryStepIds.length
    && requiredGalleryStepIds.every((id, index) => results[index]?.id === id && results[index].passed)

  // MATRIX producer stops here. It has run a fraction of the suite, so every number below --
  // browserTests, the check families, the scenario reconciliation -- would be a measurement of a
  // fraction presented against the whole catalog. The collector makes them, once, from all shards.
  // The Playwright report travels INLINE so one artifact carries both the outcome and the evidence.
  if (shardAssignment) {
    const reportFile = prepared && existsSync(resolve(prepared.galleryTests, shardReportName))
      ? resolve(prepared.galleryTests, shardReportName)
      : undefined
    process.stdout.write(`${JSON.stringify({
      schemaVersion: 1,
      kind: 'gallery-shard',
      shard: shardAssignment.index,
      shards: shardAssignment.total,
      provenance: shardProvenance(),
      passed: gatePassed,
      results,
      failure,
      // Absent when the shard died before the reporter wrote anything. The collector merges null
      // the same way it merges an absent artifact: the specs are missing and reconciliation says so.
      playwrightReport: reportFile ? JSON.parse(readFileSync(reportFile, 'utf8')) : null,
      // A recording shard ships the PNGs it captured, and only from a passing run. Absent otherwise,
      // which the recording collector refuses by name.
      ...(recordBaselines && gatePassed ? {baselineCaptures: readBaselineCaptures(baselineCaptureRoot)} : {}),
    }, null, 2)}\n`)
    if (baselineCaptureRoot) rmSync(baselineCaptureRoot, { recursive: true, force: true })
    process.exitCode = gatePassed ? 0 : 1
  } else {

  // Every count below is derived from the catalog AND from the conditions this run executes under,
  // and every one is COMPARED to a measurement rather than published as one. A family whose
  // measurement has no defensible derivation (contrast-ratio call sites, whose literal the ticket 100
  // classification could not reconstruct from any construct) is deliberately absent and is reported as
  // measured-only. The exemption ids come from the same file gallery.spec.ts skips from.
  const ciGallery = process.env.HARBORLINE_CI_GALLERY === '1'
  const expected = expectedChecks(galleryModules, {
    ciGallery,
    capture: screenshotsPerturbLayout({captureGallery: Boolean(galleryCaptureRoot), recordBaselines}),
    exemptions: JSON.parse(readFileSync(resolve(root, 'gallery/ci-exemptions.json'), 'utf8')),
  })
  
  // What actually ran, read from the json reporter. A focused run is observed too -- the counts it
  // reports are still measurements -- but it does not RECONCILE: it deliberately executes a subset, so
  // a "declared but not run" list and an expectation comparison would both be noise rather than drift.
  // Ticket 284 slice 2: the registry is validated BEFORE the run's outcomes are read, so a stale,
  // unowned or expired registration can never rescue anything — the same order the api half uses. An
  // invalid registry is the gate's failure, and the problems are the failure text, not a bare id: a
  // reader has to be told WHICH row expired (284 slice 1 review, MINOR 1).
  let flakeRegistryRows = []
  let flakeRegistryProblems = []
  try {
    const registry = JSON.parse(readFileSync(resolve(root, 'tooling/flake-registry.json'), 'utf8'))
    flakeRegistryRows = registry.rows
    flakeRegistryProblems = validateFlakeRegistry(flakeRegistryRows, new Date().toISOString().slice(0, 10))
  } catch (error) {
    flakeRegistryProblems = [`tooling/flake-registry.json could not be read: ${error instanceof Error ? error.message : String(error)}`]
  }
  if (flakeRegistryProblems.length > 0 && !failure) {
    failure = `flake registry invalid (tooling/flake-registry.json):\n${flakeRegistryProblems.join('\n')}`
  }

  let observation
  let checkReconciliation
  let flakeRegistryReport
  if (flakeRegistryProblems.length === 0) {
    try {
      const scenarioIds = galleryModules.flatMap(module => module.scenarios.map(scenario => scenario.id))
      observation = mergedShardReport
        ? observeGalleryRun(mergedShardReport, scenarioIds)
        : observeCompletedGalleryRun({
          results,
          reportPath: resolve(prepared?.galleryTests ?? '', 'test-results/results.json'),
          scenarioIds,
        })
      if (!observation) throw new Error('Playwright did not reach the browser test step')
      // A spec that passed only on retry and is not registered is red the way a failure is, focused
      // run or not: a retry nobody owns is how an intermittent regression becomes a green gate.
      const unregistered = unregisteredFlakes(observation.flakyTests, flakeRegistryRows)
      flakeRegistryReport = {
        registered: registeredFlakeRecords(observation.flakyTests, flakeRegistryRows, observation.flakyAttempts),
        unregistered,
      }
      if (unregistered.length > 0) {
        failure ??= 'unregistered flaky specs (each passed only on its retry; register it in '
          + `tooling/flake-registry.json with an owner and an expiry, or fix it):\n${unregistered.join('\n')}`
      } else if (!focusedPattern) {
        checkReconciliation = reconcileChecks(observation.checks, expected)
        if (observation.reconciliation !== 'exact') failure ??= observation.reconciliation
        else if (checkReconciliation !== 'exact') failure ??= checkReconciliation
      }
    } catch (error) {
      if (!failure) failure = `gallery run observation failed: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  let galleryCapture
  if (gatePassed && galleryCaptureRoot) {
    const entries = readdirSync(resolve(galleryCaptureRoot, 'metadata'))
      .filter(name => name.endsWith('.json'))
      .sort()
      .map(name => JSON.parse(readFileSync(resolve(galleryCaptureRoot, 'metadata', name), 'utf8')))
    const manifest = {
      schemaVersion: 1,
      capturedAt: new Date().toISOString(),
      runId: captureRunId,
      source: 'packed React and Blazor gallery projections',
      counts: {
        scenarios: entries.length,
        reactScreenshots: entries.length,
        blazorScreenshots: entries.length,
        diffScreenshots: entries.filter(entry => entry.diff).length,
      },
      entries,
    }
    writeFileSync(resolve(galleryCaptureRoot, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    galleryCapture = { root: galleryCaptureRoot, ...manifest.counts }
  }
  let baselineRecording
  // Recorded only from a run that passed AND reconciled: an unregistered flake or a check-count
  // divergence sets `failure` without failing a step, and neither is a run to take baselines from.
  if (gatePassed && !failure && recordBaselines) {
    try {
      baselineRecording = recordGalleryBaselines({ repositoryRoot: root, captureRoot: baselineCaptureRoot, catalogs: galleryModules, additions: recordAdditions })
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
    }
  }
  if (baselineCaptureRoot) rmSync(baselineCaptureRoot, { recursive: true, force: true })
  const passed = gatePassed && !failure
  process.stdout.write(`${JSON.stringify({
    schemaVersion: 3,
    mode: recordBaselines ? 'record' : focusedPattern ? 'focused-check' : 'complete-gate',
    focusedPattern,
    moduleIds: galleryModules.map(module => module.moduleId),
    status: passed ? (focusedPattern ? 'CHECKED' : 'PASS') : 'FAIL',
    galleryApplications: {
      react: { adapter: 'Storybook', url: reactGalleryUrl, private: true },
      blazor: { adapter: 'Blazing Story', url: blazorGalleryUrl, private: true },
    },
    // `counts` holds only corpus sizes and OBSERVATIONS. Nothing derived lives here any more, so a
    // reader cannot mistake an expectation for a measurement (control ticket 100).
    counts: {
      scenarios: scenarioCount,
      qualityCases: qualityCaseCount,
      localeFixtures: localeCount,
      browserTests: observation?.browserTests ?? 0,
      scenarioBrowserTests: observation?.scenarioBrowserTests ?? 0,
      nonScenarioBrowserTests: observation?.nonScenarioBrowserTests ?? 0,
      // Recorded by the assertions themselves and read back out of the json reporter. A family with no
      // declared expectation is still reported here, as a measurement standing on its own.
      checks: observation?.checks ?? {},
    },
    // `retries: 1` means a test can pass on a second attempt. Playwright calls that flaky, and folding
    // it into the total would hide precisely the signal the retry was allowed in order to surface.
    browserOutcomes: observation?.outcomes,
    // Ticket 284 slice 1: the flaky tests BY NAME, not only as a count. Naming them is what makes a
    // flake ownable; the registry that owns, dates and expires these names is slice 2.
    flakyTests: observation?.flakyTests ?? [],
    // Ticket 284 slice 2: who owns each flake and until when, with BOTH outcomes of its retry; plus
    // the problems that make an invalid registry the gate's failure.
    flakeRegistry: {
      registeredRows: Array.isArray(flakeRegistryRows) ? flakeRegistryRows.length : 0,
      problems: flakeRegistryProblems,
      ...(flakeRegistryReport ?? {registered: [], unregistered: []}),
    },
    // Per scenario: elements compared and elements hidden behind a registered absence, so the
    // register's exemption is visible in the gate's output rather than only in its row count.
    elementParityCoverage: observation?.elementParityCoverage ?? [],
    // T-962: per scenario, what the keyboard tab walk covered in each lane and what it cost, the
    // run's totals, and (collector only) each matrix shard's wall clock and the walk's share of it.
    tabWalkCoverage: observation?.tabWalkCoverage ?? [],
    tabWalkTotals: observation?.tabWalkTotals,
    ...(shardTiming ? { tabWalkByShard: shardTiming } : {}),
    scenarioReconciliation: observation?.reconciliation,
    checkReconciliation,
    // Declared expectations, kept for COMPARISON only (see `checkReconciliation`). They are never the
    // numbers the gate reports: a count in `counts` was measured by the run that produced it.
    expected,
    modules: galleryModules.map(({ scenarios, ...module }) => module),
    baselineRecording,
    galleryCapture,
    invariants: {
      publicPackageInterfacesOnly: true,
      packedReactArtifacts: [
        'artifacts/packages/npm/harborline-software-contracts-0.0.0-alpha.0.tgz',
        'artifacts/packages/npm/harborline-software-ui-react-0.8.0-alpha.tgz',
      ],
      reusedArtifacts: prepared?.reusedArtifacts ?? [],
      requiredContractsPeerInstalled: true,
      publishableGalleryArtifacts: 0,
      packageIdentityAuthorityChanged: false,
      distributionAuthorityRepository: null,
    },
    results,
    failure,
  }, null, 2)}\n`)
  process.exitCode = passed ? 0 : 1
  }
}

if (import.meta.main) await main()
