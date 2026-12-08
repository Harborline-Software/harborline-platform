import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import test from 'node:test'

import { runFixtureStep, spawnWithBudget } from '../resolve-command.mjs'
import { fixturesBudgetMs, run as prepareRun } from '../prepare-galleries.mjs'
import { run as galleryRun } from '../run-gallery-gate.mjs'

// Ticket 275: a gallery-gate step used to have no timeout at all, so a wedged spawn (npm ci,
// dotnet restore --no-cache, playwright install) looked identical to one that was merely slow --
// no output, no CPU, forever. A tiny budget against a child that outlives it must kill the child
// AND fail by a name that says which step, which budget and which command, so the failure is
// diagnosable from the gate log alone.
const TINY_BUDGET_MS = 300
const OUTLIVES_BUDGET_ARGS = ['-e', 'setTimeout(() => {}, 60000)']

async function withTinyBudget(body) {
  process.env.HARBORLINE_GALLERY_STEP_BUDGET_MS = String(TINY_BUDGET_MS)
  try {
    return await body()
  } finally {
    delete process.env.HARBORLINE_GALLERY_STEP_BUDGET_MS
  }
}

test('spawnWithBudget kills a child that exceeds its budget', () => {
  return withTinyBudget(() => {
    const started = performance.now()
    const result = spawnWithBudget(process.execPath, OUTLIVES_BUDGET_ARGS)
    const elapsedMs = performance.now() - started
    assert.equal(result.error?.code, 'ETIMEDOUT')
    assert.ok(elapsedMs < 30_000, `expected the kill to land well under the child's 60000ms lifetime, took ${elapsedMs}ms`)
  })
})

test('a child that finishes within budget is not treated as timed out', () => {
  process.env.HARBORLINE_GALLERY_STEP_BUDGET_MS = '5000'
  try {
    const result = spawnWithBudget(process.execPath, ['-e', '1'])
    assert.equal(result.error, undefined)
    assert.equal(result.status, 0)
  } finally {
    delete process.env.HARBORLINE_GALLERY_STEP_BUDGET_MS
  }
})

// The named failure, driven through the runners' own run() -- one layer above spawnWithBudget.
// Without these, deleting the ETIMEDOUT throw from either runner leaves the suite green while the
// gate silently regresses to `exitCode: null, failureOutput: "\n"` -- the exact indistinguishable
// silence this ticket exists to remove.
test('a gallery gate step past its budget fails by step id, budget and command', () => {
  return withTinyBudget(async () => {
    const started = performance.now()
    await assert.rejects(
      () => galleryRun('react-gallery-typecheck', process.execPath, OUTLIVES_BUDGET_ARGS),
      error => {
        assert.match(error.message, /react-gallery-typecheck exceeded its 300ms budget and was killed: .*setTimeout/,
          JSON.stringify(error.errors?.map(cause => ({message: cause.message, code: cause.code}))))
        assert.equal(error.cause, undefined, 'the timed out child must be cleaned up successfully')
        return true
      })
    assert.ok(performance.now() - started < 30_000, 'the timed out step must stop well before its 60000ms lifetime')
  })
})

test('a timed out gallery step settles when cleanup rejects without child close', async t => {
  const child = Object.assign(new EventEmitter(), {
    pid: 2 ** 31 - 1, exitCode: null, stdout: new EventEmitter(), stderr: new EventEmitter(),
  })
  const denyCleanup = () => { throw Object.assign(new Error('literal cleanup denied'), {code: 'EPERM'}) }
  t.mock.method(childProcess, 'spawn', () => child)
  t.mock.method(childProcess, 'spawnSync', denyCleanup)
  t.mock.method(process, 'kill', denyCleanup)
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })

  await withTinyBudget(async () => {
    let deadline
    try {
      const outcome = await Promise.race([
        galleryRun('cleanup-rejection', 'literal-node', ['literal-command']).then(
          () => 'unexpected success', error => error),
        new Promise(resolveDeadline => { deadline = setTimeout(() => resolveDeadline('step still pending'), 1500) }),
      ])
      assert.notEqual(outcome, 'step still pending', 'timeout cleanup must settle without child close')
      assert.equal(outcome.message, 'cleanup-rejection exceeded its 300ms budget and was killed: literal-node literal-command')
      assert.equal(outcome.cause.message, 'gallery server cleanup failed')
      assert.equal(outcome.cause.errors[0].code, 'EPERM')
      assert.equal(outcome.cause.errors[0].message, process.platform === 'win32'
        ? 'literal cleanup denied'
        : 'gallery process group 2147483647 signal SIGTERM failed: EPERM (child exit observed: false)')
    } finally {
      clearTimeout(deadline)
    }
  })
})

