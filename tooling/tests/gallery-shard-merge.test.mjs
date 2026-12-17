// Ticket 098 phase 3, the sharding half. Playwright --shard splits the suite across independent
// invocations, and each writes its own json report; the gate merges them before observation.
//
// The property under test is not "does it concatenate". It is that a shard which SILENTLY DID NOT
// RUN cannot shrink the suite into a smaller, quietly passing one. observeGalleryRun reconciles the
// observed scenarios against the catalog, so a missing shard must leave the merged report short —
// which surfaces as declared-but-not-run rather than as green.
//
// This is the failure the first sharded run actually had: four shards ran and all passed, every
// shard wrote to the same results.json because an explicit `outputFile` overrides
// PLAYWRIGHT_JSON_OUTPUT_NAME, and the merged report observed ZERO tests.

import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import test from 'node:test'
import {EventEmitter} from 'node:events'
import {runInNewContext} from 'node:vm'
import {createServer} from 'node:net'
import {spawn, spawnSync} from 'node:child_process'

import { mergeShardReports } from '../gallery-shard-merge.mjs'
import { observeGalleryRun } from '../gallery-observations.mjs'
import {
  runShardedGallery, linuxGroupHasRunningMembers, assertPortAvailable, stopServers, withServerCleanup, aggregateShardResults, collectShardReports, observeCompletedGalleryRun, parseShardAssignment, requiredGalleryStepIds,
} from '../run-gallery-gate.mjs'

const SUFFIX = ' is accessible and visually conformant'
const shard = (scenarioIds, stats = {}) => ({
  suites: [{specs: scenarioIds.map(id => ({title: `${id}${SUFFIX}`}))}],
  stats: {expected: scenarioIds.length, unexpected: 0, flaky: 0, skipped: 0, ...stats},
})

test('every shard contributes its specs and its stats', () => {
  const merged = mergeShardReports([shard(['a.one']), shard(['b.two']), shard(['c.three'])])
  assert.equal(merged.suites.length, 3)
  assert.equal(merged.stats.expected, 3)
})

test('stats sum rather than overwrite', () => {
  const merged = mergeShardReports([
    shard(['a.one'], {flaky: 2}),
    shard(['b.two'], {flaky: 3, unexpected: 1}),
  ])
  assert.equal(merged.stats.flaky, 5)
  assert.equal(merged.stats.unexpected, 1)
  assert.equal(merged.stats.expected, 2)
})

test('a missing shard leaves the merge SHORT, and reconciliation catches it', () => {
  // The whole point. null stands for a shard whose report was never written.
  const declared = ['a.one', 'b.two', 'c.three']
  const merged = mergeShardReports([shard(['a.one']), null, shard(['c.three'])])
  const observed = observeGalleryRun(merged, declared)
  assert.notEqual(observed.reconciliation, 'exact')
  assert.match(observed.reconciliation, /declared-but-not-run/)
  assert.match(observed.reconciliation, /b\.two/)
})

test('a complete merge reconciles exactly', () => {
  const declared = ['a.one', 'b.two', 'c.three']
  const merged = mergeShardReports([shard(['a.one']), shard(['b.two']), shard(['c.three'])])
  const observed = observeGalleryRun(merged, declared)
  assert.equal(observed.reconciliation, 'exact')
  assert.equal(observed.browserTests, 3)
  assert.equal(observed.scenarioBrowserTests, 3)
})

test('every shard missing is refused loudly, not reported as an empty pass', () => {
  // observeGalleryRun throws on an empty report rather than returning zero counts. That is what
  // turned the first broken sharded run red instead of letting it report a suite of no tests.
  assert.throws(() => observeGalleryRun(mergeShardReports([null, null]), ['a.one']),
    /report contains no tests/)
})

