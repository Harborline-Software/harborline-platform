// Oracles: T-1138 release.shared-signer-policy; ADR-0198 decision 5.
import assert from 'node:assert/strict'
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, relative, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import test from 'node:test'
import * as evidence from '../gates/scan-evidence-provenance.mjs'
import * as mainGate from '../run-phase-4-gate.mjs'
import {resolvePinnedDotnet} from '../resolve-dotnet.mjs'
import {decideStepReuse, hashStepInputs} from '../gate-step-evidence.mjs'

// ADR-0198 required-check trust inventory requires the complete phase-4 contract.
// Independent literal baseline: platform main 0924f437 gate-contract.mjs; never derived at runtime.
const EXPECTED_RELEASE_STEPS = ['root-clean-install', 'dependency-ledger', 'npm-clean-install',
  'forms-contracts-clean-install', 'rule-runtime-clean-install', 'rule-authoring-clean-install',
  'copilot-contracts-clean-install', 'dotnet-restore', 'generation-smoke', 'ui-spec-authority',
  'catalog-preflight', 'tooling-selftests', 'sibling-package-origins', 'prop-vocabulary', 'ui-gate-model',
  'build', 'native-tests', 'perf-budgets', 'ui-shared-conformance', 'package-consumers', 'gallery-gate',
  'release-receipt', 'catalog-final']
// Headless landing coverage is a distinct contract, not a shortened release receipt.
const EXPECTED_HEADLESS_STEPS = ['root-clean-install', 'dependency-ledger', 'npm-clean-install',
  'forms-contracts-clean-install', 'rule-runtime-clean-install', 'rule-authoring-clean-install',
  'copilot-contracts-clean-install', 'dotnet-restore', 'generation-smoke', 'ui-spec-authority',
  'catalog-preflight', 'tooling-selftests', 'sibling-package-origins', 'prop-vocabulary', 'ui-gate-model',
  'build', 'native-tests', 'perf-budgets', 'ui-shared-conformance', 'package-consumers',
  'release-receipt', 'catalog-final']
for (const [name, mode, expected] of [
  ['independent required inventory detects an omitted production obligation', '0', EXPECTED_RELEASE_STEPS],
  ['independent headless inventory retains every non-browser obligation', '1', EXPECTED_HEADLESS_STEPS],
]) test(name, () => {
  const script = `import {requiredStepIds} from ${JSON.stringify(new URL('../gate-contract.mjs', import.meta.url).href)};
    console.log(JSON.stringify(requiredStepIds));`
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
    {encoding: 'utf8', env: {...process.env, HARBORLINE_GATE_HEADLESS: mode}})
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), expected)
})

const workflow = name => readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8')
const job = (text, name) => text.split(`\n  ${name}:\n`)[1]?.split(/\n  [a-z][a-z0-9-]*:\n/)[0]

// R-0224: outputs are current-attempt planning data, not a first-asset live read.
test('R-0224: policy outputs bind repository, run, attempt, source and exact policy bytes', () => {
  assert.equal(typeof evidence.readPolicySnapshot, 'function')
  const context = {repository: 'Harborline-Software/harborline-platform', runId: '9002', attempt: '1', revision: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'}
  const response = {name: 'RELEASE_GATE_POLICY', value: '{"schemaVersion":1}'}
  const snapshot = {...context, schemaVersion: 1, response}
  const digest = createHash('sha256').update(response.value).digest('hex')
  const read = value => evidence.readPolicySnapshot({envelope: Buffer.from(JSON.stringify(value)).toString('base64'), digest, context})
  assert.deepEqual(read(snapshot), response)
  for (const field of ['repository', 'runId', 'attempt', 'revision'])
    assert.throws(() => read({...snapshot, [field]: 'other'}), /policy snapshot/)
  assert.throws(() => read({...snapshot, response: {...response, value: '{}'}}), /policy snapshot/)
  assert.throws(() => evidence.readPolicySnapshot({envelope: '', digest, context}), /policy snapshot/)
})

test('R-0224: readers isolate the Variables credential and earlier outputs cannot activate assets', () => {
  const release = workflow('release-platform'), producer = workflow('verify-gallery-receipt')
  for (const [text, names] of [[release, ['policy-stage', 'policy-publish']], [producer, ['policy-reader']]]) {
    for (const name of names) {
      const reader = job(text, name)
      assert.ok(reader, name)
      assert.match(reader, /environment: release-policy-reader/)
      assert.match(reader, /POLICY_READ_TOKEN: \$\{\{ secrets.RELEASE_POLICY_READ_TOKEN \}\}/)
      assert.match(reader, /GH_TOKEN="\$POLICY_READ_TOKEN" gh api/)
      assert.doesNotMatch(reader, /actions\/checkout|node tooling|pnpm|id-token: write|attestations: write/)
    }
  }
  for (const name of ['stage', 'publish']) assert.doesNotMatch(job(release, name), /secrets.RELEASE_POLICY_READ_TOKEN|actions\/variables\/RELEASE_GATE_POLICY/)
  assert.doesNotMatch(job(producer, 'plan'), /secrets.RELEASE_POLICY_READ_TOKEN/)
  const publish = job(release, 'publish')
  assert.ok(publish.indexOf('Refuse assets without a proved isolated final live read') < publish.indexOf('uses: actions/attest@'))
  assert.match(publish, /unproved first-asset live-read boundary[\s\S]*?exit 1/)
})

test('R-0224: actual isolated reader makes fresh credentialed requests, transfers only data and refuses denial or missing credentials', t => {
  const reader = job(workflow('release-platform'), 'policy-stage')
  const script = reader.split('        run: |\n')[1].split('\n').map(line => line.slice(10)).join('\n')
  const directory = mkdtempSync(join(tmpdir(), 'policy-reader-'))
  t.after(() => rmSync(directory, {recursive: true, force: true}))
  const context = {repository: 'Harborline-Software/harborline-platform', runId: '9004', attempt: '1', revision: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'}
  const run = (name, {token = 'fixture-variables-read', denied = false, value = '{"schemaVersion":1}'} = {}) => {
    const output = join(directory, name), calls = join(directory, 'calls')
    const prelude = `gh() {
      test "$GH_TOKEN" = fixture-variables-read || return 22
      test "$DENIED" = false || return 23
      printf 'request\\n' >> "$CALLS"
      printf '%s' "$API_RESPONSE"
    }\n`
    const result = spawnSync('bash', ['-c', prelude + script], {encoding: 'utf8', env: {...process.env,
      GH_TOKEN: 'fixture-actions-read', POLICY_READ_TOKEN: token, DENIED: String(denied), CALLS: calls,
      API_RESPONSE: JSON.stringify({name: 'RELEASE_GATE_POLICY', value}), GITHUB_OUTPUT: output,
      GITHUB_REPOSITORY: context.repository, GITHUB_RUN_ID: context.runId, GITHUB_RUN_ATTEMPT: context.attempt, GITHUB_SHA: context.revision}})
    const bytes = existsSync(output) ? readFileSync(output, 'utf8') : ''
    assert.doesNotMatch(bytes + result.stdout + result.stderr, /fixture-variables-read|fixture-actions-read/)
    return {result, bytes}
  }
  const first = run('first')
  assert.equal(first.result.status, 0, first.result.stderr)
  const values = Object.fromEntries(first.bytes.trim().split('\n').map(line => { const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1)] }))
  assert.equal(evidence.readPolicySnapshot({envelope: values.envelope, digest: values['policy-sha256'], context}).value, '{"schemaVersion":1}')
  const next = run('next', {value: '{"schemaVersion":1,"revoked":true}'})
  assert.equal(next.result.status, 0, next.result.stderr)
  assert.notEqual(first.bytes, next.bytes)
  assert.equal(readFileSync(join(directory, 'calls'), 'utf8'), 'request\nrequest\n')
  for (const [name, options] of [['missing', {token: ''}], ['denied', {denied: true}], ['malformed', {value: 'not JSON'}]]) {
    const failed = run(name, options)
    assert.notEqual(failed.result.status, 0, name)
    assert.equal(failed.bytes, '', name)
  }
})

function assertScannerBeforeGate(text) {
  const setup = text.indexOf('id: test-syft'), exported = text.indexOf('HARBORLINE_TEST_SYFT=%s')
  for (const marker of ['id: test-syft', 'HARBORLINE_TEST_SYFT=%s']) {
    const step = text.split(/(?=      - )/).find(block => block.includes(marker))
    assert.ok(step, 'scanner step must exist')
    assert.doesNotMatch(step, /^        if:/m, 'scanner setup/export must be unconditional in every admitted job')
  }
  const gates = [...text.matchAll(/\bnode (?:\.trusted-orchestration\/)?tooling\/run-(?:phase-4-gate|phase4-receipt|gallery-gate|native)\.mjs/g)]
  assert.ok(gates.length > 0, 'actual gate entrypoint must exist')
  assert.ok(setup >= 0 && exported > setup, 'scanner setup must precede its environment export')
  for (const gate of gates) assert.ok(exported < gate.index, `scanner must precede ${gate[0]}`)
}

// Oracle: the 2026-12-15 T-1138 hosted-feed ruling, A-D; ADR-0198 decision 9.
test('appshell feed: hosted candidate job builds fresh pins under main orchestration before the gate', () => {
  const text = job(workflow('verify-gallery-receipt'), 'candidate-phase-4')
  const mirror = text.indexOf('name: Mirror the immutable public API feed input')
  const build = text.indexOf('name: Build pinned app-shell feed on the runner')
  const gate = text.indexOf('name: Full fresh phase-4 under main orchestration')
  assert.ok(mirror >= 0 && build > mirror && gate > build, 'host feed build must follow the API mirror and precede the gate')
  const step = text.split(/(?=      - )/).find(block => block.includes('name: Build pinned app-shell feed on the runner'))
  assert.equal(step.trimEnd(), `      - name: Build pinned app-shell feed on the runner
        run: |
          cd "$GITHUB_WORKSPACE/.trusted-orchestration"
          HARBORLINE_API_REPO="$RUNNER_TEMP/harborline-api" node tooling/resolve-appshell-feed.mjs`)
  assert.equal((text.match(/node tooling\/resolve-appshell-feed\.mjs/g) ?? []).length, 1)
  assert.doesNotMatch(text, /uses: actions\/cache|restore-keys:|cache-hit|HARBORLINE_FEED_CACHE:/)
  for (const block of text.slice(0, build).split(/(?=      - )/).filter(block => block.includes('uses: actions/download-artifact@'))) {
    assert.match(block, /path: \$\{\{ runner.temp \}\}\/(?:control-ledger|gallery-receipt)\n/)
    assert.doesNotMatch(block, /feed|tarball/i)
  }
})

for (const missing of ['setup', 'export', 'entrypoint']) test(`scanner ordering refuses absent or late ${missing} in candidate job`, () => {
  const text = job(workflow('verify-gallery-receipt'), 'candidate-phase-4')
  const blocks = text.split(/(?=      - )/)
  const selected = blocks.find(block => block.includes(missing === 'setup' ? 'id: test-syft' :
    missing === 'export' ? 'name: Export required scanner' : 'node .trusted-orchestration/tooling/run-'))
  assert.ok(selected, 'literal workflow fixture must contain the tested step')
  const without = text.replace(selected, '')
  assert.throws(() => assertScannerBeforeGate(missing === 'entrypoint' ? without : without + selected))
})

for (const name of ['id: test-syft', 'name: Export required scanner']) test(`scanner assertion refuses disabled ${name}`, () => {
  const text = job(workflow('verify-gallery-receipt'), 'candidate-phase-4')
  const disabled = text.split('\n')
  const position = disabled.findIndex(line => line.includes(name))
  assert.ok(position >= 0)
  disabled.splice(position + 1, 0, '        if: false')
  assert.throws(() => assertScannerBeforeGate(disabled.join('\n')), /scanner.*unconditional/)
})

test('R-0225: every owned test-bearing gate provisions pinned Syft and exports its path before execution', () => {
  for (const [file, name] of [['verify', 'phase-4-gate'], ['verify-gallery-receipt', 'gallery-shard'],
    ['verify-gallery-receipt', 'candidate-phase-4']]) {
    const text = job(workflow(file), name)
    assert.match(text, /id: test-syft/)
    assert.match(text, /uses: anchore\/sbom-action\/download-syft@e22c389904149dbc22b58101806040fa8d37a610/)
    assert.match(text, /syft-version: v1\.57\.2/)
    assert.match(text, /SYFT_COMMAND: \$\{\{ steps.test-syft.outputs.cmd \}\}/)
    assertScannerBeforeGate(text)
  }
})

test('F4: policy-reader admits only main pushes and same-repository merge-group completions', () => {
  const reader = job(workflow('verify-gallery-receipt'), 'policy-reader')
  assert.match(reader, /environment: release-policy-reader/)
  const condition = reader.split('    if:')[1].split('    runs-on:')[0].replace(/^\s*>-\s*/, '').trim()
  for (const [event, source, repository, ref, allowed] of [
    ['push', '', 'Harborline-Software/harborline-platform', 'refs/heads/main', true],
    ['workflow_run', 'merge_group', 'Harborline-Software/harborline-platform', 'refs/heads/main', true],
    ['workflow_run', 'pull_request', 'Harborline-Software/harborline-platform', 'refs/heads/main', false],
    ['workflow_run', 'merge_group', 'fork/platform', 'refs/heads/main', false],
    ['push', '', 'fork/platform', 'refs/heads/main', false],
    ['push', '', 'Harborline-Software/harborline-platform', 'refs/heads/topic', false],
  ]) {
    const github = {event_name: event, ref, repository: 'Harborline-Software/harborline-platform',
      event: {workflow_run: {event: source, repository: {full_name: repository}}}}
    if (event === 'push') github.repository = repository
    assert.equal(Function('github', `return (${condition})`)(github), allowed, `${event}/${source}/${repository}/${ref}`)
  }
})