// gallery/tests installs its own dependencies inside the gallery-gate step (19), after tooling-selftests (11); on a clean
// clone or the receipt's detached tree the package is not resolvable yet. The probe reports that as unavailable too, so
// this test runs on every tree and accepts either reason; a skip would fail the self-test runner (330 s3).
test("a gallery gate run refuses an unavailable browser with Playwright's reason", async () => {
  const unavailableBrowsers = mkdtempSync(resolve(tmpdir(), 'hlp-unavailable-browser-'))
  try {
    await assert.rejects(
      () => galleryRun(
        'playwright-browser-launch',
        process.execPath,
        ['gallery/tests/verify-browser.mjs'],
        undefined,
        { PLAYWRIGHT_BROWSERS_PATH: unavailableBrowsers },
      ),
      error => {
        assert.match(error.message, /Playwright Chromium unavailable/)
        assert.match(error.message, /Executable doesn't exist|Cannot find package '@playwright\/test'/)
        assert.doesNotMatch(error.message, /"browserTests": 0[\s\S]*"status": "PASS"/)
        return true
      },
    )
  } finally {
    rmSync(unavailableBrowsers, { recursive: true, force: true })
  }
})

test('a gallery prepare step past its budget fails by name, budget and command', () => {
  return withTinyBudget(() => {
    assert.throws(
      () => prepareRun(process.execPath, OUTLIVES_BUDGET_ARGS),
      /prepareGalleries step exceeded its 300ms budget and was killed: .*setTimeout/)
  })
})

// The ~20 serial restores inside verify-package-fixtures.mjs are where the recorded 66 minutes of
// silence actually lived: each one is budgeted and named individually, so a wedge in restore 14 of
// 20 says which command, rather than "the whole fixture step".
test('a package fixture restore past its budget names the command that wedged', () => {
  return withTinyBudget(() => {
    assert.throws(
      () => runFixtureStep(process.execPath, OUTLIVES_BUDGET_ARGS),
      /package fixture step exceeded its 300ms budget and was killed: .*setTimeout/)
  })
})

// The step budget is 900s; verify-package-fixtures' only recorded duration is 66 minutes in a run
// that went green. Governing it with the step budget would kill slow-but-correct work, so it has
// its own, and that one must stay above the recorded worst case.
test('the package fixture step has its own budget, above the recorded 66 minutes', () => {
  assert.ok(fixturesBudgetMs() > 66 * 60_000,
    `fixtures budget ${fixturesBudgetMs()}ms is not above the recorded 66-minute run`)
  process.env.HARBORLINE_GALLERY_FIXTURES_BUDGET_MS = '1234'
  try {
    assert.equal(fixturesBudgetMs(), 1234)
  } finally {
    delete process.env.HARBORLINE_GALLERY_FIXTURES_BUDGET_MS
  }
})

for (const [name, run, announcement] of [
  ['gallery gate', args => galleryRun('breadcrumb-probe', process.execPath, args), /^gallery step breadcrumb-probe started \(budget 5000ms\)\n$/],
  ['gallery prepare', args => prepareRun(process.execPath, args), /^gallery prepare step started \(budget 5000ms\): .+ -e .+started.+\n$/],
  ['package fixture', args => runFixtureStep(process.execPath, args), /^package fixture step started \(budget 5000ms\): .+ -e .+started.+\n$/],
]) {
  test(`a ${name} step announces itself before its child starts`, async t => {
    const temporaryRoot = realpathSync(tmpdir())
    const directory = mkdtempSync(resolve(temporaryRoot, 'gallery-breadcrumb-'))
    const marker = resolve(directory, 'started')
    const previousBudget = process.env.HARBORLINE_GALLERY_STEP_BUDGET_MS
    const output = []
    process.env.HARBORLINE_GALLERY_STEP_BUDGET_MS = '5000'
    try {
      t.mock.method(process.stderr, 'write', chunk => {
        assert.equal(existsSync(marker), false, 'the announcement must precede child startup')
        output.push(String(chunk))
        return true
      })
      await run(['-e', "require('node:fs').writeFileSync(process.argv[1], 'started')", marker])
      assert.equal(existsSync(marker), true, 'the real child must run')
      assert.match(output.join(''), announcement)
    } finally {
      if (previousBudget === undefined) delete process.env.HARBORLINE_GALLERY_STEP_BUDGET_MS
      else process.env.HARBORLINE_GALLERY_STEP_BUDGET_MS = previousBudget
      const cleanupTarget = realpathSync(directory)
      assert.equal(cleanupTarget, directory)
      assert.equal(dirname(cleanupTarget), temporaryRoot)
      rmSync(cleanupTarget, { recursive: true, force: true })
    }
  })
}