test('a failed browser subprocess still contributes its written observations', () => {
  const scratch = mkdtempSync(resolve(tmpdir(), 'hlp-failed-gallery-report-'))
  const reportPath = resolve(scratch, 'results.json')
  try {
    writeFileSync(reportPath, JSON.stringify(shard(['a.one'], {expected: 0, unexpected: 1})))
    const observed = observeCompletedGalleryRun({
      results: [{id: 'gallery-accessibility-and-parity', passed: false}],
      reportPath,
      scenarioIds: ['a.one'],
    })
    assert.equal(observed.browserTests, 1)
    assert.equal(observed.scenarioBrowserTests, 1)
    assert.equal(observed.outcomes.unexpected, 1)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})

// T-349, the MATRIX half. The shards now run on separate hosted runners and reach the collector as
// uploaded artifacts, so there is a new way for one to go missing that the in-process merge above
// could not have: its artifact is simply not there. The property the ticket asks to be PROVED
// rather than assumed is that this still fails the gate, so each of the three ways a matrix shard
// can vanish gets its own case below.

const producer = (index, shards, scenarioIds, overrides = {}) => ({
  schemaVersion: 1,
  kind: 'gallery-shard',
  shard: index,
  shards,
  passed: true,
  results: requiredGalleryStepIds.map(id => ({id, passed: true, durationMs: 1})),
  failure: undefined,
  playwrightReport: shard(scenarioIds),
  ...overrides,
})

test('--shard rejects a subset run, the way --record already rejects GALLERY_GREP', () => {
  assert.deepEqual(parseShardAssignment('3/8'), {index: 3, total: 8})
  assert.equal(parseShardAssignment(undefined), undefined)
  assert.throws(() => parseShardAssignment('8'), /expects <index>\/<total>/)
  assert.throws(() => parseShardAssignment('9/8'), /out of range/)
  assert.throws(() => parseShardAssignment('0/8'), /out of range/)
})

test('an absent shard ARTIFACT is refused by name, not merged around', () => {
  // Shard 2 of 3 never uploaded. This is the failure the matrix introduces and the in-process
  // merge never had: nothing on disk to merge, and no job left to notice.
  const present = [
    producer(1, 3, ['a.one']),
    producer(3, 3, ['c.three']),
  ]
  assert.throws(() => collectShardReports(present), /incomplete: 1 of 3 missing \(shards 2\)/)
})

test('no shard artifacts at all is refused, not read as an empty pass', () => {
  assert.throws(() => collectShardReports([]), /matrix produced nothing/)
})

test('shards that disagree on the total are refused', () => {
  // A re-run that changed the matrix size, or a stale artifact from an earlier run.
  assert.throws(
    () => collectShardReports([producer(1, 2, ['a.one']), producer(2, 3, ['b.two'])]),
    /disagree on the shard total/,
  )
})

test('a shard that RAN and failed a step fails the collected gate, and is named', () => {
  const broken = producer(2, 2, ['b.two'], {
    passed: false,
    results: requiredGalleryStepIds.map(id => ({
      id,
      passed: id !== 'gallery-accessibility-and-parity',
      durationMs: 1,
      ...(id === 'gallery-accessibility-and-parity' ? {failureOutput: 'budget exceeded'} : {}),
    })),
  })
  const aggregated = aggregateShardResults(
    collectShardReports([producer(1, 2, ['a.one']), broken]),
    requiredGalleryStepIds,
  )
  assert.equal(aggregated.length, requiredGalleryStepIds.length)
  assert.deepEqual(aggregated.map(entry => entry.id), requiredGalleryStepIds)
  const suite = aggregated.find(entry => entry.id === 'gallery-accessibility-and-parity')
  assert.equal(suite.passed, false)
  assert.match(suite.failureOutput, /budget exceeded/)
  // Every other step passed on both shards, so only the real failure is red.
  assert.equal(aggregated.filter(entry => !entry.passed).length, 1)
})

test('a shard whose reporter wrote nothing leaves the merge short, and reconciliation catches it', () => {
  // The step "passed" but playwrightReport is null -- the shape a killed-after-exit-0 run would
  // take. mergeShardReports contributes nothing for it, so the specs are declared-but-not-run.
  const declared = ['a.one', 'b.two']
  const complete = collectShardReports([
    producer(1, 2, ['a.one']),
    producer(2, 2, ['b.two'], {playwrightReport: null}),
  ])
  const merged = mergeShardReports(complete.map(report => report.playwrightReport))
  const observed = observeGalleryRun(merged, declared)
  assert.match(observed.reconciliation, /declared-but-not-run/)
  assert.match(observed.reconciliation, /b\.two/)
})

test('a complete matrix aggregates to nine passed steps and reconciles exactly', () => {
  const declared = ['a.one', 'b.two', 'c.three']
  const complete = collectShardReports([
    producer(1, 3, ['a.one']),
    producer(3, 3, ['c.three']),
    producer(2, 3, ['b.two']),
  ])
  // Restored to shard order regardless of the order the artifacts were read in.
  assert.deepEqual(complete.map(report => report.shard), [1, 2, 3])
  const aggregated = aggregateShardResults(complete, requiredGalleryStepIds)
  assert.ok(aggregated.every(entry => entry.passed))
  const observed = observeGalleryRun(mergeShardReports(complete.map(report => report.playwrightReport)), declared)
  assert.equal(observed.reconciliation, 'exact')
  assert.equal(observed.scenarioBrowserTests, 3)
})

// T-1264: literals below encode the requested POSIX lifecycle, not production-derived expectations.
test('occupied gallery port names the listener without stopping it', async () => {
  const listener = createServer()
  await new Promise(resolveListen => listener.listen(0, '127.0.0.1', resolveListen))
  const port = listener.address().port
  try {
    for (const platform of ['darwin', 'linux']) {
      await assert.rejects(assertPortAvailable(port, {platform, inspect: (command, args) => {
        assert.equal(command, 'lsof')
        assert.deepEqual(args, ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'])
        return {stdout: 'COMMAND PID USER\nnode 1234 gallery'}
      }}), error => {
        assert.ok(error.message.includes(`gallery port ${port} is unavailable`))
        assert.match(error.message, /node 1234 gallery/)
        return true
      })
    }
    await assert.rejects(assertPortAvailable(port, {platform: 'linux', inspect: () => ({error: {code: 'ENOENT'}})}), /is unavailable/)
    assert.equal(listener.listening, true)
  } finally { await new Promise(resolveClose => listener.close(resolveClose)) }
  await assertPortAvailable(port)
})

const gone = () => { throw Object.assign(new Error('gone'), {code: 'ESRCH'}) }
for (const graceful of [true, false]) {
  test(`gallery cleanup waits for the whole group; graceful=${graceful}`, async () => {
    const calls = []
    let probes = 0
    await stopServers([{child: {pid: 1234, killed: true}}, {child: {}}], {
      platform: 'darwin', timeoutMs: 1,
      kill: (pid, signal) => {
        calls.push([pid, signal])
        if (signal === 0 && (++probes > 1 || graceful)) gone()
      },
    })
    assert.deepEqual(calls, graceful
      ? [[-1234, 'SIGTERM'], [-1234, 0]]
      : [[-1234, 'SIGTERM'], [-1234, 0], [-1234, 'SIGKILL'], [-1234, 0]])
  })
}
for (const targetSignal of ['SIGTERM', 0, 'SIGKILL']) {
  test(`cleanup identifies denied group signal ${targetSignal}`, async () => {
    await assert.rejects(stopServers([{child: {pid: 1234}, exited: false}], {
      platform: 'darwin', timeoutMs: 1,
      kill: (_pid, signal) => { if (signal === targetSignal) throw Object.assign(new Error('denied'), {code: 'EPERM'}) },
    }), error => {
      assert.equal(error.errors[0].message, `gallery process group 1234 signal ${targetSignal} failed: EPERM (child exit observed: false)`)
      return true
    })
  })
}
test('EPERM probe waits for the owned child exit', async () => {
  const child = Object.assign(new EventEmitter(), {pid: 1234})
  const server = {child, exited: false}
  child.once('exit', () => { server.exited = true })
  const calls = []
  await stopServers([server], {platform: 'darwin', timeoutMs: 200, kill: (pid, signal) => {
    calls.push([pid, signal])
    if (signal === 0) { if (server.exited) gone(); setTimeout(() => child.emit('exit'), 10); throw Object.assign(new Error('denied'), {code: 'EPERM'}) }
  }})
  assert.deepEqual(calls, [[-1234, 'SIGTERM'], [-1234, 0], [-1234, 0]])
})
test('EPERM probe without exit escalates and reports the denied probe', async () => {
  const calls = []
  await assert.rejects(stopServers([{child: {pid: 1234}, exited: false}], {platform: 'darwin', timeoutMs: 1, kill: (pid, signal) => {
    calls.push([pid, signal]); if (signal === 0) throw Object.assign(new Error('denied'), {code: 'EPERM'})
  }}), error => {
    assert.equal(error.errors[0].message, 'gallery process group 1234 signal 0 failed: EPERM (child exit observed: false)'); return true
  })
  assert.deepEqual(calls, [[-1234, 'SIGTERM'], [-1234, 0], [-1234, 'SIGKILL'], [-1234, 0]])
})
test('an exited leader with persistent EPERM does not prove its group gone', async () => {
  const calls = []
  await assert.rejects(stopServers([{child: {pid: 1234}, exited: true}], {platform: 'darwin', timeoutMs: 1, kill: (pid, signal) => {
    calls.push([pid, signal]); if (signal === 0) throw Object.assign(new Error('denied'), {code: 'EPERM'})
  }}), error => { assert.equal(error.errors[0].message, 'gallery process group 1234 signal 0 failed: EPERM (child exit observed: true)'); return true })
  assert.deepEqual(calls, [[-1234, 'SIGTERM'], [-1234, 0], [-1234, 'SIGKILL'], [-1234, 0]])
})
test('probe denial does not leak into the post-KILL timeout', async () => {
  let killed = false
  await assert.rejects(stopServers([{child: {pid: 1234}, exited: false}], {platform: 'darwin', timeoutMs: 1, kill: (_pid, signal) => {
    if (signal === 'SIGKILL') killed = true
    if (signal === 0 && !killed) throw Object.assign(new Error('denied'), {code: 'EPERM'})
  }}), error => { assert.equal(error.errors[0].message, 'gallery process group 1234 did not exit'); return true })
})
test('a successful probe clears prior denial during the same wait', async () => {
  let killed = false, probes = 0
  await assert.rejects(stopServers([{child: {pid: 1234}}], {platform: 'darwin', timeoutMs: 70, kill: (_pid, signal) => {
    if (signal === 'SIGKILL') killed = true
    if (signal === 0 && killed && ++probes === 1) throw Object.assign(new Error('denied'), {code: 'EPERM'})
  }}), error => { assert.equal(error.errors[0].message, 'gallery process group 1234 did not exit'); return true })
})
test('ESRCH on SIGKILL ends cleanup without another probe', async () => {
  const calls = []
  await stopServers([{child: {pid: 1234}}], {platform: 'darwin', timeoutMs: 1, kill: (pid, signal) => {
    calls.push([pid, signal]); if (signal === 'SIGKILL') gone()
  }})
  assert.deepEqual(calls, [[-1234, 'SIGTERM'], [-1234, 0], [-1234, 'SIGKILL']])
})
test('cleanup does not mutate the shared cleanup error', async () => {
  const host = new EventEmitter()
  const failure = new AggregateError([new Error('literal detail')], 'literal cleanup')
  await assert.rejects(withServerCleanup(async () => { throw new Error('literal work') }, {host, stop: async () => { throw failure }}), /literal work/)
  assert.equal(failure.message, 'literal cleanup')
})
test('EPERM on TERM remains a named failure', async () => {
  await assert.rejects(stopServers([{child: {pid: 1234}, exited: false}], {platform: 'darwin', kill: () => { throw Object.assign(new Error('denied'), {code: 'EPERM'}) }}), error => {
    assert.equal(error.errors[0].message, 'gallery process group 1234 signal SIGTERM failed: EPERM (child exit observed: false)'); return true
  })
})
test('cleanup reports a previously observed child exit', async () => {
  await assert.rejects(stopServers([{child: {pid: 1234}, exited: true}], {
    platform: 'darwin', kill: () => { throw Object.assign(new Error('denied'), {code: 'EPERM'}) },
  }), error => {
    assert.equal(error.errors[0].message, 'gallery process group 1234 signal SIGTERM failed: EPERM (child exit observed: true)')
    return true
  })
})
test('gallery cleanup preserves Windows tree kill and waits for exit', async () => {
  const calls = []
  await stopServers([{child: {pid: 1234}}], {platform: 'win32',
    treeKill: (command, args) => calls.push([command, args]),
    kill: (pid, signal) => { assert.equal(pid, 1234); assert.equal(signal, 0); gone() },
  })
  assert.deepEqual(calls, [['taskkill', ['/pid', '1234', '/T', '/F']]])
})
test('gallery cleanup ignores exited groups and reports unkillable groups', async () => {
  await stopServers([{child: {pid: 1234}}], {platform: 'linux', kill: gone})
  await assert.rejects(stopServers([{child: {pid: 1234}}], {
    platform: 'linux', kill: () => {}, groupRunning: () => true, timeoutMs: 1,
  }), /gallery server cleanup failed/)
})
for (const failure of [false, true]) {
  test(`gallery cleanup is awaited on work completion; failure=${failure}`, async () => {
    const host = new EventEmitter()
    const events = []
    const work = withServerCleanup(async () => {
      events.push('work')
      if (failure) throw new Error('step failed')
    }, {host, stop: async () => { await Promise.resolve(); events.push('stopped') }})
    if (failure) await assert.rejects(work, /step failed/)
    else await work
    assert.deepEqual(events, ['work', 'stopped'])
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) assert.equal(host.listenerCount(signal), 0)
  })
}
test('every shard registers for signal cleanup and timeout cleanup is awaited', async () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'gallery-shard-lifecycle-'))
  mkdirSync(resolve(directory, 'test-results'))
  const children = []
  const timeoutGroups = []
  const signals = []
  let release
  const stopped = new Promise(resolveStop => { release = resolveStop })
  let done = false
  process.env.HARBORLINE_GALLERY_STEP_BUDGET_MS = '50'
  try {
    const work = withServerCleanup(async () => {
      const shards = runShardedGallery('owned-shards', directory, {}, 2, {
        spawnChild: (_executable, args, options) => {
          assert.equal(options.detached, process.platform !== 'win32')
          assert.match(args.join(' '), /--shard=[12]\/2/)
          const child = new EventEmitter()
          child.pid = 800001 + children.length
          child.stdout = new EventEmitter()
          child.stderr = new EventEmitter()
          children.push(child)
          return child
        },
        stop: async owned => {
          timeoutGroups.push(owned[0].child.pid)
          owned[0].child.emit('close', 0)
          await stopped
        },
      }).finally(() => { done = true })
      // Wait for both budget callbacks, then prove close alone did not finish the step.
      while (timeoutGroups.length < 2) await new Promise(r => setTimeout(r, 10))
      assert.equal(done, false)
      release()
      await assert.rejects(shards, /owned-shards failed/)
    }, {host: new EventEmitter(), stop: () => stopServers(undefined, {
      platform: 'darwin', kill: (pid, signal) => { signals.push([pid, signal]); gone() },
    })})
    await work
    assert.deepEqual(timeoutGroups, [800001, 800002])
    assert.deepEqual(signals, [[-800001, 'SIGTERM'], [-800002, 'SIGTERM']])
  } finally {
    release()
    delete process.env.HARBORLINE_GALLERY_STEP_BUDGET_MS
    rmSync(directory, {recursive: true, force: true})
  }
})