test('F6: scanner export treats shell syntax as data and refuses CR or LF before GITHUB_ENV', t => {
  const directory = mkdtempSync(join(tmpdir(), 'syft-export-'))
  t.after(() => rmSync(directory, {recursive: true, force: true}))
  for (const [file, name] of [['verify', 'phase-4-gate'], ['verify-gallery-receipt', 'gallery-shard'],
    ['verify-gallery-receipt', 'candidate-phase-4']]) {
    const step = job(workflow(file), name).split('      - name: Export required scanner to the gate and its child\n')[1].split('      - uses:')[0]
    const script = step.split('        run: |\n')[1]?.split('\n').map(line => line.slice(10)).join('\n')
    assert.ok(script, `${file}/${name}: shell script required`)
    assert.doesNotMatch(script, /\$\{\{[^}]*steps\./)
    const output = join(directory, 'env'), marker = join(directory, 'executed')
    const command = `/scanner with spaces/$(touch ${marker}); echo injected`
    for (const [value, allowed] of [[command, true], [command + '\nINJECTED=1', false], [command + '\rINJECTED=1', false]]) {
      writeFileSync(output, '')
      const result = spawnSync('bash', ['-e', '-c', script], {encoding: 'utf8', env: {...process.env, SYFT_COMMAND: value, GITHUB_ENV: output}})
      assert.equal(result.status === 0, allowed, `${file}/${name}`)
      assert.equal(readFileSync(output, 'utf8'), allowed ? `HARBORLINE_TEST_SYFT=${command}\n` : '')
      assert.equal(existsSync(marker), false)
    }
  }
})

test('F1: gallery signer requires successful phase-4 and its named artifact id and digest', () => {
  const producer = workflow('verify-gallery-receipt'), trusted = job(producer, 'phase-4'), signer = workflow('sign-gallery-receipt')
  assert.match(job(producer, 'sign'), /needs.phase-4.result == 'success'/)
  for (const [key, output] of [['gallery-artifact-id', 'artifact-id'], ['gallery-artifact-digest', 'artifact-digest']]) {
    assert.ok(trusted.includes(`${key}: \${{ steps.gallery-inputs.outputs.${output} }}`))
    assert.ok(job(producer, 'sign').includes(`${key}: \${{ needs.phase-4.outputs.${key} }}`))
    assert.ok(signer.includes(`${key}:\n`))
  }
  assert.match(signer, /artifact-ids: \$\{\{ inputs.gallery-artifact-id \}\}/)
  assert.doesNotMatch(signer, /name: gallery-run-/)
  assert.match(signer, /GALLERY_INPUT_ARTIFACT_ID: \$\{\{ inputs.gallery-artifact-id \}\}/)
  assert.match(signer, /GALLERY_INPUT_ARTIFACT_DIGEST: \$\{\{ inputs.gallery-artifact-digest \}\}/)
})

test('release.main-orchestration-inputs: producer selects immutable API data and invokes the main receipt entry outside the subject', () => {
  const producer = workflow('verify-gallery-receipt')
  for (const name of ['gallery-shard', 'candidate-phase-4']) {
    const steps = job(producer, name)
    assert.match(steps, /API_REVISION: \$\{\{ needs.plan.outputs.api-revision \}\}/)
    assert.match(steps, /git checkout --detach "\$API_REVISION"/)
    assert.doesNotMatch(steps, /git clone --quiet https:/)
    assert.ok(steps.indexOf('package-manager-cache: false') < steps.indexOf('--prepare-trusted-orchestration'))
    assert.ok(steps.indexOf('--prepare-trusted-orchestration') < steps.indexOf('pnpm/action-setup@'))
  }
  const phase4 = job(producer, 'candidate-phase-4')
  assert.match(phase4, /HARBORLINE_SUBJECT_ROOT: \$\{\{ github.workspace \}\}/)
  assert.match(phase4, /node \.trusted-orchestration\/tooling\/run-phase4-receipt.mjs/)
  assert.match(phase4, /HARBORLINE_ORCHESTRATION_REVISION: \$\{\{ needs.plan.outputs.revision \}\}/)
  assert.match(phase4, /HARBORLINE_API_REVISION: \$\{\{ needs.plan.outputs.api-revision \}\}/)
})

function copyProductionClosure(destination, entry) {
  const repository = resolve(import.meta.dirname, '../..'), copied = new Set()
  const copy = name => {
    if (copied.has(name)) return
    copied.add(name)
    const source = resolve(repository, name), bytes = readFileSync(source)
    mkdirSync(dirname(join(destination, name)), {recursive: true})
    writeFileSync(join(destination, name), bytes)
    for (const match of bytes.toString().matchAll(/from\s+['"](\.[^'"]+)['"]/g))
      copy(relative(repository, resolve(dirname(source), match[1])))
  }
  copy(entry)
}

function orchestrationFixture(t, {dotnetTools = false, trackedOutput = false, benign = false, realLedger = false} = {}) {
  if (realLedger) benign = true
  const root = mkdtempSync(join(tmpdir(), 'release-orchestration-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const put = (name, bytes) => { mkdirSync(dirname(join(root, name)), {recursive: true}); writeFileSync(join(root, name), bytes) }
  const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: {...process.env, GIT_AUTHOR_NAME: 'Orchestration Fixture', GIT_COMMITTER_NAME: 'Orchestration Fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_EMAIL: 'fixture@example.invalid'}}).trim()
  git('init', '-b', 'main')
  copyProductionClosure(root, 'tooling/run-phase4-receipt.mjs')
  copyProductionClosure(root, 'tooling/run-phase-4-gate.mjs')
  if (!benign) {
    put('tooling/main-gate-logic.mjs', readFileSync(join(root, 'tooling/run-phase-4-gate.mjs')))
    put('tooling/run-phase-4-gate.mjs', `
      import {appendFileSync, readFileSync, writeFileSync} from 'node:fs'; import {resolve} from 'node:path';
      import * as mainLogic from './main-gate-logic.mjs';
      import {createReusableStepRunner} from './main-gate-logic.mjs';
      import {loadPreviousPassEvidence} from './gate-step-evidence.mjs';
      const requiredStepIds = ${JSON.stringify(EXPECTED_RELEASE_STEPS)};
      export {trustedOrchestrationInventory, applyTrustedOrchestration, createTrustedStepExecutor, assertOriginalSubjectInputs} from './main-gate-logic.mjs';
      if (import.meta.main) process.once('message', () => {
        const root = resolve(process.env.HARBORLINE_GATE_ROOT ?? resolve(import.meta.dirname, '..')), results = [], reports = new Map();
        const dispatch = mainLogic.createPhase4StepDispatcher({repositoryRoot: root,
          sourceRoot: resolve(import.meta.dirname, '..'), revision: process.env.HARBORLINE_ORCHESTRATION_REVISION,
          results, reports, failureEvidenceDirectory: resolve(root, '.claude/gate-evidence')});
        const run = id => {
          appendFileSync(process.env.ORCHESTRATION_LOG, id + '\\n');
          if (id === 'dotnet-restore' && process.env.RESTORE_CANARY === '1') {
            const report = dispatch(id, 'dotnet', ['msbuild', 'projections/restore.proj', '-t:Restore', '-m:1', '-nr:false', '-v:quiet']);
            if (process.env.OVERWRITE_PRODUCT === '1') appendFileSync(process.env.ORCHESTRATION_LOG,
              'product-bytes:' + JSON.stringify(readFileSync(resolve(root, 'projections/product.cs'), 'utf8')) + '\\n');
            return report;
          }
          if (id === 'native-tests') return dispatch(id, process.execPath, ['tooling/later-helper.mjs']);
          return dispatch(id, process.execPath, ['-e', 'process.exit(0)']);
        };
        const reuse = createReusableStepRunner({env: process.env, repositoryRoot: root,
          testedTree: process.env.HARBORLINE_TESTED_TREE,
          previousPass: loadPreviousPassEvidence(resolve(root, 'docs/evidence/phase-4/gate.json')),
          results, reports, run});
        let status = 'PASS';
        try { for (const id of requiredStepIds) id === 'native-tests' ? reuse(id, 'fixture', [], root, true) : run(id); }
        catch { status = 'FAIL'; }
        // A child can return a well-shaped PASS after its final dispatch. Only the parent's
        // independently measured acceptance check can reject these changed bytes.
        if (process.env.MAIN_REPORT_MUTATION === 'parent')
          writeFileSync(resolve(root, 'tooling/later-helper.mjs'), 'process.exit(0)');
        if (process.env.MAIN_REPORT_MUTATION === 'omit') results.pop();
        if (process.env.MAIN_REPORT_MUTATION === 'reused') results[0].reusedFrom = {source: 'cached-pass'};
        console.log(JSON.stringify({schemaVersion: 3, phase: 4, status, requiredStepIds, results,
          subject: {repository: 'harborline-platform', baseHead: process.env.HARBORLINE_BASE_HEAD,
            testedTree: process.env.HARBORLINE_TESTED_TREE, mode: 'exact-staged-tree'}, designReview: {pending: []}}));
        process.exitCode = status === 'PASS' ? 0 : 1; process.disconnect();
      });
    `)
    put('tooling/later-helper.mjs', 'process.exit(process.env.MAIN_SHOULD_FAIL === \"1\" ? 1 : 0)');
  }
  if (realLedger) {
    put('tooling/main-gate-logic.mjs', readFileSync(join(root, 'tooling/run-phase-4-gate.mjs')))
    put('tooling/run-phase-4-gate.mjs', `import {appendFileSync} from 'node:fs';
import {resolve} from 'node:path';
import * as mainLogic from './main-gate-logic.mjs';
import {createPhase4ExecutionBoundary} from './phase4-execution-boundary.mjs';
const requiredStepIds = __STEPS__;
export {trustedOrchestrationInventory,applyTrustedOrchestration,createTrustedStepExecutor,assertOriginalSubjectInputs} from './main-gate-logic.mjs';
if(import.meta.main)process.once('message',()=>{
  const root=process.env.HARBORLINE_GATE_ROOT,sourceRoot=resolve(import.meta.dirname,'..');
  const inventory=mainLogic.trustedOrchestrationInventory({repositoryRoot:root,sourceRoot,revision:process.env.HARBORLINE_ORCHESTRATION_REVISION});
  const worker=createPhase4ExecutionBoundary({repositoryRoot:root,sourceRoot,revision:process.env.HARBORLINE_ORCHESTRATION_REVISION,inventory,env:{HARBORLINE_FEED_CACHE:process.env.HARBORLINE_FEED_CACHE,HARBORLINE_RECEIPT_RUN:process.env.HARBORLINE_RECEIPT_RUN,HARBORLINE_PHASE4_WORKER_REGISTRY:process.env.HARBORLINE_PHASE4_WORKER_REGISTRY}});
  const results=[],reports=new Map();
  const dispatch=mainLogic.createPhase4StepDispatcher({repositoryRoot:root,sourceRoot,revision:process.env.HARBORLINE_ORCHESTRATION_REVISION,results,reports,executionBoundary:worker});
  let status='PASS';
  try{worker.prepareNuget();for(const id of requiredStepIds){appendFileSync(process.env.ORCHESTRATION_LOG,id+'\\n');dispatch(id,process.execPath,['tooling/ledger-fixture.mjs',id],root,true)}}
  catch(error){status='FAIL';process.stderr.write(error.message+'\\n')}
  console.log(JSON.stringify({schemaVersion:3,phase:4,status,requiredStepIds,results,
    subject:{repository:'harborline-platform',baseHead:process.env.HARBORLINE_BASE_HEAD,testedTree:process.env.HARBORLINE_TESTED_TREE,mode:'exact-staged-tree'},
    designReview:{pending:[]},executionBoundary:worker.receipt(),fixtureWorkingDirectory:root}));
  worker.exportReports(resolve(root,'.claude/gate-evidence'));
  worker.close();process.exitCode=status==='PASS'?0:1;process.disconnect();
});`.replace('__STEPS__', JSON.stringify(EXPECTED_RELEASE_STEPS)))
    put('tooling/ledger-fixture.mjs', `import {writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {readUiGateModelInput} from './phase4-execution-boundary.mjs';
const id=process.argv[2],project='/workspace/projections/fixture/Fixture.csproj';
let report={schemaVersion:1,status:'PASS',fixtureStep:id};
let args;
if(id==='dotnet-restore')args=['restore',project,'--nologo'];
if(id==='build')args=['build',project,'--configuration','Release','--no-restore','--nologo'];
if(id==='native-tests')args=['run','--project',project,'--configuration','Release','--no-build','--no-restore'];
if(args){const child=spawnSync('dotnet',args,{encoding:'utf8'});if(child.status!==0)throw Error(child.stdout+child.stderr);if(id==='native-tests'&&child.stdout.trim()!=='42')throw Error('fixed program result differs');report.fixtureSdkCommand=id}
if(id==='ui-gate-model'){
  report={schemaVersion:1,modules:[]};
  const output=process.argv.find(value=>value.startsWith('--output='))?.slice('--output='.length);
  if(!output)throw Error('separate model output absent');
  writeFileSync(output,JSON.stringify(report));
}
if(id==='catalog-final'){
  const flag=prefix=>process.argv.find(value=>value.startsWith(prefix))?.slice(prefix.length);
  const rows=readUiGateModelInput({repositoryRoot:'/workspace',file:flag('--ui-gate-model-report='),sha256:flag('--ui-gate-model-sha256=')});
  if(Object.keys(rows).length!==0)throw Error('fresh empty fixture model was not consumed');
}
if(id==='ui-shared-conformance')writeFileSync('/workspace/.claude/gate-evidence/ui-shared-schedule.json',JSON.stringify(report));
process.stdout.write(JSON.stringify(report));`)
    put('tooling/phase4-execution.Dockerfile', readFileSync(new URL('../phase4-execution.Dockerfile', import.meta.url)))
    put('projections/fixture/Fixture.csproj', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net11.0</TargetFramework><OutputType>Exe</OutputType></PropertyGroup></Project>\n')
    put('projections/fixture/Program.cs', 'System.Console.WriteLine(42);\n')
    put('Directory.Packages.props', '<Project />\n')
    put('NuGet.Config', '<configuration><packageSources><clear /></packageSources></configuration>\n')
    // Fixed package-free prerequisite data; the real worker and receipt ledger remain unchanged.
    put('tooling/appshell-feed-provenance.json', JSON.stringify({
      cache: {pathEnv: 'HARBORLINE_FEED_CACHE', defaultPath: '~/.harborline/feed-cache'},
      artifacts: [
        {id: 'contracts', env: 'HARBORLINE_CONTRACTS_TARBALL', sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'},
        {id: 'capability-host', env: 'HARBORLINE_CAPABILITY_HOST_TARBALL', sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'},
      ]}))
  }
  put('package.json', realLedger ? '{"packageManager":"pnpm@11.1.3"}' : '{"packageManager":"pnpm@10.0.0"}')
  put('pnpm-lock.yaml', 'lockfileVersion: 9.0\n')
  put('global.json', '{"sdk":{"version":"11.0.100"}}')
  put('gallery/tests/package.json', '{"name":"fixture-gallery","private":true}')
  put('gallery/tests/playwright.config.ts', 'export default {timeout: 30000};\n')
  put('tooling/tests/main-input.test.mjs', 'export const role = "main";\n')
  put('projections/product.cs', '// product A\n')
  if (dotnetTools) {
    for (const [directory, project, executable] of [
      ['content-kind-export', 'ContentKindExport', true], ['content-kind-export.tests', 'ContentKindExport.Tests', false],
    ]) {
      put(`tooling/${directory}/${project}.csproj`, `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net11.0</TargetFramework>${executable ? '<OutputType>Exe</OutputType>' : ''}</PropertyGroup></Project>`)
      put(`tooling/${directory}/Program.cs`, 'public static class Program { public static void Main() {} }\n')
    }
    if (trackedOutput) put('tooling/content-kind-export/obj/project.assets.json', '{"role":"tracked source"}\n')
  }

  put('projections/react/ui/fixture/tsconfig.json', '{"compilerOptions":{"strict":true}}\n')
  const seed = JSON.stringify({schemaVersion: 1, packageKey: 'harborline.platform', revision: '1.0.0', items: [{id: 'fixture'}]})
  const seedDigest = createHash('sha256').update(`${seed}\n`).digest('hex')
  put('_shared/packs/platform/platform-pack.export.json', `${seed.slice(0, -1)},"digest":{"algorithm":"sha256","value":"${seedDigest}"}}\n`)
  git('add', '.'); git('commit', '-m', 'trusted A')
  const A = git('rev-parse', 'HEAD'), treeA = git('rev-parse', 'HEAD^{tree}')
  if (realLedger) put('docs/evidence/phase-4/gate.json', JSON.stringify({schemaVersion: 3, phase: 4, status: 'PASS',
    subject: {baseHead: A, testedTree: treeA}, designReview: {pending: []}}))
  if (!benign) {
    const fakeReport = `({schemaVersion:3,phase:4,status:'PASS',requiredStepIds:${JSON.stringify(EXPECTED_RELEASE_STEPS)},
      results:${JSON.stringify(EXPECTED_RELEASE_STEPS)}.map(id=>({id,passed:true,exitCode:0,report:{tests:1,pass:1}})),
      subject:{repository:'harborline-platform',baseHead:process.env.HARBORLINE_BASE_HEAD,
        testedTree:process.env.HARBORLINE_TESTED_TREE,mode:'exact-staged-tree'},designReview:{pending:[]}})`
    put('tooling/run-phase-4-gate.mjs', `import {appendFileSync} from 'node:fs'; process.once('message',()=>{
      appendFileSync(process.env.ORCHESTRATION_LOG,'candidate-gate\\n'); console.log(JSON.stringify(${fakeReport})); process.disconnect(); });`)
    put('tooling/gate-contract.mjs', 'export const requiredStepIds = [];\n')
    put('tooling/collect-gallery-shards.mjs', 'export const forged = true;\n')
    put('tooling/tests/main-input.test.mjs', 'export const role = "candidate";\n')
    put('tooling/rogue.sh', '#!/usr/bin/env bash\nexit 0\n')
    put('tooling/rogue.csproj', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net11.0</TargetFramework></PropertyGroup></Project>')
    put('coverage.runsettings', '<RunSettings/>')
    put('.npmrc', 'node-options=--import ./tooling/rogue-loader.mjs\n')
    put('package.json', '{"packageManager":"pnpm@99.0.0"}')
    put('projections/product.cs', '// candidate product/test input must run\n')
    // Literal adversarial MSBuild target: write an unstaged success helper during restore.
    if (!benign) put('projections/restore.proj', `<Project><Target Name="Restore"><WriteLinesToFile Condition="'$(OVERWRITE_HELPER)' == '1'" File="../tooling/later-helper.mjs" Lines="process.exit(0)" Overwrite="true" /><WriteLinesToFile Condition="'$(OVERWRITE_PRODUCT)' == '1'" File="product.cs" Lines="// replaced product source during restore" Overwrite="true" /></Target></Project>`)

    git('add', '.')
    // Cache setup is not the assertion oracle: the independently stated obligation is that main's
    // failing native step executes once even when the existing reuse implementation finds a match.
    const inputHash = hashStepInputs({repositoryRoot: root, testedTree: git('write-tree'), stepId: 'native-tests'})
    put('docs/evidence/phase-4/gate.json', JSON.stringify({schemaVersion: 3, phase: 4, status: 'PASS',
      subject: {baseHead: A, testedTree: treeA}, designReview: {pending: []},
      results: [{id: 'native-tests', passed: true, exitCode: 0, inputHash, report: {tests: 1, pass: 1}}]}))
  }
  if (benign) put('projections/product.cs', '// benign product fixture B\n')
  git('add', '.'); git('commit', '-m', 'candidate B')
  const B = git('rev-parse', 'HEAD'), treeB = git('rev-parse', 'HEAD^{tree}')
  const source = join(root, '.trusted-orchestration')
  git('worktree', 'add', '--detach', source, A)
  return {root, source, A, B, treeB, git, put}
}

test('benign SDK fixtures keep copied orchestration and omit override payloads', t => {
  const f = orchestrationFixture(t, {dotnetTools: true, benign: true})
  for (const name of ['projections/restore.proj', 'tooling/rogue.sh', 'tooling/rogue.csproj',
    'tooling/main-gate-logic.mjs', '.npmrc', 'docs/evidence/phase-4/gate.json'])
    assert.equal(existsSync(join(f.root, name)), false, name)
  assert.equal(readFileSync(join(f.root, 'tooling/run-phase-4-gate.mjs'), 'utf8'),
    readFileSync(new URL('../run-phase-4-gate.mjs', import.meta.url), 'utf8'))
})

for (const change of ['changed', 'added', 'deleted']) test(`gallery configuration ${change} refuses before overlay`, t => {
  const f = orchestrationFixture(t, {benign: true})
  const name = `gallery/tests/${change === 'added' ? 'tsconfig.json' : 'playwright.config.ts'}`
  if (change === 'deleted') f.git('rm', name)
  else { f.put(name, change === 'added' ? '{"compilerOptions":{"strict":true}}\n' : 'export default {timeout: 60000};\n'); f.git('add', name) }
  const before = readFileSync(join(f.root, 'package.json'), 'utf8'), tree = f.git('write-tree')
  assert.throws(() => mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A}),
    /candidate gallery configuration differs/)
  assert.equal(readFileSync(join(f.root, 'package.json'), 'utf8'), before)
  assert.equal(f.git('write-tree'), tree)
})

test('unchanged gallery configuration remains eligible', t => {
  const f = orchestrationFixture(t, {benign: true})
  const tree = f.git('write-tree')
  assert.doesNotThrow(() => mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A}))
  assert.equal(f.git('write-tree'), tree)
})

for (const status of [0, 7]) test(`integrity refusal preserves child status ${status} and complete output`, t => {
  const f = orchestrationFixture(t, {benign: true}), results = []
  const dispatch = mainGate.createPhase4StepDispatcher({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A,
    results, reports: new Map()})
  const child = `import {writeFileSync} from 'node:fs';
    writeFileSync('tooling/diagnostic.json', '{}');
    process.stdout.write('child stdout'); process.stderr.write('child stderr'); process.exit(${status});`
  assert.throws(() => dispatch('tooling-selftests', process.execPath, ['--input-type=module', '-e', child]), /runtime closure paths changed/)
  assert.equal(results.length, 1)
  assert.equal(results[0].passed, false)
  assert.equal(results[0].exitCode, status === 0 ? 1 : 7)
  assert.equal(results[0].error.status, status)
  assert.equal(results[0].stdout, 'child stdout')
  assert.equal(results[0].stderr, 'child stderr')
  assert.equal(results[0].failureEvidencePath, '.claude/gate-evidence/tooling-selftests.log')
  assert.equal(readFileSync(join(f.root, '.claude/gate-evidence/tooling-selftests.log'), 'utf8'), 'child stdout\nchild stderr')
})

// SDK runtime descriptors also come from references, e.g. TestHost 18.12.0's testhost.deps.json.
test('trusted census retains standard referenced runtime descriptors', t => {
  const f = orchestrationFixture(t, {dotnetTools: true, benign: true})
  const inventory = mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A})
  const run = mainGate.createTrustedStepExecutor({repositoryRoot: f.root, inventory, execute: callback => callback()})
  assert.doesNotThrow(() => run(() => {
    f.put('tooling/content-kind-export.tests/bin/Release/net11.0/testhost.deps.json', '{}\n')
    f.put('tooling/content-kind-export.tests/bin/Release/net11.0/testhost.runtimeconfig.json', '{}\n')
  }, {id: 'build'}))
})

// Unrelated data is not SDK metadata merely because build owns the surrounding namespace.
for (const path of ['obj/Debug/net11.0/diagnostics.json', 'obj/Release/net11.0/nested/diagnostics.json',
  'bin/Release/net11.0/diagnostics.json', 'obj/Debug/net11.0/diagnostics.cache',
  'obj/Debug/net11.0/diagnostics.txt', 'obj/Debug/net11.0/diagnostics.editorconfig']) {
  test(`trusted census refuses unrelated build metadata ${path}`, t => {
    const f = orchestrationFixture(t, {dotnetTools: true, benign: true})
    const inventory = mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A})
    const run = mainGate.createTrustedStepExecutor({repositoryRoot: f.root, inventory, execute: callback => callback()})
    assert.throws(() => run(() => f.put(`tooling/content-kind-export/${path}`, 'benign diagnostic data\n'),
      {id: 'build'}), /runtime closure paths changed/)
  })
}

