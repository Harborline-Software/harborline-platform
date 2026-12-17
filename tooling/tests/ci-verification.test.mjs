// Oracles: explicit owner-approved event/lane table, T-577, PROC-0001 and GitHub event semantics.
import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve} from 'node:path'
import test from 'node:test'
import {verifyCiLanes} from '../verify-ci-lanes.mjs'
import {runPrPreflight, toolingTestsPassed} from '../run-pr-preflight.mjs'
import {requiresPrHeadless} from '../plan-pr-validation.mjs'

const root = resolve(import.meta.dirname, '../..')
const workflow = readFileSync(resolve(root, '.github/workflows/verify.yml'), 'utf8')
const repository = 'Harborline-Software/harborline-platform'
const pr = (draft = false, labels = [], head = repository) => ({pull_request: {draft, labels: labels.map(name => ({name})), head: {repo: {full_name: head}}}})
const context = (event = 'pull_request', payload = pr(), actionsEnabled = 'true') => ({event, payload, repository, actionsEnabled})
const preliminary = {'pr-preflight': {result: 'success', outputs: {'headless-required': 'false'}}, 'phase-4-gate': {result: 'skipped'}, 'gallery-shard': {result: 'skipped'}, 'gallery-collect': {result: 'skipped'}}
const implementation = {...preliminary, 'pr-preflight': {result: 'success', outputs: {'headless-required': 'true'}}, 'phase-4-gate': {result: 'success'}}
const full = {'pr-preflight': {result: 'skipped'}, 'phase-4-gate': {result: 'success'}, 'gallery-shard': {result: 'success'}, 'gallery-collect': {result: 'success'}}
const block = job => workflow.split(`\n  ${job}:\n`)[1].split(/\n  [a-z][\w-]*:\n/)[0]
const guard = job => block(job).split('    if:')[1].split('\n    runs-on:')[0].replace(/^\s*>-\s*/, '').trim()

// Evaluate the workflow's small Boolean guard subset, so fixture results exercise the actual YAML
// wiring as well as the aggregator. Refuse an expression outside this subset rather than guessing.
function selected(job, c) {
  const values = {
    'vars.ACTIONS_ENABLED': c.actionsEnabled,
    'github.event_name': c.event,
    'github.repository': c.repository,
    'github.event.pull_request.head.repo.full_name': c.payload?.pull_request?.head?.repo?.full_name,
    'github.event.pull_request.draft': c.payload?.pull_request?.draft,
    'needs.pr-preflight.result': c.preflightResult ?? 'success',
    'needs.pr-preflight.outputs.headless-required': 'headless' in c ? c.headless : 'false',
  }
  // Fixtures model a run that was not cancelled; a missing job output is GitHub's empty string.
  let expression = guard(job).replace(/always\(\)/g, 'true').replace(/cancelled\(\)/g, 'false')
    .replace(/contains\(github\.event\.pull_request\.labels\.\*\.name, 'stacked'\)/g,
      String(c.payload?.pull_request?.labels?.some(label => label.name === 'stacked') ?? false))
  for (const [name, value] of Object.entries(values).sort((a, b) => b[0].length - a[0].length)) {
    expression = expression.replaceAll(name, JSON.stringify(value) ?? 'undefined')
  }
  assert.doesNotMatch(expression, /github\.|vars\.|needs\.|contains|always|cancelled/, 'unsupported guard token')
  return Function(`"use strict"; return (${expression});`)()
}

test('PR event types produce preliminary feedback; full lanes are reserved for queue/manual', () => {
  assert.match(workflow, /types: \[opened, synchronize, reopened, ready_for_review\]/)
  assert.match(workflow, /\n  merge_group:\n  workflow_dispatch:\n/)
  assert.doesNotMatch(workflow.split('\nconcurrency:')[0], /\n  push:/)
  for (const action of ['opened', 'synchronize', 'reopened', 'ready_for_review']) {
    const c = context('pull_request', {...pr(), action})
    assert.equal(selected('pr-preflight', c), true, action)
    for (const job of ['phase-4-gate', 'gallery-shard', 'gallery-collect']) assert.equal(selected(job, c), false, `${action}: ${job}`)
    assert.equal(selected('verify', c), true)
    assert.deepEqual(verifyCiLanes(c, preliminary), {status: 'PASS', scope: 'preliminary', failures: []})
  }
  for (const event of ['merge_group', 'workflow_dispatch']) {
    const c = context(event, {})
    assert.equal(selected('pr-preflight', c), false)
    for (const job of ['phase-4-gate', 'gallery-shard', 'gallery-collect', 'verify']) assert.equal(selected(job, c), true, `${event}: ${job}`)
    assert.deepEqual(verifyCiLanes(c, full), {status: 'PASS', scope: 'full', failures: []})
  }
})

test('manual shared scheduling is explicit and defaults to exclusive-tail in every headless event', () => {
  // Oracle: Mac Q5/319 rev5 adopts this default while retaining the explicit original choice.
  const dispatch = workflow.split('\n  workflow_dispatch:\n')[1].split('\nconcurrency:')[0]
  assert.match(dispatch, /\n      shared_schedule:\n/)
  assert.match(dispatch, /\n        type: choice\n/)
  assert.match(dispatch, /\n        required: true\n/)
  assert.match(dispatch, /\n        default: exclusive-tail\n/)
  assert.match(dispatch, /\n        options:\n          - original\n          - exclusive-tail\n/)
  const headless = block('phase-4-gate').split('      - name: Phase-4 gate (headless)')[1]
    .split('\n      - name: Evidence')[0]
  assert.ok(headless.includes("          HARBORLINE_SHARED_SCHEDULE: ${{ inputs.shared_schedule || 'exclusive-tail' }}\n"))
  assert.equal(workflow.match(/HARBORLINE_SHARED_SCHEDULE:/g)?.length, 1)
  assert.doesNotMatch(workflow, /HARBORLINE_SHARED_CONCURRENCY\s*[:=]/)
  assert.ok(block('phase-4-gate').includes('            .claude/gate-evidence/\n'))
})