if (process.platform !== 'win32') test('real owned parent and grandchild group is stopped with escalation', async () => {
  const parent = spawn(process.execPath, ['-e', `
    const {spawn} = require('node:child_process');
    process.on('SIGTERM', () => {});
    const child = spawn('sh', ['-c', 'trap "" TERM; sleep 60 & echo $!; wait']);
    child.stdout.pipe(process.stdout);
    setTimeout(() => {}, 60000);
  `], {detached: true, stdio: ['ignore', 'pipe', 'pipe']})
  const closed = new Promise(r => parent.once('close', r))
  try {
    const grandchildPid = await new Promise((r, reject) => {
      parent.stdout.once('data', chunk => r(Number(String(chunk).trim())))
      parent.once('error', reject)
      parent.once('exit', () => reject(new Error('fixture exited before readiness')))
    })
    assert.ok(grandchildPid > 0)
    const calls = []
    await stopServers([{child: parent}], {
      timeoutMs: 1000,
      // Linux test probes only its own group's known members, never scans host processes.
      groupRunning: () => [parent.pid, grandchildPid].some(pid => {
        try {
          const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
          return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0] !== 'Z'
        } catch (error) { if (error.code === 'ENOENT') return false; throw error }
      }),
      kill: (pid, signal) => { if (signal !== 0) calls.push(signal); return process.kill(pid, signal) },
    })
    await closed
    assert.deepEqual(calls, ['SIGTERM', 'SIGKILL'])
    assert.equal(parent.signalCode, 'SIGKILL')
    if (process.platform !== 'linux') {
      assert.throws(() => process.kill(grandchildPid, 0), {code: 'ESRCH'})
    }
  } finally {
    try { process.kill(-parent.pid, 'SIGKILL') } catch (error) { if (error.code !== 'ESRCH') throw error }
    await closed
  }
})

