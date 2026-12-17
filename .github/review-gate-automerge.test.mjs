// Tests for the merge-queue and auto-merge halves of review-gate: review-gate-queue.sh (carries a PR's result to its
// merge group's commit), review-gate-arm.sh (decides whether a passed PR may merge on its own) and the outputs
// review-gate.sh hands the auto-merge job. Each case runs the real script against a stub `gh` that serves fixture
// files and logs every call, then checks what the script posted or ran.
// Run: node --test .github/review-gate-automerge.test.mjs
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter, join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const HEAD = 'a'.repeat(40)
const GROUP = 'c'.repeat(40)
// The queue's ref ends in the sha the group was built on (merge_group.base_sha), not the PR head: seen on this repo's
// own queue runs, where pr-460's ref ended in main's tip at the time, not in PR 460's head.
const BASE = 'b'.repeat(40)
const REF = `refs/heads/gh-readonly-queue/main/pr-7-${BASE}`

// Serves GETs from $FIX (one file per endpoint), logs every call to $LOG, and accepts status posts and merges.
const stub = `#!/usr/bin/env bash
echo "$*" >>"$LOG"
if [ "$1" = pr ]; then exit 0; fi
jq_q=''; path=''; method=GET
shift
while [ $# -gt 0 ]; do
  case $1 in
    --paginate) ;;
    --jq) jq_q=$2; shift ;;
    -X) method=$2; shift ;;
    -f|-F|-H) shift ;;
    *) [ -z "$path" ] && path=$1 ;;
  esac; shift
done
p=\${path%%\\?*}
if [ -n "\${FAIL:-}" ] && [[ $p == *$FAIL* ]]; then echo "stub gh: failing $p" >&2; exit 1; fi
if [ "$method" = POST ]; then echo '{}'; exit 0; fi
case $p in
  repos/*/git/ref/heads/*)
    echo "$p" >>"$FIX/ref-reads"
    f=refs.json
    if [ -f "$FIX/refs-after.json" ] && [ "$(wc -l <"$FIX/ref-reads")" -ge "\${REF_AFTER:-2}" ]; then f=refs-after.json; fi
    d=$(jq -ce --arg path "$p" '.[$path] | select(type == "object")' "$FIX/$f") || {
      echo "stub gh: unconfigured live ref $p" >&2; exit 1;
    }
    if [ -n "$jq_q" ]; then jq -r "$jq_q" <<<"$d"; else printf '%s\\n' "$d"; fi
    exit 0 ;;
  repos/*/pulls/*/files) f=files.json ;;
  repos/*/pulls/*/reviews) f=reviews.json ;;
  repos/*/pulls/*) f=pr.json ;;
  repos/*/pulls) f=pulls.json ;;
  repos/*/commits/*/statuses) f=statuses.json ;;
  repos/*/commits/*/status) f=status.json ;;
  repos/*/commits/*/check-suites) f=suites.json ;;
  repos/*/compare/*) f=compare.json ;;
  repos/*/issues/*) f=empty.json ;;
  *) echo "stub gh: unknown $path" >&2; exit 1 ;;
esac
if [ -f "$FIX/$f" ]; then d=$(cat "$FIX/$f")
else case $f in status.json) d='{"statuses":[]}';; suites.json) d='{"check_suites":[]}';; *) d='[]';; esac; fi
if [ -n "$jq_q" ]; then jq -r "$jq_q" <<<"$d"; else printf '%s\\n' "$d"; fi
`

const prRecord = (o = {}) => ({
  number: 7, state: 'open', draft: false, user: {login: 'ctwoodwa'}, labels: [], auto_merge: null,
  head: {sha: HEAD, repo: {full_name: 'o/r'}}, base: {ref: 'main', sha: 'b1', repo: {default_branch: 'main'}},
  changed_files: 1, commits: 1, ...o,
})
const gateStatus = (state = 'success', creator = 'github-actions[bot]', description = 'Passed by Codex') =>
  ({context: 'review-gate', state, creator: {login: creator}, description})