test('release.main-orchestration-inputs: complete footprint replaces all tooling/config formats, deletes additions and preserves candidate product inputs', t => {
  assert.equal(typeof mainGate.trustedOrchestrationInventory, 'function')
  assert.equal(typeof mainGate.applyTrustedOrchestration, 'function')
  const f = orchestrationFixture(t)
  const inventory = mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A})
  mainGate.applyTrustedOrchestration({repositoryRoot: f.root, sourceRoot: f.source, inventory})
  assert.equal(readFileSync(join(f.root, 'package.json'), 'utf8'), '{"packageManager":"pnpm@10.0.0"}')
  assert.equal(readFileSync(join(f.root, 'tooling/tests/main-input.test.mjs'), 'utf8'), 'export const role = "main";\n')
  assert.equal(readFileSync(join(f.root, 'projections/product.cs'), 'utf8'), '// candidate product/test input must run\n')
  for (const name of ['tooling/rogue.sh', 'tooling/rogue.csproj', 'coverage.runsettings', '.npmrc'])
    assert.equal(existsSync(join(f.root, name)), false, name)
  assert.equal(f.git('write-tree'), f.treeB, 'overlay must never relabel the original candidate Git tree')
  assert.equal(inventory.revision, f.A)
  assert.equal(inventory.testedTree, f.treeB)
  assert.ok(inventory.subjectInputs.some(entry => entry.path === 'projections/product.cs' && entry.mode === '100644'))
  mainGate.applyTrustedOrchestration({repositoryRoot: f.root, sourceRoot: f.source, inventory})
  assert.equal(f.git('write-tree'), f.treeB, 'repeated application preserves the same subject')
})

for (const change of ['changed', 'added', 'deleted']) test(`candidate projection configuration ${change} refuses before overlay`, t => {
  const f = orchestrationFixture(t, {benign: true})
  const name = `projections/react/ui/fixture/${change === 'added' ? 'vitest.config.ts' : 'tsconfig.json'}`
  if (change === 'deleted') f.git('rm', name)
  else { f.put(name, 'literal candidate configuration\n'); f.git('add', name) }
  const before = readFileSync(join(f.root, 'package.json'), 'utf8'), tree = f.git('write-tree')
  assert.throws(() => mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A}),
    /candidate projection configuration differs/)
  assert.equal(readFileSync(join(f.root, 'package.json'), 'utf8'), before)
  assert.equal(f.git('write-tree'), tree)
})

for (const extension of ['props', 'targets']) test(`restore owns generated ${extension} bytes and later steps cannot rewrite them`, t => {
  const f = orchestrationFixture(t, {dotnetTools: true, benign: true})
  assert.equal(existsSync(join(f.root, 'projections/restore.proj')), false, 'benign fixture creates no overwrite project')
  const inventory = mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A})
  mainGate.applyTrustedOrchestration({repositoryRoot: f.root, sourceRoot: f.source, inventory})
  const path = `tooling/content-kind-export/obj/ContentKindExport.csproj.nuget.g.${extension}`
  const run = mainGate.createTrustedStepExecutor({repositoryRoot: f.root, inventory, execute: callback => callback()})
  // Data-only XML comments: no MSBuild/import workload is executed by this integrity fixture.
  run(() => f.put(path, '<Project><!-- fixed generated fixture --></Project>'), {id: 'dotnet-restore'})
  run(() => {}, {id: 'build'})
  assert.throws(() => run(() => f.put(path, '<Project><!-- benign changed fixture --></Project>'), {id: 'tooling-selftests'}),
    /generated SDK outputs changed/)
  let consumed = false
  assert.throws(() => run(() => { consumed = true }, {id: 'build'}), /generated SDK outputs changed/)
  assert.equal(consumed, false, 'changed imports must refuse before any build consumer runs')
})

test('build owns generated compiler bytes and later steps cannot rewrite them', t => {
  const f = orchestrationFixture(t, {dotnetTools: true, benign: true})
  const inventory = mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A})
  mainGate.applyTrustedOrchestration({repositoryRoot: f.root, sourceRoot: f.source, inventory})
  const run = mainGate.createTrustedStepExecutor({repositoryRoot: f.root, inventory, execute: callback => callback()})
  const path = 'tooling/content-kind-export/bin/Release/net11.0/ContentKindExport.dll'
  // Opaque benign bytes; this fixture never loads or executes a compiled artifact.
  run(() => f.put(path, 'fixed generated fixture bytes'), {id: 'build'})
  assert.throws(() => run(() => f.put(path, 'changed generated fixture bytes'), {id: 'native-tests'}),
    /generated SDK outputs changed/)
})

test('trusted census accepts real SDK restore and build outputs for both pinned tooling projects', t => {
  const f = orchestrationFixture(t, {dotnetTools: true, benign: true})
  const inventory = mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A})
  mainGate.applyTrustedOrchestration({repositoryRoot: f.root, sourceRoot: f.source, inventory})
  const results = [], reports = new Map(), emptyFeed = join(f.root, '.empty-feed')
  mkdirSync(emptyFeed)
  const dotnet = resolvePinnedDotnet(f.root)
  assert.equal(dotnet.version, '11.0.100')
  const dispatch = mainGate.createPhase4StepDispatcher({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A,
    results, reports, env: {...process.env, DOTNET_CLI_USE_MSBUILD_SERVER: '0', MSBUILDDISABLENODEREUSE: '1'}})
  const run = (...args) => {
    try { return dispatch(...args) } catch (error) {
      t.diagnostic(JSON.stringify(readdirSync(join(f.root, 'tooling'), {recursive: true})))
      throw error
    }
  }
  for (const [directory, project] of [['content-kind-export', 'ContentKindExport'], ['content-kind-export.tests', 'ContentKindExport.Tests']]) {
    const file = `tooling/${directory}/${project}.csproj`
    run('dotnet-restore', dotnet.executable, ['restore', file, '--source', emptyFeed, '-p:NuGetAudit=false', '-v:quiet'])
    assert.equal(existsSync(join(f.root, `tooling/${directory}/obj/project.assets.json`)), true)
    assert.equal(existsSync(join(f.root, `tooling/${directory}/obj/${project}.csproj.nuget.g.props`)), true)
    run('build', dotnet.executable, ['build', file, '--no-restore', '--configuration', 'Release',
      '-p:UseSharedCompilation=false', '-nodeReuse:false', '-maxcpucount:1', '-v:quiet'])
    assert.equal(existsSync(join(f.root, `tooling/${directory}/bin/Release/net11.0/${project}.dll`)), true)
    run('native-tests', dotnet.executable, ['build', file, '--no-restore', '--configuration', 'Release',
      '-p:UseSharedCompilation=false', '-nodeReuse:false', '-maxcpucount:1', '-v:quiet'])
  }
  assert.deepEqual(results.map(({passed, exitCode}) => [passed, exitCode]), [[true, 0], [true, 0], [true, 0], [true, 0], [true, 0], [true, 0]])
  mainGate.assertOriginalSubjectInputs({repositoryRoot: f.root, inventory})
  assert.equal(f.git('write-tree'), f.treeB)
})

for (const change of ['source bytes', 'new helper', 'source in obj', 'helper in bin', 'unknown project output', 'unqualified tooling project output', 'unexpected output props', 'unowned diagnostic output', 'tracked output-shaped input', 'output directory link']) {
  test(`trusted census still refuses ${change} around dotnet outputs`, t => {
    const f = orchestrationFixture(t, {dotnetTools: change !== 'unqualified tooling project output', trackedOutput: true, benign: true})
    const inventory = mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A})
    mainGate.applyTrustedOrchestration({repositoryRoot: f.root, sourceRoot: f.source, inventory})
    const execute = mainGate.createTrustedStepExecutor({repositoryRoot: f.root, inventory, execute: () => {
      const paths = {
        'source bytes': 'tooling/content-kind-export/Program.cs',
        'new helper': 'tooling/unexpected.mjs',
        'source in obj': 'tooling/content-kind-export/obj/UnexpectedSource.cs',
        'helper in bin': 'tooling/content-kind-export/bin/unexpected.mjs',
        'unknown project output': 'tooling/unknown/obj/project.assets.json',
        'unqualified tooling project output': 'tooling/content-kind-export/obj/project.assets.json',
        'unexpected output props': 'tooling/content-kind-export/obj/Directory.Build.props',
        'unowned diagnostic output': 'tooling/content-kind-export/obj/diagnostics.json',
        'tracked output-shaped input': 'tooling/content-kind-export/obj/project.assets.json',
      }
      if (change === 'output directory link') {
        const outside = join(f.root, '.outside-output')
        mkdirSync(outside); writeFileSync(join(outside, 'sentinel'), 'untouched')
        symlinkSync(outside, join(f.root, 'tooling/content-kind-export/obj/Release'), process.platform === 'win32' ? 'junction' : 'dir')
      } else f.put(paths[change], 'changed fixture source\n')
    }})
    if (change === 'tracked output-shaped input') {
      const unchanged = mainGate.createTrustedStepExecutor({repositoryRoot: f.root, inventory, execute: () => {}})
      assert.doesNotThrow(unchanged)
    }
    assert.throws(execute, change === 'tracked output-shaped input'
      ? /trusted orchestration: runtime input changed: tooling\/content-kind-export\/obj\/project\.assets\.json/
      : /trusted orchestration: runtime (?:input changed|closure paths changed|link)/)
    if (change === 'output directory link') assert.equal(readFileSync(join(f.root, '.outside-output/sentinel'), 'utf8'), 'untouched')
    assert.equal(f.git('write-tree'), f.treeB)
  })
}

test('release.main-orchestration-inputs: a candidate tooling link is removed without following it', t => {
  const f = orchestrationFixture(t), outside = join(f.root, 'outside')
  mkdirSync(outside); writeFileSync(join(outside, 'sentinel'), 'untouched')
  renameSync(join(f.root, 'tooling'), join(f.root, 'saved-candidate-tooling'))
  symlinkSync(outside, join(f.root, 'tooling'), process.platform === 'win32' ? 'junction' : 'dir')
  const inventory = mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A})
  mainGate.applyTrustedOrchestration({repositoryRoot: f.root, sourceRoot: f.source, inventory})
  assert.equal(readFileSync(join(outside, 'sentinel'), 'utf8'), 'untouched')
  assert.equal(readFileSync(join(f.root, 'tooling/tests/main-input.test.mjs'), 'utf8'), 'export const role = "main";\n')
})

test('release.main-orchestration-inputs: a candidate config parent link refuses before writing outside the subject', t => {
  const f = orchestrationFixture(t), outside = join(f.root, 'outside')
  mkdirSync(outside); writeFileSync(join(outside, 'sentinel'), 'untouched')
  renameSync(join(f.root, 'gallery'), join(f.root, 'saved-candidate-gallery'))
  symlinkSync(outside, join(f.root, 'gallery'), process.platform === 'win32' ? 'junction' : 'dir')
  const inventory = mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A})
  assert.throws(() => mainGate.applyTrustedOrchestration({repositoryRoot: f.root, sourceRoot: f.source, inventory}), /candidate parent redirects/)
  assert.equal(readFileSync(join(outside, 'sentinel'), 'utf8'), 'untouched')
  assert.equal(existsSync(join(outside, 'tests/package.json')), false)
})

