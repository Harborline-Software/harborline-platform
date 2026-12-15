#!/usr/bin/env node
import assert from 'node:assert/strict'
import {test} from 'node:test'

import path from 'node:path'
import {execFileSync, spawn, spawnSync} from 'node:child_process'
import {createHash, randomUUID} from 'node:crypto'
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {killProcessTreeSync} from '../resolve-command.mjs'
import {tmpdir} from 'node:os'

import {changedLines, changedSourceFiles, configProblems, fullModeBreak, isTestProject, mutableChanges, mutateProject, plainRazor, razorTested, reportCounts, repository, run,
  sourceDirectories, scoreVerdict, survivorsOnChangedLines, thresholdsFor} from '../stryker.mjs'

const repoRoot = path.resolve('stryker-fixture-repo')
const diagnosticTarget = 'projections/dotnet/blocks/hlp.blocks.builder-definitions.tests/Harborline.Blocks.BuilderDefinitions.Tests.csproj'
const diagnosticFixture = path.join(import.meta.dirname, 'fixtures', 'stryker-diagnostic-process-fixture.mjs')

test('changed-file config preserves folders when source files share a basename', async t => {
  const control = mkdtempSync(path.join(tmpdir(), 'stryker-changed-paths-'))
  let output
  t.after(() => {
    if (output) rmSync(output, {recursive: true, force: true})
    rmSync(control, {recursive: true, force: true})
  })
  const result = await mutateProject(diagnosticTarget,
    ['projections/dotnet/blocks/hlp.blocks.builder-definitions/New/Widget.cs',
      'projections/dotnet/blocks/hlp.blocks.builder/Linked/Widget.cs'],
    ['--control', control, '--mode', 'normal'], [process.execPath, diagnosticFixture, 'child'])
  output = result.output
  assert.equal(result.status, 0)
  const config = JSON.parse(readFileSync(path.join(output, 'stryker-config.json'), 'utf8'))['stryker-config']
  assert.deepEqual(config.mutate, ['New/Widget.cs', '../hlp.blocks.builder/Linked/Widget.cs'])
  assert.equal(config.mutate.some(pattern => path.matchesGlob('Old/Widget.cs', pattern)), false)
})

async function diagnosticProcess(t, mode, operation, {paused = false} = {}) {
  const control = mkdtempSync(path.join(tmpdir(), 'stryker-diagnostics-'))
  const nonce = randomUUID()
  writeFileSync(path.join(control, 'nonce'), nonce)
  const child = spawn(process.execPath, [diagnosticFixture, 'wrapper', '--test', diagnosticTarget, '--control', control, '--mode', mode,
    ...(operation ? ['--operation', operation] : [])],
    {stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32'})
  const stdout = []
  let stderr = '', closed = false
  child.stdout.on('data', data => { stdout.push(data) })
  if (paused) child.stdout.pause()
  child.stderr.on('data', data => { stderr += data })
  const done = new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code, signal) => { closed = true; resolve({code, signal}) })
  })
  const json = name => {
    const text = readFileSync(path.join(control, name), 'utf8')
    return JSON.parse(name.endsWith('.jsonl') ? text.slice(0, text.lastIndexOf('\n')).split('\n').at(-1) : text)
  }
  t.after(async () => {
    writeFileSync(path.join(control, 'release'), '')
    writeFileSync(path.join(control, 'sink-release'), '')
    child.stdout.resume()
    if (existsSync(path.join(control, 'producer.json'))) {
      const identity = json('producer.json')
      assert.equal(identity.nonce, nonce)
      writeFileSync(path.join(control, 'burst-release.json'), JSON.stringify(identity))
      await until(() => {
        if (existsSync(path.join(control, 'producer-stopped.json'))) return true
        try { process.kill(identity.pid, 0); return false } catch { return true }
      }, 'burst producer neither exited nor released cooperatively')
    }
    if (mode.startsWith('live-') && existsSync(path.join(control, 'ready.json'))) {
      const {pid} = json('ready.json')
      await until(() => {
        if (existsSync(path.join(control, 'leader-stopped'))) return true
        try { process.kill(pid, 0); return false } catch { return true }
      }, 'fixture leader neither exited nor released cooperatively')
    }
    if (existsSync(path.join(control, 'descendant.json'))) {
      const identity = json('descendant.json'), alive = json('alive.jsonl')
      assert.equal(identity.nonce, nonce)
      assert.deepEqual({pid: alive.pid, nonce: alive.nonce}, identity)
      writeFileSync(path.join(control, 'descendant-release.json'), JSON.stringify(identity))
      await until(() => existsSync(path.join(control, 'descendant-stopped.json')), 'fixture descendant did not release cooperatively')
      assert.deepEqual(json('descendant-stopped.json'), identity)
    }
    if (!closed && child.exitCode === null && child.signalCode === null) killProcessTreeSync(child.pid)
    await done
    const output = existsSync(path.join(control, 'ready.json')) ? json('ready.json').output :
      existsSync(path.join(control, 'result.json')) ? json('result.json').output :
      existsSync(path.join(control, 'sink-wire.log')) && readFileSync(path.join(control, 'sink-wire.log'), 'utf8').startsWith('[stryker-diagnostic] ') ?
        JSON.parse(readFileSync(path.join(control, 'sink-wire.log'), 'utf8').split('\n')[0].slice('[stryker-diagnostic] '.length)).payload.output : undefined
    if (process.env.STRYKER_DIAGNOSTIC_EVIDENCE) {
      const evidence = path.join(process.env.STRYKER_DIAGNOSTIC_EVIDENCE, nonce)
      mkdirSync(evidence, {recursive: true})
      cpSync(control, path.join(evidence, 'control'), {recursive: true})
      if (output) cpSync(output, path.join(evidence, 'attempt'), {recursive: true})
      writeFileSync(path.join(evidence, 'stdout.log'), Buffer.concat(stdout))
      writeFileSync(path.join(evidence, 'stderr.log'), stderr)
      t.diagnostic(JSON.stringify({mode, operation, evidence, exit: await done}))
    }
    if (output) {
      assert.equal(path.dirname(path.resolve(output)), path.resolve('StrykerOutput'))
      rmSync(output, {recursive: true, force: true})
    }
    rmSync(control, {recursive: true, force: true})
  })
  return {control, done, json, stdout: () => Buffer.concat(stdout).toString('utf8'), stderr: () => stderr, closed: () => closed,
    resume: () => child.stdout.resume(), breakPipe: () => child.stdout.destroy()}
}

async function until(predicate, message, timeout = 10000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return
    await delay(25)
  }
  assert.fail(message)
}

