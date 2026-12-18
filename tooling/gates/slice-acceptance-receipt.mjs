#!/usr/bin/env node
// Slice-acceptance receipts (control T-1358/hosted-acceptance-receipt, Step A; ADR-0221 decisions 1 and 2).
//
// One module holds the receipt kind's contract, so the runner that writes a receipt, the signer that attests it and
// a verifier that checks the bundle read the same rules:
//   - the dispatch inputs' form (`candidate`, `slices`): a check of form only, never of what a slice should run;
//   - the receipt shape, and the rule that a receipt can never read as covering a step, test or mutant that did not
//     run or that skipped (the dependency-ledger step always among them);
//   - the signer's re-read of the source run from GitHub's own metadata, before it attests anything;
//   - the predicate, its own type, and the verification contract for a signed bundle.
// The gallery and release kinds are untouched. scan-evidence-provenance.mjs owns them; its verifiers do not accept
// this predicate type and this verifier accepts neither of theirs.
//
// The signer observes the thin caller's blob and the called acceptance-workflow revision, checks that they agree with
// each other and with the run, and records them. It does not compare them with approved values: Control does that,
// against its reviewed policy (owner ruling of 2026-12-18, R-0283 option 1).
//
//   node tooling/gates/slice-acceptance-receipt.mjs observe <directory>   signer: re-read, check, write predicate
//   node tooling/gates/slice-acceptance-receipt.mjs verify <directory>    signer: verify the bundle it produced
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync} from 'node:fs'
import {isDeepStrictEqual} from 'node:util'
import {resolve} from 'node:path'
import {browserStepIds, requiredStepIds} from '../gate-contract.mjs'

export const REPOSITORY = 'Harborline-Software/harborline-platform'
export const PREDICATE_TYPE = 'https://harborline.software/attestations/slice-acceptance/v1'
export const RECEIPT_KIND = 'slice-acceptance'
// The thin caller (Step B, not on main). A constant here, never an input or a payload field: renaming the caller
// means a new signer revision.
export const SOURCE_WORKFLOW = '.github/workflows/slice-acceptance.yml'
export const SOURCE_EVENT = 'workflow_dispatch'
export const SOURCE_REF = 'refs/heads/main'
export const ACCEPTANCE_WORKFLOW = '.github/workflows/slice-acceptance-run.yml'
export const ACCEPTANCE_JOB = 'slice-acceptance'
export const SIGNER_WORKFLOW = '.github/workflows/sign-gallery-receipt.yml'
export const RECEIPT_FILE = 'slice-acceptance-receipt.json'
export const SUBJECT_NAME = 'slice-acceptance-receipt'
export const OIDC_ISSUER = 'https://token.actions.githubusercontent.com'
// The cleared gate launch: exactly these keys (T-594 "Cleared-environment gate evidence" without the Control key).
export const LAUNCH_KEYS = ['DOTNET_ROOT', 'HOME', 'NUGET_PACKAGES', 'PATH', 'TMPDIR']
export const LEDGER_SWITCH = '--without-dependency-ledger'
export const LEDGER_STEP = 'dependency-ledger'
// The gate's steps without the ledger, the same in every mode of this process: headless mode only drops the browser
// steps, so the ordered list holds every other step, and the set adds the browser steps back.
const ORDERED_STEPS = requiredStepIds.filter(id => !browserStepIds.includes(id) && id !== LEDGER_STEP)
const SELECTED_STEPS = new Set([...ORDERED_STEPS, ...browserStepIds])
export const receiptArtifactName = (runId, attempt) => `slice-acceptance-receipt-${runId}-${attempt}`

const OBJECT_ID = /^[0-9a-f]{40}$/
const SHA256 = /^[0-9a-f]{64}$/
const DECIMAL = /^[1-9][0-9]{0,15}$/
const SLICE_ID = /^T-[0-9]{1,5}(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/
const SEGMENT = '[A-Za-z0-9_@][A-Za-z0-9_.@-]*'
const REPO_PATH = `(?:${SEGMENT}/)*${SEGMENT}`
// A .NET test by its fully qualified method name; a Vitest test by its file and its full name, as JUnit records them.
const DOTNET_TEST = /^dotnet:([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*){2,})$/
const VITEST_TEST = new RegExp(`^vitest:(${REPO_PATH}\\.(?:test|spec)\\.(?:[cm]?[jt]sx?))::([\\x20-\\x7e]{1,300})$`)
// A named mutant by file, line and mutator, as the mutation-testing report records it.
const MUTANT = new RegExp(`^(${REPO_PATH}\\.(?:cs|razor|ts|tsx|js|mjs)):([1-9][0-9]{0,5}):([A-Za-z][A-Za-z -]{0,63})$`)
const SLICE_FIELDS = ['base', 'id', 'merge', 'mutants', 'tests']
export const RAN_MUTANT = ['Killed', 'Survived', 'Timeout', 'RuntimeError']

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const refuse = message => { throw new Error(`slice acceptance: ${message}`) }
const need = (condition, message) => { if (!condition) refuse(message) }
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const keysAre = (value, keys) => plain(value) && isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort())