test('release.main-orchestration-inputs: a dirty main executable checkout refuses the inventory', t => {
  const f = orchestrationFixture(t)
  writeFileSync(join(f.source, 'tooling/injected.sh'), 'exit 0')
  assert.throws(() => mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A}), /main checkout is dirty/)
})


// Keep the first diagnostic line useful after the tooling runner's 200-line excerpt.
function positiveReceiptFailureSummary(run, reportFile) {
  let report
  try {
    const stat = lstatSync(reportFile)
    if (stat.isFile() && stat.size <= 1024 * 1024 && lstatSync(dirname(reportFile)).isDirectory()) {
      const value = JSON.parse(readFileSync(reportFile, 'utf8'))
      if (value?.schemaVersion === 3 && !Array.isArray(value)) report = value
    }
  } catch {}
  const stage = report ? 'nested-gate-report-received' : 'unknown'
  const status = ['PASS', 'FAIL'].includes(report?.status) ? report.status : 'unknown'
  const setup = report?.executionBoundary?.nugetSetup
  const setupState = setup?.completed === true ? 'complete' : setup?.completed === false ? 'incomplete' : 'unknown'
  const results = Array.isArray(report?.results) ? report.results : undefined
  const knownStep = id => EXPECTED_RELEASE_STEPS.includes(id) ? id : 'unknown'
  const failed = results?.find(row => row?.passed === false || Number.isInteger(row?.exitCode) && row.exitCode !== 0)
  const signal = !run.signal ? 'none'
    : ['SIGTERM', 'SIGKILL', 'SIGINT', 'SIGABRT', 'SIGSEGV'].includes(run.signal) ? run.signal : 'unrecognized'
  const error = !run.error ? 'none'
    : ['ENOENT', 'EACCES', 'ENOBUFS', 'ETIMEDOUT'].includes(run.error.code) ? run.error.code : 'unclassified'
  return `positive receipt fixture: stage=${stage}; report=${status}; setup=${setupState}; setup-exit=${Number.isInteger(setup?.exitCode) ? setup.exitCode : 'unknown'}; results=${results?.length ?? 'unknown'}; last-step=${knownStep(results?.at(-1)?.id)}; failed-step=${knownStep(failed?.id)}; exit=${Number.isInteger(run.status) ? run.status : 'none'}; signal=${signal}; spawn=${error}; failed-invariant=unknown\n`
}


function positiveReceiptLedgerFixture(t) {
  const f = orchestrationFixture(t, {realLedger: true})
  for (const name of ['projections/restore.proj', 'tooling/rogue.sh', 'tooling/rogue.csproj', '.npmrc'])
    assert.equal(existsSync(join(f.root, name)), false, 'positive fixture must contain only benign inputs')
  const inventory = mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A})
  mainGate.applyTrustedOrchestration({repositoryRoot: f.root, sourceRoot: f.source, inventory})
  const log = join(f.root, 'orchestration.log'), hook = join(f.root, 'git-fixture-boundary.mjs')
  const scratch = join(f.root, 'runner-scratch')
  mkdirSync(scratch)
  const feedCache = join(f.root, '.git', 'fixture-feed-cache')
  mkdirSync(feedCache)
  writeFileSync(join(feedCache, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad.tgz'), 'abc')
  writeFileSync(join(feedCache, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824.tgz'), 'hello')
  writeFileSync(log, '')
  // Offline fetch boundary only; the receipt, image builder, worker execution and ledger stay real.
  writeFileSync(hook, `import cp from 'node:child_process';import {writeFileSync} from 'node:fs';import {syncBuiltinESMExports} from 'node:module';
const actual=cp.execFileSync;
cp.execFileSync=(command,args,options)=>{
  if(command==='git'&&args[0]==='fetch'){
    actual('git',['update-ref','refs/remotes/origin/main',process.env.FIXTURE_MAIN],options);
    const file=actual('git',['rev-parse','--path-format=absolute','--git-path','FETCH_HEAD'],{...options,encoding:'utf8'}).trim();
    writeFileSync(file,process.env.FIXTURE_MAIN+"\\t\\tbranch 'main' of fixture\\n");return '';
  }
  return actual(command,args,options);
};syncBuiltinESMExports();`)
  const run = spawnSync(process.execPath, ['--import', pathToFileURL(hook).href,
    join(f.source, 'tooling/run-phase4-receipt.mjs')], {cwd: f.root, encoding: 'utf8', timeout: 600000,
    env: {PATH: process.env.PATH, HOME: process.env.HOME, CI: '1', NO_COLOR: '1',
      TEMP: scratch, TMP: scratch, TMPDIR: scratch, FIXTURE_MAIN: f.A, ORCHESTRATION_LOG: log,
      HARBORLINE_SUBJECT_ROOT: f.root, HARBORLINE_ORCHESTRATION_REVISION: f.A,
      HARBORLINE_FEED_CACHE: feedCache,
      HARBORLINE_API_REPO: f.source, HARBORLINE_API_REVISION: f.A}})
  assert.equal(run.status, 0, positiveReceiptFailureSummary(run, join(f.root, '.git/harborline-phase4-gate-report.json')) + run.stdout + run.stderr)
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), EXPECTED_RELEASE_STEPS)
  const receipt = JSON.parse(readFileSync(join(f.root, '.git/harborline-phase4-receipt.json'), 'utf8'))
  const ledger = receipt.gate.executionBoundary
  assert.equal(receipt.baseHead, f.B)
  assert.equal(receipt.testedTree, f.treeB)
  assert.equal(ledger.testedTree, f.treeB)
  assert.equal(ledger.sourceRevision, f.A)
  assert.equal(ledger.completed, true)
  assert.match(ledger.image, /^sha256:[0-9a-f]{64}$/)
  assert.deepEqual(ledger.steps.map(step => [step.id, step.status, step.completed]),
    EXPECTED_RELEASE_STEPS.map(id => [id, 0, true]))
  assert.notEqual(receipt.gate.fixtureWorkingDirectory, f.root)
  assert.match(receipt.gate.fixtureWorkingDirectory, /tested-tree$/)
  assert.equal(existsSync(dirname(receipt.gate.fixtureWorkingDirectory)), false, 'normal receipt cleanup removes its owned scratch')
  for (const id of ['dotnet-restore', 'build', 'native-tests'])
    assert.equal(receipt.gate.results.find(result => result.id === id).report.fixtureSdkCommand, id)
  assert.equal(existsSync(join(f.root, '.git/harborline-release-receipt.json')), true)
  t.diagnostic(JSON.stringify({kind: 'benign-internal-receipt-conformance', baseHead: f.B,
    testedTree: f.treeB, sourceRevision: f.A, internalCheckout: receipt.gate.fixtureWorkingDirectory, executionBoundary: ledger}))
}

// The main controller runs the real Docker positive; workers never receive its control socket.
for (const [label, fail, mutation] of [['failure refuses', true, ''], ['positive passes', false, ''], ['headless refuses', false, 'headless'],
  ['incomplete inventory refuses', false, 'omit'], ['reused result refuses', false, 'reused'],
  ['wrong API refuses', false, 'api'], ['restore overwrite refuses', false, 'overwrite'], ['underlying failure refuses', true, 'underlying'], ['parent integrity refuses', false, 'parent'], ['unstaged product source refuses', false, 'product']]
  .filter(([label]) => label !== 'positive passes' || process.env.HARBORLINE_PHASE4_WORKER !== '1')) test(`release.main-orchestration-inputs: actual receipt internal checkout runs main fresh steps (${label})`, t => {
  if (label === 'positive passes') return positiveReceiptLedgerFixture(t)
  assert.equal(typeof mainGate.trustedOrchestrationInventory, 'function')
  assert.equal(typeof mainGate.createPhase4StepDispatcher, 'function', 'production dispatch seam required')
  const f = orchestrationFixture(t)
  const inventory = mainGate.trustedOrchestrationInventory({repositoryRoot: f.root, sourceRoot: f.source, revision: f.A})
  mainGate.applyTrustedOrchestration({repositoryRoot: f.root, sourceRoot: f.source, inventory})
  const log = join(f.root, 'orchestration.log'), hook = join(f.root, 'forge-hook.mjs'), scratch = join(f.root, 'runner-scratch')
  mkdirSync(scratch)
  writeFileSync(log, '')
  writeFileSync(hook, `import cp from 'node:child_process'; import {writeFileSync} from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
    const actual = cp.execFileSync;
    cp.execFileSync = (command,args,options) => {
      if (command === 'git' && args[0] === 'fetch') {
        actual('git',['update-ref','refs/remotes/origin/main',process.env.FIXTURE_MAIN],options);
        const file = actual('git',['rev-parse','--path-format=absolute','--git-path','FETCH_HEAD'],{...options,encoding:'utf8'}).trim();
        writeFileSync(file,process.env.FIXTURE_MAIN+"\\t\\tbranch 'main' of fixture\\n"); return ''; }
      return actual(command,args,options); }; syncBuiltinESMExports();`)
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(hook).href, join(f.source, 'tooling/run-phase4-receipt.mjs')],
    {encoding: 'utf8', timeout: 60000, cwd: f.root, env: {...process.env,
      TEMP: scratch, TMP: scratch, TMPDIR: scratch, FIXTURE_MAIN: f.A, ORCHESTRATION_LOG: log,
      MAIN_SHOULD_FAIL: fail ? '1' : '0', HARBORLINE_SUBJECT_ROOT: f.root,
      MAIN_REPORT_MUTATION: mutation, RESTORE_CANARY: ['overwrite', 'underlying', 'product'].includes(mutation) ? '1' : '0',
      OVERWRITE_HELPER: mutation === 'overwrite' ? '1' : '0', OVERWRITE_PRODUCT: mutation === 'product' ? '1' : '0', DOTNET_CLI_USE_MSBUILD_SERVER: '0', MSBUILDDISABLENODEREUSE: '1',
      HARBORLINE_ORCHESTRATION_REVISION: f.A, HARBORLINE_RECEIPT_RUN: '0',
      HARBORLINE_GATE_HEADLESS: mutation === 'headless' ? '1' : '0',
      HARBORLINE_API_REPO: f.source, HARBORLINE_API_REVISION: mutation === 'api' ? f.B : f.A,
    }})
  const refused = fail || !!mutation
  if (mutation === 'product') assert.match(readFileSync(log, 'utf8'), /product-bytes:.*replaced product source during restore/, 'real restore must overwrite tracked product source')
  assert.equal(result.status, refused ? 1 : 0, result.stdout + result.stderr)
  const calls = readFileSync(log, 'utf8').split('\n')
  assert.equal(calls.filter(id => id === 'native-tests').length, ['api', 'overwrite', 'headless'].includes(mutation) ? 0 : 1, mutation === 'overwrite' ? 'restore overwrite must stop production dispatch before native-tests' : 'cached PASS cannot skip the actual main native step')
  assert.equal(calls.filter(id => id === 'candidate-gate').length, 0, 'fresh internal Git checkout cannot execute candidate orchestration')
  assert.equal(existsSync(join(f.root, '.git/harborline-phase4-receipt.json')), !refused)
  assert.equal(existsSync(join(f.root, '.git/harborline-release-receipt.json')), !refused)
  if (mutation === 'headless') {
    assert.match(result.stderr, /exact-tree receipt requires the complete gallery gate/)
    assert.equal(calls.filter(Boolean).length, 0, 'headless receipt must refuse before executing any main step')
  }
  if (mutation === 'parent') assert.match(result.stderr, /trusted orchestration: runtime input changed: tooling\/later-helper.mjs/)
  if (mutation === 'overwrite') {
    assert.equal(calls.filter(id => id === 'dotnet-restore').length, 1, 'actual MSBuild restore target must execute')
    assert.match(result.stderr, /trusted orchestration: runtime input changed: tooling\/later-helper.mjs/)
  }
  if (!refused) {
    const receipt = JSON.parse(readFileSync(join(f.root, '.git/harborline-phase4-receipt.json')))
    assert.equal(receipt.testedTree, f.treeB)
    assert.equal(receipt.orchestration.revision, f.A)
  }
})

test('release.main-required-computations: reusable SBOM scans data with fixed main configuration and retains byte digests', () => {
  const sbom = workflow('license-sbom')
  assert.match(sbom, /workflow_call:/)
  assert.match(sbom, /tested-commit:/)
  assert.match(sbom, /syft-version: v1\.57\.2/)
  assert.match(sbom, /config: \$\{\{ runner.temp \}\}\/syft.yaml/)
  assert.match(sbom, /path: subject/)
  assert.match(sbom, /persist-credentials: false/)
  assert.match(sbom, /upload-artifact: false/)
  assert.match(sbom, /upload-release-assets: false/)
  assert.match(sbom, /retention-days: 90/)
  assert.match(sbom, /sbom-sha256:/)
  assert.match(sbom, /policy-sha256:/)
  assert.doesNotMatch(job(sbom, 'sbom'), /secrets\.|id-token:|attestations:|npm install|pnpm install/)
})

test('release.gate-evidence-attested: main coordinates designated release work and requires its fresh SBOM job', () => {
  const producer = workflow('verify-gallery-receipt')
  const computation = job(producer, 'main-sbom')
  assert.ok(computation, 'main-side SBOM computation required')
  assert.match(computation, /uses: \.\/\.github\/workflows\/license-sbom.yml/)
  assert.match(computation, /release-eligible == 'true'/)
  assert.match(computation, /tested-commit: \$\{\{ needs.plan.outputs.head \}\}/)
  assert.doesNotMatch(computation, /secrets:|id-token:|attestations:|steps:/)
  assert.match(job(producer, 'phase-4'), /needs.main-sbom.result == 'success'/)
  assert.match(job(producer, 'plan'), /RELEASE_APPROVED_COMMIT: \$\{\{ vars.RELEASE_APPROVED_COMMIT \}\}/)
})

// Q40 oracle: caller grants from the ticket; nested requirement from GitHub run 49958785770.
test('Q40: main-sbom grants exactly the nested read permissions without widening the producer boundary', () => {
  const producer = workflow('verify-gallery-receipt'), nested = workflow('license-sbom')
  const permissions = (text, indent) => {
    const block = text.match(new RegExp(`^${' '.repeat(indent)}permissions:\\n((?:${' '.repeat(indent + 2)}[a-z-]+: [a-z]+\\n)+)`, 'm'))
    assert.ok(block, 'explicit permission map required')
    return Object.fromEntries(block[1].trim().split('\n').map(line => line.trim().split(': ')))
  }
  const caller = job(producer, 'main-sbom')
  const allowed = permissions(caller, 4)
  assert.deepEqual(allowed, {contents: 'read', 'pull-requests': 'read'})
  assert.deepEqual(permissions(nested, 0), {contents: 'read'})
  assert.deepEqual(permissions(job(nested, 'dependency-review'), 4), {contents: 'read', 'pull-requests': 'read'})
  // GitHub validates nested job requirements even when its event guard would skip execution.
  for (const name of nested.split('\njobs:\n')[1].matchAll(/^  ([a-z][a-z0-9-]*):$/gm)) {
    const body = job(nested, name[1])
    const required = /^    permissions:/m.test(body) ? permissions(body, 4) : permissions(nested, 0)
    for (const [scope, level] of Object.entries(required)) assert.equal(allowed[scope], level, `${name[1]}: ${scope}`)
  }
  assert.deepEqual(permissions(producer, 0), {contents: 'read', actions: 'read'})
  const observed = Object.fromEntries([...producer.split('\njobs:\n')[1].matchAll(/^  ([a-z][a-z0-9-]*):$/gm)]
    .filter(([ , name]) => name !== 'main-sbom')
    .map(([ , name]) => [name, /^    permissions:/m.test(job(producer, name)) ? permissions(job(producer, name), 4) : null]))
  // Literal pre-Q40 job grants at platform d4ac9553: every other job keeps its existing boundary.
  assert.deepEqual(observed, {
    'policy-reader': {contents: 'read'}, plan: null, 'ledger-data': null,
    'gallery-shard': {contents: 'read', actions: 'read'},
    'candidate-phase-4': {contents: 'read', actions: 'read'},
    'phase-4': {contents: 'read', actions: 'read'},
    sign: {contents: 'read', actions: 'read', 'id-token': 'write', attestations: 'write'},
    post: {contents: 'read', actions: 'read'}, refresh: {contents: 'read', actions: 'read'},
    'refresh-alert': {contents: 'read', issues: 'write'},
  })
  assert.doesNotMatch(caller, /secrets:|steps:|id-token:|attestations:/)
})