for (const order of ['callback-first', 'drain-first']) {
  test(`console false waits for both callback and drain with ${order}`, async t => {
    const fixture = await diagnosticProcess(t, `sink-${order}`)
    await until(() => existsSync(path.join(fixture.control, 'sink-pending.json')), 'public Writable was bypassed')
    await delay(100)
    assert.equal(existsSync(path.join(fixture.control, 'returned')), false)
    assert.equal(readFileSync(path.join(fixture.control, 'sink-writes.jsonl'), 'utf8').trim().split('\n').length, 1)
    writeFileSync(path.join(fixture.control, 'sink-release'), '')
    assert.deepEqual(await fixture.done, {code: 0, signal: null})
    assert.equal(fixture.json('result.json').outcome.kind, 'completed')
    const writes = readFileSync(path.join(fixture.control, 'sink-writes.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
    assert.ok(writes.every(write => !write.pending), 'another write preceded callback and drain settlement')
  })
}

for (const kind of ['error', 'true-error', 'close']) {
  test(`console ${kind} before spawn refuses without an unhandled event`, async t => {
    const fixture = await diagnosticProcess(t, `sink-${kind}`)
    await until(() => existsSync(path.join(fixture.control, 'sink-pending.json')), 'public Writable was bypassed')
    writeFileSync(path.join(fixture.control, 'sink-release'), '')
    assert.deepEqual(await fixture.done, {code: 0, signal: null})
    const result = fixture.json('result.json')
    assert.equal(result.observerFailed, true)
    assert.equal(result.outcome.cause, 'observer')
    assert.equal(existsSync(path.join(fixture.control, 'ready.json')), false)
    assert.equal(fixture.stderr(), '')
  })
}

for (const operation of ['run', 'full', 'baseline']) {
  for (const nonzero of [false, true]) {
    test(`terminal callback failure stops ${operation} with native ${nonzero ? 23 : 0}`, async t => {
      const baseline = readFileSync('tooling/stryker-baselines.json')
      const configPath = path.join(path.dirname(diagnosticTarget), 'stryker-config.json'), config = readFileSync(configPath)
      const fixture = await diagnosticProcess(t, `sink-terminal-error${nonzero ? '-nonzero' : ''}`, operation)
      await until(() => existsSync(path.join(fixture.control, 'sink-pending.json')), 'terminal was not submitted through public Writable')
      assert.equal(existsSync(path.join(fixture.control, 'returned')), false)
      writeFileSync(path.join(fixture.control, 'sink-release'), '')
      assert.deepEqual(await fixture.done, {code: nonzero ? 23 : 1, signal: null})
      const result = fixture.json('result.json')
      assert.equal(result.observerFailed, true)
      assert.equal(result.status, nonzero ? 23 : 0)
      assert.equal(result.outcome.cause, nonzero ? 'exit' : 'observer')
      assert.equal(result.cleanupUnavailable, undefined)
      assert.deepEqual(readFileSync(path.join(fixture.control, 'projects.jsonl'), 'utf8').trim().split('\n').map(JSON.parse), [diagnosticTarget])
      assert.deepEqual(readFileSync('tooling/stryker-baselines.json'), baseline)
      assert.deepEqual(readFileSync(configPath), config)
      const stored = JSON.parse(readFileSync(path.join(result.output, 'diagnostics', 'result.json'), 'utf8'))
      assert.equal(stored.observerFailed, true)
      const terminals = readFileSync(path.join(result.output, 'diagnostics', 'progress.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter(r => r.source === 'terminal')
      assert.equal(terminals.length, 1)
      assert.equal(terminals[0].payload.outcome.kind, nonzero ? 'failed' : 'completed')
      assert.doesNotMatch(readFileSync(path.join(fixture.control, 'sink-wire.log'), 'utf8'), /\*\*FAIL\*\*|score 100/)
      assert.equal(fixture.stderr(), '')
    })
  }
  test(`live cleanup true stops ${operation} on sticky observer failure`, async t => {
    const baseline = readFileSync('tooling/stryker-baselines.json')
    const configPath = path.join(path.dirname(diagnosticTarget), 'stryker-config.json'), config = readFileSync(configPath)
    const fixture = await diagnosticProcess(t, 'live-true-observer', operation)
    await until(() => existsSync(path.join(fixture.control, 'ready.json')), 'child did not become ready')
    const {output, pid} = fixture.json('ready.json')
    renameSync(path.join(output, 'logs'), path.join(output, 'logs-retained'))
    writeFileSync(path.join(output, 'logs'), 'not a directory')
    assert.deepEqual(await fixture.done, {code: 1, signal: null})
    const result = fixture.json('result.json')
    assert.equal(result.observerFailed, true)
    assert.equal(result.cleanupUnavailable, undefined)
    assert.equal(result.outcome.cause, 'observer')
    assert.deepEqual(fixture.json('cleanup-called.json'), {pid})
    assert.deepEqual(readFileSync(path.join(fixture.control, 'projects.jsonl'), 'utf8').trim().split('\n').map(JSON.parse), [diagnosticTarget])
    assert.deepEqual(readFileSync('tooling/stryker-baselines.json'), baseline)
    assert.deepEqual(readFileSync(configPath), config)
    assert.doesNotMatch(fixture.stdout(), /\*\*FAIL\*\*/)
  })
}

test('actual broken stdout after readiness fails durably without an unhandled error', async t => {
  const fixture = await diagnosticProcess(t, 'wait')
  await until(() => existsSync(path.join(fixture.control, 'ready.json')), 'child did not become ready')
  fixture.breakPipe()
  await until(fixture.closed, 'broken pipe did not stop the wrapper')
  assert.deepEqual(await fixture.done, {code: 0, signal: null})
  const result = fixture.json('result.json')
  assert.equal(result.observerFailed, true)
  assert.equal(result.outcome.cause, 'observer')
  assert.equal(fixture.stderr(), '')
  const stored = JSON.parse(readFileSync(path.join(result.output, 'diagnostics', 'result.json'), 'utf8'))
  assert.equal(stored.observerFailed, true)
})

test('a real core Writable preserves UTF8 and prefixes across split journal records', async t => {
  const fixture = await diagnosticProcess(t, 'sink-core')
  await until(() => existsSync(path.join(fixture.control, 'ready.json')), 'child did not become ready')
  const {output} = fixture.json('ready.json')
  const line = 'Z'.repeat(65500) + '🙂 café\r\0::warning::quoted " text' + 'Q'.repeat(70000)
  writeFileSync(path.join(output, 'logs', 'log-20261028.txt'), `${line}\n`)
  assert.deepEqual(await fixture.done, {code: 0, signal: null})
  const journal = readFileSync(path.join(output, 'diagnostics', 'progress.jsonl'), 'utf8')
  const records = journal.trim().split('\n').map(JSON.parse)
  assert.ok(records.some(record => record.source === 'nativeDebug' && record.payload.line === line))
  assert.equal(records.filter(record => record.source === 'terminal').length, 1)
  assert.equal(readFileSync(path.join(fixture.control, 'sink-wire.log'), 'utf8'),
    journal.split('\n').slice(0, -1).map(record => `[stryker-diagnostic] ${record}\n`).join(''))
})

test('a synchronous console throw refuses before spawning', async t => {
  const fixture = await diagnosticProcess(t, 'sink-throw')
  assert.deepEqual(await fixture.done, {code: 0, signal: null})
  assert.equal(fixture.json('result.json').observerFailed, true)
  assert.equal(existsSync(path.join(fixture.control, 'ready.json')), false)
})

test('an awaited run prelude failure refuses before the first project', async t => {
  const fixture = await diagnosticProcess(t, 'sink-error', 'run')
  await until(() => existsSync(path.join(fixture.control, 'sink-pending.json')), 'prelude was not submitted')
  assert.equal(existsSync(path.join(fixture.control, 'projects.jsonl')), false)
  writeFileSync(path.join(fixture.control, 'sink-release'), '')
  assert.deepEqual(await fixture.done, {code: 1, signal: null})
  assert.equal(existsSync(path.join(fixture.control, 'projects.jsonl')), false)
  assert.equal(fixture.stderr(), '')
})

for (const operation of ['run', 'full']) {
  test(`a failed ${operation} summary preserves the preceding native exit 23`, async t => {
    const fixture = await diagnosticProcess(t, 'sink-summary-error-nonzero', operation)
    await until(() => existsSync(path.join(fixture.control, 'sink-pending.json')), 'failure summary was not submitted')
    assert.equal(fixture.json('result.json').status, 23)
    writeFileSync(path.join(fixture.control, 'sink-release'), '')
    assert.deepEqual(await fixture.done, {code: 23, signal: null})
    assert.deepEqual(readFileSync(path.join(fixture.control, 'projects.jsonl'), 'utf8').trim().split('\n').map(JSON.parse), [diagnosticTarget])
    assert.equal(fixture.stderr(), '')
  })
}

for (const mode of ['sink-late-error', 'sink-late-callback-error']) {
  test(`a refused pending write owns ${mode} after local handles close`, async t => {
    const fixture = await diagnosticProcess(t, mode)
    await until(() => existsSync(path.join(fixture.control, 'sink-pending.json')), 'heartbeat was not held')
    const {output} = fixture.json('ready.json')
    renameSync(path.join(output, 'logs'), path.join(output, 'logs-retained'))
    writeFileSync(path.join(output, 'logs'), 'not a directory')
    await until(() => existsSync(path.join(fixture.control, 'returned')), 'refusal waited for the pending write')
    assert.equal(fixture.json('result.json').observerFailed, true)
    const journal = readFileSync(path.join(output, 'diagnostics', 'progress.jsonl'))
    writeFileSync(path.join(fixture.control, 'sink-release'), '')
    assert.deepEqual(await fixture.done, {code: 0, signal: null})
    assert.deepEqual(readFileSync(path.join(output, 'diagnostics', 'progress.jsonl')), journal)
    assert.equal(fixture.stderr(), '')
  })
}

test('actual paused pipe cancellation persists its local checkpoint before reader resume', async t => {
  const fixture = await diagnosticProcess(t, 'wait', undefined, {paused: true})
  await until(() => existsSync(path.join(fixture.control, 'ready.json')), 'child did not become ready')
  const {output} = fixture.json('ready.json')
  writeFileSync(path.join(fixture.control, 'cancel'), '')
  const resultPath = path.join(output, 'diagnostics', 'result.json')
  await until(() => existsSync(resultPath), 'local cancellation checkpoint waited for reader resume')
  const stored = JSON.parse(readFileSync(resultPath, 'utf8'))
  assert.equal(stored.signal, 'SIGTERM')
  assert.equal(stored.outcome.cause, 'interrupted')
  await until(() => readFileSync(path.join(output, 'diagnostics', 'progress.jsonl'), 'utf8').includes('"source":"terminal"'), 'local terminal checkpoint did not finish')
  assert.equal(readFileSync(path.join(output, 'diagnostics', 'progress.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter(r => r.source === 'terminal').length, 1)
  fixture.resume()
  const exit = await fixture.done
  assert.ok(exit.code !== 0 || exit.signal)
})

for (const paused of [false, true]) {
  test(`actual ${paused ? 'paused then resumed' : 'immediate'} reader delivers the 1600-line native burst`, {timeout: 180000}, async t => {
    const fixture = await diagnosticProcess(t, 'burst', undefined, {paused})
    await until(() => existsSync(path.join(fixture.control, 'producer.json')), 'burst producer did not become ready')
    await delay(4000)
    fixture.resume()
    const identity = fixture.json('producer.json')
    writeFileSync(path.join(fixture.control, 'burst-release.json'), JSON.stringify(identity))
    await until(fixture.closed, 'burst fixture exceeded its 150-second harness bound', 150000)
    assert.deepEqual(await fixture.done, {code: 0, signal: null})
    const result = fixture.json('result.json')
    assert.equal(result.outcome.kind, 'completed')
    assert.equal(result.counts.tested, 1)
    assert.deepEqual(fixture.json('producer-stopped.json'), identity)
    assert.equal(readFileSync(path.join(result.output, 'logs', 'log-20261026.txt')).length, 3228800)
    const journal = readFileSync(path.join(result.output, 'diagnostics', 'progress.jsonl'), 'utf8')
    const records = journal.trim().split('\n').map(JSON.parse), native = records.filter(r => r.source === 'nativeDebug')
    assert.equal(native.length, 1600)
    assert.equal(native[0].payload.line, 'nativeDiagnostic ' + 'X'.repeat(2000))
    assert.equal(native[1599].payload.line, 'nativeDiagnostic ' + 'X'.repeat(2000))
    assert.equal(records.filter(r => r.source === 'terminal').length, 1)
    assert.equal(fixture.stdout(), journal.split('\n').slice(0, -1).map(line => `[stryker-diagnostic] ${line}\n`).join(''))
    assert.equal(fixture.stderr(), '')
  })
}

test('cancellation checkpoints locally before the paused reader resumes', async t => {
  const fixture = await diagnosticProcess(t, 'sink-callback-first', undefined, {paused: true})
  await until(() => existsSync(path.join(fixture.control, 'sink-pending.json')), 'public Writable was bypassed')
  writeFileSync(path.join(fixture.control, 'cancel'), '')
  await until(fixture.closed, 'cancellation waited for remote drain')
  const wire = readFileSync(path.join(fixture.control, 'sink-wire.log'), 'utf8')
  const prepared = JSON.parse(wire.slice('[stryker-diagnostic] '.length))
  const stored = JSON.parse(readFileSync(path.join(prepared.payload.output, 'diagnostics', 'result.json'), 'utf8'))
  assert.equal(stored.signal, 'SIGTERM')
  assert.equal(stored.outcome.cause, 'interrupted')
  const records = readFileSync(path.join(prepared.payload.output, 'diagnostics', 'progress.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
  assert.equal(records.filter(r => r.source === 'terminal').length, 1)
  assert.equal(existsSync(path.join(fixture.control, 'sink-release')), false)
  fixture.resume()
})

test('mutation diagnostics reach disk and console while the real child is alive', async t => {
  const fixture = await diagnosticProcess(t, 'wait')
  await until(() => existsSync(path.join(fixture.control, 'ready.json')), 'child did not become ready')
  const {output} = fixture.json('ready.json')
  await until(() => existsSync(path.join(output, 'diagnostics', 'progress.jsonl')) &&
    readFileSync(path.join(output, 'diagnostics', 'progress.jsonl'), 'utf8').includes('heartbeat'), 'live journal missing while child waits for release')
  assert.equal(fixture.closed(), false)
  assert.ok(existsSync(path.join(output, 'diagnostics', 'progress.jsonl')), 'live journal missing while child waits for release')
  assert.match(readFileSync(path.join(output, 'diagnostics', 'progress.jsonl'), 'utf8'), /heartbeat/)
  assert.equal(readFileSync(path.join(output, 'diagnostics', 'stdout.log'), 'utf8'), 'stdout before release\0\r\n::warning::untrusted stdout\n')
  assert.equal(readFileSync(path.join(output, 'diagnostics', 'stderr.log'), 'utf8'), 'stderr before release\0\r\n::error::untrusted stderr\n')
  await until(() => /nativeDebug.*Session succeeded; mutant outcome unknown/.test(fixture.stdout()),
    'native debug diagnostic did not reach the console while the child was alive')
  assert.equal(fixture.closed(), false)
  writeFileSync(path.join(fixture.control, 'release'), '')
  assert.deepEqual(await fixture.done, {code: 0, signal: null})
  assert.equal(fixture.json('result.json').outcome.kind, 'completed')
  const records = fixture.stdout().trim().split('\n').map(line => {
    assert.match(line, /^\[stryker-diagnostic\] /)
    return JSON.parse(line.slice('[stryker-diagnostic] '.length))
  })
  assert.ok(records.every(record => !Number.isNaN(Date.parse(record.at))))
  const native = records.filter(record => record.source === 'nativeDebug').map(record => record.payload.line)
  assert.ok(native.includes('native UTF8 café 🙂'))
  assert.ok(native.includes('native final line without newline'))
  assert.ok(native.includes('late log file'))
  assert.ok(native.includes('::notice::untrusted native'))
  assert.equal(records.filter(record => record.source === 'terminal').length, 1)
  assert.equal(fixture.stderr(), '')
  const identity = JSON.parse(readFileSync(path.join(output, 'diagnostics', 'attempt.json'), 'utf8'))
  assert.equal(identity.configSha256, createHash('sha256').update(readFileSync(identity.configFile)).digest('hex'))
  assert.deepEqual(identity.argv.slice(2), fixture.json('ready.json').argv.slice(1))
  assert.equal('env' in identity, false)
  const generated = JSON.parse(readFileSync(identity.configFile, 'utf8'))['stryker-config']
  assert.equal(generated['coverage-analysis'], 'off')
  assert.deepEqual(generated.since, {enabled: false})
  assert.deepEqual(generated.reporters, ['json'])
  assert.deepEqual(generated.thresholds, {high: 80, low: 74, break: 0})
})

test('native console tails primary dated logs and retains worker traces as artifacts', async t => {
  const fixture = await diagnosticProcess(t, 'success')
  assert.deepEqual(await fixture.done, {code: 0, signal: null})
  const {output} = fixture.json('result.json')
  const records = fixture.stdout().trim().split('\n').map(line => JSON.parse(line.slice('[stryker-diagnostic] '.length)))
  const native = records.filter(record => record.source === 'nativeDebug')
  assert.ok(native.some(record => record.payload.line ===
    '2026-10-26T09:07:42.8119840-04:00  [DBG] "Runner 0": Using 1606 ms as test run timeout (281bb51f)'))
  assert.ok(native.some(record => record.payload.line ===
    '2026-10-26T09:07:45.2880760-04:00  [DBG] Test run for "5: Statement mutation" is "success"  (26093294)'))
  assert.ok(native.some(record => record.payload.file === 'log-20261027.txt' && record.payload.line === 'late log file'))
  assert.equal(readFileSync(path.join(output, 'logs', 'log-Runner-0.txt'), 'utf8'), 'worker trace retained only\n')
  assert.equal(native.some(record => record.payload.file === 'log-Runner-0.txt'), false)
  assert.doesNotMatch(fixture.stdout(), /worker trace retained only/)
  assert.doesNotMatch(readFileSync(path.join(output, 'diagnostics', 'progress.jsonl'), 'utf8'), /worker trace retained only/)
})

test('a native nonzero exit cannot accept a valid-looking partial report', async t => {
  const fixture = await diagnosticProcess(t, 'nonzero')
  await fixture.done
  const result = fixture.json('result.json')
  assert.equal(result.status, 23)
  assert.equal(result.outcome?.kind, 'failed', 'native failure must override the partial report')
  assert.equal(result.outcome.cause, 'exit')
  assert.equal(result.counts.score, 100)
})

test('a zero-exit report with an unknown mutant status fails without score evidence', async t => {
  const fixture = await diagnosticProcess(t, 'unknown')
  assert.deepEqual(await fixture.done, {code: 0, signal: null})
  const result = fixture.json('result.json')
  assert.equal(result.status, 0)
  assert.equal(result.outcome.kind, 'failed')
  assert.equal(result.outcome.cause, 'report')
  assert.equal(result.counts, undefined)
  const stored = JSON.parse(readFileSync(path.join(result.output, 'diagnostics', 'result.json'), 'utf8'))
  assert.equal(stored.outcome.kind, 'failed')
  assert.equal(stored.counts, undefined)
})

for (const [status, counts] of [
  ['Killed', {total: 1, tested: 1, detected: 1, undetected: 0, score: 100}],
  ['Survived', {total: 1, tested: 1, detected: 0, undetected: 1, score: 0}],
  ['Timeout', {total: 1, tested: 1, detected: 1, undetected: 0, score: 100}],
  ['CompileError', {total: 1, tested: 0, detected: 0, undetected: 0, score: null}],
  ['Ignored', {total: 1, tested: 0, detected: 0, undetected: 0, score: null}],
  ['NoCoverage', {total: 1, tested: 0, detected: 0, undetected: 1, score: 0}],
  ['RuntimeError', {total: 1, tested: 1, detected: 0, undetected: 0, score: null}]
]) {
  test(`a zero-exit ${status} report completes with the existing counts`, async t => {
    const fixture = await diagnosticProcess(t, `final-${status}`)
    assert.deepEqual(await fixture.done, {code: 0, signal: null})
    const result = fixture.json('result.json')
    assert.equal(result.outcome.kind, 'completed')
    assert.deepEqual(result.counts, counts)
    const stored = JSON.parse(readFileSync(path.join(result.output, 'diagnostics', 'result.json'), 'utf8'))
    assert.equal(stored.outcome.kind, 'completed')
    assert.deepEqual(stored.counts, counts)
  })
}

for (const mode of ['missing', 'malformed', 'invalid-shape', 'pending', 'spawn-error', 'signal']) {
  test(`mutation attempt fails on ${mode}`, async t => {
    const fixture = await diagnosticProcess(t, mode)
    await fixture.done
    const result = fixture.json('result.json')
    assert.equal(result.outcome.kind, 'failed')
    if (mode === 'signal') assert.ok(result.signal || result.status !== 0)
    else assert.equal(result.outcome.cause, mode === 'spawn-error' ? 'spawn' : 'report')
    const stored = JSON.parse(readFileSync(path.join(result.output, 'diagnostics', 'result.json'), 'utf8'))
    assert.equal(stored.outcome.kind, 'failed')
  })
}

test('a second attempt preserves every byte of the first attempt', async t => {
  const first = await diagnosticProcess(t, 'nonzero')
  await first.done
  const output = first.json('result.json').output
  const before = ['diagnostics/stdout.log', 'diagnostics/stderr.log', 'diagnostics/progress.jsonl', 'diagnostics/result.json',
    'logs/log-20261026.txt', 'reports/mutation-report.json'].map(file => [file, readFileSync(path.join(output, file))])
  const second = await diagnosticProcess(t, 'success')
  await second.done
  assert.notEqual(second.json('result.json').output, output)
  for (const [file, bytes] of before) assert.deepEqual(readFileSync(path.join(output, file)), bytes)
})

test('owned interruption flushes nonpass evidence and stops its captured child', async t => {
  const fixture = await diagnosticProcess(t, 'cancel')
  await until(() => existsSync(path.join(fixture.control, 'ready.json')), 'child did not become ready')
  const {output, pid} = fixture.json('ready.json')
  await until(() => readFileSync(path.join(output, 'diagnostics', 'progress.jsonl'), 'utf8').includes('heartbeat'), 'no live heartbeat')
  writeFileSync(path.join(fixture.control, 'cancel'), '')
  const exit = await fixture.done
  assert.ok(exit.code !== 0 || exit.signal)
  const result = JSON.parse(readFileSync(path.join(output, 'diagnostics', 'result.json'), 'utf8'))
  assert.equal(result.outcome.kind, 'failed')
  assert.equal(result.outcome.cause, 'interrupted')
  assert.equal(result.signal, 'SIGTERM')
  assert.match(readFileSync(path.join(output, 'diagnostics', 'stdout.log'), 'utf8'), /stdout before release/)
  assert.match(readFileSync(path.join(output, 'diagnostics', 'stderr.log'), 'utf8'), /stderr before release/)
  await until(() => { try { process.kill(pid, 0); return false } catch { return true } }, 'owned child survived cancellation')
})

test('observer failure remains nonpass after native close and retains raw evidence', async t => {
  const fixture = await diagnosticProcess(t, 'observer-error')
  await until(() => existsSync(path.join(fixture.control, 'ready.json')), 'child did not become ready')
  const {output} = fixture.json('ready.json')
  renameSync(path.join(output, 'logs'), path.join(output, 'logs-retained'))
  writeFileSync(path.join(output, 'logs'), 'not a directory')
  await fixture.done
  const result = fixture.json('result.json')
  assert.equal(result.outcome.kind, 'failed')
  assert.equal(result.outcome.cause, 'observer')
  assert.match(readFileSync(path.join(output, 'diagnostics', 'stdout.log'), 'utf8'), /stdout before release/)
})

test('exited leader cancellation refuses unknown descendant cleanup without claiming it stopped', async t => {
  const fixture = await diagnosticProcess(t, 'drain-cancel')
  await until(() => fixture.stdout().includes('"pid":null'), 'leader did not exit before stdio close')
  const {output} = fixture.json('ready.json'), before = fixture.json('alive.jsonl')
  assert.equal(fixture.closed(), false)
  writeFileSync(path.join(fixture.control, 'cancel'), '')
  await until(fixture.closed, 'wrapper did not refuse within the local disposal bound')
  const exit = await fixture.done
  assert.ok(exit.code !== 0 || exit.signal)
  const result = JSON.parse(readFileSync(path.join(output, 'diagnostics', 'result.json'), 'utf8'))
  assert.equal(result.outcome.kind, 'failed')
  assert.equal(result.outcome.cause, 'interrupted')
  assert.equal(result.status, 0)
  assert.equal(result.signal, 'SIGTERM')
  await until(() => fixture.json('alive.jsonl').sequence > before.sequence, 'descendant was falsely claimed stopped')
  const after = fixture.json('alive.jsonl')
  assert.deepEqual({pid: after.pid, nonce: after.nonce}, {pid: before.pid, nonce: before.nonce})
  assert.equal(existsSync(path.join(fixture.control, 'descendant-stopped.json')), false)
  t.diagnostic(JSON.stringify({exit, result, before, after}))
  assert.equal(result.cleanupUnavailable, true)
  assert.equal(result.descendantsUnknown, true)
  const journal = readFileSync(path.join(output, 'diagnostics', 'progress.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
  assert.equal(journal.filter(record => record.source === 'terminal').length, 1)
  assert.equal(journal.find(record => record.source === 'terminal').payload.cleanupUnavailable, true)
  assert.match(readFileSync(path.join(output, 'diagnostics', 'stdout.log'), 'utf8'), /stdout before release/)
  assert.match(readFileSync(path.join(output, 'diagnostics', 'stderr.log'), 'utf8'), /stderr before release/)
})

for (const operation of ['run', 'full', 'baseline']) {
  test(`exited leader observer refusal stops ${operation} before the next project or baseline write`, async t => {
    const baseline = readFileSync('tooling/stryker-baselines.json')
    const configPath = path.join(path.dirname(diagnosticTarget), 'stryker-config.json'), configBefore = readFileSync(configPath)
    const fixture = await diagnosticProcess(t, 'drain-observer', operation)
    await until(() => fixture.stdout().includes('"pid":null'), 'leader did not exit before stdio close')
    const {output} = fixture.json('ready.json'), before = fixture.json('alive.jsonl')
    renameSync(path.join(output, 'logs'), path.join(output, 'logs-retained'))
    writeFileSync(path.join(output, 'logs'), 'not a directory')
    await until(fixture.closed, 'observer refusal did not bound local disposal')
    assert.deepEqual(await fixture.done, {code: 1, signal: null})
    const result = fixture.json('result.json')
    assert.equal(result.outcome.kind, 'failed')
    assert.equal(result.outcome.cause, 'observer')
    assert.equal(result.status, 0)
    assert.equal(result.signal, null)
    assert.equal(result.cleanupUnavailable, true)
    assert.equal(result.descendantsUnknown, true)
    assert.equal(result.counts, undefined)
    assert.deepEqual(readFileSync(path.join(fixture.control, 'projects.jsonl'), 'utf8').trim().split('\n').map(JSON.parse), [diagnosticTarget])
    assert.deepEqual(readFileSync('tooling/stryker-baselines.json'), baseline)
    assert.deepEqual(readFileSync(configPath), configBefore)
    await until(() => fixture.json('alive.jsonl').sequence > before.sequence, 'descendant did not remain privately owned')
    assert.equal(existsSync(path.join(fixture.control, 'descendant-stopped.json')), false)
    const stored = JSON.parse(readFileSync(path.join(output, 'diagnostics', 'result.json'), 'utf8'))
    assert.equal(stored.cleanupUnavailable, true)
    const records = readFileSync(path.join(output, 'diagnostics', 'progress.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
    assert.equal(records.filter(record => record.source === 'terminal').length, 1)
    assert.equal(records.find(record => record.source === 'terminal').payload.descendantsUnknown, true)
  })
}

test('observer refusal retains the original native nonzero failure while descendants are unknown', async t => {
  const fixture = await diagnosticProcess(t, 'drain-nonzero-observer', 'full')
  await until(() => fixture.stdout().includes('"pid":null'), 'leader did not exit before stdio close')
  const {output} = fixture.json('ready.json')
  renameSync(path.join(output, 'logs'), path.join(output, 'logs-retained'))
  writeFileSync(path.join(output, 'logs'), 'not a directory')
  await until(fixture.closed, 'observer refusal did not bound local disposal')
  assert.deepEqual(await fixture.done, {code: 23, signal: null})
  const result = fixture.json('result.json')
  assert.deepEqual(result.outcome, {kind: 'failed', cause: 'exit'})
  assert.equal(result.status, 23)
  assert.equal(result.cleanupUnavailable, true)
  assert.equal(result.descendantsUnknown, true)
})

for (const cleanup of ['false', 'throw']) {
  for (const trigger of ['cancel', 'observer']) {
    test(`live cleanup ${cleanup} preserves ${trigger} failure and refuses continuation`, async t => {
      const fixture = await diagnosticProcess(t, `live-${cleanup}-${trigger}`, 'full')
      await until(() => existsSync(path.join(fixture.control, 'ready.json')), 'child did not become ready')
      const {output, pid} = fixture.json('ready.json')
      if (trigger === 'cancel') writeFileSync(path.join(fixture.control, 'cancel'), '')
      else {
        renameSync(path.join(output, 'logs'), path.join(output, 'logs-retained'))
        writeFileSync(path.join(output, 'logs'), 'not a directory')
      }
      await until(fixture.closed, 'failed live cleanup did not bound wrapper disposal')
      const exit = await fixture.done
      assert.ok(exit.code !== 0 || exit.signal)
      const result = JSON.parse(readFileSync(path.join(output, 'diagnostics', 'result.json'), 'utf8'))
      assert.equal(result.outcome.kind, 'failed')
      assert.equal(result.outcome.cause, trigger === 'cancel' ? 'interrupted' : 'observer')
      assert.equal(result.signal, trigger === 'cancel' ? 'SIGTERM' : null)
      assert.equal(result.cleanupUnavailable, true)
      assert.equal(result.descendantsUnknown, true)
      assert.deepEqual(fixture.json('cleanup-called.json'), {pid})
      assert.deepEqual(readFileSync(path.join(fixture.control, 'projects.jsonl'), 'utf8').trim().split('\n').map(JSON.parse), [diagnosticTarget])
    })
  }
}

test('native log truncation restarts its byte offset without replaying prior lines', async t => {
  const fixture = await diagnosticProcess(t, 'rotation')
  await until(() => existsSync(path.join(fixture.control, 'ready.json')), 'child did not become ready')
  const {output} = fixture.json('ready.json')
  await until(() => fixture.stdout().includes('Session succeeded'), 'initial native line was not forwarded')
  writeFileSync(path.join(output, 'logs', 'log-20261026.txt'), 'rotated log\n')
  await until(() => fixture.stdout().includes('rotated log'), 'truncated log was not reread')
  writeFileSync(path.join(fixture.control, 'release'), '')
  await fixture.done
  assert.equal(fixture.json('result.json').outcome.kind, 'completed')
  assert.equal(fixture.stdout().split('Session succeeded').length - 1, 1)
})

test('an unmatched CLI target fails before launching and the exact Builder path names one configured target', () => {
  for (const command of ['run', 'full', 'baseline']) {
    const result = spawnSync(process.execPath, ['tooling/stryker.mjs', command, 'does-not-exist-diagnostic-target'], {encoding: 'utf8'})
    assert.equal(result.status, 1)
    assert.match(result.stderr, /No configured mutation target matches/)
  }
  const repo = repository()
  assert.deepEqual(repo.testProjects.filter(test => !(test in repo.exclusions) && test.includes(diagnosticTarget)), [diagnosticTarget])
})

const testCsproj = '<PackageReference Include="Microsoft.NET.Test.Sdk" /><ProjectReference Include="../lib/Lib.csproj" />'
const config = (overrides = {}) => JSON.stringify({'stryker-config': {
  project: 'Lib.csproj', since: {enabled: true, target: 'origin/main'},
  thresholds: {high: 80, low: 60, break: 60}, reporters: ['json'], ...overrides}})
const repo = (files, exclusions = {}, baselines = {'p/lib.tests/Lib.Tests.csproj': {break: 55}}) => ({
  testProjects: Object.keys(files).filter(file => file.endsWith('.csproj') && isTestProject(files[file])),
  exclusions, baselines, readFile: file => files[file]})
const base = {'p/lib.tests/Lib.Tests.csproj': testCsproj, 'p/lib/Lib.csproj': '<Project />', 'p/lib.tests/stryker-config.json': config()}

test('a configured test project whose target exists has no problems', () => {
  assert.deepEqual(configProblems(repo(base)), [])
})

test('a test project with neither config nor exclusion is refused, and an exclusion answers it', () => {
  const files = {...base, 'p/lib.tests/stryker-config.json': undefined}
  assert.match(configProblems(repo(files)).join('\n'), /no p\/lib.tests\/stryker-config.json and no entry/)
  const excluded = {'p/lib.tests/Lib.Tests.csproj': 'why', 'p/lib/Lib.csproj': 'why'}
  assert.deepEqual(configProblems(repo(files, excluded)), [])
})

test('a config naming a project that is not a reference, or a reference that is missing, is refused', () => {
  assert.match(configProblems(repo({...base, 'p/lib.tests/stryker-config.json': config({project: 'Other.csproj'})})).join('\n'),
    /project "Other.csproj" is not a ProjectReference/)
  assert.match(configProblems(repo({...base, 'p/lib/Lib.csproj': undefined})).join('\n'), /project p\/lib\/Lib.csproj does not exist/)
})

test('off-standard thresholds, an html reporter, and a missing since are refused', () => {
  const problems = configProblems(repo({...base, 'p/lib.tests/stryker-config.json':
    config({thresholds: {high: 80, low: 60, break: 0}, reporters: ['json', 'html'], since: {enabled: false}})})).join('\n')
  assert.match(problems, /break 0 is below the recorded baseline 55/)
  assert.match(problems, /reporters are json only/)
  assert.match(problems, /since must be enabled against origin\/main/)
})

test('break starts at the measured baseline and may rise; low = max(60, break), high = max(80, break) (Q45, ruling 96)', () => {
  // Owner ruling 2026-09-26: break is the project's baseline floor, not a flat 60.
  assert.deepEqual(thresholdsFor(54.94), {high: 80, low: 60, break: 54})
  assert.deepEqual(thresholdsFor(74.67), {high: 80, low: 74, break: 74})
  assert.deepEqual(thresholdsFor(85.2), {high: 85, low: 85, break: 85})
  const problems = (overrides, baselines) => configProblems(repo({...base, 'p/lib.tests/stryker-config.json': config(overrides)}, {}, baselines)).join('\n')
  assert.match(problems({}, {}), /no measured baseline in tooling\/stryker-baselines.json/)
  assert.equal(problems({thresholds: {high: 80, low: 60, break: 58}}), '')
  assert.match(problems({thresholds: {high: 80, low: 50, break: 50}}), /low = max\(60, break\) = 60/)
  assert.match(problems({thresholds: {high: 80, low: 60, break: 70}}), /low = max\(60, break\) = 70/)
  assert.match(problems({thresholds: {high: 80, low: 75, break: 70}}), /= 70 and high = max\(80, break\) = 80/)
  assert.equal(problems({thresholds: {high: 80, low: 70, break: 70}}), '')
  assert.match(problems({thresholds: {high: 85, low: 60, break: 58}}), /high = max\(80, break\) = 80/)
  assert.equal(problems({thresholds: {high: 85, low: 85, break: 85}}), '')
  assert.match(problems({thresholds: {high: 80, low: 85, break: 85}}), /high = max\(80, break\) = 85/)
  assert.match(problems({}, {'p/lib.tests/Lib.Tests.csproj': {break: 55}, 'p/gone.tests/G.csproj': {break: 1}}), /p\/gone.tests\/G.csproj is not a test project/)
})

test('a source project a test references but nothing mutates is a gap', () => {
  const files = {...base, 'p/lib.tests/Lib.Tests.csproj': `${testCsproj}<ProjectReference Include="../probe/Probe.csproj" />`, 'p/probe/Probe.csproj': '<Project />'}
  assert.match(configProblems(repo(files)).join('\n'), /p\/probe\/Probe.csproj: referenced by .* mutated by no stryker-config.json/)
  assert.deepEqual(configProblems(repo(files, {'p/probe/Probe.csproj': 'harness'})), [])
})

test('an exclusion for a missing project or without a reason is refused', () => {
  const problems = configProblems(repo(base, {'p/gone/Gone.csproj': 'x', 'p/lib/Lib.csproj': ' '})).join('\n')
  assert.match(problems, /p\/gone\/Gone.csproj does not exist/)
  assert.match(problems, /p\/lib\/Lib.csproj has no reason/)
})

test('a report that mutated nothing counts 0 tested: the T-711 "passed having run nothing" shape', () => {
  // The T-720 spike's run: analysis failed, no mutants, "score 0.00 %", exit 0. And a linked-worktree since run: all Ignored.
  assert.equal(reportCounts({files: {}}).tested, 0)
  assert.equal(reportCounts({files: {'a.cs': {mutants: [{status: 'Ignored'}, {status: 'CompileError'}]}}}).tested, 0)
  assert.deepEqual(reportCounts({files: {'a.cs': {mutants: [{status: 'Killed'}, {status: 'Survived'}, {status: 'NoCoverage'}, {status: 'Timeout'}]}}}),
    {total: 4, tested: 3, detected: 2, undetected: 2, score: 50})
})

test('this repository: every test project is configured or excluded, with no silent gap', () => {
  // Binding here, in the tooling self-tests the gate runs; the stryker workflow itself is advisory.
  assert.deepEqual(configProblems(repository()), [])
})

test('Razor generator output becomes plain C# that Stryker mutates, and names its .razor', () => {
  // Stryker skips a tree whose header says <auto-generated/> (and a .g.cs name, which the script drops).
  const {source, text, spans} = plainRazor([
    '\uFEFF#pragma checksum "C:/r/ui/X.razor" "{8829}" "ab"', '// <auto-generated/>', '#pragma warning disable 1591',
    'builder.OpenElement(0, "div");', '#line (3,8)-(3,20) "C:/r/ui/X.razor"', 'count++;', '#line default', 'builder.CloseElement();',
    '#line (5,1)-(5,9) "C:/r/ui/_Imports.razor"', 'using A;', '#line hidden', ''].join('\r\n'))
  assert.equal(source, 'C:/r/ui/X.razor')
  assert.doesNotMatch(text, /auto-generated|\uFEFF/)
  assert.match(text, /#pragma warning disable 1591/)
  // Only the lines #line maps to a .razor are mutated; the render scaffolding between them is not.
  assert.deepEqual(spans.map(([from, to]) => text.slice(from, to)), ['count++;\r\n', 'using A;\r\n'])
})

test('PR feedback lists Survived and NoCoverage mutants on changed lines only (Q43), and every one in a changed .razor', () => {
  const diff = ['diff --git a/p/lib/A.cs b/p/lib/A.cs', '--- a/p/lib/A.cs', '+++ b/p/lib/A.cs', '@@ -10,0 +11,2 @@', '+x', '+y',
    '@@ -20 +22 @@', '-a', '+b', '--- a/p/lib/Gone.cs', '+++ /dev/null', '@@ -1,3 +0,0 @@'].join('\n')
  const lines = changedLines(diff)
  assert.deepEqual([...lines['p/lib/A.cs']], [11, 12, 22])
  assert.equal(lines['p/lib/Gone.cs'], undefined)
  const at = (line, status) => ({status, mutatorName: 'm', replacement: 'r', location: {start: {line}}})
  // Report paths are absolute in the host's own form (Stryker writes them so), built here with node:path so the
  // fixture holds on Windows and on the Linux verify-shared runner alike.
  const report = {files: {
    [path.join(repoRoot, 'p', 'lib', 'A.cs')]: {mutants: [at(11, 'Survived'), at(12, 'Killed'), at(22, 'NoCoverage'), at(30, 'Survived')]},
    [path.join(repoRoot, 'p', 'ui', 'obj', 'Debug', 'net10.0', 'stryker-razor', 'X_razor.cs')]: {mutants: [at(400, 'Survived')]}}}
  assert.deepEqual(survivorsOnChangedLines(report, lines, repoRoot).map(s => `${s.file}:${s.line}:${s.status}`),
    ['p/lib/A.cs:11:Survived', 'p/lib/A.cs:22:NoCoverage', 'p/ui/obj/Debug/net10.0/stryker-razor/X_razor.cs:400:Survived'])
})

// A fixture report: 100 mutants, of which `killed` are Killed and the rest Survived, in one file.
const fixture = killed => ({files: {'p/lib/A.cs': {mutants: Array.from({length: 100}, (_, i) => ({status: i < killed ? 'Killed' : 'Survived'}))}}})

test('PR mode: a score below the project break fails, an unchanged or higher one passes (PR #227: 84 % to 67.77 %)', () => {
  assert.deepEqual(scoreVerdict(fixture(67), 84).ok, false)
  assert.match(scoreVerdict(fixture(67), 84).reason, /67 % is below the break 84/)
  assert.equal(scoreVerdict(fixture(84), 84).ok, true)
  assert.equal(scoreVerdict(fixture(90), 84).ok, true)
})

test('PR mode: a report with no tested mutant, or no report, fails however low the break', () => {
  assert.equal(scoreVerdict({files: {'p/lib/A.cs': {mutants: [{status: 'Ignored'}]}}}, 0).ok, false)
  assert.match(scoreVerdict(undefined, 0).reason, /0 mutants tested/)
})

test('full mode holds a project to the higher of its recorded baseline and its configured break', () => {
  // Recorded 50, configured 70 by hand, score 60: the configured 70 binds.
  assert.equal(fullModeBreak({break: 50}, {thresholds: {break: 70}}), 70)
  assert.equal(fullModeBreak({break: 50}, {thresholds: {break: 50}}), 50)
  assert.equal(fullModeBreak(undefined, {thresholds: {break: 40}}), 40)
})

test('a project compiles from its own directory and every directory it links', () => {
  assert.deepEqual(sourceDirectories('p/ui/a/A.csproj', '<Compile Include="../b/**/*.cs" /><RazorComponent Include="../c/**/*.razor" />'),
    ['p/ui/a', 'p/ui/b', 'p/ui/c'])
})

// Real Git fixtures exercise deletion and rename output, not a hand-written imitation of that output. Expected
// paths are literals from this fixture corpus; PR #236 supplies the source-only selection boundary.
function selectionFixture(t, projectText = '<Project />') {
  const directory = mkdtempSync(path.join(tmpdir(), 'hlp-stryker-selection-'))
  t.after(() => rmSync(directory, {recursive: true, force: true}))
  const git = (...args) => execFileSync('git', ['-C', directory, ...args], {encoding: 'utf8'})
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(directory, file)), {recursive: true})
    writeFileSync(path.join(directory, file), text)
  }
  git('init', '-q')
  write('p/lib/Lib.csproj', projectText)
  write('p/other/Other.csproj', '<Project />')
  for (const file of ['p/lib/A.cs', 'p/lib/Gone.cs', 'p/lib/View.razor', 'p/lib/nested/Name space.cs',
    'p/lib/Unicode-λ.cs', 'p/other/B.cs', 'p/lib.tests/Test.cs', 'p/lib/nested.tests/Test.cs', 'p/linked/L.cs']) {
    write(file, 'first line\nsecond line\nthird line\n')
  }
  git('add', '.')
  git('-c', 'user.name=Selection fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', 'commit', '-qm', 'fixture base')
  return {directory, git, write, changed: (project = 'p/lib/Lib.csproj', text = '<Project />') =>
    changedSourceFiles(project, text, directory, 'HEAD')}
}

test('PR selection includes a source file with only removed lines and skips an unchanged project', t => {
  const fixture = selectionFixture(t)
  fixture.write('p/lib/A.cs', 'first line\nthird line\n')
  assert.deepEqual(fixture.changed(), ['p/lib/A.cs'])
  assert.deepEqual(fixture.changed('p/other/Other.csproj'), [])
})

test('PR selection includes a deleted source file even though no new line can be mutated', t => {
  const fixture = selectionFixture(t)
  rmSync(path.join(fixture.directory, 'p/lib/Gone.cs'))
  assert.deepEqual(fixture.changed(), ['p/lib/Gone.cs'])
})

test('PR selection includes both owners of a rename and keeps an unrelated project skipped', t => {
  const fixture = selectionFixture(t)
  renameSync(path.join(fixture.directory, 'p/lib/Gone.cs'), path.join(fixture.directory, 'p/other/Moved.cs'))
  fixture.git('add', '-A')
  assert.deepEqual(fixture.changed(), ['p/lib/Gone.cs'])
  assert.deepEqual(fixture.changed('p/other/Other.csproj'), ['p/other/Moved.cs'])
  assert.deepEqual(fixture.changed('p/linked/Linked.csproj'), [])
})

test('PR selection includes an in-project rename, nested files and names requiring Git quoting', t => {
  const fixture = selectionFixture(t)
  renameSync(path.join(fixture.directory, 'p/lib/nested/Name space.cs'), path.join(fixture.directory, 'p/lib/nested/New name.cs'))
  fixture.write('p/lib/Unicode-λ.cs', 'changed\n')
  fixture.git('add', '-A')
  assert.deepEqual(fixture.changed(), ['p/lib/Unicode-λ.cs', 'p/lib/nested/Name space.cs', 'p/lib/nested/New name.cs'])
})

test('PR selection keeps test-only edits and test deletions skipped under the PR #236 source-only policy', t => {
  const fixture = selectionFixture(t)
  fixture.write('p/lib.tests/Test.cs', 'changed test\n')
  rmSync(path.join(fixture.directory, 'p/lib/nested.tests/Test.cs'))
  assert.deepEqual(fixture.changed(), [])
})

test('PR selection sees linked source deletion but not a similarly prefixed directory', t => {
  const fixture = selectionFixture(t)
  fixture.write('p/library/A.cs', 'unrelated\n')
  fixture.git('add', '-A')
  assert.deepEqual(fixture.changed(), [])
  rmSync(path.join(fixture.directory, 'p/linked/L.cs'))
  assert.deepEqual(fixture.changed('p/lib/Lib.csproj', '<Compile Include="../linked/**/*.cs" />'), ['p/linked/L.cs'])
})

test('PR selection includes deleted Razor source only for a Razor target', t => {
  const fixture = selectionFixture(t)
  rmSync(path.join(fixture.directory, 'p/lib/View.razor'))
  assert.deepEqual(fixture.changed(), [])
  assert.deepEqual(fixture.changed('p/lib/Lib.csproj', '<Project Sdk="Microsoft.NET.Sdk.Razor" />'), ['p/lib/View.razor'])
})

test('PR selection preserves base ownership when linked source and its Compile Include are deleted together', t => {
  const fixture = selectionFixture(t, '<Compile Include="../linked/**/*.cs" />')
  fixture.write('p/lib/Lib.csproj', '<Project />')
  rmSync(path.join(fixture.directory, 'p/linked/L.cs'))
  assert.deepEqual(fixture.changed(), ['p/lib/Lib.csproj', 'p/linked/L.cs'])
})

test('PR selection includes a project file that alone removes compiled source', t => {
  const unlinked = selectionFixture(t, '<Compile Include="../linked/**/*.cs" />')
  unlinked.write('p/lib/Lib.csproj', '<Project />')
  assert.deepEqual(unlinked.changed(), ['p/lib/Lib.csproj'])
  const removed = selectionFixture(t)
  removed.write('p/lib/Lib.csproj', '<Compile Remove="A.cs" />')
  assert.deepEqual(removed.changed('p/lib/Lib.csproj', '<Compile Remove="A.cs" />'), ['p/lib/Lib.csproj'])
  assert.deepEqual(removed.changed('p/other/Other.csproj'), [])
})

test('PR selection preserves both owners when linked source is moved and its old Include removed', t => {
  const fixture = selectionFixture(t, '<Compile Include="../linked/**/*.cs" />')
  fixture.write('p/lib/Lib.csproj', '<Project />')
  renameSync(path.join(fixture.directory, 'p/linked/L.cs'), path.join(fixture.directory, 'p/other/Moved.cs'))
  fixture.git('add', '-A')
  assert.deepEqual(fixture.changed(), ['p/lib/Lib.csproj', 'p/linked/L.cs'])
  assert.deepEqual(fixture.changed('p/other/Other.csproj'), ['p/other/Moved.cs'])
})

test('PR selection preserves deleted Razor ownership when the current project removes Razor capability', t => {
  const fixture = selectionFixture(t, '<Project Sdk="Microsoft.NET.Sdk.Razor" />')
  fixture.write('p/lib/Lib.csproj', '<Project />')
  rmSync(path.join(fixture.directory, 'p/lib/View.razor'))
  assert.deepEqual(fixture.changed(), ['p/lib/Lib.csproj', 'p/lib/View.razor'])
})

test('PR selection accepts a new project absent from base and a deleted project absent from the current tree', t => {
  const fixture = selectionFixture(t)
  fixture.write('p/new/New.csproj', '<Project />')
  fixture.write('p/new/New.cs', 'new source\n')
  fixture.git('add', '-A')
  assert.deepEqual(fixture.changed('p/new/New.csproj'), ['p/new/New.cs', 'p/new/New.csproj'])
  rmSync(path.join(fixture.directory, 'p/lib/Lib.csproj'))
  rmSync(path.join(fixture.directory, 'p/lib/Gone.cs'))
  assert.deepEqual(changedSourceFiles('p/lib/Lib.csproj', undefined, fixture.directory, 'HEAD'), ['p/lib/Gone.cs', 'p/lib/Lib.csproj'])
})

test('PR selection refuses an unknown base or a project absent from both trees instead of silently skipping', t => {
  const fixture = selectionFixture(t)
  assert.throws(() => changedSourceFiles('p/lib/Lib.csproj', '<Project />', fixture.directory, 'missing-base'), /Command failed/)
  assert.throws(() => changedSourceFiles('p/missing/Missing.csproj', undefined, fixture.directory, 'HEAD'), /absent from both/)
})

test('a Razor report with no tested mutant in a .razor span is caught however many .cs mutants it tested (ruling 91)', () => {
  // The first UIAdapters.Blazor baseline: 854 .cs mutants tested, every .razor span dropped by a '!**/stryker-razor/**' glob.
  const csOnly = {files: {'C:\\r\\ui\\a\\Store.cs': {mutants: [{status: 'Killed'}, {status: 'Survived'}]}}}
  assert.equal(razorTested(csOnly), 0)
  // Stryker writes Windows paths with backslashes; the check normalizes them.
  const withRazor = {files: {...csOnly.files, 'C:\\r\\ui\\a\\obj\\Debug\\net10.0\\stryker-razor\\G\\X_razor.cs': {mutants: [{status: 'Killed'}, {status: 'Ignored'}]}}}
  assert.equal(razorTested(withRazor), 1)
})

// Changed-files PR mode (owner, 2026-10-30). One real configured project (break 70), a stubbed Stryker and stubbed selection.
const changedFilesProject = 'hlp.blocks.activity-timeline.tests'
const killedOf = (killed, total, file = 'p/lib/A.cs') => ({files: {[file]: {mutants: Array.from({length: total}, (_, i) => ({status: i < killed ? 'Killed' : 'Survived'}))}}})
async function changedFilesRun(changed, result) {
  const calls = []
  const outcome = await run(repository(), changedFilesProject, [], async (test, files) => {
    calls.push(files)
    return {outcome: {kind: 'completed'}, status: 0, signal: null, razorPatterns: 0, ...result}
  }, () => changed, files => files.filter(file => !file.includes('Gone')).filter(file => /\.(cs|razor)$/.test(file)))
  return {outcome, calls}
}

test('changed-files PR mode mutates only the changed source files that still exist', () => {
  const exists = file => file !== 'p/lib/Gone.cs'
  assert.deepEqual(mutableChanges(['p/lib/A.cs', 'p/lib/Gone.cs', 'p/lib/Lib.csproj', 'p/lib/View.razor'], exists), ['p/lib/A.cs', 'p/lib/View.razor'])
  assert.deepEqual(mutableChanges(['p/lib/Lib.csproj'], exists), [])
})

test('changed-files PR mode passes the changed files to Stryker and holds them to the project break', async () => {
  const passing = await changedFilesRun(['p/lib/A.cs', 'p/lib/Gone.cs', 'p/lib/Lib.csproj'], {report: killedOf(70, 100)})
  assert.equal(passing.outcome, 0)
  assert.deepEqual(passing.calls, [['p/lib/A.cs']])
  const failing = await changedFilesRun(['p/lib/A.cs'], {report: killedOf(69, 100)})
  assert.equal(failing.outcome, 1)
})

test('changed-files PR mode skips a project-file-only or deletion-only change without starting Stryker', async () => {
  const {outcome, calls} = await changedFilesRun(['p/lib/Gone.cs', 'p/lib/Lib.csproj'], {report: killedOf(0, 100)})
  assert.equal(outcome, 0)
  assert.deepEqual(calls, [])
})

test('changed-files PR mode passes changed files with no mutant, but not mutants that were never tested', async () => {
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {'p/lib/A.cs': {mutants: []}}}})).outcome, 0)
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {}}, empty: true})).outcome, 0)
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {'p/lib/A.cs': {mutants: [{status: 'Ignored'}]}}}})).outcome, 1)
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: undefined})).outcome, 1)
})