test('the general Phase4 evidence upload retains its original hidden-file behavior', () => {
  // Oracle: Mac319 rev4 restores this general step; only the separate manual step includes hidden files.
  const evidence = block('phase-4-gate').split('      - name: Evidence\n')[1]
    .split('\n      - name:')[0]
  assert.match(evidence, /^        if: always\(\)\n/)
  assert.match(evidence, /\n        uses: actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7\n/)
  assert.ok(evidence.includes('          name: verify-evidence-${{ github.run_id }}\n'))
  assert.doesNotMatch(evidence, /include-hidden-files:/)
  assert.match(evidence, /\n          if-no-files-found: ignore\n/)
  assert.match(evidence, /\n          retention-days: 14\n/)
  assert.ok(evidence.includes('            .claude/gate-evidence/\n'))
  assert.equal(workflow.match(/include-hidden-files:/g)?.length, 1)
})

test('only manual shared scheduling uploads the one exact hidden report with the existing full action pin', () => {
  // Oracles: Mac319 rev4 exact scope and the release/validate action pin, not a production symbol.
  const upload = block('phase-4-gate').split('      - name: Shared schedule evidence (manual)\n')[1]
    .split('\n      - name:')[0]
  const condition = upload.match(/^        if: ([^\n]+)$/m)?.[1]
  assert.equal(condition, "always() && github.event_name == 'workflow_dispatch'")
  assert.doesNotMatch(condition, /pull_request|merge_group|push/)
  assert.match(upload, /\n        uses: actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7\n/)
  assert.ok(upload.includes('          name: ui-shared-schedule-${{ github.run_id }}\n'))
  assert.deepEqual([...upload.matchAll(/^          path: ([^\n]+)$/gm)].map(match => match[1]),
    ['.claude/gate-evidence/ui-shared-schedule.json'])
  assert.match(upload, /\n          include-hidden-files: true\n/)
  assert.match(upload, /\n          if-no-files-found: error\n/)
  assert.match(upload, /\n          retention-days: 14\n/)
  assert.equal(workflow.match(/- name: Shared schedule evidence \(manual\)/g)?.length, 1)
})

test('F2: every governed upload-artifact uses the R-0223 v7 commit', () => {
  for (const name of ['verify', 'license-sbom', 'verify-gallery-receipt', 'sign-gallery-receipt', 'release-platform', 'review', 'review-gate']) {
    const text = readFileSync(resolve(root, `.github/workflows/${name}.yml`), 'utf8')
    for (const line of text.split('\n').filter(line => /uses: actions\/upload-artifact@/.test(line)))
      assert.match(line, /uses: actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7$/, name)
  }
})

test('implementation and uncertain inputs retain early headless behavioral validation', () => {
  assert.equal(requiresPrHeadless(['CONTRIBUTING.md', 'tooling/tests/ci-verification.test.mjs']), false)
  // Wiring and policy changes always take the headless gate (owner 2026-10-01).
  for (const path of ['.github/workflows/verify.yml', '.github/workflows/validate.yml', 'tooling/plan-pr-validation.mjs',
    'tooling/run-pr-preflight.mjs', 'tooling/verify-ci-lanes.mjs', 'tooling/run-base-policy.mjs']) {
    assert.equal(requiresPrHeadless(['CONTRIBUTING.md', path]), true, path)
  }
  for (const paths of [[], undefined, ['package.json'], ['pnpm-lock.yaml'], ['global.json'],
    ['projections/dotnet/blocks/hlp.blocks.entity-views/Index.cs'],
    ['projections/react/ui/hlp.ui.button/src/index.ts'], ['conformance/hlp.ui.button/corpus/basic.json'],
    ['tooling/run-native.mjs'], ['tooling/tests/other.test.mjs'], ['docs/evidence/phase-4/gate.json'],
    ['CONTRIBUTING.md', 'Directory.Build.props']]) assert.equal(requiresPrHeadless(paths), true, JSON.stringify(paths))
  const c = {...context(), headless: 'true'}
  assert.equal(selected('phase-4-gate', c), true)
  assert.deepEqual(verifyCiLanes(c, implementation), {status: 'PASS', scope: 'preliminary', failures: []})
  for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
    assert.equal(verifyCiLanes(c, {...implementation, 'phase-4-gate': {result}}).status, 'FAIL')
  }
  assert.equal(verifyCiLanes(context(), {...preliminary, 'pr-preflight': {result: 'success'}}).status, 'FAIL')
  // A failed preflight or an unset plan must not stop the gate from starting; only an explicit `false` skips it.
  assert.equal(selected('phase-4-gate', {...c, preflightResult: 'failure'}), true)
  for (const headless of ['', 'garbage']) assert.equal(selected('phase-4-gate', {...context(), headless}), true, headless)
  assert.equal(selected('phase-4-gate', {...context(), headless: 'false'}), false)
  assert.equal(selected('phase-4-gate', {...c, payload: pr(true)}), false)
  assert.equal(selected('phase-4-gate', {...c, payload: pr(false, ['stacked'])}), false)
  assert.equal(selected('phase-4-gate', {...c, payload: pr(false, [], 'outsider/platform')}), false)
  for (const event of ['merge_group', 'workflow_dispatch']) {
    assert.equal(selected('phase-4-gate', {...context(event, {}), preflightResult: 'skipped'}), true)
  }
})