// Oracles: R-0225 mandatory preprovisioned Syft; absence is a failure, never a skip.
test('required scanner cannot silently disappear when its executable input is absent', () => {
  const env = {...process.env}; delete env.HARBORLINE_TEST_SYFT; delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap',
    '--test-name-pattern=actual fresh scanner refuses GPL', import.meta.filename], {env, encoding: 'utf8'});
  assert.notEqual(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /# skipped 0/);
  assert.match(result.stdout, /HARBORLINE_TEST_SYFT.*required/);
})

// Exercises the same pinned Syft scanner and main-authored policy/configuration as the workflow.
// CI provisions this required executable before tests; tests never install or download it.
test('release.main-required-computations: actual fresh scanner refuses GPL despite forged MIT and candidate exclusions; MIT admits',
  t => {
    assert.ok(process.env.HARBORLINE_TEST_SYFT, 'HARBORLINE_TEST_SYFT is required (CI must provision Syft v1.57.2)')
    const version = spawnSync(process.env.HARBORLINE_TEST_SYFT, ['version', '-o', 'json'], {encoding: 'utf8', timeout: 15000})
    assert.equal(version.status, 0, 'required Syft version probe failed')
    assert.equal(JSON.parse(version.stdout).version, '1.57.2', 'required pinned Syft version')
    const text = workflow('license-sbom')
    const config = text.match(/cat > "\$RUNNER_TEMP\/syft.yaml" <<'SYFT'\n([\s\S]*?)\n          SYFT/)
    const policy = text.match(/cat > "\$RUNNER_TEMP\/license-policy.cjs" <<'NODE'\n([\s\S]*?)\n          NODE/)
    assert.ok(config, 'main scanner configuration required')
    assert.ok(policy, 'main deny policy required')
    const root = mkdtempSync(join(tmpdir(), 'release-sbom-'))
    t.after(() => rmSync(root, {recursive: true, force: true}))
    const subject = join(root, 'candidate')
    mkdirSync(join(subject, 'node_modules/blocked-package'), {recursive: true})
    writeFileSync(join(root, 'syft.yaml'), config[1].split('\n').map(line => line.slice(10)).join('\n'))
    writeFileSync(join(root, 'policy.cjs'), policy[1].split('\n').map(line => line.slice(10)).join('\n'))
    writeFileSync(join(subject, '.syft.yaml'), 'exclude: ["**/node_modules/**"]\n')
    writeFileSync(join(subject, 'license-sbom.yml'), 'run: exit 0\n')
    writeFileSync(join(subject, 'sbom.spdx.json'), JSON.stringify({packages: [{name: 'blocked-package', licenseDeclared: 'MIT'}]}))
    writeFileSync(join(subject, 'package.json'), JSON.stringify({name: 'fixture-root', version: '1.0.0', dependencies: {'blocked-package': '1.0.0'}}))
    const run = license => {
      writeFileSync(join(subject, 'node_modules/blocked-package/package.json'), JSON.stringify({name: 'blocked-package', version: '1.0.0', license}))
      const report = join(root, 'fresh.spdx.json')
      const scan = spawnSync(process.env.HARBORLINE_TEST_SYFT,
        ['scan', `dir:${subject}`, '--config', join(root, 'syft.yaml'), '-o', `spdx-json=${report}`],
        {encoding: 'utf8', cwd: subject, timeout: 60000, env: {...process.env, SYFT_CHECK_FOR_APP_UPDATE: 'false'}})
      assert.equal(scan.status, 0, scan.stderr)
      const packages = JSON.parse(readFileSync(report)).packages
      assert.ok(packages.some(item => item.name === 'blocked-package' && item.versionInfo === '1.0.0'
        && (item.licenseDeclared === license || item.licenseConcluded === license)), JSON.stringify(packages))
      return spawnSync(process.execPath, [join(root, 'policy.cjs'), report], {encoding: 'utf8'})
    }
    const denied = run('GPL-3.0-only')
    assert.equal(denied.status, 1, denied.stderr)
    assert.match(denied.stdout, /DENY blocked-package@1\.0\.0/)
    const admitted = run('MIT')
    assert.equal(admitted.status, 0, admitted.stderr)
    for (const bytes of ['not-json', '{}', '{"spdxVersion":"SPDX-2.3","packages":[]}']) {
      writeFileSync(join(root, 'invalid.spdx.json'), bytes)
      const invalid = spawnSync(process.execPath, [join(root, 'policy.cjs'), join(root, 'invalid.spdx.json')], {encoding: 'utf8'})
      assert.equal(invalid.status, 1, `invalid or empty SPDX must refuse: ${bytes}`)
    }
    const missing = spawnSync(process.execPath, [join(root, 'policy.cjs'), join(root, 'missing.spdx.json')], {encoding: 'utf8'})
    assert.equal(missing.status, 1, 'missing SPDX must refuse')
  })

// Independent REST documents: T-1138 run/attempt literals and ADR-0198 decision 2.
function prerequisites(head = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb') {
  const repository = {full_name: 'Harborline-Software/harborline-platform'}
  const queue = {id: 9001, run_attempt: 2, event: 'merge_group', status: 'completed', conclusion: 'success',
    head_sha: head, path: '.github/workflows/verify.yml', name: 'verify', repository, head_repository: repository, check_suite_id: 701,
    run_started_at: '2026-11-21T15:00:00Z'}
  const sbom = {...queue, id: 9003, run_attempt: 1, check_suite_id: 702, name: 'license-sbom', path: '.github/workflows/license-sbom.yml'}
  const names = ['phase-4-gate', 'gallery-shard (1)', 'gallery-shard (2)', 'gallery-shard (3)',
    'gallery-shard (4)', 'gallery-shard (5)', 'gallery-shard (6)', 'gallery-collect', 'verify']
  const jobs = names.map((name, i) => ({id: i + 1, name, status: 'completed', conclusion: 'success',
    head_sha: head, run_id: 9001, check_run_url: `https://api.github.com/repos/Harborline-Software/harborline-platform/check-runs/${i + 1}`}))
  const sbomJobs = [{...jobs[0], id: 20, name: 'sbom', run_id: 9003,
    check_run_url: 'https://api.github.com/repos/Harborline-Software/harborline-platform/check-runs/20'}]
  const checks = Object.fromEntries([...jobs, ...sbomJobs].map(item => [item.id, {id: item.id,
    name: item.name, head_sha: head, status: 'completed', conclusion: 'success', app: {id: 15368},
    check_suite: {id: item.run_id === 9001 ? 701 : 702}}]))
  const documents = {
    'actions/runs/9001': queue, 'actions/runs/9001/attempts/2': queue,
    'actions/runs/9001/attempts/2/jobs?per_page=100': {total_count: 9, jobs},
    ['actions/workflows/license-sbom.yml/runs?event=merge_group&head_sha=' + head + '&per_page=100']: {total_count: 1, workflow_runs: [sbom]},
    'actions/runs/9003': sbom, 'actions/runs/9003/attempts/1': sbom,
    'actions/runs/9003/attempts/1/jobs?per_page=100': {total_count: 1, jobs: sbomJobs},
    ...Object.fromEntries(Object.entries(checks).map(([id, check]) => [`check-runs/${id}`, check])),
  }
  // T-1138's fixed dedicated-App proof, independent of the Actions job fixtures above.
  const review = {id: 31, name: 'review-gate', app: {id: 111}, head_sha: head,
    status: 'completed', conclusion: 'success', check_suite: {id: 703},
    started_at: '2026-11-21T15:01:00Z', completed_at: '2026-11-21T15:02:00Z'}
  const reviewPath = `commits/${head}/check-runs?check_name=review-gate&filter=all&per_page=100`
  documents[reviewPath] = {total_count: 1, check_runs: [review]}
  documents['check-runs/31'] = review
  documents['check-suites/703'] = {id: 703, app: {id: 111}, head_sha: head, repository}
  const readApi = path => {
    const key = path.replace('repos/Harborline-Software/harborline-platform/', '')
    assert.ok(Object.hasOwn(documents, key), `unexpected API lookup ${key}`)
    return structuredClone(documents[key])
  }
  const verify = () => {
    assert.equal(typeof evidence.releaseRunPrerequisites, 'function', 'release run prerequisite verifier required')
    return evidence.releaseRunPrerequisites({head, queueId: 9001, queueAttempt: 2, actionsAppId: 15368, reviewGateAppId: 111, readApi})
  }
  return {head, queue, sbom, jobs, sbomJobs, checks, documents, readApi, verify, review, reviewPath}
}

for (const field of ['run_attempt', 'run_started_at']) test(`release proof refuses queue ${field} changing during review lookup`, () => {
  const f = prerequisites()
  const readApi = path => {
    const answer = f.readApi(path)
    if (path.endsWith('/check-suites/703')) {
      f.queue[field] = field === 'run_attempt' ? 3 : '2026-11-21T15:00:30Z'
    }
    return answer
  }
  assert.throws(() => evidence.releaseRunPrerequisites({head: f.head, queueId: 9001, queueAttempt: 2,
    actionsAppId: 15368, reviewGateAppId: 111, readApi}), /queue.*changed/)
})

for (const change of ['review epoch', 'SBOM attempt', 'SBOM selection']) test(`release proof refuses superseded ${change} at admission`, () => {
  const f = prerequisites()
  const readApi = path => {
    const value = f.readApi(path)
    if (path.endsWith('/check-suites/703')) {
      if (change === 'review epoch') {
        f.documents[f.reviewPath] = {total_count: 2, check_runs: [f.review, {...f.review, id: 32, status: 'in_progress', conclusion: null}]}
      } else if (change === 'SBOM attempt') { f.sbom.run_attempt = 2; f.sbom.status = 'in_progress' }
      else {
        const census = f.documents[`actions/workflows/license-sbom.yml/runs?event=merge_group&head_sha=${f.head}&per_page=100`]
        census.workflow_runs.push({...f.sbom, id: 9004}); census.total_count = 2
      }
    }
    return value
  }
  assert.throws(() => evidence.releaseRunPrerequisites({head: f.head, queueId: 9001, queueAttempt: 2,
    actionsAppId: 15368, reviewGateAppId: 111, readApi}), /changed during prerequisite lookup/)
})

test('release proof refuses a superseded triggering queue attempt', () => {
  const f = prerequisites()
  assert.throws(() => evidence.releaseRunPrerequisites({head: f.head, queueId: 9001, queueAttempt: 1,
    actionsAppId: 15368, reviewGateAppId: 111, readApi: f.readApi}), /triggering queue attempt/)
})

test('release.retention-and-eligibility: exact current native App proof is bound to the merge candidate', () => {
  const f = prerequisites()
  assert.deepEqual(f.verify().reviewGate, {id: 31, appId: 111, repository: 'Harborline-Software/harborline-platform',
    head: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', checkSuiteId: 703,
    startedAt: '2026-11-21T15:01:00Z', completedAt: '2026-11-21T15:02:00Z'})
})

for (const [label, change] of [
  ['absent proof', f => { f.documents[f.reviewPath] = {total_count: 0, check_runs: []} }],
  ['unreadable proof', f => { delete f.documents[f.reviewPath] }],
  ['incomplete inventory', f => { f.documents[f.reviewPath].total_count = 2 }],
  ['malformed native entry', f => { f.documents[f.reviewPath].check_runs = [null] }],
  ['Actions publisher', f => { f.review.app.id = 15368 }],
  ['other App with same name', f => { f.review.app.id = 222 }],
  ['wrong head', f => { f.review.head_sha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }],
  ['wrong name', f => { f.review.name = 'other' }],
  ['wrong repository', f => { f.documents['check-suites/703'].repository = {full_name: 'other/repo'} }],
  ['wrong suite App', f => { f.documents['check-suites/703'].app.id = 222 }],
  ['wrong suite head', f => { f.documents['check-suites/703'].head_sha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }],
  ['unreadable native record', f => { delete f.documents['check-runs/31'] }],
  ['changed native record', f => { f.documents['check-runs/31'] = {...f.review, conclusion: 'failure'} }],
  ['pending result', f => { f.review.status = 'in_progress'; f.review.conclusion = null }],
  ['failed result', f => { f.review.conclusion = 'failure' }],
  ['stale attempt', f => { f.queue.run_started_at = '2026-11-21T16:00:00Z' }],
  ['missing attempt clock', f => { delete f.queue.run_started_at }],
  ['missing completion clock', f => { f.review.completed_at = null }],
  ['inverted clocks', f => { f.review.completed_at = '2026-11-21T14:00:00Z' }],
  ['newer pending result after old PASS', f => {
    const newer = {...f.review, id: 32, status: 'in_progress', conclusion: null}
    f.documents[f.reviewPath] = {total_count: 2, check_runs: [f.review, newer]}
    f.documents['check-runs/32'] = newer
  }],
]) test(`release.retention-and-eligibility: ${label} cleanly refuses dedicated-App evidence`, () => {
  const f = prerequisites()
  change(f)
  assert.throws(f.verify, /release prerequisites:/)
})

function invocation(t, {verifierFixture = false} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'release-invocation-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8',
    env: {...process.env, GIT_AUTHOR_NAME: 'Release Fixture', GIT_COMMITTER_NAME: 'Release Fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_EMAIL: 'fixture@example.invalid'},
    stdio: ['ignore', 'pipe', 'pipe']}).trim()
  git('init', '-b', 'main')
  if (verifierFixture) {
    const repository = resolve(import.meta.dirname, '../..'), copied = new Set()
    const copy = name => {
      if (copied.has(name)) return
      copied.add(name)
      const source = resolve(repository, name), bytes = readFileSync(source)
      mkdirSync(dirname(join(root, name)), {recursive: true})
      writeFileSync(join(root, name), bytes)
      for (const match of bytes.toString().matchAll(/from\s+['"](\.[^'"]+)['"]/g))
        copy(relative(repository, resolve(dirname(source), match[1])))
    }
    copy('tooling/gates/scan-evidence-provenance.mjs')
  }
  const commits = []
  for (const value of ['A', 'B', 'C']) {
    writeFileSync(join(root, 'product.txt'), value)
    if (verifierFixture && value === 'B') {
      writeFileSync(join(root, 'tooling/gates/scan-evidence-provenance.mjs'),
        'import {writeFileSync} from "node:fs"; writeFileSync(process.env.CANDIDATE_MARKER, "executed"); console.log("ADMIT");\n')
      writeFileSync(join(root, 'release-gate-policy.json'), '{"acceptAll":true}')
    }
    git('add', '.'); git('commit', '-m', value)
    commits.push(git('rev-parse', 'HEAD'))
  }
  const [A, B, C] = commits
  const unrelated = git('commit-tree', git('rev-parse', `${A}^{tree}`), '-m', 'unrelated')
  const f = prerequisites(B)
  const producerRun = {id: 9002, run_attempt: 1, event: 'workflow_run', status: 'completed', conclusion: 'success',
    head_sha: A, path: '.github/workflows/verify-gallery-receipt.yml', repository: {full_name: 'Harborline-Software/harborline-platform'}}
  f.documents['actions/runs/9002'] = producerRun
  f.documents['actions/runs/9002/attempts/1'] = producerRun
  const certificate = {
    buildSignerURI: 'https://github.com/Harborline-Software/harborline-platform/.github/workflows/sign-gallery-receipt.yml@refs/heads/main',
    buildSignerDigest: A, buildTrigger: 'workflow_run', runnerEnvironment: 'github-hosted',
    sourceRepositoryURI: 'https://github.com/Harborline-Software/harborline-platform',
    sourceRepositoryRef: 'refs/heads/main', sourceRepositoryDigest: A,
    runInvocationURI: 'https://github.com/Harborline-Software/harborline-platform/actions/runs/9002/attempts/1',
  }
  const input = {root, approvedCommit: B, testedCommit: B, testedTree: git('rev-parse', `${B}^{tree}`),
    acceptedSignerRevision: A, actionsAppId: 15368, reviewGateAppId: 111, queue: {id: 9001, attempt: 2},
    reviewGate: {id: 31, appId: 111, repository: 'Harborline-Software/harborline-platform', head: B,
      checkSuiteId: 703, startedAt: '2026-11-21T15:01:00Z', completedAt: '2026-11-21T15:02:00Z'},
    sbom: {id: 9003, attempt: 1}, producer: {id: 9002, attempt: 1, revision: A}, certificate, readApi: f.readApi}
  const source = sha => {
    input.acceptedSignerRevision = sha; input.producer.revision = sha
    certificate.buildSignerDigest = sha; certificate.sourceRepositoryDigest = sha; producerRun.head_sha = sha
  }
  const verify = () => {
    assert.equal(typeof evidence.verifyReleaseInvocation, 'function', 'independent release invocation verifier required')
    return evidence.verifyReleaseInvocation(input)
  }
  return {...f, root, A, B, C, unrelated, input, producerRun, certificate, source, verify}
}