function run(script, {args = [], env = {}, fixtures = {}, fail} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'review-gate-am-'))
  try {
    const bin = join(dir, 'bin'); const fix = join(dir, 'fix'); mkdirSync(bin); mkdirSync(fix)
    writeFileSync(join(bin, 'gh'), stub); chmodSync(join(bin, 'gh'), 0o755)
    if (process.platform === 'win32') {
      writeFileSync(join(bin, 'jq'), '#!/usr/bin/env bash\nexec jq.exe --binary "$@"\n')
      chmodSync(join(bin, 'jq'), 0o755)
    }
    for (const [name, value] of Object.entries(fixtures)) writeFileSync(join(fix, name), JSON.stringify(value))
    const log = join(dir, 'log'); const out = join(dir, 'out'); writeFileSync(log, ''); writeFileSync(out, '')
    const r = spawnSync('bash', [join(here, script), ...args], {encoding: 'utf8', env: {
      ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, FIX: fix, LOG: log, FAIL: fail ?? '',
      GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: '', DRY_RUN: '', ...env}})
    const calls = readFileSync(log, 'utf8').split('\n').filter(Boolean)
    const outputs = Object.fromEntries(readFileSync(out, 'utf8').split('\n').filter(Boolean).map(l => l.split('=')))
    return {code: r.status, out: r.stdout + r.stderr, calls, outputs}
  } finally { rmSync(dir, {recursive: true, force: true}) }
}

// The one status a queue run posted on the group's commit: [state, description].
function groupStatus(r) {
  const posts = r.calls.filter(c => c.includes(`statuses/${GROUP}`))
  assert.equal(posts.length, 1, r.out)
  return [/state=(\w+)/.exec(posts[0])[1], /description=(.*?) -f target_url/.exec(posts[0])[1]]
}
// Q50 queue-only inputs; the shared gate/arming fixtures above deliberately retain their original bytes.
const queuePr = (o = {}) => prRecord({base: {ref: 'main', sha: BASE, repo: {default_branch: 'main'}}, ...o})
const queueStatus = (state = 'success', creator = 'github-actions[bot]', description = 'Passed by Codex') =>
  ({...gateStatus(state, creator, state === 'success' ? `pr=7 base=${BASE}; ${description}` : description), id: 11})