test('planner CLI handles real Git docs, cross-boundary renames, deletions, empty and unreadable diffs', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'pr-plan-git-'))
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
  const commit = paths => {
    if (paths.length) git('add', '--', ...paths)
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=', 'commit', '-qm', 'fixture change')
    return git('rev-parse', 'HEAD')
  }
  const plan = (...args) => spawnSync(process.execPath, [resolve(root, 'tooling/plan-pr-validation.mjs'), ...args],
    {cwd: dir, encoding: 'utf8'})
  const classified = (base, head) => {
    const run = plan(base, head)
    assert.equal(run.status, 0, run.stderr)
    return run.stdout
  }
  try {
    git('init', '-q')
    mkdirSync(resolve(dir, 'projections'), {recursive: true})
    mkdirSync(resolve(dir, 'tooling'), {recursive: true})
    writeFileSync(resolve(dir, 'CONTRIBUTING.md'), 'fixture guidance\n')
    writeFileSync(resolve(dir, 'projections/source.cs'), 'fixture source\n')
    writeFileSync(resolve(dir, 'projections/other.cs'), 'other fixture source\n')
    const base = commit(['CONTRIBUTING.md', 'projections/source.cs', 'projections/other.cs'])
    writeFileSync(resolve(dir, 'CONTRIBUTING.md'), 'updated fixture guidance\n')
    const docs = commit(['CONTRIBUTING.md'])
    assert.equal(classified(base, docs), 'false\n')
    // The destination alone is allowlisted. The removed implementation path must still be seen.
    git('mv', 'projections/source.cs', 'tooling/verify-ci-lanes.mjs')
    const renamed = commit([]) // git mv already staged both sides.
    assert.equal(classified(docs, renamed), 'true\n')
    git('rm', 'projections/other.cs')
    const deleted = commit([]) // git rm already staged the deletion.
    assert.equal(classified(renamed, deleted), 'true\n')
    assert.equal(classified(deleted, deleted), 'true\n')
    // An unreadable diff or malformed commits is a failure, never a classification.
    const unreadable = plan(deleted, 'ffffffffffffffffffffffffffffffffffffffff')
    assert.notEqual(unreadable.status, 0)
    assert.equal(unreadable.stdout, '')
    for (const args of [[], [deleted], ['main', deleted]]) {
      const malformed = plan(...args)
      assert.equal(malformed.status, 1, JSON.stringify(args))
      assert.equal(malformed.stdout, '')
    }
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})

test('draft, stacked, fork and kill-switch policy cannot produce full proof', () => {
  const draft = context('pull_request', pr(true))
  assert.equal(selected('pr-preflight', draft), true)
  assert.equal(selected('verify', draft), true)
  assert.deepEqual(verifyCiLanes(draft, preliminary), {status: 'BLOCKED', scope: 'none', reason: 'draft PR: admission deferred; mark ready for review'})
  for (const isDraft of [false, true]) {
    const stacked = context('pull_request', pr(isDraft, ['stacked']))
    assert.equal(selected('pr-preflight', stacked), true)
    assert.equal(selected('verify', stacked), false)
    assert.equal(verifyCiLanes(stacked, full).status, 'BLOCKED')
  }
  const fork = context('pull_request', pr(false, [], 'outsider/platform'))
  assert.equal(selected('pr-preflight', fork), false)
  assert.equal(selected('verify', fork), true)
  assert.equal(verifyCiLanes(fork, preliminary).status, 'BLOCKED')
  assert.equal(verifyCiLanes(context('pull_request', {}), preliminary).status, 'BLOCKED')
  for (const event of ['pull_request', 'merge_group', 'workflow_dispatch']) {
    const c = context(event, event === 'pull_request' ? pr() : {}, 'false')
    for (const job of ['pr-preflight', 'phase-4-gate', 'gallery-shard', 'gallery-collect']) assert.equal(selected(job, c), false)
    assert.equal(verifyCiLanes(c, full).status, 'BLOCKED')
  }
  assert.equal(verifyCiLanes(context('push', {}), full).status, 'BLOCKED')
  assert.equal(verifyCiLanes(context('schedule', {}), full).status, 'BLOCKED')
})

test('each full lane must succeed; missing, red, cancelled, skipped or partial proof fails', () => {
  for (const event of ['merge_group', 'workflow_dispatch']) {
    for (const job of ['phase-4-gate', 'gallery-shard', 'gallery-collect']) {
      for (const result of ['failure', 'cancelled', 'skipped', 'timed_out', undefined]) {
        const lanes = {...full, [job]: result === undefined ? undefined : {result}}
        assert.equal(verifyCiLanes(context(event, {}), lanes).status, 'FAIL', `${event} ${job} ${result}`)
      }
    }
    assert.equal(verifyCiLanes(context(event, {}), preliminary).status, 'FAIL')
  }
  for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
    assert.equal(verifyCiLanes(context(), {...preliminary, 'pr-preflight': {result}}).status, 'FAIL')
  }
  assert.equal(verifyCiLanes(context(), full).status, 'FAIL')
  assert.equal(verifyCiLanes(context(), {...preliminary, unexpected: {result: 'success'}}).status, 'FAIL')
  assert.equal(verifyCiLanes(context(), null).status, 'FAIL')
})