export function parseTestId(value) {
  const dotnet = DOTNET_TEST.exec(value)
  if (dotnet) return {runner: 'dotnet', name: dotnet[1]}
  const vitest = VITEST_TEST.exec(value)
  if (vitest && !vitest[2].includes('::') && vitest[2] === vitest[2].trim()) return {runner: 'vitest', file: vitest[1], name: vitest[2]}
  return undefined
}

export function parseMutantId(value) {
  const match = MUTANT.exec(value)
  if (!match || match[3] !== match[3].trim()) return undefined
  return {file: match[1], line: Number(match[2]), mutator: match[3]}
}

// The two dispatch inputs, checked for form only. The runner has no Control checkout, so it cannot know which tests,
// mutants, merge or base a slice should name; Control compares the recorded values with the slice record. The values
// are recorded whole in the receipt, as SLSA externalParameters (https://slsa.dev/spec/v1.2/build-provenance).
export function parseInputs({candidate, slices}) {
  need(typeof candidate === 'string' && OBJECT_ID.test(candidate), 'candidate must be a full lowercase commit id')
  need(typeof slices === 'string' && slices.length > 0 && slices.length <= 65536, 'slices must be a JSON text of at most 64 KiB')
  let parsed
  try { parsed = JSON.parse(slices) } catch { refuse('slices is not JSON') }
  need(Array.isArray(parsed) && parsed.length >= 1 && parsed.length <= 20, 'slices must list 1 to 20 slices')
  const ids = new Set()
  for (const slice of parsed) {
    need(keysAre(slice, SLICE_FIELDS), `each slice has exactly ${SLICE_FIELDS.join(', ')}`)
    need(typeof slice.id === 'string' && SLICE_ID.test(slice.id) && !ids.has(slice.id), 'slice id malformed or repeated')
    ids.add(slice.id)
    need(typeof slice.merge === 'string' && OBJECT_ID.test(slice.merge), `${slice.id}: merge must be a full commit id`)
    need(typeof slice.base === 'string' && OBJECT_ID.test(slice.base) && slice.base !== slice.merge,
      `${slice.id}: base must be a full commit id other than the merge`)
    need(Array.isArray(slice.tests) && slice.tests.length <= 200 && new Set(slice.tests).size === slice.tests.length
      && slice.tests.every(test => typeof test === 'string' && parseTestId(test)), `${slice.id}: tests malformed`)
    need(Array.isArray(slice.mutants) && slice.mutants.length <= 100 && new Set(slice.mutants).size === slice.mutants.length
      && slice.mutants.every(mutant => typeof mutant === 'string' && parseMutantId(mutant)), `${slice.id}: mutants malformed`)
  }
  return {candidate, slices: parsed}
}

// A test's status follows from its result entries alone: no entry, or a skipped or not-executed entry, is not a
// pass (ADR-0220 decision 3).
export function testStatus(entries) {
  if (!entries.length) return 'not-run'
  if (entries.some(entry => entry.outcome === 'failed')) return 'failed'
  return entries.every(entry => entry.outcome === 'passed') ? 'passed' : 'not-run'
}

const RECEIPT_FIELDS = ['candidate', 'files', 'gate', 'harness', 'inputs', 'kind', 'launch', 'licencePreflight',
  'notCovered', 'repository', 'run', 'schemaVersion', 'slices']
const SCOPES = ['gate-step', 'gate-step-tests', 'test', 'mutant']
const safePath = value => typeof value === 'string' && new RegExp(`^${REPO_PATH}$`).test(value)
  && !value.split('/').some(part => part === '..' || part.startsWith('.'))