// A queue-only adapter sequences fixed status responses; the shared stub and arm/gate harness stay untouched.
function queue(fixtures, ref = REF, fail, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'review-queue-'))
  try {
    const bin = join(dir, 'bin'), fix = join(dir, 'fix'); mkdirSync(bin); mkdirSync(fix)
    const queueStub = stub.replace('case $p in\n', `
if [[ $p == repos/*/commits/*/statuses ]]; then
  echo read >>"$FIX/status-reads"
  if [ -f "$FIX/statuses-after.json" ] && [ "$(wc -l <"$FIX/status-reads")" -ge "\${STATUS_AFTER:-2}" ]; then
    cp "$FIX/statuses-after.json" "$FIX/statuses.json"
  fi
fi
case $p in
`)
    writeFileSync(join(bin, 'gh'), queueStub); chmodSync(join(bin, 'gh'), 0o755)
    if (process.platform === 'win32') {
      writeFileSync(join(bin, 'jq'), '#!/usr/bin/env bash\nexec jq.exe --binary "$@"\n'); chmodSync(join(bin, 'jq'), 0o755)
    }
    for (const [name, value] of Object.entries({'refs.json': {'repos/o/r/git/ref/heads/main': {object: {sha: BASE}}}, ...fixtures}))
      writeFileSync(join(fix, name), JSON.stringify(value))
    const log = join(dir, 'log'), out = join(dir, 'out'); writeFileSync(log, ''); writeFileSync(out, '')
    // Match the workflow's one-file sparse checkout, with no sibling helper available.
    const executable = join(dir, 'review-gate-queue.sh'); writeFileSync(executable, readFileSync(join(here, 'review-gate-queue.sh')))
    const r = spawnSync('bash', [executable], {encoding: 'utf8', env: {...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH}`, FIX: fix, LOG: log, FAIL: fail ?? '',
      GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: '', DRY_RUN: '', MERGE_GROUP_SHA: GROUP,
      MERGE_GROUP_REF: ref, MERGE_GROUP_BASE_REF: 'refs/heads/main', MERGE_GROUP_BASE_SHA: BASE, ...env}})
    return {code: r.status, out: r.stdout + r.stderr, calls: readFileSync(log, 'utf8').split('\n').filter(Boolean),
      outputs: Object.fromEntries(readFileSync(out, 'utf8').split('\n').filter(Boolean).map(l => l.split('=')))}
  } finally {rmSync(dir, {recursive: true, force: true})}
}

test('queue: a pass the gate workflow set on the PR head carries to the group commit', () => {
  const r = queue({'pr.json': queuePr(), 'statuses.json': [queueStatus()]})
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(groupStatus(r), ['success', 'Carried from PR #7 at aaaaaaa: Passed by Codex'])
  assert.ok(r.calls.some(c => c.includes(`commits/${HEAD}/statuses`)), r.out)
  assert.ok(!r.calls.some(c => c.includes(`commits/${BASE}/statuses`)), r.out)
})

test('queue: the head comes from the PR, never from the ref', () => {
  const other = 'd'.repeat(40)
  const status = {...queueStatus(), description: `pr=7 base=${BASE}; Passed by Codex`}
  const r = queue({'pr.json': queuePr({head: {sha: other, repo: {full_name: 'o/r'}}}), 'statuses.json': [status]})
  assert.deepEqual(groupStatus(r), ['success', 'Carried from PR #7 at ddddddd: Passed by Codex'])
  assert.ok(r.calls.some(c => c.includes(`commits/${other}/statuses`)), r.out)
})

test('queue: a pass posted from a personal token never carries', () => {
  const r = queue({'pr.json': queuePr(), 'statuses.json': [queueStatus('success', 'ctwoodwa')]})
  assert.equal(groupStatus(r)[0], 'failure', r.out)
})

test('queue: only the newest review-gate status counts', () => {
  const r = queue({'pr.json': queuePr(), 'statuses.json': [queueStatus('pending'), queueStatus('success')]})
  assert.deepEqual(groupStatus(r), ['failure', "PR #7's review-gate on aaaaaaa is pending"])
})

test('queue: no review-gate on the head, a closed PR, another base or an unreadable head fails the group', () => {
  assert.equal(groupStatus(queue({'pr.json': queuePr(), 'statuses.json': []}))[0], 'failure')
  assert.equal(groupStatus(queue({'pr.json': queuePr({state: 'closed'}), 'statuses.json': [queueStatus()]}))[0], 'failure')
  assert.equal(groupStatus(queue({'pr.json': queuePr({base: {ref: 'dev', repo: {default_branch: 'main'}}}),
    'statuses.json': [queueStatus()]}))[0], 'failure')
  assert.equal(groupStatus(queue({'pr.json': queuePr({head: {sha: null, repo: {full_name: 'o/r'}}}),
    'statuses.json': [queueStatus()]}))[0], 'failure')
})

test("queue: a ref that disagrees with the event's base fails without reading any PR", () => {
  for (const env of [{MERGE_GROUP_BASE_SHA: 'e'.repeat(40)}, {MERGE_GROUP_BASE_REF: 'refs/heads/dev'}]) {
    const r = queue({'pr.json': queuePr(), 'statuses.json': [queueStatus()]}, REF, undefined, env)
    assert.deepEqual(groupStatus(r), ['failure', "Merge queue ref does not match the group's base"], r.out)
    assert.ok(!r.calls.some(c => c.includes('/pulls/')), r.out)
  }
})

test('queue: a ref that is not a merge queue ref fails without reading any PR', () => {
  for (const ref of ['refs/heads/main', `refs/heads/gh-readonly-queue/main/pr-7-${'b'.repeat(39)}`,
    `refs/heads/feature/pr-7-${BASE}`]) {
    const r = queue({'pr.json': queuePr(), 'statuses.json': [queueStatus()]}, ref)
    assert.equal(groupStatus(r)[0], 'failure', ref)
    assert.ok(!r.calls.some(c => c.includes('/pulls/')), ref)
  }
})

test('queue: a base branch with slashes still parses', () => {
  const r = queue({'pr.json': queuePr({base: {ref: 'release/2026', sha: BASE, repo: {default_branch: 'main'}}}),
    'refs.json': {'repos/o/r/git/ref/heads/release/2026': {object: {sha: BASE}}},
    'statuses.json': [queueStatus()]}, `refs/heads/gh-readonly-queue/release/2026/pr-7-${BASE}`, undefined,
    {MERGE_GROUP_BASE_REF: 'refs/heads/release/2026'})
  assert.equal(groupStatus(r)[0], 'success', r.out)
})

test('queue: a failed lookup marks the group errored, never passed', () => {
  const r = queue({'pr.json': queuePr(), 'statuses.json': [queueStatus()]}, REF, '/statuses')
  assert.notEqual(r.code, 0)
  assert.equal(groupStatus(r)[0], 'error', r.out)
})

test('queue: Q52 missing and unexpected live-ref fixture lookups refuse', () => {
  for (const refs of [null, {}, {'repos/o/r/git/ref/heads/other': {object: {sha: BASE}}}]) {
    const r = queue({'pr.json': queuePr(), 'statuses.json': [queueStatus()], 'refs.json': refs})
    assert.equal(groupStatus(r)[0], 'failure', r.out)
    assert.match(r.out, /stub gh: unconfigured live ref repos\/o\/r\/git\/ref\/heads\/main/)
    assert.ok(!r.calls.some(c => c.includes(`commits/${HEAD}/statuses`)), r.out)
  }
})

// The literal reviewed pair is the oracle, never a standing green alone or a recomputed verdict.
for (const [reviewer, text, carried] of [
  ['Codex', 'Passed by Codex; Claude escalated, Codex security review clean',
    'Carried from PR #7 at aaaaaaa: Passed by Codex; Claude escalated, Codex security review clean'],
  ['CodeRabbit', 'Passed by CodeRabbit; Claude escalated, Codex security review clean',
    'Carried from PR #7 at aaaaaaa: Passed by CodeRabbit; Claude escalated, Codex security review clean'],
  ['Codex and CodeRabbit', 'Passed by Codex CodeRabbit; Claude escalated, Codex security review clean',
    'Carried from PR #7 at aaaaaaa: Passed by Codex CodeRabbit; Claude escalated, Codex security review clean'],
]) test(`queue: Q53 carries the full ${reviewer} escalation sentence from the exact commit`, () => {
  const status = {...queueStatus(), description: `pr=7 base=${BASE}; ${text}`}
  const r = queue({'pr.json': queuePr(), 'statuses.json': [status]})
  assert.equal(r.code, 0, r.out)
  const actual = groupStatus(r)
  assert.deepEqual(actual, ['success', carried])
  assert.ok(actual[1].length <= 140, 'GitHub commit-status description limit')
  assert.deepEqual(r.calls.filter(c => c.includes('/commits/') && c.includes('/statuses')).map(c => c.split(' ')[1]),
    [`repos/o/r/commits/${HEAD}/statuses?per_page=100`, `repos/o/r/commits/${HEAD}/statuses?per_page=100`,
      `repos/o/r/commits/${HEAD}/statuses?per_page=100`])
  assert.ok(r.calls.some(c => c.startsWith(`api -X POST repos/o/r/statuses/${GROUP} -f state=success `)), r.out)
})

test('queue: Q53 no standing proof on the exact current head holds despite another commit having a pass', () => {
  const other = 'd'.repeat(40)
  const r = queue({'pr.json': queuePr({head: {sha: other, repo: {full_name: 'o/r'}}}), 'statuses.json': [],
    'other-commit-statuses.json': [queueStatus()]})
  assert.equal(groupStatus(r)[0], 'failure', r.out)
  assert.ok(r.calls.some(c => c.includes(`commits/${other}/statuses`)), r.out)
  assert.ok(!r.calls.some(c => c.includes(`commits/${HEAD}/statuses`) || c.includes(`commits/${BASE}/statuses`)), r.out)
})

test('queue: Q50 a base move cannot carry a standing green for the older base', () => {
  const old = {...queueStatus(), description: `pr=7 base=${'e'.repeat(40)}; Passed by Codex`}
  const r = queue({'pr.json': queuePr(), 'statuses.json': [old]})
  assert.equal(groupStatus(r)[0], 'failure', r.out)
})

test('queue: Q50 the live PR base must still equal the merge-group base', () => {
  const r = queue({'pr.json': queuePr({base: {ref: 'main', sha: 'e'.repeat(40)}}), 'statuses.json': [queueStatus()]})
  assert.equal(groupStatus(r)[0], 'failure', r.out)
})

test('queue: Q50 a lagging PR base or unreadable live ref cannot carry a standing green', () => {
  for (const ref of [{object: {sha: 'e'.repeat(40)}}, {}]) {
    const r = queue({'pr.json': queuePr(), 'statuses.json': [queueStatus()],
      'refs.json': {'repos/o/r/git/ref/heads/main': ref}})
    assert.equal(groupStatus(r)[0], 'failure', r.out)
  }
})

test('queue: Q50 a live ref moving during carry-forward never leaves success standing', () => {
  for (const read of ['2', '3']) {
    const r = queue({'pr.json': queuePr(), 'statuses.json': [queueStatus()],
      'refs-after.json': {'repos/o/r/git/ref/heads/main': {object: {sha: 'e'.repeat(40)}}}},
      REF, undefined, {REF_AFTER: read})
    const posts = r.calls.filter(c => c.includes(`statuses/${GROUP}`))
    assert.ok(posts.at(-1)?.includes('state=failure'), r.out)
    assert.deepEqual(posts.map(c => /state=(\w+)/.exec(c)?.[1]), read === '2' ? ['failure'] : ['success', 'failure'], r.out)
    assert.equal(r.outputs.state, undefined)
  }
})

test('queue: the same standing head success is required before and after carry', () => {
  for (const read of ['2', '3']) {
    for (const replacement of [[queueStatus('failure')], [queueStatus('pending')], [], 'unreadable',
      [{...queueStatus(), id: 12}], [{...queueStatus(), description: `pr=8 base=${BASE}; Passed by Codex`}]] ) {
      const r = queue({'pr.json': queuePr(), 'statuses.json': [queueStatus()], 'statuses-after.json': replacement},
        REF, undefined, {STATUS_AFTER: read})
      const states = r.calls.filter(c => c.includes(`statuses/${GROUP}`)).map(c => /state=(\w+)/.exec(c)?.[1])
      assert.deepEqual(states, read === '2' ? ['failure'] : ['success', 'failure'], JSON.stringify(replacement) + r.out)
    }
  }
})

test('queue: Q50 missing ambiguous or mismatched pair evidence holds without an older-green fallback', () => {
  for (const description of [null, 'Passed by Codex', `pr=8 base=${BASE}; Passed by Codex`,
    `pr=7 base=${'e'.repeat(40)}; Passed by Codex`, `pr=7 base=${BASE} pr=8; Passed by Codex`,
    `pr=7 base=${BASE} base=${'e'.repeat(40)}; Passed by Codex`, `pr=7 base=; Passed by Codex`,
    `pr=7 base=${BASE.slice(0, 7)}; Passed by Codex`,
    `pr=7 head=${'d'.repeat(40)} base=${BASE}; Passed by Codex`,
    `pr=7 head=${HEAD} base=${BASE} base=${'e'.repeat(40)}; Passed by Codex`]) {
    const status = {...queueStatus(), description}
    const r = queue({'pr.json': queuePr(), 'statuses.json': [status, queueStatus()]})
    assert.equal(groupStatus(r)[0], 'failure', String(description) + r.out)
    assert.ok(!r.calls.some(c => /workflow run|api repos\/o\/r\/actions\/|claude-review/.test(c)), r.out)
  }
})

test('queue: Q50 unreadable evidence and standing adverse gate results still hold', () => {
  const unreadable = queue({'pr.json': queuePr(), 'statuses.json': [queueStatus()]}, REF, '/statuses')
  assert.equal(groupStatus(unreadable)[0], 'error', unreadable.out)
  const missingIdentity = queue({'pr.json': queuePr(), 'statuses.json': [{...queueStatus(), id: null}]})
  assert.equal(groupStatus(missingIdentity)[0], 'failure', missingIdentity.out)
  for (const state of ['failure', 'pending', 'error']) {
    const r = queue({'pr.json': queuePr(), 'statuses.json': [queueStatus(state), queueStatus()]})
    assert.equal(groupStatus(r)[0], 'failure', r.out)
  }
})

test('queue: Q50 carries the actual bound non-risky exemption without minting a review', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-queue-exempt-'))
  try {
    writeFileSync(join(dir, 'exempt'), 'SUPPORT.md\n')
    writeFileSync(join(dir, 'risky'), 'scripts/release/\n')
    const gate = run('review-gate.sh', {args: ['7'], env: {
      RISKY_LIST: join(dir, 'risky'), EXEMPT_LIST: join(dir, 'exempt'), NO_GRAPHQL: '1'}, fixtures: {
      'pr.json': queuePr(), 'refs.json': {'repos/o/r/git/ref/heads/main': {object: {sha: BASE}}},
      'pulls.json': [{number: 7, head: {sha: HEAD}}], 'files.json': [{filename: 'SUPPORT.md'}],
      'compare.json': {files: [{filename: 'SUPPORT.md'}], commits: [], total_commits: 1}}})
    assert.equal(gate.code, 0, gate.out)
    assert.deepEqual(gate.outputs, {state: 'success', risky: 'false', head: HEAD})
    const post = gate.calls.find(c => c.includes(`statuses/${HEAD}`) && c.includes('state=success'))
    const description = / -f description=(.*?) -f target_url=/.exec(post ?? '')?.[1]
    assert.ok(description?.startsWith(`pr=7 base=${BASE}; No review needed:`), gate.out)
    assert.ok(description.length <= 140, 'GitHub commit-status description limit')
    const carried = queue({'pr.json': queuePr(), 'statuses.json': [{...queueStatus(), description}]})
    assert.equal(groupStatus(carried)[0], 'success', carried.out)
    assert.match(groupStatus(carried)[1], /^Carried from PR #7 at aaaaaaa: No review needed:/)
    assert.ok(!carried.calls.some(c => /workflow run|api repos\/o\/r\/actions\/|claude-review/.test(c)), carried.out)
  } finally {rmSync(dir, {recursive: true, force: true})}
})

const arm = (fixtures, mode, fail) => run('review-gate-arm.sh',
  {args: ['7', HEAD], env: mode ? {MODE: mode} : {}, fixtures, fail})
const merged = r => r.calls.filter(c => c.startsWith('pr merge'))

test('arm: watch-only by default reports "would arm" and merges nothing', () => {
  const r = arm({'pr.json': prRecord(), 'statuses.json': [gateStatus()]})
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /would arm auto-merge for PR #7 at aaaaaaa/)
  assert.deepEqual(merged(r), [])
})

test('arm: arm mode turns on auto-merge for exactly the head that passed', () => {
  const r = arm({'pr.json': prRecord(), 'statuses.json': [gateStatus()]}, 'arm')
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(merged(r), [`pr merge 7 --repo o/r --auto --squash --match-head-commit ${HEAD}`])
})

test('arm: an unknown mode fails before reading anything', () => {
  const r = arm({'pr.json': prRecord(), 'statuses.json': [gateStatus()]}, 'yes')
  assert.notEqual(r.code, 0)
  assert.deepEqual(r.calls, [])
})

test('arm: each disqualifier keeps the PR manual, even in arm mode', () => {
  const cases = {
    'not open': [prRecord({state: 'closed'})],
    'a draft': [prRecord({draft: true})],
    'the head moved': [prRecord({head: {sha: 'b'.repeat(40), repo: {full_name: 'o/r'}}})],
    'from a fork': [prRecord({head: {sha: HEAD, repo: {full_name: 'x/r'}}})],
    'not into the default branch': [prRecord({base: {ref: 'next', sha: 'b1', repo: {default_branch: 'main'}}})],
    'a Dependabot PR': [prRecord({user: {login: 'dependabot[bot]'}})],
    'labelled stacked': [prRecord({labels: [{name: 'stacked'}]})],
    'labelled no-auto-merge': [prRecord({labels: [{name: 'docs'}, {name: 'no-auto-merge'}]})],
    'auto-merge is already on': [prRecord({auto_merge: {merge_method: 'squash'}})],
    'no review-gate on this head': [prRecord(), []],
    'not set by the gate workflow': [prRecord(), [gateStatus('success', 'ctwoodwa')]],
    'review-gate on this head is pending': [prRecord(), [gateStatus('pending'), gateStatus('success')]],
  }
  for (const [why, [pr, statuses = [gateStatus()]]] of Object.entries(cases)) {
    const r = arm({'pr.json': pr, 'statuses.json': statuses}, 'arm')
    assert.equal(r.code, 0, `${why}: ${r.out}`)
    assert.match(r.out, new RegExp(`stays manual: .*${why}`), why)
    assert.deepEqual(merged(r), [], why)
  }
})

test('arm: a failed lookup stops the script without merging', () => {
  const r = arm({'pr.json': prRecord(), 'statuses.json': [gateStatus()]}, 'arm', '/statuses')
  assert.notEqual(r.code, 0)
  assert.deepEqual(merged(r), [])
})

test('gate: review-gate.sh hands its verdict to the auto-merge job only once the status is posted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-gate-lists-'))
  try {
    writeFileSync(join(dir, 'risky'), 'scripts/release/\n')
    writeFileSync(join(dir, 'exempt'), 'SUPPORT.md\n')
    const lists = {RISKY_LIST: join(dir, 'risky'), EXEMPT_LIST: join(dir, 'exempt'), NO_GRAPHQL: '1'}
    const fixtures = files => ({'pr.json': prRecord({changed_files: files.length}),
      'refs.json': {'repos/o/r/git/ref/heads/main': {object: {sha: 'b1'}}},
      'pulls.json': [{number: 7, head: {sha: HEAD}}],
      'files.json': files.map(filename => ({filename})),
      'compare.json': {files: files.map(filename => ({filename})), commits: [], total_commits: 1}})
    const exempt = run('review-gate.sh', {args: ['7'], env: lists, fixtures: fixtures(['SUPPORT.md'])})
    assert.equal(exempt.code, 0, exempt.out)
    assert.deepEqual(exempt.outputs, {state: 'success', risky: 'false', head: HEAD})
    const risky = run('review-gate.sh', {args: ['7'], env: lists, fixtures: fixtures(['scripts/release/sign.sh'])})
    assert.deepEqual(risky.outputs, {state: 'pending', risky: 'true', head: HEAD})
    const dry = run('review-gate.sh', {args: ['7'], env: {...lists, DRY_RUN: '1'}, fixtures: fixtures(['SUPPORT.md'])})
    assert.deepEqual(dry.outputs, {}, 'a dry run hands nothing on')
    assert.ok(existsSync(join(here, 'review-gate.sh')))
  } finally { rmSync(dir, {recursive: true, force: true}) }
})