test('workflow wiring preserves full coverage, guard order, permissions and source SHA', () => {
  assert.match(workflow, /needs: \[pr-preflight, phase-4-gate, gallery-shard, gallery-collect\]/)
  assert.match(block('pr-preflight'), /node tooling\/run-pr-preflight\.mjs/)
  assert.match(block('pr-preflight'), /headless-required: \$\{\{ steps.plan.outputs.headless-required \}\}/)
  assert.match(block('pr-preflight'), /ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}\n\s+path: \.base-policy\n\s+fetch-depth: 0\n\s+persist-credentials: false/)
  assert.match(block('pr-preflight'), /BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \}\}\n\s+HEAD_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/)
  assert.match(block('pr-preflight'), /node tooling\/run-base-policy\.mjs plan/)
  assert.doesNotMatch(block('pr-preflight'), /node tooling\/plan-pr-validation\.mjs/, 'the candidate planner never classifies its own PR')
  assert.ok(block('pr-preflight').indexOf('run-base-policy.mjs plan') < block('pr-preflight').indexOf('run-pr-preflight.mjs'),
    'the plan is published before a preflight failure can stop the job')
  // The gate is expensive work: it stops on cancellation. Only the verify collector reports regardless.
  assert.match(guard('phase-4-gate'), /^!cancelled\(\) &&/)
  assert.doesNotMatch(guard('phase-4-gate'), /always\(\)/)
  assert.match(guard('verify'), /^always\(\) &&/)
  assert.match(block('phase-4-gate'), /node tooling\/run-phase-4-gate\.mjs/)
  assert.match(block('gallery-shard'), /fail-fast: false/)
  assert.match(block('gallery-shard'), /shard: \[1, 2, 3, 4, 5, 6\]/)
  assert.match(block('gallery-collect'), /needs: gallery-shard/)
  assert.match(block('gallery-collect'), /node tooling\/collect-gallery-shards\.mjs/)
  assert.match(block('verify'), /NEEDS: \$\{\{ toJSON\(needs\) \}\}/)
  assert.match(block('verify'), /ACTIONS_ENABLED: \$\{\{ vars.ACTIONS_ENABLED \}\}/)
  assert.match(block('verify'), /ref: \$\{\{ github\.event\.merge_group\.base_sha \}\}\n\s+path: \.base-policy\n\s+persist-credentials: false/)
  assert.match(block('verify'), /BASE_SHA: \$\{\{ github\.event\.merge_group\.base_sha \}\}/)
  assert.match(block('verify'), /if \[ "\$GITHUB_EVENT_NAME" = "merge_group" \]; then\n\s+node tooling\/run-base-policy\.mjs aggregate\n\s+else\n\s+node tooling\/verify-ci-lanes\.mjs/)
  assert.ok(block('verify').indexOf('Admission guard') < block('verify').indexOf('actions/checkout@'))
  assert.match(block('verify'), /if \[ "\$HEAD_REPOSITORY" != "\$GITHUB_REPOSITORY" \]; then[\s\S]*?exit 1/)
  assert.match(block('verify'), /if \[ "\$DRAFT" != "false" \]; then[\s\S]*?exit 1/)
  assert.match(workflow, /permissions:\n  contents: read\n/)
  assert.doesNotMatch(block('pr-preflight'), /secrets\.|run-phase-4-gate|pnpm install|setup-dotnet/)
})

test('preflight refuses failed/unstarted checks and empty/skipped/cancelled test evidence', () => {
  const tap = '# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n'
  assert.equal(toolingTestsPassed({status: 0, stdout: tap}), true)
  for (const key of ['fail', 'cancelled', 'skipped', 'todo']) assert.equal(toolingTestsPassed({status: 0, stdout: tap.replace(`# ${key} 0`, `# ${key} 1`)}), false)
  assert.equal(toolingTestsPassed({status: 0, stdout: tap.replace('# tests 2\n# pass 2', '# tests 0\n# pass 0')}), false)
  assert.equal(toolingTestsPassed({status: 0, stdout: ''}), false)
  assert.equal(toolingTestsPassed({status: 1, stdout: tap}), false)
  const calls = []
  assert.equal(runPrPreflight(root, (command, args) => {
    calls.push([command, args])
    return {status: 0, stdout: tap}
  }), true)
  assert.equal(calls.length, 5)
  assert.deepEqual(calls[0], ['bash', ['eng/verify-boundaries.sh']])
  assert.deepEqual(calls[3][1], ['tooling/validate-repository.mjs', '--allow-stale-gate'])
  assert.ok(calls[4][1].includes('tooling/tests/ci-verification.test.mjs'))
  for (const status of [1, null]) {
    let count = 0
    assert.equal(runPrPreflight(root, () => { count++; return {status, stdout: ''} }), false)
    assert.equal(count, 1, 'stop at the first failed or unstarted check')
  }
  const empty = mkdtempSync(resolve(tmpdir(), 'missing-ci-tests-'))
  try {
    let count = 0
    assert.equal(runPrPreflight(empty, () => { count++; return {status: 0, stdout: tap} }), false)
    assert.equal(count, 4, 'missing declared tests cannot be hidden by Node test discovery')
  } finally {
    rmSync(empty, {recursive: true, force: true})
  }
})

test('CLI labels preliminary success, blocks a draft without a test-failure claim, and refuses malformed inputs', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'ci-verification-'))
  try {
    const payloadPath = resolve(dir, 'event.json')
    const summaryPath = resolve(dir, 'summary.md')
    const env = {...process.env, GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: payloadPath,
      GITHUB_REPOSITORY: repository, ACTIONS_ENABLED: 'true', NEEDS: JSON.stringify(preliminary),
      GITHUB_SHA: '0123456789012345678901234567890123456789', GITHUB_STEP_SUMMARY: summaryPath}
    const run = () => spawnSync(process.execPath, ['tooling/verify-ci-lanes.mjs'], {cwd: root, env, encoding: 'utf8'})
    writeFileSync(payloadPath, JSON.stringify(pr()))
    assert.equal(run().status, 0)
    assert.match(readFileSync(summaryPath, 'utf8'), /Preliminary PR validation passed.*Full landing proof awaits/)
    assert.match(readFileSync(summaryPath, 'utf8'), /0123456789012345678901234567890123456789/)
    writeFileSync(payloadPath, JSON.stringify(pr(true)))
    const draft = run()
    assert.equal(draft.status, 1)
    assert.match(draft.stdout, /BLOCKED: draft PR/)
    assert.doesNotMatch(draft.stdout, /test.*fail/i)
    writeFileSync(payloadPath, '{bad JSON')
    assert.equal(run().status, 1)
    const unclassified = spawnSync(process.execPath, ['tooling/plan-pr-validation.mjs'], {cwd: root, env, encoding: 'utf8'})
    assert.equal(unclassified.status, 1)
    assert.equal(unclassified.stdout, '')
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})