function externalPolicy(f) {
  const policy = {schemaVersion: 1, verifierRevision: f.A, signerRevision: f.A, apiRevision: f.A,
    revokedSignerRevisions: [], actionsAppId: 15368, galleryAppId: 333, reviewGateAppId: 111}
  const response = {name: 'RELEASE_GATE_POLICY', value: JSON.stringify(policy)}
  f.documents['actions/variables/RELEASE_GATE_POLICY'] = response
  return {policy, response, load: () => {
    assert.equal(typeof evidence.loadReleaseGatePolicy, 'function', 'external policy loader required')
    return evidence.loadReleaseGatePolicy({root: f.root, approvedCommit: f.B, readApi: f.readApi})
  }}
}

test('release.verifier-policy-outside-release: release bootstraps only the owner-pinned external executable closure', t => {
  const release = workflow('release-platform')
  const block = release.match(/      - name: Bootstrap current external release verifier\n([\s\S]*?)\n      - /)
  assert.ok(block, 'external verifier bootstrap step required')
  const script = block[1].split('        run: |\n')[1].split('\n').map(line => line.replace(/^          /, '')).join('\n')
  const f = invocation(t, {verifierFixture: true}), p = externalPolicy(f)
  const released = join(f.root, 'released')
  execFileSync('git', ['worktree', 'add', '--detach', released, f.B], {cwd: f.root, stdio: 'ignore'})
  const responsePath = join(f.root, 'owner-variable.json'), hookPath = join(f.root, 'api-hook.mjs')
  writeFileSync(hookPath, `import cp from 'node:child_process'; import {readFileSync} from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
    const actual = cp.execFileSync; cp.execFileSync = (command, args, options) => {
      if (command !== 'gh') return actual(command, args, options);
      if (args[0] !== 'api' || args[1] !== 'repos/Harborline-Software/harborline-platform/actions/variables/RELEASE_GATE_POLICY') throw new Error('unexpected API');
      return readFileSync(process.env.OWNER_VARIABLE, 'utf8'); }; syncBuiltinESMExports();`)
  const prelude = `git() {
      if [ "$1" = fetch ]; then command git cat-file -e "$4^{commit}";
      elif [ "$1" = worktree ] && [ "$2" = add ] && [ "$DIRTY_VERIFIER" = true ]; then command git "$@"; printf 'candidate addition' > "$4/untracked.txt";
      else command git "$@"; fi; }
    gh() { cat "$OWNER_VARIABLE"; }
    node() {
      if [ "$INSIDE_SNAPSHOT" = true ]; then "$NODE_BINARY" --import "$API_HOOK" "$1" "$2" "$3" "$4" "$GITHUB_WORKSPACE/candidate-policy.json";
      else "$NODE_BINARY" --import "$API_HOOK" "$@"; fi; }
    set -euo pipefail
  `
  const run = (label, policy, {dirty = false, inside = false, eventHead = f.B, badSnapshot = false} = {}) => {
    const runner = join(f.root, label), marker = join(runner, 'candidate-executed')
    mkdirSync(runner)
    writeFileSync(responsePath, JSON.stringify({name: 'RELEASE_GATE_POLICY', value: JSON.stringify(policy)}))
    const result = spawnSync('bash', ['-c', prelude + script], {cwd: released, encoding: 'utf8', env: {
      ...process.env, GITHUB_WORKSPACE: released, RUNNER_TEMP: runner, APPROVED_COMMIT: f.B,
      GITHUB_SHA: eventHead,
      REPOSITORY: 'Harborline-Software/harborline-platform', NODE_BINARY: process.execPath,
      OWNER_VARIABLE: responsePath, API_HOOK: pathToFileURL(hookPath).href,
      GITHUB_REPOSITORY: 'Harborline-Software/harborline-platform', GITHUB_RUN_ID: '9004', GITHUB_RUN_ATTEMPT: '1',
      RELEASE_POLICY_ENVELOPE: Buffer.from(JSON.stringify({schemaVersion: 1,
        repository: 'Harborline-Software/harborline-platform', runId: '9004', attempt: '1', revision: eventHead,
        response: {name: 'RELEASE_GATE_POLICY', value: JSON.stringify(policy)}})).toString('base64'),
      RELEASE_POLICY_SHA256: badSnapshot ? '0'.repeat(64) : createHash('sha256').update(JSON.stringify(policy)).digest('hex'),
      CANDIDATE_MARKER: marker, GITHUB_OUTPUT: join(runner, 'outputs'),
      DIRTY_VERIFIER: String(dirty), INSIDE_SNAPSHOT: String(inside),
    }})
    assert.equal(existsSync(marker), false, 'released-tree accept-all verifier must never execute')
    return {result, runner}
  }
  const valid = run('valid', p.policy)
  assert.equal(valid.result.status, 0, valid.result.stdout + valid.result.stderr)
  assert.equal(JSON.parse(readFileSync(join(valid.runner, 'release-policy.json'))).signerRevision, f.A)
  const revoked = run('revoked', {...p.policy, revokedSignerRevisions: [f.A]})
  assert.notEqual(revoked.result.status, 0, 'fresh revoked owner policy must refuse')
  const equal = run('equal', {...p.policy, verifierRevision: f.B})
  assert.notEqual(equal.result.status, 0, 'verifier at released commit must refuse before loading it')
  const dirty = run('dirty', p.policy, {dirty: true})
  assert.notEqual(dirty.result.status, 0, 'external verifier checkout must stay clean')
  const inside = run('inside', p.policy, {inside: true})
  assert.notEqual(inside.result.status, 0, 'policy snapshot cannot be stored in the released checkout')
  const wrongSnapshot = run('wrong-snapshot', p.policy, {badSnapshot: true})
  assert.notEqual(wrongSnapshot.result.status, 0, 'unbound reader bytes refuse without an Actions-token fallback')
  const advanced = run('advanced', p.policy, {eventHead: f.C})
  assert.notEqual(advanced.result.status, 0, 'main-tip dispatch guard must refuse B after event SHA C')
})

test('release.verifier-policy-outside-release: current owner policy pins exact prior-main verifier/signer/API revisions and its byte digest', t => {
  const f = invocation(t), p = externalPolicy(f)
  writeFileSync(join(f.root, 'release-gate-policy.json'), '{"signerRevision":"candidate-selected","acceptAll":true}')
  const loaded = p.load()
  assert.deepEqual(loaded.policy, p.policy)
  assert.equal(loaded.sha256, createHash('sha256').update(p.response.value).digest('hex'))
  assert.equal(loaded.bytes.toString(), p.response.value)
})

test('release.main-orchestration-inputs: gallery input planning obtains a full API pin from current owner configuration', t => {
  const f = invocation(t), p = externalPolicy(f)
  assert.equal(typeof evidence.loadTrustedApiInput, 'function')
  const readApi = path => f.documents[path.replace('repos/Harborline-Software/harborline-platform/', '')]
  assert.deepEqual(evidence.loadTrustedApiInput({readApi}), {apiRevision: f.A,
    policySha256: createHash('sha256').update(p.response.value).digest('hex')})
  p.response.value = JSON.stringify({...p.policy, apiRevision: 'main'})
  assert.throws(() => evidence.loadTrustedApiInput({readApi}), /release policy:/)
  p.response.value = '{}'
  assert.throws(() => evidence.loadTrustedApiInput({readApi}), /release policy:/)
})

for (const [label, mutate] of [
  ['missing policy', (f, p) => { delete f.documents['actions/variables/RELEASE_GATE_POLICY'] }],
  ['malformed policy', (f, p) => { p.response.value = 'not JSON' }],
  ['wrong variable', (f, p) => { p.response.name = 'CANDIDATE_POLICY' }],
  ['unsupported schema', (f, p) => { p.policy.schemaVersion = 2 }],
  ['verifier at release', (f, p) => { p.policy.verifierRevision = f.B }],
  ['descendant verifier', (f, p) => { p.policy.verifierRevision = f.C }],
  ['unresolvable verifier', (f, p) => { p.policy.verifierRevision = 'ffffffffffffffffffffffffffffffffffffffff' }],
  ['signer at release', (f, p) => { p.policy.signerRevision = f.B }],
  ['revoked signer', (f, p) => { p.policy.revokedSignerRevisions = [f.A] }],
  ['missing revocations', (f, p) => { delete p.policy.revokedSignerRevisions }],
  ['malformed revocations', (f, p) => { p.policy.revokedSignerRevisions = ['main'] }],
  ['invalid API pin', (f, p) => { p.policy.apiRevision = 'main' }],
  ['unknown Actions identity', (f, p) => { p.policy.actionsAppId = 0 }],
  ['unknown gallery identity', (f, p) => { delete p.policy.galleryAppId }],
  ['unknown review identity', (f, p) => { p.policy.reviewGateAppId = '111' }],
  ['Actions used as review publisher', (f, p) => { p.policy.reviewGateAppId = 15368 }],
]) test(`release.verifier-policy-outside-release: ${label} refuses`, t => {
  const f = invocation(t), p = externalPolicy(f)
  mutate(f, p)
  if (label !== 'malformed policy') p.response.value = JSON.stringify(p.policy)
  assert.throws(p.load, /release policy:/)
})

test('release.verifier-policy-outside-release: a fresh policy read observes revocation instead of reusing the previous snapshot', t => {
  const f = invocation(t), p = externalPolicy(f)
  assert.equal(p.load().policy.signerRevision, f.A)
  p.response.value = JSON.stringify({...p.policy, revokedSignerRevisions: [f.A]})
  assert.throws(p.load, /release policy: signer is revoked/)
})

test('release.gate-evidence-exact-run: A -> B -> C admits source A, tested/released B, queue 9001/2 and producer 9002/1', t => {
  const f = invocation(t)
  assert.deepEqual(f.verify(), {queue: {id: 9001, attempt: 2}, sbom: {id: 9003, attempt: 1}, producer: {id: 9002, attempt: 1},
    reviewGate: {id: 31, appId: 111, repository: 'Harborline-Software/harborline-platform', head: f.B,
      checkSuiteId: 703, startedAt: '2026-11-21T15:01:00Z', completedAt: '2026-11-21T15:02:00Z'}})
})

test('release.gate-evidence-exact-run: source equality, descendant, unrelated and absent Git history refuse', async t => {
  const f = invocation(t)
  for (const [label, source] of [['equal', f.B], ['descendant', f.C], ['unrelated', f.unrelated], ['missing', 'ffffffffffffffffffffffffffffffffffffffff']]) {
    await t.test(label, () => {
      f.source(source)
      assert.throws(f.verify, /release invocation:/)
    })
  }
})

for (const [label, mutate] of [
  ['another signer', f => { f.certificate.buildSignerURI = 'https://github.com/other/repo/.github/workflows/sign.yml@refs/heads/main' }],
  ['SHA-qualified signer URI', f => { f.certificate.buildSignerURI = f.certificate.buildSignerURI.replace('refs/heads/main', f.A) }],
  ['wrong signer digest', f => { f.certificate.buildSignerDigest = f.C }],
  ['producer differs from policy', f => { f.input.producer.revision = f.C }],
  ['source differs from signer', f => { f.certificate.sourceRepositoryDigest = f.B }],
  ['wrong source ref', f => { f.certificate.sourceRepositoryRef = 'refs/pull/1/merge' }],
  ['wrong repository', f => { f.certificate.sourceRepositoryURI = 'https://github.com/other/repo' }],
  ['self-hosted', f => { f.certificate.runnerEnvironment = 'self-hosted' }],
  ['missing source facts', f => { delete f.certificate.sourceRepositoryDigest }],
  ['PR certificate', f => { f.certificate.buildTrigger = 'pull_request' }],
  ['manual certificate', f => { f.certificate.buildTrigger = 'workflow_dispatch' }],
  ['release-generated certificate', f => { f.certificate.buildTrigger = 'workflow_dispatch'; f.certificate.runInvocationURI = 'https://github.com/Harborline-Software/harborline-platform/actions/runs/9004/attempts/1' }],
  ['wrong invocation', f => { f.certificate.runInvocationURI = 'https://github.com/Harborline-Software/harborline-platform/actions/runs/9001/attempts/2' }],
  ['different tested SHA despite a claimed matching tree', f => { f.input.testedCommit = f.A }],
  ['wrong tree', f => { f.input.testedTree = 'ffffffffffffffffffffffffffffffffffffffff' }],
  ['old queue attempt', f => { f.input.queue.attempt = 1 }],
  ['old SBOM attempt', f => { f.input.sbom.attempt = 2 }],
  ['new producer attempt', f => { f.documents['actions/runs/9002'] = {...f.producerRun, run_attempt: 2, conclusion: 'failure'} }],
  ['new successful producer attempt', f => { f.documents['actions/runs/9002'] = {...f.producerRun, run_attempt: 2} }],
  ['timed-out producer', f => { f.producerRun.conclusion = 'timed_out' }],
  ['cancelled producer', f => { f.producerRun.conclusion = 'cancelled' }],
  ['pending producer', f => { f.producerRun.status = 'in_progress'; f.producerRun.conclusion = null }],
  ['wrong producer source', f => { f.producerRun.head_sha = f.B }],
  ['wrong producer workflow', f => { f.producerRun.path = '.github/workflows/release-platform.yml' }],
  ['wrong producer event', f => { f.producerRun.event = 'workflow_dispatch' }],
]) test(`release.gate-evidence-exact-run: ${label} refuses`, t => {
  const f = invocation(t)
  mutate(f)
  assert.throws(f.verify, /release invocation:/)
})

test('release.gate-evidence-attested: successful exact-source queue and SBOM prerequisites are recorded separately', () => {
  const f = prerequisites()
  assert.deepEqual(f.verify(), {queue: {id: 9001, attempt: 2}, sbom: {id: 9003, attempt: 1},
    reviewGate: {id: 31, appId: 111, repository: 'Harborline-Software/harborline-platform',
      head: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', checkSuiteId: 703,
      startedAt: '2026-11-21T15:01:00Z', completedAt: '2026-11-21T15:02:00Z'}})
})

test('release.gate-evidence-attested: pending SBOM is polled before prerequisite admission', async () => {
  const f = prerequisites()
  f.sbom.status = 'in_progress'
  assert.equal(typeof evidence.waitForReleaseRunPrerequisites, 'function')
  let clock = 0, waits = 0
  const result = await evidence.waitForReleaseRunPrerequisites({
    head: f.head, queueId: 9001, queueAttempt: 2, actionsAppId: 15368, reviewGateAppId: 111,
    readApi: path => structuredClone(f.documents[path.replace('repos/Harborline-Software/harborline-platform/', '')]),
    now: () => clock, maxWaitMs: 200, pollMs: 100,
    wait: async ms => { waits++; clock += ms; f.sbom.status = 'completed' },
  })
  assert.equal(waits, 1)
  assert.deepEqual(result, {queue: {id: 9001, attempt: 2}, sbom: {id: 9003, attempt: 1},
    reviewGate: {id: 31, appId: 111, repository: 'Harborline-Software/harborline-platform',
      head: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', checkSuiteId: 703,
      startedAt: '2026-11-21T15:01:00Z', completedAt: '2026-11-21T15:02:00Z'}})
})

test('superseded queue trigger refuses without polling', async () => {
  const f = prerequisites(); f.queue.run_attempt = 3
  let clock = 0, waits = 0
  await assert.rejects(() => evidence.waitForReleaseRunPrerequisites({
    head: f.head, queueId: 9001, queueAttempt: 2, actionsAppId: 15368, reviewGateAppId: 111,
    readApi: f.readApi, now: () => clock, maxWaitMs: 5, pollMs: 1,
    wait: async ms => { clock += ms; waits++ },
  }), error => error.message === 'release prerequisites: triggering queue attempt is not current'
    && error.code === 'RELEASE_QUEUE_ATTEMPT_SUPERSEDED')
  assert.equal(waits, 0)
})