// Refuses any receipt that could read as covering what did not run. buildReceipt calls it, and so do the signer and
// the verifier, so no route produces or accepts such a receipt.
export function validateReceipt(receipt) {
  need(keysAre(receipt, RECEIPT_FIELDS), 'receipt fields differ')
  need(receipt.schemaVersion === 1 && receipt.kind === RECEIPT_KIND && receipt.repository === REPOSITORY, 'receipt kind differs')
  const {run, harness, candidate, inputs, launch, gate, licencePreflight} = receipt
  need(keysAre(run, ['actor', 'attempt', 'event', 'id', 'ref', 'sha', 'workflowRef']) && Number.isSafeInteger(run.id) && run.id > 0
    && Number.isSafeInteger(run.attempt) && run.attempt > 0 && run.event === SOURCE_EVENT && run.ref === SOURCE_REF
    && typeof run.actor === 'string' && run.actor.length > 0 && OBJECT_ID.test(run.sha ?? '')
    && run.workflowRef === `${REPOSITORY}/${SOURCE_WORKFLOW}@${SOURCE_REF}`, 'run identity malformed')
  need(keysAre(harness, ['landingCommit', 'repository', 'revision']) && harness.repository === REPOSITORY
    && OBJECT_ID.test(harness.revision ?? '') && OBJECT_ID.test(harness.landingCommit ?? ''), 'harness identity malformed')
  const parsed = parseInputs({candidate: inputs?.candidate, slices: JSON.stringify(inputs?.slices)})
  need(keysAre(inputs, ['candidate', 'slices']) && isDeepStrictEqual(parsed.slices, inputs.slices), 'inputs malformed')
  need(keysAre(candidate, ['commit', 'tree']) && candidate.commit === inputs.candidate && OBJECT_ID.test(candidate.tree ?? ''),
    'candidate identity malformed')
  need(keysAre(launch, ['command', 'environment', 'environmentKeys']) && isDeepStrictEqual(launch.environmentKeys, LAUNCH_KEYS)
    && keysAre(launch.environment, LAUNCH_KEYS) && Array.isArray(launch.command)
    && launch.command[0] === '/usr/bin/env' && launch.command[1] === '-i'
    && isDeepStrictEqual(launch.command.slice(2, 2 + LAUNCH_KEYS.length), LAUNCH_KEYS.map(key => `${key}=${launch.environment[key]}`))
    && !launch.command.slice(2 + LAUNCH_KEYS.length).some(word => /^[A-Za-z_][A-Za-z0-9_]*=/.test(word))
    && launch.command.filter(word => word === LEDGER_SWITCH).length === 1, 'launch environment is not the cleared five-key launch')
  need(keysAre(licencePreflight, ['checked', 'missing']) && Number.isSafeInteger(licencePreflight.checked)
    && Array.isArray(licencePreflight.missing) && licencePreflight.missing.length === 0, 'licence preflight did not pass')
  need(keysAre(gate, ['exitCode', 'report', 'status', 'steps', 'testedTree']) && Number.isInteger(gate.exitCode)
    && ['PASS_WITHOUT_DEPENDENCY_LEDGER', 'FAIL'].includes(gate.status) && gate.testedTree === candidate.tree
    && Array.isArray(gate.steps) && safePath(gate.report) && Array.isArray(receipt.files)
    && receipt.files.some(file => file?.path === gate.report), 'gate result malformed, claims the full gate, or tested another tree')
  need(gate.steps.every(step => keysAre(step, ['id', 'passed']) && typeof step.id === 'string' && typeof step.passed === 'boolean')
    && !gate.steps.some(step => step.id === LEDGER_STEP), 'the receipt cannot record a dependency-ledger result')
  // Named evidence exists: a result file or mutation report a receipt names must be one of its census files.
  const inCensus = path => safePath(path) && Array.isArray(receipt.files) && receipt.files.some(file => file?.path === path)
  const notCovered = receipt.notCovered
  need(Array.isArray(notCovered) && notCovered.every(row => keysAre(row, row.slice === undefined ? ['name', 'reason', 'scope']
    : ['name', 'reason', 'scope', 'slice']) && SCOPES.includes(row.scope) && typeof row.name === 'string'
    && typeof row.reason === 'string' && row.reason.length > 0), 'not-covered list malformed')
  const listed = (scope, name, slice) => notCovered.filter(row => row.scope === scope && row.name === name && row.slice === slice).length === 1
  need(new Set(notCovered.map(row => JSON.stringify([row.scope, row.slice ?? null, row.name]))).size === notCovered.length,
    'not-covered list repeats an entry')
  need(listed('gate-step', LEDGER_STEP), 'the receipt must state that the dependency-ledger step did not run')
  // A pass exits zero, every recorded step passed, and no gate step but the ledger is listed as not covered. Which
  // steps a pass must hold is not checked here: that needs the gate's full step list in every mode.
  if (gate.status === 'PASS_WITHOUT_DEPENDENCY_LEDGER') {
    need(gate.exitCode === 0 && gate.steps.length > 0 && gate.steps.every(step => step.passed),
      'a gate pass needs exit 0 and every recorded step passed')
    need(notCovered.every(row => row.scope !== 'gate-step' || row.name === LEDGER_STEP), 'a gate pass lists a gate step as not covered')
  }
  // Every recorded step is one of the gate's steps, once. A pass holds every one of them, with the steps that are not
  // browser steps in the gate's order. A browser step's position is not checked. A failure accounts for every step:
  // recorded, or listed as not covered.
  const ids = gate.steps.map(step => step.id)
  need(new Set(ids).size === ids.length && ids.every(id => SELECTED_STEPS.has(id)), 'the gate records an unknown or repeated step')
  if (gate.status === 'PASS_WITHOUT_DEPENDENCY_LEDGER') {
    need(ids.length === SELECTED_STEPS.size, 'a gate pass does not hold every gate step')
    need(isDeepStrictEqual(ids.filter(id => !browserStepIds.includes(id)), ORDERED_STEPS), 'a gate pass holds its steps out of order')
  } else {
    for (const id of SELECTED_STEPS) need(ids.includes(id) || listed('gate-step', id), `gate step ${id} is neither recorded nor listed as not covered`)
  }
  for (const step of gate.steps) {
    if (!step.passed) need(listed('gate-step', step.id), `gate step ${step.id} did not pass and is not listed`)
    need(listed('gate-step-tests', step.id), `gate step ${step.id} records no per-test outcomes and must say so`)
  }
  need(Array.isArray(receipt.slices) && receipt.slices.length === inputs.slices.length, 'one result per requested slice')
  receipt.slices.forEach((slice, index) => {
    const requested = inputs.slices[index]
    need(keysAre(slice, ['base', 'commitTested', 'id', 'merge', 'mutants', 'provenance', 'tests']) && slice.id === requested.id
      && slice.merge === requested.merge && slice.base === requested.base && slice.commitTested === candidate.commit,
    `${requested.id}: slice identity differs from the request or the commit tested`)
    need(Array.isArray(slice.tests) && isDeepStrictEqual(slice.tests.map(test => test.id), requested.tests), `${slice.id}: tests differ from the request`)
    for (const test of slice.tests) {
      need(keysAre(test, ['entries', 'id', 'status']) && Array.isArray(test.entries) && test.entries.every(entry =>
        keysAre(entry, ['file', 'name', 'outcome']) && typeof entry.name === 'string' && typeof entry.outcome === 'string'
        && inCensus(entry.file)), `${test.id}: entries malformed or name a file the receipt does not hold`)
      need(test.status === testStatus(test.entries), `${test.id}: status does not follow from its result entries`)
      need(test.status === 'not-run' ? listed('test', test.id, slice.id) : !listed('test', test.id, slice.id),
        `${test.id}: not-covered listing differs from its status`)
    }
    need(Array.isArray(slice.mutants) && isDeepStrictEqual(slice.mutants.map(mutant => mutant.id), requested.mutants), `${slice.id}: mutants differ from the request`)
    for (const mutant of slice.mutants) {
      need(keysAre(mutant, ['id', 'killedBy', 'report', 'status']) && typeof mutant.status === 'string' && Array.isArray(mutant.killedBy)
        && (mutant.report === null || inCensus(mutant.report)), `${mutant.id}: mutant result malformed or names a report the receipt does not hold`)
      need(mutant.status === 'Killed' || mutant.status === 'Timeout' || mutant.killedBy.length === 0, `${mutant.id}: only a killed mutant names killing tests`)
      const ran = RAN_MUTANT.includes(mutant.status)
      need(!ran || mutant.report !== null, `${mutant.id}: a mutant that ran must name its report`)
      need(ran ? !listed('mutant', mutant.id, slice.id) : listed('mutant', mutant.id, slice.id), `${mutant.id}: not-covered listing differs from its status`)
    }
    const provenance = slice.provenance
    need(keysAre(provenance, ['base', 'command', 'exitCode', 'merge', 'output', 'paths']) && provenance.base === slice.base
      && provenance.merge === slice.merge && Array.isArray(provenance.paths) && provenance.paths.every(path => typeof path === 'string')
      && Number.isInteger(provenance.exitCode) && Array.isArray(provenance.command)
      && isDeepStrictEqual(provenance.command.slice(-4), ['tooling/refresh-provenance-hashes.mjs', '--changed-from', slice.base, '--check'])
      && typeof provenance.output === 'string', `${slice.id}: provenance check malformed`)
  })
  for (const row of notCovered) {
    if (row.scope === 'test' || row.scope === 'mutant') {
      const slice = receipt.slices.find(item => item.id === row.slice)
      need(slice && slice[row.scope === 'test' ? 'tests' : 'mutants'].some(item => item.id === row.name), `${row.name}: listed but not requested`)
    } else need(row.slice === undefined, 'gate rows name no slice')
  }
  need(Array.isArray(receipt.files) && receipt.files.every(file => keysAre(file, ['path', 'sha256']) && safePath(file.path)
    && SHA256.test(file.sha256)) && new Set(receipt.files.map(file => file.path)).size === receipt.files.length
    && !receipt.files.some(file => file.path === RECEIPT_FILE || file.path === 'SHA256SUMS'), 'file census malformed')
  return receipt
}