// Base-sourced policy (owner 2026-10-01). Oracles: the owner's rulings (one validated plan output, headless on
// any doubt; a missing base aggregator blocks after its bootstrap landing), literal fixture results,
// and real child processes for every planner and aggregator, never stubs of the wrapper's own decisions.
function policyRepo(files) {
  const dir = mkdtempSync(resolve(tmpdir(), 'base-policy-'))
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
  git('init', '-q')
  for (const [file, text] of Object.entries({'README.md': 'base\n', ...files})) {
    mkdirSync(resolve(dir, file, '..'), {recursive: true})
    writeFileSync(resolve(dir, file), text)
  }
  git('add', '-A')
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=', 'commit', '-qm', 'base policy')
  return {dir, git, sha: git('rev-parse', 'HEAD')}
}
const wrapper = (mode, env) => spawnSync(process.execPath, [resolve(root, 'tooling/run-base-policy.mjs'), mode],
  {cwd: root, encoding: 'utf8', env: {...process.env, ...env}})
const planned = (policyRoot, env = {}) => {
  const output = resolve(mkdtempSync(resolve(tmpdir(), 'plan-output-')), 'output.txt')
  writeFileSync(output, '')
  const run = wrapper('plan', {BASE_POLICY_ROOT: policyRoot, BASE_SHA: 'a'.repeat(40), HEAD_SHA: 'b'.repeat(40), GITHUB_OUTPUT: output, ...env})
  assert.equal(run.status, 0, `the plan step never fails: ${run.stderr}`)
  const published = readFileSync(output, 'utf8')
  rmSync(resolve(output, '..'), {recursive: true, force: true})
  return published
}

// PROC-0001 (Control #936): ANY deletion or rename requires headless, even between allowed paths.
for (const operation of ['deletion', 'rename']) {
  test(`the base planner retains headless for an allowlisted ${operation}`, () => {
    const base = policyRepo({
      'tooling/plan-pr-validation.mjs': readFileSync(resolve(root, 'tooling/plan-pr-validation.mjs'), 'utf8'),
      'CONTRIBUTING.md': 'fixture guidance\n', 'tooling/tests/ci-load.test.mjs': 'fixture test\n',
    })
    try {
      writeFileSync(resolve(base.dir, 'CONTRIBUTING.md'), 'modified fixture guidance\n')
      const commit = () => {
        base.git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=', 'commit', '-qam', 'fixture change')
        return base.git('rev-parse', 'HEAD')
      }
      const modified = commit()
      assert.equal(planned(base.dir, {BASE_SHA: base.sha, HEAD_SHA: modified}), 'headless-required=false\n',
        'ordinary allowlisted modification remains fast')
      if (operation === 'deletion') base.git('rm', 'CONTRIBUTING.md')
      else base.git('mv', 'tooling/tests/ci-load.test.mjs', 'tooling/tests/ci-verification.test.mjs')
      const changed = commit()
      assert.equal(planned(base.dir, {BASE_SHA: modified, HEAD_SHA: changed}), 'headless-required=true\n')
    } finally {
      rmSync(base.dir, {recursive: true, force: true})
    }
  })
}

test('the plan wrapper runs the base planner and publishes exactly one validated output', () => {
  const base = policyRepo({'tooling/plan-pr-validation.mjs': readFileSync(resolve(root, 'tooling/plan-pr-validation.mjs'), 'utf8'),
    'CONTRIBUTING.md': 'guidance\n', 'projections/source.cs': 'source\n'})
  try {
    const commit = (file, text) => {
      writeFileSync(resolve(base.dir, file), text)
      base.git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=', 'commit', '-qam', file)
      return base.git('rev-parse', 'HEAD')
    }
    const docs = commit('CONTRIBUTING.md', 'new guidance\n')
    assert.equal(planned(base.dir, {BASE_SHA: base.sha, HEAD_SHA: docs}), 'headless-required=false\n')
    const source = commit('projections/source.cs', 'changed source\n')
    assert.equal(planned(base.dir, {BASE_SHA: base.sha, HEAD_SHA: source}), 'headless-required=true\n')
  } finally {
    rmSync(base.dir, {recursive: true, force: true})
  }
})

test('every planner failure keeps the headless gate, and the planner cannot publish its own output', () => {
  const planners = {
    'non-zero exit': 'process.exit(3)',
    'syntax error': 'console.log(',
    'partial output': "console.log('fals')",
    'two answers': "console.log('true'); console.log('false')",
    'false then failure': "console.log('false'); process.exit(1)",
    'writes the workflow output itself': "import {appendFileSync} from 'node:fs'\nappendFileSync(process.env.GITHUB_OUTPUT ?? 'unset', 'headless-required=false\\n')\nconsole.log('true')",
  }
  for (const [name, source] of Object.entries(planners)) {
    const base = policyRepo({'tooling/plan-pr-validation.mjs': source})
    try {
      assert.equal(planned(base.dir), 'headless-required=true\n', name)
    } finally {
      rmSync(base.dir, {recursive: true, force: true})
    }
  }
  const clean = policyRepo({'tooling/plan-pr-validation.mjs': "console.log('false')"})
  const empty = policyRepo({})
  try {
    assert.equal(planned(clean.dir), 'headless-required=false\n', 'the one accepted skip: a clean, exact `false`')
    for (const [name, env] of Object.entries({'malformed base': {BASE_SHA: 'main'}, 'missing head': {HEAD_SHA: ''}})) {
      assert.equal(planned(clean.dir, env), 'headless-required=true\n', name)
    }
    assert.equal(planned(empty.dir), 'headless-required=true\n', 'a base commit without a planner')
    assert.equal(planned(resolve(empty.dir, 'absent')), 'headless-required=true\n', 'a missing base checkout')
    assert.equal(planned(''), 'headless-required=true\n', 'no base checkout configured')
  } finally {
    rmSync(clean.dir, {recursive: true, force: true})
    rmSync(empty.dir, {recursive: true, force: true})
  }
})