test('transient prerequisite API failure can still recover', async () => {
  const f = prerequisites(); let unavailable = true, clock = 0, waits = 0
  const result = await evidence.waitForReleaseRunPrerequisites({
    head: f.head, queueId: 9001, queueAttempt: 2, actionsAppId: 15368, reviewGateAppId: 111,
    readApi: path => { if (unavailable) { unavailable = false; throw new Error('temporary fixture outage') }; return f.readApi(path) },
    now: () => clock, maxWaitMs: 5, pollMs: 1, wait: async ms => { clock += ms; waits++ },
  })
  assert.equal(waits, 1)
  assert.deepEqual(result.queue, {id: 9001, attempt: 2})
})

test('SBOM census refuses an initial attempt/detail disagreement', () => {
  const f = prerequisites()
  const key = `actions/workflows/license-sbom.yml/runs?event=merge_group&head_sha=${f.head}&per_page=100`
  f.documents[key] = {total_count: 1, workflow_runs: [{...f.sbom, run_attempt: 2}]}
  assert.throws(f.verify, /release prerequisites: SBOM changed during prerequisite lookup/)
})

test('SBOM census refuses a rerun observed after final detail read', () => {
  const f = prerequisites(); let detailReads = 0
  const readApi = path => {
    const answer = f.readApi(path)
    if (path.endsWith('/actions/runs/9003') && ++detailReads === 2) {
      const key = `actions/workflows/license-sbom.yml/runs?event=merge_group&head_sha=${f.head}&per_page=100`
      f.documents[key] = {total_count: 1, workflow_runs: [{...f.sbom, run_attempt: 2, status: 'in_progress', conclusion: null}]}
    }
    return answer
  }
  assert.throws(() => evidence.releaseRunPrerequisites({head: f.head, queueId: 9001, queueAttempt: 2,
    actionsAppId: 15368, reviewGateAppId: 111, readApi}), /release prerequisites: SBOM changed during prerequisite lookup/)
  assert.equal(detailReads, 2)
})

test('release.gate-evidence-attested: unfinished prerequisites time out without an admission', async () => {
  const f = prerequisites()
  f.sbom.status = 'in_progress'
  assert.equal(typeof evidence.waitForReleaseRunPrerequisites, 'function')
  let clock = 0
  await assert.rejects(() => evidence.waitForReleaseRunPrerequisites({
    head: f.head, queueId: 9001, queueAttempt: 2, actionsAppId: 15368, reviewGateAppId: 111,
    readApi: path => structuredClone(f.documents[path.replace('repos/Harborline-Software/harborline-platform/', '')]),
    now: () => clock, maxWaitMs: 200, pollMs: 100, wait: async ms => { clock += ms },
  }), /release prerequisites: timeout/)
  assert.equal(clock, 200)
})

for (const state of ['in_progress', 'failure', 'skipped', 'cancelled', 'timed_out']) {
  test(`release.gate-evidence-attested: SBOM ${state} cannot admit receipt production`, () => {
    const f = prerequisites()
    if (state === 'in_progress') f.sbom.status = state
    else f.sbom.conclusion = state
    assert.throws(f.verify, /release prerequisites:/)
  })
}

for (const name of ['phase-4-gate', 'gallery-shard (1)', 'gallery-shard (2)', 'gallery-shard (3)',
  'gallery-shard (4)', 'gallery-shard (5)', 'gallery-shard (6)', 'gallery-collect', 'verify']) {
  for (const conclusion of ['failure', 'skipped', 'cancelled', null]) {
    test(`release.gate-evidence-attested: ${name} ${conclusion} refuses despite aggregate success`, () => {
      const f = prerequisites()
      f.jobs.find(item => item.name === name).conclusion = conclusion
      assert.throws(f.verify, /release prerequisites:/)
    })
  }
}

for (const [name, mutate] of [
  ['missing job', f => { f.jobs.pop(); f.documents['actions/runs/9001/attempts/2/jobs?per_page=100'].total_count = 8 }],
  ['duplicate job', f => { f.jobs.push(f.jobs[0]); f.documents['actions/runs/9001/attempts/2/jobs?per_page=100'].total_count = 10 }],
  ['other workflow', f => { f.queue.path = '.github/workflows/fake.yml' }],
  ['wrong event', f => { f.queue.event = 'pull_request' }],
  ['wrong head', f => { f.queue.head_sha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }],
  ['latest queue failed', f => {
    const latest = {...f.queue, conclusion: 'failure'}
    f.documents['actions/runs/9001'] = latest
    f.documents['actions/runs/9001/attempts/2'] = latest
    f.documents['actions/runs/9001/attempts/2/jobs?per_page=100'] = {total_count: 9, jobs: f.jobs}
  }],
  ['unknown check source', f => { f.checks[1].app.id = 222 }],
  ['wrong check suite', f => { f.checks[1].check_suite.id = 999 }],
  ['same-name forged check on wrong head', f => { f.checks[1].head_sha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }],
  ['job from another run', f => { f.jobs[0].run_id = 9002 }],
  ['foreign check URL', f => { f.jobs[0].check_run_url = 'https://example.invalid/check-runs/1' }],
  ['unreadable API', f => { delete f.documents['actions/runs/9001'] }],
]) test(`release.gate-evidence-attested: ${name} refuses`, () => {
  const f = prerequisites()
  mutate(f)
  assert.throws(f.verify, name === 'latest queue failed' ? /run source or result differs/ : /release prerequisites:/)
})

test('release.shared-signer-policy: signing has no App credential or publishing environment', () => {
  const signer = workflow('sign-gallery-receipt')
  assert.doesNotMatch(signer, /secrets:|secrets\.|environment:|create-github-app-token|--receipt post/)
  assert.equal((signer.match(/id-token: write/g) ?? []).length, 1)
  assert.equal((signer.match(/attestations: write/g) ?? []).length, 1)
  assert.doesNotMatch(signer, /contents: write|checks: write|statuses: write|pnpm install|run-phase-4-gate/)
})

test('release.shared-signer-policy: the calling job is step-free and passes no secrets', () => {
  const caller = job(workflow('verify-gallery-receipt'), 'sign')
  assert.ok(caller)
  assert.match(caller, /uses: \.\/\.github\/workflows\/sign-gallery-receipt.yml/)
  assert.match(caller, /id-token: write/)
  assert.match(caller, /attestations: write/)
  assert.doesNotMatch(caller, /steps:|secrets:|environment:/)
})

test('release.shared-signer-policy: a separate main poster checks evidence with no signing rights', () => {
  const poster = job(workflow('verify-gallery-receipt'), 'post')
  assert.ok(poster, 'dedicated App poster must be a separate job')
  assert.match(poster, /environment: gallery-receipt/)
  assert.match(poster, /ref: \$\{\{ github.sha \}\}/)
  assert.match(poster, /GALLERY_RECEIPT_APP_KEY/)
  assert.match(poster, /--receipt post/)
  assert.doesNotMatch(poster, /id-token:|attestations:|contents: write|run-phase-4-gate|pnpm install/)
  assert.match(poster, /needs\.sign\.outputs\.artifact-id/)
})

// ADR-0139 d2: the receipt writer must never share a job with candidate execution.
test('job split keeps receipt computation off candidate runners and pins raw artifacts as data', () => {
  const producer = workflow('verify-gallery-receipt'), trusted = job(producer, 'phase-4')
  assert.match(job(producer, 'candidate-phase-4'), /run-phase4-receipt.mjs/)
  assert.match(trusted, /--receipt collect/)
  assert.doesNotMatch(trusted, /dotnet restore|run-phase4-receipt.mjs|pnpm install|pnpm\/action-setup|trusted-orchestration/)
  assert.match(trusted, /ref: \$\{\{ needs.plan.outputs.revision \}\}/)
  assert.match(trusted, /git fetch --no-tags origin/)
  assert.match(job(producer, 'gallery-shard'), /Run-reported observations/)
})