test('an interrupt refuses the next step before it can spawn', () => {
  // Isolate the module-level interrupted flag from other tests.
  const script = `
    const {EventEmitter} = await import('node:events')
    const {withServerCleanup, run} = await import(${JSON.stringify(new URL('../run-gallery-gate.mjs', import.meta.url).href)})
    const host = new EventEmitter()
    host.exit = () => {}
    await withServerCleanup(async () => {
      host.emit('SIGINT')
      await run('must-not-start', process.execPath, ['-e', 'process.stdout.write("STARTED")'])
    }, {host, stop: async () => {}})
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {encoding: 'utf8'})
  assert.equal(result.status, 1)
  assert.match(result.stderr, /gallery gate interrupted/)
  assert.equal(result.stdout, '')
})

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  test(`gallery ${signal} waits for cleanup and removes handlers`, async () => {
    const host = new EventEmitter()
    const events = []
    let finish
    const exited = new Promise(resolveExit => { host.exit = exitCode => { events.push(exitCode); resolveExit() } })
    const work = withServerCleanup(() => new Promise(resolveWork => { finish = resolveWork }), {
      host, stop: async () => { await Promise.resolve(); events.push('stopped') },
    })
    host.emit(signal)
    await exited
    finish()
    await work
    assert.deepEqual(events, ['stopped', code])
    for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) assert.equal(host.listenerCount(name), 0)
  })
}

test('completed unsharded steps clean descendants before returning and leave no registered group', () => {
  const script = `
    const {EventEmitter} = await import('node:events')
    const cp = (await import('node:child_process')).default
    const {syncBuiltinESMExports} = await import('node:module')
    const child = Object.assign(new EventEmitter(), {pid: 1234, stdout: new EventEmitter(), stderr: new EventEmitter()})
    const calls = []
    cp.spawn = () => { queueMicrotask(() => { child.emit('exit', 0, null); child.emit('close', 0) }); return child }
    cp.spawnSync = () => { calls.push('treeKill') }
    process.kill = (pid, signal) => { calls.push([pid,signal]); if (signal === 0) throw Object.assign(new Error('gone'), {code:'ESRCH'}) }
    syncBuiltinESMExports()
    const {run, stopServers} = await import(${JSON.stringify(new URL('../run-gallery-gate.mjs', import.meta.url).href)})
    await run('literal', 'literal', [])
    const beforeFinal = JSON.stringify(calls)
    await stopServers()
    process.stdout.write(JSON.stringify({beforeFinal, afterFinal: JSON.stringify(calls)}))
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {encoding: 'utf8'})
  assert.equal(result.status, 0)
  const expected = process.platform === 'win32' ? '["treeKill",[1234,0]]' : '[[-1234,"SIGTERM"],[-1234,0]]'
  assert.deepEqual(JSON.parse(result.stdout), {beforeFinal: expected, afterFinal: expected})
})