test('merge-group aggregation blocks when the base commit has no aggregator', () => {
  const lanes = {'pr-preflight': {result: 'skipped'}, 'phase-4-gate': {result: 'success'}, 'gallery-shard': {result: 'success'}, 'gallery-collect': {result: 'success'}}
  const absent = policyRepo({})
  const aggregate = (policy, needs, env = {}) => wrapper('aggregate', {BASE_POLICY_ROOT: policy.dir, BASE_SHA: policy.sha,
    NEEDS: typeof needs === 'string' ? needs : JSON.stringify(needs), ...env})
  try {
    const missing = aggregate(absent, lanes)
    assert.equal(missing.status, 1, missing.stdout)
    assert.match(missing.stdout, /FAIL \(none aggregator\): base commit has no lane aggregator/)
    // Absence must be the base commit's, never a checkout that is missing or at another commit.
    assert.equal(aggregate({dir: absent.dir, sha: 'c'.repeat(40)}, lanes).status, 1)
    assert.equal(aggregate({dir: resolve(absent.dir, 'absent'), sha: absent.sha}, lanes).status, 1)
    assert.equal(aggregate({dir: absent.dir, sha: 'main'}, lanes).status, 1)
  } finally {
    rmSync(absent.dir, {recursive: true, force: true})
  }
})

test('an existing base aggregator decides; its failure or error blocks and never falls back', () => {
  const lanes = {'pr-preflight': {result: 'skipped'}, 'phase-4-gate': {result: 'success'}, 'gallery-shard': {result: 'success'}, 'gallery-collect': {result: 'success'}}
  const aggregators = {
    'rejects the evidence': 'process.exit(1)',
    'throws': "throw new Error('aggregator bug')",
    'syntax error': 'export const = 1',
  }
  for (const [name, source] of Object.entries(aggregators)) {
    const base = policyRepo({'tooling/verify-ci-lanes.mjs': source})
    try {
      const run = wrapper('aggregate', {BASE_POLICY_ROOT: base.dir, BASE_SHA: base.sha, NEEDS: JSON.stringify(lanes)})
      assert.equal(run.status, 1, name)
      assert.match(run.stdout, /FAIL \(base aggregator\)/, name)
      assert.doesNotMatch(run.stdout, /bootstrap/, name)
    } finally {
      rmSync(base.dir, {recursive: true, force: true})
    }
  }
  // The real aggregator, sourced from the base commit, judges the merge group itself.
  const base = policyRepo({'tooling/verify-ci-lanes.mjs': readFileSync(resolve(root, 'tooling/verify-ci-lanes.mjs'), 'utf8')})
  try {
    const payload = resolve(base.dir, 'event.json')
    writeFileSync(payload, '{}')
    const env = {BASE_POLICY_ROOT: base.dir, BASE_SHA: base.sha, GITHUB_EVENT_NAME: 'merge_group', GITHUB_EVENT_PATH: payload,
      GITHUB_REPOSITORY: repository, ACTIONS_ENABLED: 'true', GITHUB_STEP_SUMMARY: ''}
    const passed = wrapper('aggregate', {...env, NEEDS: JSON.stringify(lanes)})
    assert.equal(passed.status, 0, passed.stdout)
    assert.match(passed.stdout, /PASS \(base aggregator\)/)
    const skipped = wrapper('aggregate', {...env, NEEDS: JSON.stringify({...lanes, 'gallery-shard': {result: 'skipped'}})})
    assert.equal(skipped.status, 1)
    assert.match(skipped.stdout, /gallery-shard: expected success, observed skipped/)
  } finally {
    rmSync(base.dir, {recursive: true, force: true})
  }
})