test('changed-files PR mode counts only the mutants its mutate list selected', async () => {
  const filtered = {status: 'Ignored', statusReason: 'File ignored by mutate filter'}
  const elsewhere = {'C:\\r\\p\\lib\\Other.cs': {mutants: [filtered, filtered]}}
  // A changed file with no logic passes with a note, though Stryker reports the rest of the project as Ignored.
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {...elsewhere, 'C:\\r\\p\\lib\\A.cs': {mutants: []}}}})).outcome, 0)
  // The score is over the changed file's tested mutants only.
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {...elsewhere, ...killedOf(70, 100).files}}})).outcome, 0)
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {...elsewhere, ...killedOf(69, 100).files}}})).outcome, 1)
  // A changed file whose every mutant the filter left out was never matched by its pattern, which fails.
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {...elsewhere, 'C:\\r\\p\\lib\\A.cs': {mutants: [filtered]}}}})).outcome, 1)
  // Stryker's marker for a file its mutate list excluded: a changed file written that way was never matched, which fails
  // even when another changed file meets the floor.
  const excluded = {source: 'File ignored by mutate filter', language: 'none', mutants: []}
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {...elsewhere, 'C:\\r\\p\\lib\\A.cs': excluded}}})).outcome, 1)
  assert.equal((await changedFilesRun(['p/lib/A.cs', 'p/lib/B.cs'], {report: {files: {...killedOf(100, 100).files, 'C:\\r\\p\\lib\\B.cs': excluded}}})).outcome, 1)
  // An excluded file nobody changed is only the rest of the project.
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {...killedOf(100, 100).files, 'C:\\r\\p\\lib\\Other.cs': excluded}}})).outcome, 0)
  // An Ignored mutant for any other reason is still a mutant that was never tested.
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {...elsewhere, 'p/lib/A.cs': {mutants: [{status: 'Ignored', statusReason: 'Ignored by ignore-methods'}]}}}})).outcome, 1)
})