export const canonicalReceipt = receipt => `${JSON.stringify(validateReceipt(receipt), null, 2)}\n`

// ---------------------------------------------------------------------------------------------------------------
// The signer's half. Every value below comes from GitHub's REST API for the run the workflow_run event names; the
// event payload only points at the run. Caller inputs are not read at all.

export function signerContext(env) {
  need(env.GITHUB_EVENT_NAME === 'workflow_run' && env.GITHUB_REF === SOURCE_REF && env.GITHUB_REPOSITORY === REPOSITORY,
    'the signer runs only on workflow_run from main of harborline-platform')
  need(env.SIGNER_REPOSITORY === REPOSITORY && OBJECT_ID.test(env.SIGNER_SHA ?? ''), 'signer revision missing or malformed')
  need(DECIMAL.test(env.SOURCE_RUN_ID ?? '') && DECIMAL.test(env.SOURCE_RUN_ATTEMPT ?? ''), 'source run pointer malformed')
  return {revision: env.SIGNER_SHA, runId: Number(env.SOURCE_RUN_ID), attempt: Number(env.SOURCE_RUN_ATTEMPT)}
}

const sameRepository = (run, field) => run?.[field]?.full_name === REPOSITORY

// The caller must call exactly the acceptance workflow, at exactly the revision GitHub reports it ran. A trailing YAML
// comment on that line is allowed; any other `uses:` is not.
export function callerAgrees(text, revision) {
  const uses = [...text.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)(?:\s+#.*)?\s*$/gm)].map(match => match[1])
  return uses.length === 1 && uses[0] === `${REPOSITORY}/${ACCEPTANCE_WORKFLOW}@${revision}`
}

// Item 9 at the signer: the acceptance workflow refers to no secret, so only its caller can hand it one, with
// `secrets: inherit` or a `secrets:` map. A YAML comment may name the word. Anything else that does fails closed: a
// `#` counts as a comment only at the start of a line or after a space, with no quote before it on the line, and an
// expression that names the secrets context fails even inside a comment, since a block scalar keeps it.
const withoutComments = text => text.split('\n').map(line => {
  const at = line.search(/(?:^|\s)#/)
  return at < 0 || /["']/.test(line.slice(0, at)) ? line : line.slice(0, at)
}).join('\n')
export const callerPassesSecret = text => /secrets/i.test(withoutComments(text)) || /\$\{\{[^}]*secrets/i.test(text)

// The two text checks above hold only for plain block-style YAML. A caller that uses any YAML form that can hide or
// build a key is refused, so neither check can be read around: quotes and escapes can spell `secrets` another way,
// anchors and aliases can reuse it, and flow collections can add a job or a `uses:` on one line. Outside comments only
// the two expressions a thin caller needs are allowed, `${{ inputs.candidate }}` and `${{ inputs.slices }}`, so no other
// context, such as `github.token`, can reach the acceptance job as an input. This is no approval of the caller: Control
// compares the recorded caller blob with its pin.
const CALLER_EXPRESSION = /\$\{\{ *inputs\.(?:candidate|slices) *\}\}/g
const CALLER_FORMS = [
  ['a character outside printable ASCII', (raw, plain) => /[^\n\x20-\x7e]/.test(raw)],
  ['a quote or a backslash escape', (raw, plain) => /["'\\]/.test(plain)],
  ['an anchor, an alias or a tag', (raw, plain) => /[&*!]/.test(plain)],
  ['a flow collection or an expression of another form', (raw, plain) => /[{}[\]$]/.test(plain)],
  ['a complex key or a merge key', (raw, plain) => /[?<]/.test(plain)],
  ['a block scalar, a directive or a document marker', (raw, plain) => /[|>%`]/.test(plain) || /^(?:---|\.\.\.)/m.test(plain)],
]
export function callerForm(text) {
  const plain = text.split('\n').map(line => line.replace(/(^|\s)#.*$/, '$1').replace(CALLER_EXPRESSION, 'x')).join('\n')
  return CALLER_FORMS.find(([, refuses]) => refuses(text, plain))?.[0]
}

export function observeSource({api, download, extract, runId, attempt, signerRevision}) {
  const base = `repos/${REPOSITORY}`
  const run = api(`${base}/actions/runs/${runId}`)
  need(run?.id === runId && sameRepository(run, 'repository') && sameRepository(run, 'head_repository'),
    'source run is not a harborline-platform run')
  need(run.path === SOURCE_WORKFLOW, 'source run is not the slice-acceptance caller')
  need(run.event === SOURCE_EVENT, 'source run was not dispatched')
  need(run.head_branch === 'main', 'source run was not dispatched from main')
  need(OBJECT_ID.test(run.head_sha ?? ''), 'source run commit malformed')
  // The latest attempt only: a newer attempt, finished or not, makes this one stale (ADR-0198 decision 4).
  need(run.run_attempt === attempt, 'a newer attempt of the source run exists')
  need(run.status === 'completed' && run.conclusion === 'success', 'the latest source attempt has not succeeded')
  const exact = api(`${base}/actions/runs/${runId}/attempts/${attempt}`)
  need(exact?.id === runId && exact.run_attempt === attempt && exact.head_sha === run.head_sha && exact.path === SOURCE_WORKFLOW
    && exact.event === SOURCE_EVENT && exact.head_branch === 'main' && exact.status === 'completed' && exact.conclusion === 'success',
  'source attempt differs from the run')
  const referenced = (run.referenced_workflows ?? []).filter(row => String(row.path ?? '').startsWith(`${REPOSITORY}/${ACCEPTANCE_WORKFLOW}@`))
  need(referenced.length === 1 && OBJECT_ID.test(referenced[0].sha ?? '') && (run.referenced_workflows ?? []).length === 1,
    'the run must reference exactly the acceptance workflow, at a full revision')
  const calledRevision = referenced[0].sha
  const jobs = api(`${base}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`)
  need(Array.isArray(jobs?.jobs) && jobs.total_count === jobs.jobs.length, 'incomplete jobs listing')
  // Only the acceptance job may run in the attempt: the receipt artifact is bound to the run, not to a job, so a second
  // job could upload an artifact of the same name.
  need(jobs.total_count === 1 && jobs.jobs.length === 1, 'the source attempt must hold exactly one job, the acceptance job')
  const accepted = jobs.jobs.filter(job => job.name === ACCEPTANCE_JOB || String(job.name ?? '').endsWith(` / ${ACCEPTANCE_JOB}`))
  need(accepted.length === 1, 'exactly one acceptance job required')
  const job = accepted[0]
  need(job.run_id === runId && job.run_attempt === attempt && job.head_sha === run.head_sha, 'acceptance job is from another run or attempt')
  need(job.status === 'completed' && job.conclusion === 'success', 'acceptance job did not succeed')
  const caller = api(`${base}/contents/${SOURCE_WORKFLOW}?ref=${run.head_sha}`)
  need(caller?.type === 'file' && caller.path === SOURCE_WORKFLOW && OBJECT_ID.test(caller.sha ?? '') && caller.encoding === 'base64',
    'caller blob unreadable')
  const callerText = Buffer.from(caller.content, 'base64').toString('utf8')
  need(callerAgrees(callerText, calledRevision), 'caller blob and called revision disagree')
  need(!callerPassesSecret(callerText), 'the caller passes or inherits a secret')
  const form = callerForm(callerText)
  need(form === undefined, `the caller blob uses ${form}: the caller must be plain block-style YAML`)
  const onMain = api(`${base}/compare/${run.head_sha}...main`)
  need(['ahead', 'identical'].includes(onMain?.status), 'dispatch commit is not on main')
  const name = receiptArtifactName(runId, attempt)
  const listing = api(`${base}/actions/runs/${runId}/artifacts?per_page=100&name=${name}`)
  need(Array.isArray(listing?.artifacts) && listing.total_count === listing.artifacts.length, 'incomplete artifact listing')
  const named = listing.artifacts.filter(artifact => artifact.name === name)
  need(named.length === 1 && listing.artifacts.length === 1, 'exactly one receipt artifact required')
  const artifact = named[0]
  need(Number.isSafeInteger(artifact.id) && artifact.id > 0 && artifact.expired === false && artifact.workflow_run?.id === runId
    && artifact.workflow_run?.head_sha === run.head_sha, 'receipt artifact is from another run')
  need(/^sha256:[0-9a-f]{64}$/.test(artifact.digest ?? ''), 'receipt artifact has no digest')
  const archive = download(`${base}/actions/artifacts/${artifact.id}/zip`)
  need(`sha256:${sha256(archive)}` === artifact.digest, 'receipt archive digest differs')
  const files = extract(archive)
  const receiptBytes = files.get(RECEIPT_FILE)
  need(receiptBytes, 'receipt file missing from the artifact')
  let receipt
  try { receipt = JSON.parse(receiptBytes.toString('utf8')) } catch { refuse('receipt is not JSON') }
  validateReceipt(receipt)
  need(receipt.run.id === runId && receipt.run.attempt === attempt, 'receipt names another run or attempt')
  need(receipt.run.sha === run.head_sha, 'receipt names another dispatch commit')
  need(receipt.run.actor === run.actor?.login, 'receipt names another actor')
  need(receipt.harness.revision === calledRevision, 'receipt harness differs from the called acceptance workflow')
  const candidateOnMain = api(`${base}/compare/${receipt.candidate.commit}...${run.head_sha}`)
  need(['ahead', 'identical'].includes(candidateOnMain?.status), 'candidate is not an ancestor of the dispatch commit')
  const listed = new Set([RECEIPT_FILE, 'SHA256SUMS', ...receipt.files.map(file => file.path)])
  need([...files.keys()].every(path => listed.has(path)) && files.has('SHA256SUMS'), 'artifact holds a file the receipt does not list')
  for (const file of receipt.files) need(files.has(file.path) && sha256(files.get(file.path)) === file.sha256, `${file.path}: digest differs`)
  need(files.get('SHA256SUMS').toString('utf8') === sha256Sums(files), 'SHA256SUMS differs')
  const predicate = {
    schemaVersion: 1,
    kind: RECEIPT_KIND,
    receipt: {name: RECEIPT_FILE, sha256: sha256(receiptBytes)},
    source: {repository: REPOSITORY, workflow: SOURCE_WORKFLOW, event: SOURCE_EVENT, ref: SOURCE_REF, commit: run.head_sha,
      runId, attempt, actor: receipt.run.actor, callerBlob: caller.sha,
      calledWorkflow: {path: ACCEPTANCE_WORKFLOW, revision: calledRevision},
      acceptanceJob: {id: job.id, name: job.name, conclusion: job.conclusion},
      artifact: {id: artifact.id, name, digest: artifact.digest}},
    candidate: receipt.candidate,
    harness: {revision: receipt.harness.revision, landingCommit: receipt.harness.landingCommit},
    signer: {repository: REPOSITORY, workflow: SIGNER_WORKFLOW, revision: signerRevision},
    slices: receipt.slices.map(slice => ({id: slice.id, merge: slice.merge, commitTested: slice.commitTested})),
  }
  return {predicate, receipt, receiptBytes, files}
}

// SHA256SUMS over every file but itself, in byte order, in sha256sum's text format.
export function sha256Sums(files) {
  return [...files.keys()].filter(path => path !== 'SHA256SUMS').sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
    .map(path => `${sha256(files.get(path))}  ${path}\n`).join('')
}

const PREDICATE_FIELDS = ['candidate', 'harness', 'kind', 'receipt', 'schemaVersion', 'signer', 'slices', 'source']

// The verification contract for a slice-acceptance bundle. Two terms are open with the owner and are not fixed
// here: the exact Build Signer URI GitHub issues for a call pinned by SHA, and what the source digest must equal
// (T-1358/hosted-acceptance-callers decision points 3 and 6). So no --source-digest is passed, and the signer URI is
// checked as the signer workflow in this repository at some ref, with the digest checked exactly.
export function verifyArgs({subject, bundle, signerRevision}) {
  need(OBJECT_ID.test(signerRevision ?? ''), 'signer revision must be a full commit id')
  return ['attestation', 'verify', subject, '--bundle', bundle, '--repo', REPOSITORY,
    '--signer-workflow', `${REPOSITORY}/${SIGNER_WORKFLOW}`, '--signer-digest', signerRevision,
    '--source-ref', SOURCE_REF, '--cert-oidc-issuer', OIDC_ISSUER, '--deny-self-hosted-runners',
    '--predicate-type', PREDICATE_TYPE, '--format', 'json']
}

export function verifyStatement({verified, receiptBytes, signerRevision}) {
  need(Array.isArray(verified) && verified.length === 1, 'expected one verified attestation')
  const result = verified[0]?.verificationResult
  need(result?.verifiedTimestamps?.some(time => time.type === 'Tlog'), 'no verified transparency timestamp')
  const certificate = result.signature?.certificate
  need(String(certificate?.buildSignerURI ?? '').startsWith(`https://github.com/${REPOSITORY}/${SIGNER_WORKFLOW}@`)
    && certificate.buildSignerDigest === signerRevision && certificate.buildTrigger === 'workflow_run'
    && certificate.sourceRepositoryRef === SOURCE_REF && certificate.runnerEnvironment === 'github-hosted',
  'certificate signer, trigger, source ref or runner differs')
  const statement = result.statement
  need(statement?._type === 'https://in-toto.io/Statement/v1' && statement.predicateType === PREDICATE_TYPE,
    'statement is not a slice-acceptance statement')
  need(statement.subject?.length === 1 && statement.subject[0].name === SUBJECT_NAME
    && keysAre(statement.subject[0].digest, ['sha256']) && statement.subject[0].digest.sha256 === sha256(receiptBytes),
  'statement subject differs from the receipt bytes')
  const predicate = statement.predicate
  need(keysAre(predicate, PREDICATE_FIELDS) && predicate.schemaVersion === 1 && predicate.kind === RECEIPT_KIND,
    'unknown predicate fields')
  const receipt = validateReceipt(JSON.parse(receiptBytes.toString('utf8')))
  const source = predicate.source
  need(isDeepStrictEqual(predicate.receipt, {name: RECEIPT_FILE, sha256: sha256(receiptBytes)}), 'predicate receipt digest differs')
  need(source?.repository === REPOSITORY && source.workflow === SOURCE_WORKFLOW && source.event === SOURCE_EVENT
    && source.ref === SOURCE_REF && source.runId === receipt.run.id && source.attempt === receipt.run.attempt
    && source.commit === receipt.run.sha && source.calledWorkflow?.path === ACCEPTANCE_WORKFLOW
    && source.calledWorkflow.revision === receipt.harness.revision && OBJECT_ID.test(source.callerBlob ?? '')
    && source.artifact?.name === receiptArtifactName(receipt.run.id, receipt.run.attempt), 'predicate source differs from the receipt')
  need(isDeepStrictEqual(predicate.candidate, receipt.candidate) && predicate.harness?.revision === receipt.harness.revision
    && isDeepStrictEqual(predicate.signer, {repository: REPOSITORY, workflow: SIGNER_WORKFLOW, revision: signerRevision}),
  'predicate identities differ')
  need(isDeepStrictEqual(predicate.slices, receipt.slices.map(slice => ({id: slice.id, merge: slice.merge, commitTested: slice.commitTested}))),
    'predicate slices differ from the receipt')
  return {predicate, receipt, certificate}
}

// ---------------------------------------------------------------------------------------------------------------
// CLI, for the signer's slice-acceptance steps. Standard-library ZIP reading only, as the gallery reader does; no
// archive path is executed, and each member name is checked before it is written.
const ZIP_READER = 'import sys,io,zipfile,json,re\nz=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))\nout={}\ntotal=0\nok=re.compile(r"^[A-Za-z0-9_@][A-Za-z0-9_.@-]*(/[A-Za-z0-9_@][A-Za-z0-9_.@-]*)*$")\nfor a in z.infolist():\n  if a.is_dir(): continue\n  assert ok.match(a.filename) and ".." not in a.filename.split("/") and len(out)<4000\n  with z.open(a) as entry: data=entry.read(67108865)\n  assert len(data)<=67108864\n  total+=len(data)\n  assert total<=268435456\n  out[a.filename]=data.hex()\nsys.stdout.write(json.dumps(out))'

function api(path) {
  return JSON.parse(execFileSync('gh', ['api', path], {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000,
    stdio: ['ignore', 'pipe', 'pipe']}))
}
function download(path) {
  return execFileSync('gh', ['api', path], {maxBuffer: 300 * 1024 * 1024, timeout: 300000, stdio: ['ignore', 'pipe', 'pipe']})
}
export function extract(archive) {
  const json = execFileSync('python3', ['-c', ZIP_READER], {input: archive, maxBuffer: 600 * 1024 * 1024, encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe']})
  return new Map(Object.entries(JSON.parse(json)).map(([path, hex]) => [path, Buffer.from(hex, 'hex')]))
}

function headRevision(root) {
  return execFileSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
}

export function main(argv, {env = process.env, root = process.cwd(), readApi = api, readBytes = download, unzip = extract,
  execute = execFileSync} = {}) {
  const [mode, directory] = argv
  need(['observe', 'verify'].includes(mode) && typeof directory === 'string' && directory.length > 0, 'usage: observe|verify <directory>')
  const context = signerContext(env)
  need(headRevision(root) === context.revision, 'signer helpers are not checked out at the signer revision')
  const out = resolve(directory)
  if (mode === 'observe') {
    const {predicate, receiptBytes, files} = observeSource({api: readApi, download: readBytes, extract: unzip,
      runId: context.runId, attempt: context.attempt, signerRevision: context.revision})
    mkdirSync(out, {recursive: true})
    need(readdirSync(out).length === 0, 'output directory must start empty')
    for (const [path, bytes] of files) {
      mkdirSync(resolve(out, path, '..'), {recursive: true})
      writeFileSync(resolve(out, path), bytes)
    }
    writeFileSync(resolve(out, 'predicate.json'), `${JSON.stringify(predicate, null, 2)}\n`)
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `digest=sha256:${sha256(receiptBytes)}\n`)
    return predicate
  }
  const receiptPath = resolve(out, RECEIPT_FILE)
  need(lstatSync(receiptPath).isFile() && lstatSync(resolve(out, 'receipt.sigstore.json')).isFile(), 'receipt or bundle missing')
  const verified = JSON.parse(execute('gh', verifyArgs({subject: receiptPath, bundle: resolve(out, 'receipt.sigstore.json'),
    signerRevision: context.revision}), {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']}))
  return verifyStatement({verified, receiptBytes: readFileSync(receiptPath), signerRevision: context.revision}).predicate
}

if (import.meta.main) {
  try { main(process.argv.slice(2)) } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  }
}
