#!/usr/bin/env node
// Vendored from the migration control plane's tooling/run-phase4-receipt.mjs (2026-08-20).
//
// Produces an exact-staged-tree receipt in .git. The detached worktree runs the staged subject;
// main's orchestration is recorded separately when CI supplies it. This local document alone
// never authorizes publication: release admission requires the separately attested gate evidence.
import {execFileSync, spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, rmSync, statfsSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {runPhase4InputAttempt} from './phase4-input-preflight.mjs'
import {acquirePhase4GateLock} from './phase4-gate-lock.mjs'
import {formatGateFailure, writeGateFailureReport} from './gate-failure-report.mjs'
import {checkReleaseReceipt, emitReleaseReceipt} from './release-receipt.mjs'
import {cleanUpScratchOnSignal, killProcessTreeSync, sweepStaleScratchTrees, writeScratchPidFile} from './resolve-command.mjs'
import {applyTrustedOrchestration, trustedOrchestrationInventory, createTrustedStepExecutor, assertOriginalSubjectInputs} from './run-phase-4-gate.mjs'
import {headless, requiredStepIds} from './gate-contract.mjs'
import {assertPhase4ExecutionReceipt, measureNugetSetupInputs, cleanupPhase4WorkerRegistry} from './phase4-execution-boundary.mjs'

// Ticket 289: one prefix, shared with the self-tests and with anything else that ever mints a
// `harborline-platform-receipt-*` scratch tree, so a rename in one place can't silently desync
// the sweep from what it is meant to find.
const RECEIPT_SCRATCH_PREFIX = 'harborline-platform-receipt-'

function gateChildCloseDiagnostic(gate) {
  const status = Number.isInteger(gate.status) && gate.status >= 0 && gate.status <= 255 ? gate.status : 'unknown'
  const signal = gate.signal === null ? 'none'
    : ['SIGINT', 'SIGTERM', 'SIGKILL', 'SIGABRT', 'SIGSEGV'].includes(gate.signal) ? gate.signal : 'unknown'
  return `gate child close: status=${status}; signal=${signal}`
}

function cleanUpReceiptOnSignal(cleanup) {
  const dispose = cleanUpScratchOnSignal(cleanup)
  const beforeLockExit = () => disposeReceipt()
  // The lock's older signal handler exits synchronously; finish receipt teardown while it is held.
  for (const signal of ['SIGINT', 'SIGTERM']) process.prependOnceListener(signal, beforeLockExit)
  function disposeReceipt() {
    for (const signal of ['SIGINT', 'SIGTERM']) process.removeListener(signal, beforeLockExit)
    dispose()
  }
  return disposeReceipt
}

// Local invocation measures this checkout. Main's CI entry lives outside the tested checkout and
// explicitly supplies the subject root; its orchestration revision never replaces the subject id.
const platform = path.resolve(process.env.HARBORLINE_SUBJECT_ROOT ?? path.resolve(import.meta.dirname, '..'))
const orchestrationRevision = process.env.HARBORLINE_ORCHESTRATION_REVISION
const orchestrationSource = path.resolve(import.meta.dirname, '..')

const receiptLock = await acquirePhase4GateLock({repositoryRoot: platform})
const inputOutcome = await runPhase4InputAttempt({
  repositoryRoot: platform,
  kind: 'receipt',
  subject: {mode: 'exact-staged-tree'},
  launch: async inputAttempt => {
    if (headless) throw new Error('exact-tree receipt requires the complete gallery gate')
    if (orchestrationRevision) {
      const apiRevision = process.env.HARBORLINE_API_REVISION, apiRoot = process.env.HARBORLINE_API_REPO
      if (!/^[0-9a-f]{40}$/.test(apiRevision ?? '') || !apiRoot
        || execFileSync('git', ['rev-parse', 'HEAD'], {cwd: apiRoot, encoding: 'utf8'}).trim() !== apiRevision)
        throw new Error('main receipt requires the exact external-policy API revision')
    }
    printDiskFree('start')
    // The failing runs are the ones that used to leak, so the end reading has to be printed on every
    // exit path (gate failure, thrown error, signal), not only after a receipt is written.
    process.on('exit', () => printDiskFree('end'))
    for (const removed of sweepStaleScratchTrees(RECEIPT_SCRATCH_PREFIX)) {
      process.stderr.write(`removed stale receipt scratch tree (owner gone, older than 2h): ${removed}\n`)
    }

    const baseHead = inputAttempt.preflight.inputs.subject.baseHead
    const testedTree = inputAttempt.preflight.inputs.subject.testedTree
    // Resolved up front (not just on the pass path) because the failure branch below also needs it,
    // to write the full report beside where the receipt itself lands.
    const gitDir = execFileSync('git', ['rev-parse', '--git-dir'], {cwd: platform, encoding: 'utf8'}).trim()
    const gateReportPath = path.resolve(platform, gitDir, 'harborline-phase4-gate-report.json')
    const scratch = mkdtempSync(path.join(tmpdir(), RECEIPT_SCRATCH_PREFIX))
    writeScratchPidFile(scratch)
    const workerRegistry = path.join(scratch, 'worker-registry')
    mkdirSync(workerRegistry)
    const testedCheckout = path.join(scratch, 'tested-tree')

    // Published by runGate so the cleanup below can stop the gate child before deleting the tree it
    // is building in; null whenever no gate child is running.
    let gateChild = null

    function removeScratch() {
      // Ticket 289 review 1: on a signal the gate child (and its npm/dotnet grandchildren) are still
      // writing into `testedCheckout`. Removing the tree under a live writer both fails and lets the
      // orphan recreate what was just deleted, so kill the whole tree and wait for it first.
      cleanupPhase4WorkerRegistry(workerRegistry, () => !gateChild || killProcessTreeSync(gateChild.pid, {confirmLinuxTermination: true}))
      try { execFileSync('git', ['worktree', 'remove', '--force', testedCheckout], {cwd: platform, stdio: 'ignore'}) } catch {}
      // Best-effort, like the worktree removal above. Windows returns EPERM deleting the ~28k-file
      // scratch tree even with force, and an unguarded throw here happens INSIDE finally: it masks the
      // gate's own result and skips the receipt write below, so a passing gate reports as a failure
      // that leaves no receipt. Scratch cleanup must never decide whether the gate passed.
      try { rmSync(scratch, {recursive: true, force: true}) } catch {}
    }
    // Finish once-only scratch cleanup before the lock's SIGINT/SIGTERM exit handler.
    const disposeSignalCleanup = cleanUpReceiptOnSignal(removeScratch)

    let report, orchestration
    try {
      execFileSync('git', ['worktree', 'add', '--detach', testedCheckout, baseHead], {cwd: platform, stdio: 'ignore'})
      execFileSync('git', ['read-tree', '--reset', '-u', testedTree], {cwd: testedCheckout})
      if (orchestrationRevision) {
        orchestration = trustedOrchestrationInventory({repositoryRoot: testedCheckout,
          sourceRoot: orchestrationSource, revision: orchestrationRevision})
        applyTrustedOrchestration({repositoryRoot: testedCheckout, sourceRoot: orchestrationSource, inventory: orchestration})
      }
      const gate = await runGate(testedCheckout, baseHead, testedTree)
      // Independently reject a child that reports PASS after replacing measured inputs.
      if (orchestration) createTrustedStepExecutor({repositoryRoot: testedCheckout, inventory: orchestration,
        execute: () => {}})()
      if (orchestration) assertOriginalSubjectInputs({repositoryRoot: testedCheckout, inventory: orchestration})
      if (gate.status !== 0) {
        const closeDiagnostic = gateChildCloseDiagnostic(gate)
        // The gate still prints its full JSON report to stdout on failure (only process.exitCode is
        // non-zero) -- write it whole to disk and name every failed step, rather than throwing with
        // the last 240 lines of the tail, which is almost always the passing steps that ran after
        // the failure (ticket 277).
        let gateReport
        try { gateReport = JSON.parse(gate.stdout) } catch {}
        if (gateReport) {
          writeGateFailureReport(gateReportPath, gateReport)
          throw new Error(`${closeDiagnostic}\n${formatGateFailure(gateReportPath, gateReport)}`)
        }
        writeFileSync(gateReportPath, gate.stdout)
        const boundedReport = gate.stdout.trimEnd().split('\n').slice(-240).join('\n')
        throw new Error(`${closeDiagnostic}\nphase-4 gate failed with exit code ${gate.status ?? 1} and produced no parseable JSON report; raw output written to ${gateReportPath}\n${boundedReport}`)
      }
      report = JSON.parse(gate.stdout)
      if (report.status !== 'PASS') throw new Error('phase-4 gate did not pass')
      if (orchestrationRevision) assertPhase4ExecutionReceipt(report.executionBoundary,
        {testedTree, revision: orchestrationRevision, requiredStepIds,
          nugetSetupInputs: measureNugetSetupInputs(testedCheckout)})
      if (JSON.stringify(report.requiredStepIds) !== JSON.stringify(requiredStepIds)
        || report.results?.length !== requiredStepIds.length
        || !requiredStepIds.every((id, index) => report.results[index]?.id === id
          && report.results[index].passed === true && report.results[index].exitCode === 0 && !report.results[index].reusedFrom))
        throw new Error('complete fresh main step inventory required for an exact-tree receipt')
    } finally {
      // Covers success, gate failure and any thrown error -- disposeSignalCleanup runs removeScratch
      // exactly once (a signal handler may already have run it) and unregisters the signal handlers.
      disposeSignalCleanup()
    }
    if (git('rev-parse', 'HEAD') !== baseHead || git('write-tree') !== testedTree) {
      throw new Error('Platform HEAD or staged tree changed while the phase-4 gate was running')
    }
    const receipt = {
      schemaVersion: 3,
      repository: 'harborline-platform',
      phase: 4,
      baseHead,
      testedTree,
      recordedAt: new Date().toISOString(),
      reportSha256: createHash('sha256').update(JSON.stringify(report)).digest('hex'),
      gate: report,
      inputPreflight: inputAttempt.preflight,
      ...(orchestration ? {orchestration: {...orchestration, apiRevision: process.env.HARBORLINE_API_REVISION,
        runtime: {node: process.version}}} : {}),
    }
    writeFileSync(path.resolve(platform, gitDir, 'harborline-phase4-receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`)

    // T-671. The release act is what emits the release receipt, and it is the only place the receipt
    // is checked WITH attestation: the phase-4 receipt written just above is the corroboration, so a
    // document nothing ran to produce cannot be presented here. Emitted after that write, never before.
    const releaseReceipt = emitReleaseReceipt(platform, {baseHead, testedTree, mode: report.subject.mode})
    const releaseRefusal = checkReleaseReceipt(platform, releaseReceipt, {requireAttestation: true})
    if (releaseRefusal) throw new Error(`release receipt refused: ${releaseRefusal.code} at ${releaseRefusal.field}`)
    writeFileSync(path.resolve(platform, gitDir, 'harborline-release-receipt.json'), releaseReceipt)
    process.stdout.write(`${JSON.stringify({status:'PASS', baseHead, testedTree, receipt:'$GIT_COMMON_DIR/harborline-phase4-receipt.json'}, null, 2)}\n`)

    function printDiskFree(label) {
      try {
        const stats = statfsSync(platform)
        const freeGiB = (stats.bavail * stats.bsize) / (1024 ** 3)
        process.stderr.write(`disk free (${label}): ${freeGiB.toFixed(2)} GiB\n`)
      } catch (error) {
        process.stderr.write(`disk free (${label}): unavailable (${error.message})\n`)
      }
    }

    function git(...args) {
      return execFileSync('git', args, {cwd: platform, encoding: 'utf8'}).trim()
    }

    async function runGate(testedCheckout, baseHead, testedTree) {
      inputAttempt.recheck()
      const child = spawn(process.execPath, [path.join(orchestrationRevision ? orchestrationSource : testedCheckout, 'tooling/run-phase-4-gate.mjs'), '--phase4-lock-reentry'], {
        cwd: testedCheckout,
        stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
        // Its own process group on POSIX, so removeScratch can kill the gate AND its npm/dotnet
        // grandchildren as one tree. A terminal Ctrl-C no longer reaches it directly; our own SIGINT
        // handler kills it explicitly instead.
        detached: process.platform !== 'win32',
        env: {...process.env, HARBORLINE_BASE_HEAD: baseHead, HARBORLINE_TESTED_TREE: testedTree,
          HARBORLINE_GATE_ROOT: testedCheckout, HARBORLINE_RECEIPT_RUN: '1',
          HARBORLINE_PHASE4_WORKER_REGISTRY: workerRegistry, NODE_OPTIONS: '', NODE_PATH: ''},
      })
      gateChild = child
      const chunks = []
      let bytes = 0
      let overflow = false
      child.stdout.on('data', chunk => {
        bytes += chunk.length
        if (bytes <= 256 * 1024 * 1024) chunks.push(chunk)
        else {
          overflow = true
          child.kill()
        }
      })
      const exit = new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('close', (status, signal) => resolve({status, signal}))
      })
      const grant = receiptLock.grantChildReentry(child.pid)
      await new Promise((resolve, reject) => child.send({type: 'phase4-lock-reentry', ...grant, phase4Input: inputAttempt.binding}, error => {
        if (error) reject(error)
        else resolve()
      }))
      const result = await exit
      gateChild = null
      if (overflow) throw new Error('phase-4 gate exceeded its 256 MiB output limit')
      return {...result, stdout: Buffer.concat(chunks).toString('utf8')}
    }
    return {status: 'PASS', exitCode: 0}
  },
})
if (inputOutcome.error) {
  process.stderr.write(`${inputOutcome.error.message}\n`)
  process.stdout.write(`${JSON.stringify(inputOutcome.observation, null, 2)}\n`)
}
process.exitCode = inputOutcome.exitCode