test('changed-files PR mode scores only the changed files, so compile errors elsewhere leave a logic-free change with nothing to score', async () => {
  // T-486: Stryker.NET reports CompileError mutants from files its mutate list did not select. A change to a file with no
  // logic, such as a class of constants, then failed "0 mutants tested" instead of passing with a note.
  const compileErrors = {'C:\\r\\p\\lib\\Other.cs': {mutants: [{status: 'CompileError'}, {status: 'CompileError'}]}}
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {...compileErrors, 'C:\\r\\p\\lib\\A.cs': {mutants: []}}}})).outcome, 0)
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {...compileErrors}}})).outcome, 0)
  // A tested changed file is still held to the break, whatever lies elsewhere.
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {...compileErrors, ...killedOf(69, 100).files}}})).outcome, 1)
  // A changed file whose own mutants were never tested still fails: it had logic and none of it was scored.
  assert.equal((await changedFilesRun(['p/lib/A.cs'], {report: {files: {...compileErrors, 'p/lib/A.cs': {mutants: [{status: 'CompileError'}]}}}})).outcome, 1)
})

test('changed-files PR mode matches a linked file whose report key keeps its /../ hop', async () => {
  const excluded = {source: 'File ignored by mutate filter', language: 'none', mutants: []}
  // Stryker.NET 5.0.0 keys a file another project links by the linking project's folder, then "..".
  const linked = '/home/runner/work/r/r/p/ui/button/../form-field/Value.cs'
  const linkedWindows = 'D:\\a\\r\\r\\p\\ui\\button\\..\\form-field\\Value.cs'
  assert.equal((await changedFilesRun(['p/ui/form-field/Value.cs'], {report: {files: {[linked]: excluded}}})).outcome, 1)
  assert.equal((await changedFilesRun(['p/ui/form-field/Value.cs'], {report: {files: {[linkedWindows]: excluded}}})).outcome, 1)
  assert.equal((await changedFilesRun(['p/lib/A.cs', 'p/ui/form-field/Value.cs'], {report: {files: {...killedOf(100, 100).files, [linked]: excluded}}})).outcome, 1)
  // The same file matched under its own project's key was tested, so its excluded linked copy does not fail it.
  const own = {'/home/runner/work/r/r/p/ui/form-field/Value.cs': {mutants: [{status: 'Killed'}]}}
  assert.equal((await changedFilesRun(['p/ui/form-field/Value.cs'], {report: {files: {...own, [linked]: excluded}}})).outcome, 0)
  // A linked file with no logic still passes with a note.
  assert.equal((await changedFilesRun(['p/ui/form-field/Value.cs'], {report: {files: {[linked]: {mutants: []}}}})).outcome, 0)
})

test('changed-files PR mode keeps ruling 91 for a changed .razor whose spans gave Stryker code to mutate', async () => {
  const csOnly = killedOf(100, 100, 'C:\\r\\ui\\a\\Store.cs')
  assert.equal((await changedFilesRun(['p/ui/a/View.razor'], {report: csOnly, razor: true, razorPatterns: 1})).outcome, 1)
  assert.equal((await changedFilesRun(['p/ui/a/Store.cs'], {report: csOnly, razor: true, razorPatterns: 0})).outcome, 0)
  const withRazor = {files: {...csOnly.files, 'C:\\r\\ui\\a\\obj\\Debug\\net10.0\\stryker-razor\\G\\View_razor.cs': {mutants: [{status: 'Killed'}]}}}
  assert.equal((await changedFilesRun(['p/ui/a/View.razor'], {report: withRazor, razor: true, razorPatterns: 1})).outcome, 0)
  // Stryker silently dropping every Razor span leaves no mutant at all; that still fails rather than reading as empty.
  assert.equal((await changedFilesRun(['p/ui/a/View.razor'], {report: {files: {}}, razor: true, razorPatterns: 1})).outcome, 1)
})