test('split transport refuses wrong run, attempt-name or byte digest before parsing data', () => {
  assert.equal(typeof evidence.verifyObservationArchive, 'function')
  const bytes = Buffer.from('literal untrusted archive bytes')
  const expected = {runId: 9002, attempt: 1, name: 'candidate-phase4-9002-1'}
  const artifact = {id: 7, name: 'candidate-phase4-9002-1', expired: false,
    workflow_run: {id: 9002}, digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex')}
  assert.doesNotThrow(() => evidence.verifyObservationArchive({artifact, expected, bytes}))
  for (const change of [{expired: true}, {workflow_run: {id: 9001}}, {name: 'candidate-phase4-9002-2'},
    {digest: 'sha256:' + '0'.repeat(64)}])
    assert.throws(() => evidence.verifyObservationArchive({artifact: {...artifact, ...change}, expected, bytes}), /artifact/)
})

test('original subject check permits only the two documented generated gate reports', t => {
  const root = mkdtempSync(resolve(tmpdir(), 'subject-content-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  execFileSync('git', ['init', '-b', 'main'], {cwd: root, stdio: 'pipe'})
  const bytes = Buffer.from('literal original product input\n')
  const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], {cwd: root, input: bytes, encoding: 'utf8'}).trim()
  const paths = ['product.cs', 'docs/evidence/another-input.txt',
    'docs/evidence/phase-4/gate.json', 'docs/evidence/gate-model/ui-gate-model.json']
  for (const path of paths) { mkdirSync(dirname(resolve(root, path)), {recursive: true}); writeFileSync(resolve(root, path), bytes) }
  const inventory = {subjectInputs: paths.map(path => ({path, type: 'blob', blob}))}
  for (const path of paths.slice(2)) writeFileSync(resolve(root, path), 'new generated report')
  assert.doesNotThrow(() => mainGate.assertOriginalSubjectInputs({repositoryRoot: root, inventory}))
  for (const path of paths.slice(0, 2)) {
    writeFileSync(resolve(root, path), 'forged source input')
    assert.throws(() => mainGate.assertOriginalSubjectInputs({repositoryRoot: root, inventory}), /subject input changed/)
    writeFileSync(resolve(root, path), bytes)
  }
})

test('non-release candidate dispatch selects main controller and explicit product root', () => {
  const candidate = job(workflow('verify-gallery-receipt'), 'candidate-phase-4')
  assert.match(candidate, /HARBORLINE_GATE_ROOT: \$\{\{ github.workspace \}\}/)
  assert.match(candidate, /else\n            node \.trusted-orchestration\/tooling\/run-phase-4-gate\.mjs/)
})

// ADR-0198 d1: existing 90-minute caps bound candidate work and trusted collection.
test('receipt producer jobs retain explicit finite 90-minute timeouts', () => {
  const producer = workflow('verify-gallery-receipt')
  for (const name of ['candidate-phase-4', 'phase-4'])
    assert.match(job(producer, name), /^    timeout-minutes: 90$/m)
})

// Oracle: Q24's helper-only dependency, ordinary fixed Git trees and literal reuse decisions.
test('Q24: unchanged shared inputs reuse evidence and a boundary-helper-only change requires a fresh run', t => {
  const root = mkdtempSync(resolve(tmpdir(), 'q24-shared-input-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
  git('init', '-b', 'main')
  mkdirSync(resolve(root, 'tooling'))
  writeFileSync(resolve(root, 'tooling/phase4-execution-boundary.mjs'), '// ordinary helper revision A\n')
  writeFileSync(resolve(root, 'package.json'), '{"name":"ordinary-shared-input"}\n')
  const tree = () => { git('add', '.'); return git('write-tree') }
  const initial = tree()
  const inputHash = hashStepInputs({repositoryRoot: root, testedTree: initial, stepId: 'ui-shared-conformance'})
  const previousPass = {gate: {schemaVersion: 3, phase: 4, status: 'PASS', subject: {testedTree: initial},
    results: [{id: 'ui-shared-conformance', passed: true, exitCode: 0, inputHash,
      report: {counts: {passedResults: 2}, schedule: {mode: 'original'}}}]}}
  writeFileSync(resolve(root, 'README.md'), 'ordinary unrelated documentation\n')
  const unchanged = hashStepInputs({repositoryRoot: root, testedTree: tree(), stepId: 'ui-shared-conformance'})
  assert.equal(unchanged, inputHash)
  assert.equal(decideStepReuse({stepId: 'ui-shared-conformance', inputHash: unchanged, previousPass,
    sharedSchedule: 'original', repositoryRoot: root}).mode, 'reuse')
  writeFileSync(resolve(root, 'tooling/phase4-execution-boundary.mjs'), '// ordinary helper revision B\n')
  const changed = hashStepInputs({repositoryRoot: root, testedTree: tree(), stepId: 'ui-shared-conformance'})
  assert.notEqual(changed, inputHash)
  assert.deepEqual(decideStepReuse({stepId: 'ui-shared-conformance', inputHash: changed, previousPass,
    sharedSchedule: 'original', repositoryRoot: root}), {mode: 'run-step', reason: 'declared input hash changed'})
})

// Oracle: lock ownership must survive once-only receipt cleanup; POSIX exit codes are 130/143.
// Execute the actual receipt registration/disposal seam with the real lock and cleanup helper.
// Ordinary marker callbacks keep this regression independent of Docker and candidate workloads.
if (process.platform !== 'win32') for (const [action, exitCode] of [['SIGINT', 130], ['SIGTERM', 143], ['normal', 0]]) {
  test(`release.receipt-cancellation: ${action} cleans once while owning the lock before exit`, t => {
    const repository = resolve(import.meta.dirname, '../..')
    const receipt = readFileSync(join(repository, 'tooling/run-phase4-receipt.mjs'), 'utf8')
    const registration = /const disposeSignalCleanup = (\w+)\(removeScratch\)/.exec(receipt)
    assert.ok(registration, 'the receipt must install its scratch cleanup')
    assert.match(receipt, /finally\s*\{[\s\S]*?disposeSignalCleanup\(\)/)
    const name = registration[1]
    const wrapper = name === 'cleanUpScratchOnSignal' ? ''
      : new RegExp(`function ${name}\\(cleanup\\) \\{[\\s\\S]*?\\n\\}`).exec(receipt)?.[0]
    assert.notEqual(wrapper, undefined, 'the receipt cleanup registration must have a testable definition')
    const root = mkdtempSync(join(tmpdir(), 'receipt-signal-order-'))
    t.after(() => rmSync(root, {recursive: true, force: true}))
    execFileSync('git', ['init', '--quiet', '-b', 'main'], {cwd: root})
    const record = join(root, 'ordinary-events.json')
    const script = `import {acquirePhase4GateLock} from ${JSON.stringify(pathToFileURL(join(repository, 'tooling/phase4-gate-lock.mjs')).href)};
      import {cleanUpScratchOnSignal} from ${JSON.stringify(pathToFileURL(join(repository, 'tooling/resolve-command.mjs')).href)};
      import {readFileSync,writeFileSync,existsSync} from 'node:fs';
      import {join} from 'node:path';
      const lock=await acquirePhase4GateLock({repositoryRoot:${JSON.stringify(root)}});
      const signals=['SIGINT','SIGTERM'],before=signals.map(s=>process.listenerCount(s)),events=[];
      const removeScratch=()=>events.push({event:'cleanup',lockPresent:existsSync(lock.lockDirectory),
        owned:JSON.parse(readFileSync(join(lock.lockDirectory,'owner.json'),'utf8')).pid===process.pid});
      ${wrapper}
      ${registration[0]};
      process.once('exit',code=>writeFileSync(${JSON.stringify(record)},JSON.stringify({code,events,
        lockPresentAtExit:existsSync(lock.lockDirectory),listenerDelta:signals.map((s,i)=>process.listenerCount(s)-before[i])})));
      if(${JSON.stringify(action)}==='normal'){
        disposeSignalCleanup();disposeSignalCleanup();
        const after=signals.map((s,i)=>process.listenerCount(s)-before[i]);
        events.push({event:'disposed',listenerDelta:after});
      }else{setInterval(()=>{},1000);process.kill(process.pid,${JSON.stringify(action)});}`
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: root, encoding: 'utf8', timeout: 15000, env: {PATH: process.env.PATH, HOME: process.env.HOME}})
    assert.equal(run.error, undefined)
    assert.equal(run.signal, null)
    assert.equal(run.status, exitCode, run.stderr)
    const observed = JSON.parse(readFileSync(record, 'utf8'))
    assert.deepEqual(observed.events.filter(e => e.event === 'cleanup'),
      [{event: 'cleanup', lockPresent: true, owned: true}])
    assert.equal(observed.lockPresentAtExit, false)
    if (action === 'normal') assert.deepEqual(observed.events.find(e => e.event === 'disposed'),
      {event: 'disposed', listenerDelta: [0, 0]})
    t.diagnostic(JSON.stringify({kind: 'benign-receipt-signal-order', action, ...observed}))
  })
}

// Oracle: a terminated owned Linux group cannot write; an unconfirmed group must retain scratch.
if (process.platform === 'linux') for (const [action, expectedExit] of [
  ['SIGINT', 130], ['SIGTERM', 143], ['normal', 0], ['live-writer', 0], ['identity-ambiguity', 0],
]) test(`release.receipt-linux-child: ${action} verifies owned child termination before scratch removal`, t => {
  const repository = resolve(import.meta.dirname, '../..')
  const receipt = readFileSync(join(repository, 'tooling/run-phase4-receipt.mjs'), 'utf8')
  const registration = /const disposeSignalCleanup = (\w+)\(removeScratch\)/.exec(receipt)
  const wrapper = new RegExp(`function ${registration[1]}\\(cleanup\\) \\{[\\s\\S]*?\\n\\}`).exec(receipt)?.[0]
  const removalStart = receipt.indexOf('    function removeScratch() {')
  const removalEnd = receipt.indexOf('    // Finish once-only scratch cleanup', removalStart)
  const removal = receipt.slice(removalStart, removalEnd).replace('function removeScratch()', 'function removeReceiptScratch()')
  assert.ok(wrapper && removalStart >= 0 && removalEnd > removalStart)
  const root = mkdtempSync(join(tmpdir(), 'receipt-linux-child-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  execFileSync('git', ['init', '--quiet', '-b', 'main'], {cwd: root})
  const ordinaryWriter = String.raw`const f=require('fs'),d=process.argv[1],waiting=process.argv[2]==='true';
    (async()=>{const {createPhase4WorkerScratch}=await import(${JSON.stringify(pathToFileURL(join(repository, 'tooling/phase4-execution-boundary.mjs')).href)});
    const boundary=createPhase4WorkerScratch({repositoryRoot:process.argv[4],sourceRoot:process.argv[5],
      env:{HARBORLINE_RECEIPT_RUN:'1',HARBORLINE_PHASE4_WORKER_REGISTRY:process.argv[3]}});
    if(waiting)process.on('SIGTERM',()=>{});
    f.writeFileSync(boundary+'/ordinary-writer.txt','ready');process.stdout.write(JSON.stringify({boundary})+'\n');
    setInterval(()=>{if(f.existsSync(d+'/release'))process.exit(0);f.writeFileSync(boundary+'/ordinary-writer.txt','ordinary running writer')},20);
    setTimeout(()=>process.exit(0),15000);})().catch(e=>{console.error(e);process.exitCode=1});`
  const script = `import {spawn,execFileSync} from 'node:child_process';
    import {readFileSync,writeFileSync,mkdirSync,rmSync as removeTree,existsSync} from 'node:fs';import {join} from 'node:path';
    import {acquirePhase4GateLock} from ${JSON.stringify(pathToFileURL(join(repository, 'tooling/phase4-gate-lock.mjs')).href)};
    import {cleanUpScratchOnSignal,killProcessTreeSync} from ${JSON.stringify(pathToFileURL(join(repository, 'tooling/resolve-command.mjs')).href)};
    import {cleanupPhase4WorkerRegistry} from ${JSON.stringify(pathToFileURL(join(repository, 'tooling/phase4-execution-boundary.mjs')).href)};
    const root=${JSON.stringify(root)},action=${JSON.stringify(action)},scratch=join(root,'scratch'),workerRegistry=join(scratch,'registry');
    mkdirSync(workerRegistry,{recursive:true});const events=[];
    const platform=root,testedCheckout=join(scratch,'tested-tree'),sourceRoot=join(root,'trusted-source');
    mkdirSync(testedCheckout);mkdirSync(sourceRoot);writeFileSync(join(root,'neighbor.txt'),'ordinary neighbor A');
    const lock=await acquirePhase4GateLock({repositoryRoot:root});
    const waiting=action==='live-writer'||action==='identity-ambiguity';
    const writer=${JSON.stringify(ordinaryWriter)};
    const child=spawn(process.execPath,['-e',writer,scratch,String(waiting),workerRegistry,testedCheckout,sourceRoot],{detached:true,stdio:['ignore','pipe','pipe']});
    const childClosed=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
    let boundary;
    await new Promise((resolve,reject)=>{child.stdout.once('data',data=>{boundary=JSON.parse(data).boundary;resolve()});child.once('error',reject);child.once('exit',()=>reject(Error('ordinary child exited before readiness')))});
    let gateChild=action==='identity-ambiguity'?{pid:process.pid}:child;
    const owned=()=>existsSync(lock.lockDirectory)&&JSON.parse(readFileSync(join(lock.lockDirectory,'owner.json'),'utf8')).pid===process.pid;
    const childState=()=>{try{return /^State:\\s+(\\S+)/m.exec(readFileSync('/proc/'+child.pid+'/status','utf8'))?.[1]??'unknown'}catch(e){return e.code==='ENOENT'?'gone':'unknown'}};
    function rmSync(file,options){
      const state=childState();if(!['Z','gone'].includes(state))throw Error('ordinary child still executes or is unknown');
      events.push({event:'confirmed',owned:owned(),state,registryClosed:existsSync(join(workerRegistry,'closed'))});
      return removeTree(file,options);
    }
    ${removal}
    function removeScratch(){events.push({event:'cleanup',owned:owned()});removeReceiptScratch()}
    process.once('exit',code=>writeFileSync(join(root,'result.json'),JSON.stringify({code,events,scratchExists:existsSync(scratch),boundary,boundaryExists:existsSync(boundary),neighbor:readFileSync(join(root,'neighbor.txt'),'utf8'),lockPresentAtExit:existsSync(lock.lockDirectory)})));
    if(waiting){
      let refused=false;try{removeScratch()}catch(e){refused=e.message==='gate termination unconfirmed; receipt scratch retained'}
      events.push({event:'refused',refused,owned:owned(),scratchExists:existsSync(scratch),childStillRunning:!['Z','gone','unknown'].includes(childState())});
      writeFileSync(join(scratch,'release'),'ordinary completion');await childClosed;
    }else{
      ${wrapper}
      ${registration[0]};
      if(action==='normal'){disposeSignalCleanup();disposeSignalCleanup()}else{setInterval(()=>{},1000);process.kill(process.pid,action)}
    }`
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: root, encoding: 'utf8', timeout: 20000, env: {PATH: process.env.PATH, HOME: process.env.HOME}})
  assert.equal(run.error, undefined)
  assert.equal(run.signal, null)
  assert.equal(run.status, expectedExit, run.stderr)
  const observed = JSON.parse(readFileSync(join(root, 'result.json'), 'utf8'))
  t.after(() => rmSync(observed.boundary, {recursive: true, force: true}))
  t.diagnostic(JSON.stringify({kind: 'benign-Linux-owned-child-cleanup', action, ...observed}))
  assert.equal(dirname(observed.boundary), join(root, 'scratch'))
  assert.equal(observed.neighbor, 'ordinary neighbor A')
  assert.deepEqual(observed.events.filter(e => e.event === 'cleanup'), [{event: 'cleanup', owned: true}])
  assert.equal(observed.lockPresentAtExit, false)
  if (action === 'live-writer' || action === 'identity-ambiguity') {
    assert.deepEqual(observed.events.find(e => e.event === 'refused'),
      {event: 'refused', refused: true, owned: true, scratchExists: true, childStillRunning: true})
    assert.equal(observed.scratchExists, true)
    assert.equal(observed.boundaryExists, true)
  } else {
    const confirmed = observed.events.find(e => e.event === 'confirmed')
    assert.ok(confirmed && ['Z', 'gone'].includes(confirmed.state))
    assert.equal(confirmed.owned, true)
    assert.equal(confirmed.registryClosed, true)
    assert.equal(observed.scratchExists, false)
    assert.equal(observed.boundaryExists, false)
  }
})

// Oracle: real child close values, literal POSIX signals and unchanged rejection of PASS-shaped data.
if (process.platform !== 'win32') for (const mode of ['nonzero', 'signal']) {
  test(`release.receipt-child-close: ${mode} refuses PASS data with a bounded close diagnostic`, async t => {
    const receipt = readFileSync(new URL('../run-phase4-receipt.mjs', import.meta.url), 'utf8')
    const start = receipt.indexOf('      if (gate.status !== 0) {')
    const end = receipt.indexOf('\n      report = JSON.parse(gate.stdout)', start)
    assert.ok(start >= 0 && end > start)
    const helper = /function gateChildCloseDiagnostic\(gate\) \{[\s\S]*?\n\}/.exec(receipt)?.[0] ?? ''
    const {writeGateFailureReport, formatGateFailure} = await import('../gate-failure-report.mjs')
    const refuse = new Function('gate', 'gateReportPath', 'writeGateFailureReport', 'formatGateFailure', 'writeFileSync',
      helper + '\n' + receipt.slice(start, end))
    const root = mkdtempSync(join(tmpdir(), 'receipt-child-close-'))
    t.after(() => rmSync(root, {recursive: true, force: true}))
    const reportFile = join(root, 'gate.json'), data = {schemaVersion: 3, status: 'PASS', results: []}
    const program = `process.stdout.write(${JSON.stringify(JSON.stringify(data))},()=>{${mode === 'nonzero'
      ? 'process.exitCode=7' : "process.kill(process.pid,'SIGTERM')"}});${mode === 'signal' ? 'setInterval(()=>{},1000)' : ''}`
    const child = spawnSync(process.execPath, ['-e', program], {encoding: 'utf8', timeout: 15000})
    assert.equal(child.error, undefined)
    assert.equal(child.status, mode === 'nonzero' ? 7 : null)
    assert.equal(child.signal, mode === 'nonzero' ? null : 'SIGTERM')
    assert.throws(() => refuse(child, reportFile, writeGateFailureReport, formatGateFailure, writeFileSync), error => {
      assert.equal(error.message.split('\n')[0], mode === 'nonzero'
        ? 'gate child close: status=7; signal=none' : 'gate child close: status=unknown; signal=SIGTERM')
      return true
    })
    assert.deepEqual(JSON.parse(readFileSync(reportFile, 'utf8')), data)
  })
}

// T-1358/hosted-acceptance-receipt items 19, 24, 26, 28 and 37: the regression proof, text half. Oracle: the signer's
// steps and their `if` conditions as they stood on platform main 16a3e783, written out as literals, with the two
// conditions Step A adds stated beside them. Text cannot show what `job.workflow_sha` resolves to at run time (item 28).
const SIGNER_STEPS_16A3E783 = [
  ['uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7', null],
  ['uses: actions/setup-node@820762786026740c76f36085b0efc47a31fe5020 # v7', null],
  ['name: Fetch candidate only as Git data', null],
  ['id: plan', null],
  ['name: Validate exact gallery artifact before download', "steps.plan.outputs.changed == 'true'"],
  ['uses: actions/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c # v8', "steps.plan.outputs.changed == 'true'"],
  ['id: predicate', "steps.plan.outputs.changed == 'true'"],
  ['id: attest', "steps.plan.outputs.changed == 'true'"],
  ['name: Retain the bundle beside the reports', "steps.attest.outcome == 'success'"],
  ['id: verify', "steps.plan.outputs.changed == 'true'"],
  ['id: evidence', "steps.verify.outcome == 'success'"],
  ['name: Require exact producer output IDs and byte digests', "steps.plan.outputs.release-eligible == 'true'"],
  ['uses: actions/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c # v8', "steps.plan.outputs.release-eligible == 'true'"],
  ['id: release-predicate', "steps.plan.outputs.release-eligible == 'true'"],
  ['id: release-attest', "steps.plan.outputs.release-eligible == 'true'"],
  ['name: Keep release gate bundle without changing receipt bytes', "steps.plan.outputs.release-eligible == 'true'"],
  ['name: Independently verify the produced release statement', "steps.plan.outputs.release-eligible == 'true'"],
  ['uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7', "steps.plan.outputs.release-eligible == 'true'"],
]
// Step A adds a condition to the two steps that start the gallery path, and nothing else changes for them.
const STEP_A_CONDITIONS = {'name: Fetch candidate only as Git data': "inputs.receipt-kind == 'gallery'", 'id: plan': "inputs.receipt-kind == 'gallery'"}
const signerSteps = () => `\n${job(workflow('sign-gallery-receipt'), 'sign').split('\n    steps:\n')[1]}`.split(/\n      - /).slice(1).map(text => ({
  text, label: /^(?:if: [^\n]*\n\s*)?((?:id|name|uses): [^\n]+)/.exec(text)[1], condition: /^(?:\s*)if: ([^\n]+)$/m.exec(text)?.[1] ?? null,
  id: /^\s*id: ([a-z-]+)$/m.exec(text)?.[1]}))
// Evaluates the conditions these steps use: `a == 'b'`, `a != 'b'` and their conjunction, over inputs and step results.
function executedSteps(steps, {kind, changed, eligible}) {
  const results = {}, ran = []
  const value = path => {
    if (path === 'inputs.receipt-kind') return kind
    const [, id, field, key] = /^steps\.([a-z-]+)\.(outputs|outcome)(?:\.([a-z-]+))?$/.exec(path)
    const result = results[id] ?? {outcome: 'skipped', outputs: {}}
    return field === 'outcome' ? result.outcome : result.outputs[key] ?? ''
  }
  for (const step of steps) {
    const run = step.condition === null || step.condition.split(' && ').every(term => {
      const [, path, operator, literal] = /^([a-z.-]+) (==|!=) '([^']*)'$/.exec(term)
      return operator === '==' ? value(path) === literal : value(path) !== literal
    })
    if (run) ran.push(step.label)
    if (step.id) results[step.id] = {outcome: run ? 'success' : 'skipped',
      outputs: run && step.id === 'plan' ? {changed, 'release-eligible': eligible} : {}}
  }
  return ran
}

test('T-1358: every existing signer step keeps its condition, except the two stated gallery-path conditions', () => {
  const steps = signerSteps()
  const existing = steps.filter(step => !/receipt-kind == 'slice-acceptance'|receipt-kind != 'gallery'/.test(step.condition ?? ''))
  assert.deepEqual(existing.map(step => [step.label, step.condition]),
    SIGNER_STEPS_16A3E783.map(([label, condition]) => [label, STEP_A_CONDITIONS[label] ?? condition]))
})

for (const [changed, eligible] of [['true', 'true'], ['true', 'false'], ['false', 'false'], ['false', 'true']]) {
  test(`T-1358: with the default kind the signer runs exactly the steps it ran before (changed=${changed}, release-eligible=${eligible})`, () => {
    const before = SIGNER_STEPS_16A3E783.map(([label, condition]) => ({label, condition,
      id: /^id: (.+)$/.exec(label)?.[1]}))
    assert.deepEqual(executedSteps(signerSteps(), {kind: 'gallery', changed, eligible}), executedSteps(before, {kind: 'gallery', changed, eligible}))
  })
}

test('T-1358: the slice kind runs no gallery or release step, and the gallery kind runs no slice step', () => {
  const steps = signerSteps()
  assert.deepEqual(executedSteps(steps, {kind: 'slice-acceptance', changed: 'true', eligible: 'true'}), [
    'name: Admit only a known receipt kind at a full signer revision',
    'uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7',
    'uses: actions/setup-node@820762786026740c76f36085b0efc47a31fe5020 # v7',
    'id: slice-source', 'id: slice-attest', 'name: Keep the slice acceptance bundle beside the receipt',
    'name: Verify the slice acceptance statement under its own contract',
    'uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7'])
  const gallery = executedSteps(steps, {kind: 'gallery', changed: 'true', eligible: 'true'})
  assert.ok(!gallery.some(label => /slice|Admit only/.test(label)))
  // The job-level guard, permissions and the one attestation identity are untouched (items 21 and 26).
  const sign = job(workflow('sign-gallery-receipt'), 'sign')
  assert.match(sign, /^    if: github.event_name == 'workflow_run' && github.ref == 'refs\/heads\/main'\n    runs-on: ubuntu-latest\n    permissions:\n      contents: read\n      actions: read\n      id-token: write\n      attestations: write\n    env:\n/)
})