// Oracles: literal attempt identity and FAIL on setup/controller/cleanup failure, per Q23.
test('Q23 unsigned evidence survives setup and controller failure and never preserves a failed PASS', t => {
  const job = workflow.split('\n  t1138-worker-qualification:\n')[1].split('\n  # T-349.')[0]
  const root = mkdtempSync(resolve(tmpdir(), 'q23-failure-record-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const output = resolve(root, 't1138-unsigned-qualification')
  const env = {...process.env, QUALIFICATION_OUTPUT: output, RUNNER_TEMP: root,
    QUALIFICATION_HEAD: '1'.repeat(40), QUALIFICATION_BASE: '2'.repeat(40),
    GITHUB_REPOSITORY: 'Harborline-Software/harborline-platform', GITHUB_RUN_ID: '901', GITHUB_RUN_ATTEMPT: '3'}
  const step = name => job.split('      - name: ' + name + '\n')[1]?.split(/\n      - /)[0]
  const python = name => {
    const block = step(name)?.split("          python3 - <<'PYTHON'\n")[1]?.split('          PYTHON')[0]
    assert.ok(block, 'workflow must contain ' + name)
    return block.replace(/^          /gm, '')
  }
  assert.ok(job.indexOf('Initialize unsigned qualification failure evidence') < job.indexOf('uses: actions/checkout@'))
  const run = (script, overrides = {}) => {
    const result = spawnSync('python3', ['-c', script], {env: {...env, ...overrides}, encoding: 'utf8'})
    assert.equal(result.status, 0, result.stderr)
  }
  const file = resolve(output, 'unsigned-qualification.json')
  run(python('Initialize unsigned qualification failure evidence'))
  let record = JSON.parse(readFileSync(file))
  assert.equal(record.status, 'FAIL'); assert.equal(record.stage, 'checkout-and-toolchain')
  assert.equal(record.head, '1'.repeat(40)); assert.equal(record.base, '2'.repeat(40))
  assert.equal(record.runId, '901'); assert.equal(record.attempt, '3')
  run(python('Build the pinned public feed outside workers'))
  assert.equal(JSON.parse(readFileSync(file)).stage, 'host-feed-build')
  run(python('Qualify actual product packages and gallery in isolated workers'))
  assert.equal(JSON.parse(readFileSync(file)).stage, 'controller')
  // Execute the real embedded controller from a directory without its imports: the initial FAIL survives.
  const controller = step('Qualify actual product packages and gallery in isolated workers')
    .split("          node --input-type=module <<'NODE'\n")[1].split('          NODE')[0].replace(/^          /gm, '')
  const refused = spawnSync(process.execPath, ['--input-type=module', '-e', controller], {cwd: root, env, encoding: 'utf8'})
  assert.notEqual(refused.status, 0)
  assert.match(refused.stderr, /ERR_MODULE_NOT_FOUND/)
  run(python('Finalize unsigned qualification failure evidence'), {QUALIFICATION_JOB_STATUS: 'failure'})
  record = JSON.parse(readFileSync(file))
  assert.equal(record.status, 'FAIL'); assert.equal(record.stage, 'controller')
  assert.equal(record.releaseReceipt, false); assert.equal(record.harnessQualification, false)
  // A job failure (including cleanup) must downgrade an otherwise PASS record.
  writeFileSync(file, JSON.stringify({...record, status: 'PASS'}))
  run(python('Finalize unsigned qualification failure evidence'), {QUALIFICATION_JOB_STATUS: 'failure'})
  assert.equal(JSON.parse(readFileSync(file)).status, 'FAIL')
  assert.ok(controller.indexOf('worker?.close()') < controller.indexOf("evidence.status = 'PASS'"))
  assert.match(controller, /evidence.cleanupError = error.message/)
  const checkout = resolve(root, 'checkout')
  mkdirSync(checkout)
  const modules = {
    'phase4-execution-boundary.mjs': `export const createPhase4ExecutionBoundary=()=>({prepareNuget(){throw Error('ordinary setup failure')},exportReports(){return {}},close(){throw Error('ordinary cleanup failure')}});export const assertPhase4ExecutionReceipt=()=>{};export const measureNugetSetupInputs=()=>({});export const assertPhase4QualificationIdentity=()=>{};`,
    'run-phase-4-gate.mjs': 'export const createPhase4StepDispatcher=()=>()=>{};',
    'gate-contract.mjs': 'export const galleryReconciliationFailures=()=>[];',
    'module-catalog.mjs': 'export const loadModuleCatalog=()=>({modules:{}});',
    'gallery-observations.mjs': 'export const observeGalleryRun=()=>({});',
  }
  mkdirSync(resolve(checkout, 'tooling'))
  for (const [name, text] of Object.entries(modules)) writeFileSync(resolve(checkout, 'tooling', name), text)
  writeFileSync(resolve(checkout, 'tooling/appshell-feed-provenance.json'), '{}')
  writeFileSync(resolve(checkout, 'tooling/phase4-execution.Dockerfile'), 'ordinary fixed recipe text')
  const git = (...args) => execFileSync('git', args, {cwd: checkout, encoding: 'utf8'}).trim()
  git('init', '-b', 'main'); git('add', '.')
  git('-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '-m', 'ordinary Q23 failure fixture')
  const head = git('rev-parse', 'HEAD')
  const eventFile = resolve(root, 'event.json'); writeFileSync(eventFile, '{}')
  const cleanup = spawnSync(process.execPath, ['--input-type=module', '-e', controller], {cwd: checkout,
    env: {...env, QUALIFICATION_HEAD: head, QUALIFICATION_BASE: head, HARBORLINE_API_REPO: checkout, GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: eventFile}, encoding: 'utf8'})
  assert.equal(cleanup.status, 1, cleanup.stderr)
  record = JSON.parse(readFileSync(file))
  assert.equal(record.status, 'FAIL'); assert.equal(record.stage, 'cleanup')
  assert.equal(record.error, 'ordinary setup failure')
  assert.equal(record.cleanupError, 'ordinary cleanup failure')
})

test('Q41 qualification is exclusively PR 710 and preserves normal verification triggers', () => {
  const job = workflow.split('\n  t1138-worker-qualification:\n')[1].split('\n  # T-349.')[0]
  assert.match(job, /github\.event\.pull_request\.number == 710/)
  assert.doesNotMatch(job, /pullRequest: 548|'pullRequest': 548/)
  assert.match(job, /expectedPullRequest: 710/)
  assert.match(job, /worker\?\.exportReports\(/)
  assert.ok(job.indexOf('worker?.exportReports(') < job.indexOf('worker?.close()'))
  assert.match(workflow, /^  pull_request:\n    types: \[opened, synchronize, reopened, ready_for_review\]/m)
})
test('Q41 qualification refuses a different PR repository head base or event', async () => {
  const {assertPhase4QualificationIdentity} = await import('../phase4-execution-boundary.mjs')
  const event = {number: 710, pull_request: {number: 710, draft: false, head: {sha: '1'.repeat(40), repo: {full_name: repository}}, base: {sha: '2'.repeat(40), repo: {full_name: repository}}}}
  const fixed = {expectedPullRequest: 710, repository, eventName: 'pull_request', head: '1'.repeat(40), base: '2'.repeat(40), event}
  assert.doesNotThrow(() => assertPhase4QualificationIdentity(fixed))
  for (const override of [{repository: undefined}, {repository: ''}, {eventName: 'workflow_dispatch'}, {head: '3'.repeat(40)}, {base: '4'.repeat(40)},
    {event: {...event, number: 548}}, {event: {...event, pull_request: {...event.pull_request, head: {...event.pull_request.head, repo: {full_name: 'other/repository'}}}}}])
    assert.throws(() => assertPhase4QualificationIdentity({...fixed, ...override}), /qualification identity/)
})

// Fixed ordinary data tests the real embedded collection controller; worker/isolation proof is separate.
test('Q41 controller requires collected matching scenario observations before cleanup and PASS', t => {
  const job = block('t1138-worker-qualification')
  const controller = job.split("          node --input-type=module <<'NODE'\n")[1]
    .split('          NODE')[0].replace(/^          /gm, '')
  const scratch = mkdtempSync(resolve(tmpdir(), 'q41-controller-'))
  t.after(() => rmSync(scratch, {recursive: true, force: true}))
  const checkout = resolve(scratch, 'checkout')
  mkdirSync(resolve(checkout, 'tooling'), {recursive: true})
  mkdirSync(resolve(checkout, 'gallery/scenarios'), {recursive: true})
  const modules = {
    'phase4-execution-boundary.mjs': `import{mkdirSync,readFileSync,writeFileSync}from'node:fs';import{resolve}from'node:path';import{createHash}from'node:crypto';
export const measureNugetSetupInputs=()=>({}),assertPhase4ExecutionReceipt=()=>{},assertPhase4QualificationIdentity=()=>{};
export const createPhase4ExecutionBoundary=()=>({prepareNuget(){},appshellFeedEnvironment(){return{}},
 execute({id}){return{status:0,stdout:JSON.stringify(id==='gallery-gate'?{counts:{browserTests:process.env.Q41_CASE==='different-count'?2:1,checks:{ordinary:1}}}:id==='package-consumers'?{status:'PASS',fixtures:Array(14).fill('ordinary')}:{} )}},
 receipt(){return{dockerfileSha256:createHash('sha256').update(readFileSync('tooling/phase4-execution.Dockerfile')).digest('hex')}},
 exportReports(output){if(process.env.Q41_CASE==='missing')return{};const directory=resolve(output,'playwright');mkdirSync(resolve(directory,'test-results'),{recursive:true});
 writeFileSync(resolve(directory,'test-results/results.json'),JSON.stringify({suites:[{specs:[{title:'ordinary.one is accessible and visually conformant',tests:[{annotations:[{type:'hlp-check',description:'ordinary'}]}]}]}]}));return{playwright:{directory}}},
 close(){writeFileSync(resolve(process.env.QUALIFICATION_OUTPUT,'closed'),'ordinary cleanup A')}});`,
    'run-phase-4-gate.mjs': `export const createPhase4StepDispatcher=({results,executionBoundary})=>(id,executable,args)=>{executionBoundary.execute({id,executable,args});results.push({id,passed:true,exitCode:0})};`,
    'gate-contract.mjs': 'export const galleryReconciliationFailures=()=>[];',
    'module-catalog.mjs': 'export const loadModuleCatalog=()=>({modules:{}});',
    'gallery-observations.mjs': readFileSync(resolve(root, 'tooling/gallery-observations.mjs'), 'utf8'),
  }
  for (const [name, text] of Object.entries(modules)) writeFileSync(resolve(checkout, 'tooling', name), text)
  writeFileSync(resolve(checkout, 'tooling/appshell-feed-provenance.json'), '{}')
  writeFileSync(resolve(checkout, 'tooling/phase4-execution.Dockerfile'), 'ordinary recipe A')
  writeFileSync(resolve(checkout, 'gallery/scenarios/hlp.ui.ordinary.json'), '{"scenarios":[{"id":"ordinary.one"}]}')
  const git = (...args) => execFileSync('git', args, {cwd: checkout, encoding: 'utf8'}).trim()
  git('init', '-b', 'main');git('add', '.')
  git('-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'ordinary controller fixture')
  const head = git('rev-parse', 'HEAD'), eventFile = resolve(scratch, 'event.json')
  writeFileSync(eventFile, '{}')
  for (const mode of ['matching', 'missing', 'different-count']) {
    const output = resolve(scratch, mode);mkdirSync(output)
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', controller], {cwd: checkout, encoding: 'utf8',
      env: {...process.env, Q41_CASE: mode, QUALIFICATION_HEAD: head, QUALIFICATION_BASE: head, QUALIFICATION_OUTPUT: output,
        GITHUB_REPOSITORY: repository, GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: eventFile, HARBORLINE_API_REPO: checkout}})
    const evidence = JSON.parse(readFileSync(resolve(output, 'unsigned-qualification.json')))
    assert.equal(run.status, mode === 'matching' ? 0 : 1, run.stderr)
    assert.equal(evidence.status, mode === 'matching' ? 'PASS' : 'FAIL')
    assert.equal(evidence.releaseReceipt, false);assert.equal(evidence.harnessQualification, false)
    if (mode === 'matching') {
      assert.equal(evidence.collectedBrowserTests, 1);assert.equal(evidence.collectedScenarioBrowserTests, 1)
      assert.equal(readFileSync(resolve(output, 'closed'), 'utf8'), 'ordinary cleanup A')
    } else assert.equal(evidence.stage, 'cleanup')
  }
})