test('signal cleanup prints individual failure details', () => {
  const script = `
    const {EventEmitter} = await import('node:events')
    const {withServerCleanup} = await import(${JSON.stringify(new URL('../run-gallery-gate.mjs', import.meta.url).href)})
    const host = new EventEmitter()
    host.stderr = process.stderr
    host.exit = code => process.exit(code)
    void withServerCleanup(() => new Promise(() => {}), {host, stop: async () => { throw new AggregateError([new Error('gallery process group 1234 signal 0 failed: EPERM (child exit observed: false)')], 'gallery server cleanup failed') }})
    host.emit('SIGINT')
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {encoding: 'utf8'})
  assert.equal(result.status, 1)
  assert.match(result.stderr, /gallery process group 1234 signal 0 failed: EPERM \(child exit observed: false\)/)
})

// proc_pid_stat(5): after comm, fields 3/4/5 are state/parent PID/process group.
const procFixture = records => ({
  list: path => { assert.equal(path, '/proc'); return Object.keys(records) },
  read: path => {
    const record = records[path.split('/')[2]]
    if (record instanceof Error) throw record
    return record
  },
})
test('Linux group probe ignores zombies, unrelated groups, and vanished PIDs', () => {
  const records = {
    1234: '1234 (node (server)) Z 1 1234 1234 0',
    1235: '1235 (node worker) Z 1 1234 1234 0',
    9876: '9876 (unrelated) R 1 9876 9876 0',
    9999: Object.assign(new Error('gone'), {code: 'ENOENT'}),
    self: 'not a PID',
  }
  assert.equal(linuxGroupHasRunningMembers(1234, procFixture(records)), false)
  for (const state of ['R', 'S', 'D', 'T']) {
    records[1235] = `1235 (node worker) ${state} 1 1234 1234 0`
    assert.equal(linuxGroupHasRunningMembers(1234, procFixture(records)), true)
  }
  records[1235] = Object.assign(new Error('denied'), {code: 'EACCES'})
  assert.equal(linuxGroupHasRunningMembers(1234, procFixture(records)), false)
  records[1235] = 'unparseable stat'
  assert.equal(linuxGroupHasRunningMembers(1234, procFixture(records)), false)
})
test('Linux cleanup accepts a zombie-only group even while kill(0) succeeds', async () => {
  const calls = []
  await stopServers([{child: {pid: 1234}}], {platform: 'linux', timeoutMs: 1,
    kill: (pid, signal) => calls.push([pid, signal]),
    groupRunning: pid => linuxGroupHasRunningMembers(pid, procFixture({
      1235: '1235 (orphan worker) Z 1 1234 1234 0',
    })),
  })
  assert.deepEqual(calls, [[-1234, 'SIGTERM'], [-1234, 0]])
})
test('Linux cleanup escalates while a member runs, then accepts its zombie', async () => {
  const calls = []
  let state = 'S'
  await stopServers([{child: {pid: 1234}}], {platform: 'linux', timeoutMs: 1,
    kill: (pid, signal) => { calls.push([pid, signal]); if (signal === 'SIGKILL') state = 'Z' },
    groupRunning: pid => linuxGroupHasRunningMembers(pid, procFixture({
      1235: `1235 (worker) ${state} 1 1234 1234 0`,
    })),
  })
  assert.deepEqual(calls, [[-1234, 'SIGTERM'], [-1234, 0], [-1234, 'SIGKILL'], [-1234, 0]])
})
test('cleanup failure retains the original work failure and cleanup detail', async () => {
  await assert.rejects(withServerCleanup(
    async () => { throw new Error('literal step exceeded its budget') },
    {stop: async () => { throw new AggregateError([new Error('literal EPERM')], 'gallery server cleanup failed') }},
  ), {message: 'gallery server cleanup failed: literal step exceeded its budget; literal EPERM'})
})

test('cleanup failure after completed work still emits the gate failure report', () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'gallery-cleanup-report-'))
  writeFileSync(resolve(directory, 'gallery-shard-1.json'), JSON.stringify({
    shard: 1, shards: 1,
    results: requiredGalleryStepIds.map(id => ({id, passed: true, durationMs: 1})),
    playwrightReport: shard([]),
  }))
  try {
    const script = `
      process.argv.push('--merge=' + process.argv[1])
      const {main, stopServers} = await import(${JSON.stringify(new URL('../run-gallery-gate.mjs', import.meta.url).href)})
      await main({stop: () => stopServers([{child: {pid: 1234}}], {
        platform: 'linux', timeoutMs: 1, kill: () => {},
        groupRunning: () => { throw new Error('injected process probe failure') },
      })})
    `
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script, directory], {encoding: 'utf8'})
    assert.equal(result.status, 1)
    const report = JSON.parse(result.stdout)
    assert.equal(report.status, 'FAIL')
    assert.equal(report.failure, 'gallery server cleanup failed: injected process probe failure')
    assert.equal(report.results.length, 9)
    assert.ok(report.results.every(entry => entry.passed), 'work completed before the injected cleanup failure')
  } finally { rmSync(directory, {recursive: true, force: true}) }
})

test('unreadable foreign proc records do not fail zombie-group cleanup', async () => {
  const records = {
    9000: Object.assign(new Error('foreign denied'), {code: 'EACCES'}),
    9001: 'malformed foreign stat',
    9002: '9002 (foreign) bad 1 9002 0',
    1234: '1234 (owned) Z 1 1234 0',
  }
  await stopServers([{child: {pid: 1234}}], {
    platform: 'linux', kill: () => {}, timeoutMs: 1,
    groupRunning: pid => linuxGroupHasRunningMembers(pid, procFixture(records)),
  })
  records[1234] = Object.assign(new Error('owned denied'), {code: 'EACCES'})
  assert.equal(linuxGroupHasRunningMembers(1234, procFixture(records)), true)
  records[1234] = '1234 (owned) invalid 1 1234 0'
  assert.throws(() => linuxGroupHasRunningMembers(1234, procFixture(records)), /owned group 1234/)
})

// Oracle: Q41 requires deletable children of existing owned mounts and JSON outside cleaned directories.
function playwrightConfig(env) {
  const text = readFileSync(new URL('../../gallery/tests/playwright.config.ts', import.meta.url), 'utf8')
    .replace(/^import .*from '@playwright\/test'\s*$/m, '')
    .replace('export default defineConfig', 'globalThis.config = defineConfig')
  const context = {process: {env}, defineConfig: value => value}
  runInNewContext(text, context)
  return context.config
}
test('Q41 isolated Playwright uses shard-private children and keeps JSON outside cleanup', () => {
  for (const shard of ['1', '2']) {
    const config = playwrightConfig({HARBORLINE_PHASE4_WORKER: '1', HARBORLINE_CI_GALLERY: '1',
      PLAYWRIGHT_JSON_OUTPUT_NAME: `test-results/results-shard-${shard}.json`})
    assert.equal(config.outputDir, `test-results/artifacts-${shard}`)
    assert.equal(config.reporter.find(row => row[0] === 'html')[1].outputFolder, `playwright-report/shard-${shard}`)
    assert.equal(config.reporter.find(row => row[0] === 'json')[1].outputFile, `test-results/results-shard-${shard}.json`)
  }
  const single = playwrightConfig({HARBORLINE_PHASE4_WORKER: '1', HARBORLINE_CI_GALLERY: '1'})
  assert.equal(single.outputDir, 'test-results/artifacts-single')
  assert.equal(single.reporter.find(row => row[0] === 'json')[1].outputFile, 'test-results/results.json')
})
test('Q41 ordinary Playwright keeps existing output and reporter defaults', () => {
  const config = playwrightConfig({HARBORLINE_CI_GALLERY: '1'})
  assert.equal(config.outputDir, undefined)
  assert.equal(config.reporter.find(row => row[0] === 'html')[1].outputFolder, 'playwright-report')
  assert.equal(config.reporter.find(row => row[0] === 'json')[1].outputFile, 'test-results/results.json')
})
