// Tests for review-gate.sh's "review by risk" rules. Each case runs the real script in DRY_RUN mode against a stub
// `gh` that serves one PR's record from fixture files, then checks the status it would set.
// Run: node --test .github/review-gate.test.mjs
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, cpSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter, join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const script = fileURLToPath(new URL('./review-gate.sh', import.meta.url))

// Serves repos/... reads from $FIX, one file per endpoint; a missing file reads as an empty listing. A path that
// matches $FAIL fails, like a GitHub API error. A POST is logged to $FIX/posts. The statuses listing is served from
// statuses-after.json, when there is one, from read $AFTER on (default the second): another status landed while the script worked.
// The POST numbered $POST_FAIL fails, logged as FAILED.
const stub = `#!/usr/bin/env bash
jq_q=''; path=''; method=GET; fields=''
while [ $# -gt 0 ]; do
  case $1 in
    api|--paginate) ;;
    --jq) jq_q=$2; shift ;;
    -X) method=$2; shift ;;
    -f) fields="$fields $2"; shift ;;
    -F|-H) shift ;;
    *) [ -z "$path" ] && path=$1 ;;
  esac; shift
done
p=\${path%%\\?*}
if [ -n "\${FAIL:-}" ] && [[ $p == *$FAIL* ]]; then echo "stub gh: failing $p" >&2; exit 1; fi
if [ "$method" = POST ]; then
  n=$(( $(cat "$FIX/posts" 2>/dev/null | wc -l) + 1 ))
  if [ "$n" = "\${POST_FAIL:-0}" ]; then echo "FAILED $p$fields" >>"$FIX/posts"; echo "stub gh: POST failed" >&2; exit 1; fi
  echo "POST $p$fields" >>"$FIX/posts"; exit 0
fi
if [[ $p == repos/*/git/ref/heads/* ]]; then
  echo read >>"$FIX/ref-reads"
  if [ -f "$FIX/ref-after.json" ] && [ "$(wc -l <"$FIX/ref-reads")" -ge "\${REF_AFTER:-2}" ]; then cp "$FIX/ref-after.json" "$FIX/ref.json"; fi
fi
if [[ $p =~ ^repos/[^/]+/[^/]+/pulls/[0-9]+$ ]]; then
  echo read >>"$FIX/pr-reads"
  if [ -f "$FIX/pr-after.json" ] && [ "$(wc -l <"$FIX/pr-reads")" -ge "\${PR_AFTER:-2}" ]; then cp "$FIX/pr-after.json" "$FIX/pr.json"; fi
fi
if [[ $p == repos/*/commits/*/statuses ]]; then
  echo "$p" >>"$FIX/status-endpoints"
  echo read >>"$FIX/status-reads"
  if [ -f "$FIX/statuses-after.json" ] && [ "$(wc -l <"$FIX/status-reads")" -ge "\${AFTER:-2}" ]; then cp "$FIX/statuses-after.json" "$FIX/statuses.json"; fi
fi
case $p in
  repos/*/git/ref/heads/*) f=ref.json ;;
  repos/*/actions/workflows/review.yml) f=workflow.json ;;
  repos/*/actions/runs/*/jobs) id=\${p%/jobs}; f=jobs-\${id##*/}.json ;;
  repos/*/actions/runs/*) f=run-\${p##*/}.json ;;
  repos/*/contents/.github/*)
    f=base-\${p##*/}; [ -f "$FIX/$f" ] || { echo "stub gh: HTTP 404 $p" >&2; exit 1; }
    cat "$FIX/$f"; exit 0 ;;
  repos/*/rules/branches/*) f=rules.json ;;
  repos/*/collaborators/*/permission) l=\${p#*/collaborators/}; f=role-\${l%/permission}.json ;;
  repos/*/compare/*) f=compare.json ;;
  repos/*/pulls/*/files) f=files.json ;;
  repos/*/pulls/*/commits) f=commits.json ;;
  repos/*/pulls/*/reviews) f=reviews.json ;;
  repos/*/pulls/*) f=pr.json ;;
  repos/*/pulls) f=pulls.json ;;
  repos/*/issues/*/events) f=events.json ;;
  repos/*/issues/*/comments) f=comments.json ;;
  repos/*/commits/*/statuses) f=statuses.json ;;
  repos/*/commits/*/check-suites) f=suites.json ;;
  *) echo "stub gh: unknown $path" >&2; exit 1 ;;
esac
if [ -f "$FIX/$f" ]; then d=$(cat "$FIX/$f")
else case $f in suites.json) d='{"check_suites":[]}';; *) d='[]';; esac; fi
if [ -n "$jq_q" ]; then jq -r "$jq_q" <<<"$d"; else printf '%s\\n' "$d"; fi
`

const dependabotMessage = (...types) => 'Bump the minor-and-patch group\n\n---\nupdated-dependencies:\n' +
  types.map((t, i) => `- dependency-name: Dep${i}\n  dependency-type: direct:production\n  update-type: ${t}\n`).join('') +
  '...\n\nSigned-off-by: dependabot[bot] <support@github.com>'

// A Dependabot commit as GitHub returns it: authored by dependabot[bot], committed and signed by GitHub (web-flow).
const dependabotCommit = (message = dependabotMessage('version-update:semver-patch'), overrides = {}) => ({
  author: {login: overrides.author ?? 'dependabot[bot]'},
  committer: {login: overrides.committer ?? 'web-flow'},
  commit: {message, verification: {verified: overrides.verified ?? true}},
})

// base is the PR's base branch (the default branch is main). rules is that branch's rulesets, and baseLists the
// lists it carries ({risky, exempt}), served through the contents API. The env lists stand for main's checkout.
// snapshotFiles and totalCommits are what GitHub's comparison of the PR's base and head commits holds; by default
// it agrees with the PR's own listings.
// post runs the script for real against the stub, which logs what it would set; statusAfter is the listing the
// stub serves from statuses read afterRead on (default the second).
function runGate({user = 'ctwoodwa', files, commits, commitCount = commits?.length ?? 0, comments, reviews, status, fail,
                  base = 'main', rules, baseLists = {}, snapshotFiles = files, totalCommits = commitCount,
                  post = false, statusAfter, afterRead = 2, postFail = 0, autoMerge = null, autoMergeAfter, events,
                  roles = {ctwoodwa: 'admin'}, native, prAfter, prAfterRead = 2, head = 'h1', baseSha = 'b1', prNumber = 1, repo = 'o/r', workflowId = 17,
                  refSha = baseSha, refAfter, refAfterRead = 2}) {
  const dir = mkdtempSync(join(tmpdir(), 'review-gate-'))
  try {
    const bin = join(dir, 'bin'); const fix = join(dir, 'fix'); mkdirSync(bin); mkdirSync(fix)
    writeFileSync(join(bin, 'gh'), stub); chmodSync(join(bin, 'gh'), 0o755)
    if (process.platform === 'win32') {
      writeFileSync(join(bin, 'jq'), '#!/usr/bin/env bash\nexec jq.exe --binary "$@"\n')
      chmodSync(join(bin, 'jq'), 0o755)
    }
    const pr = {state: 'open', draft: false, head: {sha: head, repo: {full_name: repo}},
                base: {ref: base, sha: baseSha, repo: {default_branch: 'main'}},
                user: {login: user}, changed_files: files.length, commits: commitCount, auto_merge: autoMerge}
    writeFileSync(join(fix, 'pr.json'), JSON.stringify(pr))
    writeFileSync(join(fix, 'ref.json'), JSON.stringify({object: {sha: refSha}}))
    if (refAfter !== undefined) writeFileSync(join(fix, 'ref-after.json'), JSON.stringify({object: {sha: refAfter}}))
    // autoMergeAfter is the auto-merge state every later read of the PR sees.
    // 'unreadable' serves a broken body, so the read fails.
    if (autoMergeAfter !== undefined) writeFileSync(join(fix, 'pr-after.json'),
      autoMergeAfter === 'unreadable' ? '{' : JSON.stringify({...pr, auto_merge: autoMergeAfter}))
    if (prAfter !== undefined) writeFileSync(join(fix, 'pr-after.json'),
      prAfter === 'unreadable' ? '{' : JSON.stringify({...pr, ...prAfter, base: {...pr.base, ...prAfter.base}, head: {...pr.head, ...prAfter.head}}))
    writeFileSync(join(fix, 'pulls.json'), JSON.stringify([{number: prNumber, head: {sha: head}}]))
    writeFileSync(join(fix, 'files.json'), JSON.stringify(files.map(filename => ({filename}))))
    writeFileSync(join(fix, 'compare.json'), JSON.stringify({files: snapshotFiles.map(filename => ({filename})),
      commits: commits ?? [], total_commits: totalCommits}))
    if (comments) writeFileSync(join(fix, 'comments.json'), JSON.stringify(comments))
    if (reviews) writeFileSync(join(fix, 'reviews.json'), JSON.stringify(reviews))
    if (events) writeFileSync(join(fix, 'events.json'), JSON.stringify(events))
    // roles is each person's role on the repository, as GitHub's permission read gives it; anyone not listed can't be read.
    for (const [login, role_name] of Object.entries(roles)) writeFileSync(join(fix, `role-${login}.json`), JSON.stringify({role_name}))
    // Statuses as the listing returns them, newest first; each was set by the workflows unless a case says otherwise.
    const asListed = list => JSON.stringify(list.map((s, i) => ({creator: {login: 'github-actions[bot]', type: 'Bot'},
      target_url: `https://github.com/${repo}/actions/runs/${s.id ?? i + 1}`, ...s})))
    writeFileSync(join(fix, 'workflow.json'), JSON.stringify({id: workflowId, path: '.github/workflows/review.yml'}))
    // Compatibility fixtures give each baseline verdict a native record. New provenance cases supply independent literals.
    for (const [i, s] of (status ?? []).entries()) {
      if (s.context !== 'claude-review') continue
      const id = s.id ?? i + 1
      const verdict = /^Claude review: (PASS|BLOCK|ESCALATE|HELD)/.exec(s.description ?? '')?.[1] ?? 'NONE'
      const branch = /, base (.*)\)$/.exec(s.description ?? '')?.[1] ?? base
      const sha = branch === base ? 'b1' : 'b2'
      const record = native === undefined ? nativeReview(id, verdict, sha) : typeof native === 'function' ? native(id) : native
      if (record?.run) writeFileSync(join(fix, `run-${id}.json`), JSON.stringify(record.run))
      if (record?.jobs) writeFileSync(join(fix, `jobs-${id}.json`), JSON.stringify(record.jobs))
    }
    if (status) writeFileSync(join(fix, 'statuses.json'), asListed(status))
    if (statusAfter) writeFileSync(join(fix, 'statuses-after.json'), asListed(statusAfter))
    if (rules) writeFileSync(join(fix, 'rules.json'), JSON.stringify(rules))
    if (baseLists.risky != null) writeFileSync(join(fix, 'base-review-risky-paths'), baseLists.risky)
    if (baseLists.exempt != null) writeFileSync(join(fix, 'base-review-exempt-paths'), baseLists.exempt)
    // Fixed lists, so the cases don't depend on what this repo's own lists hold today.
    writeFileSync(join(dir, 'risky'), 'Directory.Packages.props\npackage.json\nscripts/release/\n')
    writeFileSync(join(dir, 'exempt'), '# docs that nothing builds or gates on\nSUPPORT.md\ndocs/guide/\n!docs/guide/evidence.md\n')
    const r = spawnSync('bash', [script, String(prNumber)], {encoding: 'utf8', env: {
      ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, FIX: fix, FAIL: fail ?? '', AFTER: String(afterRead), POST_FAIL: String(postFail), PR_AFTER: String(prAfter === undefined ? 3 : prAfterRead), REF_AFTER: String(refAfterRead),
      GITHUB_OUTPUT: join(dir, 'outputs'), GITHUB_REPOSITORY: repo, DRY_RUN: post ? '' : '1', NO_GRAPHQL: '1',
      RISKY_LIST: join(dir, 'risky'), EXEMPT_LIST: join(dir, 'exempt')}})
    const m = new RegExp(`^PR ${prNumber} head ${head}: (\\w+): (.*) \\(claude=`, 'm').exec(r.stdout)
    let posts = []
    try { posts = readFileSync(join(fix, 'posts'), 'utf8').trim().split('\n') } catch {}
    let outputs = {}
    try { outputs = Object.fromEntries(readFileSync(join(dir, 'outputs'), 'utf8').trim().split('\n').map(row => row.split('='))) } catch {}
    let statusEndpoints = []
    try { statusEndpoints = readFileSync(join(fix, 'status-endpoints'), 'utf8').trim().split('\n') } catch {}
    return {code: r.status, state: m?.[1], desc: m?.[2], posts, outputs, statusEndpoints, out: r.stdout + r.stderr}
  } finally { rmSync(dir, {recursive: true, force: true}) }
}

const NEEDS_REVIEW = 'Waiting for one clean review from Claude, Codex or CodeRabbit'

test('a change only to exempt docs needs no review', () => {
  const g = runGate({files: ['SUPPORT.md', 'docs/guide/setup.md']})
  assert.equal(g.state, 'success', g.out)
  assert.equal(g.desc, 'No review needed: every change is on the review-exempt list')
})

test('one file off the exempt list, or one taken back out with !, means a review', () => {
  assert.equal(runGate({files: ['docs/guide/setup.md', 'src/App.cs']}).desc, NEEDS_REVIEW)
  assert.equal(runGate({files: ['docs/guide/evidence.md']}).desc, NEEDS_REVIEW)
})

test('an agent instruction file inside an exempt folder, at any depth or casing, means a review', () => {
  for (const f of ['docs/guide/AGENTS.md', 'docs/guide/deep/er/agents.md', 'docs/guide/AGENTS.override.md',
    'docs/guide/x/CLAUDE.md', 'docs/guide/CLAUDE.local.md']) {
    assert.equal(runGate({files: ['SUPPORT.md', f]}).desc, NEEDS_REVIEW, f)
  }
})

test('the exemption never applies to a risky path', () => {
  for (const f of ['.github/review-exempt-paths', '.github/workflows/verify.yml', 'scripts/release/sign.sh']) {
    const g = runGate({files: ['SUPPORT.md', f]})
    assert.equal(g.state, 'pending', `${f}: ${g.out}`)
    assert.equal(g.desc, NEEDS_REVIEW, f)
  }
})

test('a blocker still blocks an exempt change', () => {
  const g = runGate({files: ['SUPPORT.md'],
    status: [{context: 'claude-review', state: 'failure', updated_at: '2026-11-02T00:00:00Z', description: 'Claude review: BLOCK'}]})
  assert.equal(g.state, 'failure', g.out)
  assert.match(g.desc, /^Blocked: /)
})

// Codex's summary comment, with each review's verdict on head h1. A review given as null didn't run.
const codexState = ({code = null, security = null}) => {
  const review = v => v == null ? '&#123;"commit_sha":null,"status":null&#125;'
    : `&#123;"commit_sha":"h1","has_any_findings":${v === 'dirty'},"has_unresolved_findings":${v === 'dirty'},"status":"completed"&#125;`
  return [{user: {login: 'chatgpt-codex-connector[bot]'},
    body: `<!-- codex-review-state:v1 &#123;"code_review":${review(code)},"security_review":${review(security)}&#125; -->`}]
}
const claudeSays = (verdict, base = 'main') => [{context: 'claude-review', state: verdict === 'PASS' ? 'success' : 'failure',
  updated_at: '2026-11-02T00:00:00Z', description: `Claude review: ${verdict} (shadow, base ${base})`}]

// Synthetic positive protocol fixtures: T-1251 binding plus native source context fields.
// Their shape follows GitHub jobs responses; actual observed review runs below have no jobs and prove refusals only.
const nativeReview = (id = 1, verdict = 'PASS', base = 'b1', prNumber = 1) => ({
  run: {id, workflow_id: 17, path: '.github/workflows/review.yml', event: 'pull_request_target',
    head_branch: 'slice/example', head_sha: 'h1', repository: {id: 3, full_name: 'o/r'},
    head_repository: {id: 3, full_name: 'o/r'},
    pull_requests: [{number: prNumber, head: {sha: 'h1'}, base: {ref: 'main', sha: 'b1', repo: {id: 3}}}]},
  jobs: {jobs: [{run_id: id, steps: [{name: 'review-source ref=o/r/.github/workflows/review.yml@refs/heads/main sha=d4ac9553798bd202f8847a8e1ba8033beada9c6b event=pull_request_target', status: 'completed', conclusion: 'success'}, {name: `claude-review pr=${prNumber} head=h1 base=${base} verdict=${verdict}`,
    status: 'completed', conclusion: 'success'}]}]},
})
const provenanceCase = native => runGate({files: ['src/App.cs'], status: claudeSays('PASS'), native})
const refused = g => {
  assert.equal(g.state, 'failure', g.out)
  assert.equal(g.desc, 'Blocked: claude-review was not set by the review workflow', g.out)
}

test('provenance: another workflow’s status refuses', () => {
  const n = nativeReview(); n.run.workflow_id = 99; n.run.path = '.github/workflows/other.yml'
  refused(provenanceCase(n))
})
test('provenance: the genuine review workflow verdict passes', () => {
  const g = provenanceCase(nativeReview())
  assert.equal(g.state, 'success', g.out)
  assert.equal(g.desc, 'Passed by Claude')
})
test('provenance: a missing run refuses', () => refused(provenanceCase({})))
test('provenance: an unreadable run refuses', () => {
  refused(runGate({files: ['src/App.cs'], status: claudeSays('PASS'), native: nativeReview(), fail: 'actions/runs/1'}))
})
test('provenance: a status pointing at a real run but mismatching its native verdict refuses', () => {
  refused(provenanceCase(nativeReview(1, 'BLOCK')))
})
test('provenance: a default-branch workflow_dispatch verdict does not count', () => {
  const n = nativeReview(); n.run.event = 'workflow_dispatch'; n.run.head_branch = 'main'
  refused(provenanceCase(n))
})
test('provenance: a different PR, head, repository or unsupported event refuses', () => {
  for (const mutate of [n => n.run.pull_requests[0].number = 2, n => n.run.pull_requests[0].head.sha = 'h2',
    n => n.run.head_sha = 'h2', n => n.run.repository.full_name = 'other/repo', n => n.run.event = 'push',
    n => n.jobs.jobs[0].steps[1].name = 'claude-review pr=1 head=h2 base=b1 verdict=PASS']) {
    const n = nativeReview(); mutate(n); refused(provenanceCase(n))
  }
})
test('provenance: a genuine PASS for another base commit is stale', () => {
  const g = provenanceCase(nativeReview(1, 'PASS', 'b2'))
  assert.equal(g.state, 'pending', g.out)
  assert.match(g.desc, /current base/)
})
test('provenance: missing jobs and unfinished native verdicts refuse', () => {
  refused(provenanceCase({run: nativeReview().run}))
  const n = nativeReview(); n.jobs.jobs[0].steps[1].conclusion = null
  n.jobs.jobs[0].steps[1].status = 'in_progress'; refused(provenanceCase(n))
})

test('provenance: an authenticated BLOCK still holds when the review job fails', () => {
  const n = nativeReview(1, 'BLOCK'); n.run.status = 'completed'; n.run.conclusion = 'failure'
  const g = runGate({files: ['src/App.cs'], status: claudeSays('BLOCK'), native: n})
  assert.equal(g.state, 'failure', g.out)
  assert.equal(g.desc, 'Blocked: Claude review: BLOCK (shadow, base main)')
})
test('producer: native verdict binds scope PR, head and base before status posting and the gate wait', () => {
  const workflow = readFileSync(new URL('./workflows/review.yml', import.meta.url), 'utf8')
  const name = '      - name: claude-review pr=${{ steps.scope.outputs.pr }} head=${{ steps.scope.outputs.head_sha }} base=${{ steps.scope.outputs.base_sha }} verdict=${{ steps.verdict.outputs.native_verdict }}'
  const proof = workflow.indexOf(name)
  assert.ok(proof > workflow.indexOf('- name: Prepare the verdict'))
  assert.ok(proof < workflow.indexOf('- name: Record the verdict'))
  assert.match(workflow, /steps\.native_verdict\.outcome == 'success'/)
  assert.match(workflow, /st: \$\{\{ steps\.verdict\.outputs\.st \}\}/)
})

test('provenance: a malformed or foreign target URL refuses', () => {
  for (const target_url of ['1', 'https://github.com/other/repo/actions/runs/1', 'https://github.com/o/r/actions/runs/1?x=1']) {
    refused(runGate({files: ['src/App.cs'], status: claudeSays('PASS').map(s => ({...s, target_url})), native: nativeReview()}))
  }
})
test('permissions: Q39 grants actions read only to the gate job and preserves its existing rights', () => {
  const workflow = readFileSync(new URL('./workflows/review-gate.yml', import.meta.url), 'utf8')
  assert.match(workflow, /^permissions:\n  contents: read\n  pull-requests: read\n  statuses: write\n/m)
  assert.match(workflow, /^  gate:\n    permissions:\n      contents: read\n      pull-requests: read\n      statuses: write\n      actions: read\n/m)
  assert.equal((workflow.match(/actions: read/g) ?? []).length, 1)
})

test('provenance: a merge-group ref without default-branch source proof refuses', () => {
  const n = nativeReview(); n.run.event = 'merge_group'; n.run.head_branch = 'gh-readonly-queue/main/pr-1-b1'
  n.jobs.jobs[0].steps[0].name = 'review-source ref=o/r/.github/workflows/review.yml@refs/heads/main sha=d4ac9553798bd202f8847a8e1ba8033beada9c6b event=merge_group'
  refused(provenanceCase(n))
})
test('Q42: merge_group cannot mint a fresh verdict even with a matching default source and native marker', () => {
  const n = nativeReview(); n.run.event = 'merge_group'; n.run.head_branch = 'main'
  n.run.head_sha = 'd4ac9553798bd202f8847a8e1ba8033beada9c6b'
  n.jobs.jobs[0].steps[0].name = 'review-source ref=o/r/.github/workflows/review.yml@refs/heads/main sha=d4ac9553798bd202f8847a8e1ba8033beada9c6b event=merge_group'
  refused(provenanceCase(n))
})
test('provenance: missing source revision, wrong run identity and foreign job records refuse', () => {
  for (const mutate of [n => n.jobs.jobs[0].steps[0].name = 'review-source ref=o/r/.github/workflows/review.yml@refs/heads/main sha=missing event=pull_request_target', n => n.run.id = 2,
    n => n.jobs.jobs[0].run_id = 2]) {
    const n = nativeReview(); mutate(n); refused(provenanceCase(n))
  }
})

test('source: a nondefault PR target can use the trusted default-branch workflow', () => {
  const n = nativeReview(); n.run.pull_requests[0].base.ref = 'release/1.0'
  const g = runGate({files: ['src/App.cs'], base: 'release/1.0', status: claudeSays('PASS', 'release/1.0'), native: n})
  assert.equal(g.state, 'success', g.out); assert.equal(g.desc, 'Passed by Claude')
})
test('source: missing or mismatched native source refuses without a legacy exception', () => {
  for (const mutate of [n => n.jobs.jobs[0].steps.shift(),
    n => n.jobs.jobs[0].steps[0].name = 'review-source ref=o/r/.github/workflows/review.yml@refs/heads/feature sha=d4ac9553798bd202f8847a8e1ba8033beada9c6b event=pull_request_target',
    n => n.jobs.jobs[0].steps[0].name = 'review-source ref=o/r/.github/workflows/review.yml@refs/heads/main sha=unknown event=pull_request_target',
    n => n.jobs.jobs[0].steps[0].name = 'review-source ref=o/r/.github/workflows/review.yml@refs/heads/main sha=d4ac9553798bd202f8847a8e1ba8033beada9c6b event=workflow_dispatch',
    n => n.jobs.jobs[0].steps[0].conclusion = 'failure']) {
    const n = nativeReview(); mutate(n); refused(provenanceCase(n))
  }
})
test('source: a native source marker in another job cannot authenticate the verdict', () => {
  const n = nativeReview(); const source = n.jobs.jobs[0].steps.shift()
  n.jobs.jobs.push({run_id: 1, steps: [source]})
  refused(provenanceCase(n))
})
test('retarget: a dispatched PASS still refuses after a base change', () => {
  const n = nativeReview(); n.run.event = 'workflow_dispatch'
  refused(runGate({files: ['src/App.cs'], status: claudeSays('PASS'), native: n,
    events: [{event: 'base_ref_changed', created_at: '2026-11-01T00:00:00Z'}]}))
})
test('retarget: a fresh push-triggered PASS on the new head and exact base is accepted', () => {
  const n = nativeReview(); n.run.head_sha = 'h2'; n.run.pull_requests[0].head.sha = 'h2'
  n.jobs.jobs[0].steps[1].name = 'claude-review pr=1 head=h2 base=b1 verdict=PASS'
  const g = runGate({files: ['src/App.cs'], head: 'h2', status: claudeSays('PASS'), native: n,
    events: [{event: 'base_ref_changed', created_at: '2026-11-01T00:00:00Z'}]})
  assert.equal(g.state, 'success', g.out); assert.equal(g.desc, 'Passed by Claude')
})

// Allowlisted GET /actions/runs fields observed 2026-12-17, not workflow_run webhook fields.
// Both real review runs are startup failures with GET /jobs == []; they are refusal evidence, not native positives.
const observedRuns = [
  {id: 50029756101, workflow_id: 400757386, path: '.github/workflows/review.yml', event: 'pull_request_target',
    head_sha: 'c8add4654848392e109678479aef5c5d14740b5c', head_branch: 'slice/T-1251-platform-verdict-provenance',
    status: 'completed', conclusion: 'startup_failure', repository: {id: 1360463184, full_name: 'Harborline-Software/harborline-platform'},
    head_repository: {id: 1360463184, full_name: 'Harborline-Software/harborline-platform'},
    pull_requests: [{number: 708, head: {sha: 'c8add4654848392e109678479aef5c5d14740b5c'},
      base: {ref: 'main', sha: 'd4ac9553798bd202f8847a8e1ba8033beada9c6b', repo: {id: 1360463184}}}]},
  {id: 50026472487, workflow_id: 400757386, path: '.github/workflows/review.yml', event: 'pull_request_target',
    head_sha: '4199c93ab244eebbd366c1f2b636041c6691eab6', head_branch: 'slice/T-1251-platform-verdict-provenance',
    status: 'completed', conclusion: 'startup_failure', repository: {id: 1360463184, full_name: 'Harborline-Software/harborline-platform'},
    head_repository: {id: 1360463184, full_name: 'Harborline-Software/harborline-platform'},
    pull_requests: [{number: 708, head: {sha: 'c8add4654848392e109678479aef5c5d14740b5c'},
      base: {ref: 'main', sha: 'd4ac9553798bd202f8847a8e1ba8033beada9c6b', repo: {id: 1360463184}}}]},
]
for (const run of observedRuns) test(`REST oracle: observed review run ${run.id} has no native verdict and refuses`, () => {
  const g = runGate({files: ['src/App.cs'], head: 'c8add4654848392e109678479aef5c5d14740b5c',
    baseSha: 'd4ac9553798bd202f8847a8e1ba8033beada9c6b', prNumber: 708, repo: 'Harborline-Software/harborline-platform',
    workflowId: 400757386, status: claudeSays('PASS').map(s => ({...s, id: run.id})), native: {run, jobs: {jobs: []}}})
  refused(g)
})
test('REST oracle: a mutable nested PR head cannot replace the immutable run head', () => {
  const n = nativeReview(); n.run.head_sha = 'h0'
  // The older REST run above still points at the new nested head; even a matching claimed proof cannot override its old run head.
  refused(provenanceCase(n))
})

test('producer: source identity uses native workflow context before the verdict, never the PR target', () => {
  const workflow = readFileSync(new URL('./workflows/review.yml', import.meta.url), 'utf8')
  const source = '      - name: review-source ref=${{ github.workflow_ref }} sha=${{ github.workflow_sha }} event=${{ github.event_name }}'
  assert.ok(workflow.indexOf(source) > workflow.indexOf('- name: Prepare the verdict'))
  assert.ok(workflow.indexOf(source) < workflow.indexOf('- name: claude-review pr='))
  assert.match(workflow, /steps\.workflow_source\.outcome == 'success'/)
})
test('Q43: evidence workflows retain PR tests and add only main checks_requested queue tests', () => {
  for (const file of ['review-gate-tests.yml', 'review-gate-test.yml']) {
    const workflow = readFileSync(new URL('./workflows/' + file, import.meta.url), 'utf8')
    assert.match(workflow, /^on:\n  pull_request:\n/m)
    assert.doesNotMatch(workflow, /^  (?:push|workflow_dispatch|workflow_run):/m)
    assert.match(workflow, /^  merge_group:\n    types: \[checks_requested\]\n    branches: \[main\]/m)
    assert.match(workflow, /github\.event\.merge_group\.head_sha/)
    assert.match(workflow, /github\.event\.pull_request\.head\.sha/)
    assert.match(workflow, /test "\$\(git rev-parse HEAD\)" = "\$expected"/)
    assert.match(workflow, /queue-only/)
  }
})

function workflowRun(file, name) {
  const text = readFileSync(new URL('./workflows/' + file, import.meta.url), 'utf8')
  const step = text.split('      - name: ' + name + '\n')[1]?.split('\n      - ')[0]
  const script = step?.split('        run: |\n')[1]
  assert.ok(script, 'missing executable workflow step: ' + name)
  return script.replace(/^          /gm, '')
}

test('Q42: the native PR-target review binds exact source and event pair while the queue skips review', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-scope-'))
  try {
    const bin = join(dir, 'bin'); mkdirSync(bin)
    writeFileSync(join(dir, 'pr.json'), JSON.stringify({draft: false, user: {login: 'owner'},
      head: {sha: 'h1', repo: {full_name: 'o/r'}}, base: {ref: 'main', sha: 'b1'}}))
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\ncat "$FIX/pr.json"\n'); chmodSync(join(bin, 'gh'), 0o755)
    const script = workflowRun('review.yml', 'Decide whether this event gets a review')
    for (const [id, override, status, starts] of [
      ['native', {}, 0, true], ['queue', {EVENT: 'merge_group'}, 0, false],
      ['source', {SOURCE_REF: 'o/r/.github/workflows/review.yml@refs/heads/other'}, 1, false],
      ['head', {EVENT_HEAD: 'h2'}, 1, false], ['base', {EVENT_BASE: 'b2'}, 1, false],
    ]) {
      const output = join(dir, id + '.output')
      const run = spawnSync('bash', ['-e', '-c', script], {encoding: 'utf8', env: {...process.env,
        PATH: bin + delimiter + process.env.PATH, FIX: dir, EVENT: 'pull_request_target', PR: '1', HAS_TOKEN: 'true', ENFORCE: 'true',
        GITHUB_REPOSITORY: 'o/r', SOURCE_REF: 'o/r/.github/workflows/review.yml@refs/heads/main', SOURCE_SHA: '1'.repeat(40),
        DEFAULT_BRANCH: 'main', EVENT_HEAD: 'h1', EVENT_BASE: 'b1', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(dir, 'summary'), ...override}})
      assert.equal(run.status, status, id + run.stderr)
      const value = (() => {try {return readFileSync(output, 'utf8')} catch {return ''}})()
      assert.equal(/^run=true$/m.test(value), starts, id)
    }
  } finally {rmSync(dir, {recursive: true, force: true})}
})

for (const file of ['review-gate-test.yml', 'review-gate-tests.yml']) {
  for (const event of ['pull_request', 'merge_group']) test(`Q43: ${file} binds ${event} JUnit to its own SHA and attempt`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'review-event-'))
    try {
      const git = args => spawnSync('git', args, {cwd: dir, encoding: 'utf8'})
      assert.equal(git(['init', '-b', 'main']).status, 0)
      writeFileSync(join(dir, 'ordinary.txt'), 'ordinary evidence A'); assert.equal(git(['add', '.']).status, 0)
      assert.equal(git(['-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'ordinary evidence']).status, 0)
      const sha = git(['rev-parse', 'HEAD']).stdout.trim(), base = '2'.repeat(40)
      const env = {...process.env, TEST_EVENT: event, PR_HEAD: event === 'pull_request' ? sha : '', PR_BASE: event === 'pull_request' ? base : '',
        QUEUE_HEAD: event === 'merge_group' ? sha : '', QUEUE_BASE: event === 'merge_group' ? base : '',
        GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '401', GITHUB_RUN_ATTEMPT: '2',
        GITHUB_OUTPUT: join(dir, 'revision-output')}
      const script = workflowRun(file, 'Record the exact tested revision')
      const run = overrides => spawnSync('bash', ['-e', '-c', script], {cwd: dir, encoding: 'utf8', env: {...env, ...overrides}})
      const initial = run({}); assert.equal(initial.status, 0, initial.stderr)
      assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), `tested_sha=${sha}\n`)
      const revision = JSON.parse(readFileSync(join(dir, 'review-gate-results/revision.json')))
      assert.equal(revision.tested_commit, sha); assert.equal(revision.event, event)
      assert.equal(revision.scope, event === 'merge_group' ? 'queue-only' : 'pr-head')
      assert.equal(revision.pr_head, event === 'pull_request' ? sha : null)
      assert.equal(revision.pr_base, event === 'pull_request' ? base : null)
      assert.equal(revision.queue_head, event === 'merge_group' ? sha : null)
      assert.equal(revision.queue_base, event === 'merge_group' ? base : null)
      assert.equal(revision.run_id, '401'); assert.equal(revision.attempt, '2')
      writeFileSync(join(dir, 'review-gate-results/fixed.xml'), '<testsuite tests="1" failures="1"><testcase name="ordinary"><failure message="ordinary failure"/></testcase></testsuite>')
      const label = spawnSync('bash', ['-e', '-c', workflowRun(file, 'Label JUnit receipts with their tested event and revision')],
        {cwd: dir, encoding: 'utf8', env: {...env, VERIFIED_SHA: sha}})
      assert.equal(label.status, 0, label.stderr)
      const xml = readFileSync(join(dir, 'review-gate-results/fixed.xml'), 'utf8')
      assert.match(xml, /tests="1" failures="1"/); assert.match(xml, /<failure message="ordinary failure"/)
      assert.ok(xml.includes(`name="harborline.event" value="${event}"`))
      assert.ok(xml.includes(`name="harborline.tested_commit" value="${sha}"`))
      assert.ok(xml.includes('name="harborline.attempt" value="2"'))
      assert.ok(xml.includes('name="harborline.run_id" value="401"'))
      assert.notEqual(run(event === 'merge_group' ? {QUEUE_HEAD: '3'.repeat(40)} : {PR_HEAD: '3'.repeat(40)}).status, 0)
      assert.notEqual(run({TEST_EVENT: 'workflow_dispatch'}).status, 0)
      if (event === 'merge_group') assert.notEqual(run({QUEUE_HEAD: '', PR_HEAD: sha, PR_BASE: base}).status, 0)
    } finally {rmSync(dir, {recursive: true, force: true})}
  })
}

// The real Node reporter is the fixture producer; names and outcomes below are literal independent oracles.
for (const file of ['review-gate-test.yml', 'review-gate-tests.yml']) test(`Q43: ${file} labels every real Node testcase without changing failures or skips`, () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-real-junit-'))
  try {
    const git = args => spawnSync('git', args, {cwd: dir, encoding: 'utf8'})
    assert.equal(git(['init', '-b', 'main']).status, 0)
    writeFileSync(join(dir, 'ordinary.txt'), 'ordinary evidence A'); assert.equal(git(['add', '.']).status, 0)
    assert.equal(git(['-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'ordinary reporter fixture']).status, 0)
    const names = ['Q43 ordinary pass', 'Q43 ordinary assertion failure', 'Q43 ordinary thrown failure', 'Q43 ordinary skip']
    const fixture = join(dir, 'ordinary.test.mjs'), output = join(dir, 'review-gate-results')
    mkdirSync(output)
    writeFileSync(fixture, `import test from 'node:test';import assert from 'node:assert/strict';
test('Q43 ordinary pass',()=>assert.equal(1,1));
test('Q43 ordinary assertion failure',()=>assert.equal('ordinary A','ordinary B'));
test('Q43 ordinary thrown failure',()=>{throw Error('ordinary thrown failure')});
test.skip('Q43 ordinary skip',()=>{});`)
    const xml = join(output, 'node.xml')
    const childEnv = {...process.env}; delete childEnv.NODE_TEST_CONTEXT
    const run = spawnSync(process.execPath, ['--test', '--test-reporter=junit', '--test-reporter-destination=' + xml, fixture], {encoding: 'utf8', env: childEnv})
    assert.equal(run.status, 1, run.stderr)
    const inspect = () => {
      const r = spawnSync('python3', ['-c', `import json,xml.etree.ElementTree as x
r=x.parse('review-gate-results/node.xml').getroot()
cases=list(r.iter('testcase'))
labels={id(c):{p.get('name'):p.get('value') for p in s.findall('./properties/property')} for s in r.iter('testsuite') for c in s.findall('testcase')}
print(json.dumps({'cases':[{'name':c.get('name'),'attributes':c.attrib,'outcomes':[x.tostring(e,encoding='unicode') for e in c],'labels':labels.get(id(c),{})} for c in cases],'suites':[s.attrib for s in r.iter('testsuite')]}))`], {cwd: dir, encoding: 'utf8'})
      assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout)
    }
    const before = inspect().cases
    assert.deepEqual(before.map(c => c.name), names)
    assert.equal(new Set(before.map(c => c.name)).size, 4)
    assert.equal(before.filter(c => c.outcomes.some(x => x.startsWith('<failure'))).length, 2)
    assert.equal(before.filter(c => c.outcomes.some(x => x.startsWith('<skipped'))).length, 1)
    const sha = git(['rev-parse', 'HEAD']).stdout.trim()
    writeFileSync(join(output, 'revision.json'), JSON.stringify({tested_commit: sha, event: 'pull_request', run_id: '401', attempt: '2'}))
    const env = {...process.env, VERIFIED_SHA: sha, TEST_EVENT: 'pull_request', GITHUB_RUN_ID: '401', GITHUB_RUN_ATTEMPT: '2'}
    const label = overrides => spawnSync('bash', ['-e', '-c', workflowRun(file, 'Label JUnit receipts with their tested event and revision')],
      {cwd: dir, encoding: 'utf8', env: {...env, ...overrides}})
    const labeled = label({}); assert.equal(labeled.status, 0, labeled.stderr)
    const labeledReport = inspect(), after = labeledReport.cases
    assert.equal(labeledReport.suites[0].tests, '4'); assert.equal(labeledReport.suites[0].failures, '2')
    assert.equal(labeledReport.suites[0].errors, '0'); assert.equal(labeledReport.suites[0].skipped, '1')
    assert.deepEqual(after.map(({labels, ...c}) => c), before.map(({labels, ...c}) => c))
    for (const c of after) assert.deepEqual(c.labels, {'harborline.tested_commit': sha, 'harborline.event': 'pull_request',
      'harborline.run_id': '401', 'harborline.attempt': '2'})
    assert.notEqual(label({VERIFIED_SHA: '2'.repeat(40)}).status, 0, 'mismatched verified SHA must refuse labelling')
    writeFileSync(xml, '<testsuites><group><testcase name="ordinary orphan"/></group></testsuites>')
    const orphan = label({}); assert.notEqual(orphan.status, 0)
    assert.match(orphan.stderr, /Unlabelled testcase/)
  } finally {rmSync(dir, {recursive: true, force: true})}
})

test('Q43: revision verification guards all tests labels and upload while genuine test failures still upload', () => {
  for (const file of ['review-gate-test.yml', 'review-gate-tests.yml']) {
    const text = readFileSync(new URL('./workflows/' + file, import.meta.url), 'utf8')
    assert.match(text, /name: Record the exact tested revision\n        id: revision/)
    assert.match(text, /name: Label JUnit receipts with their tested event and revision\n        id: junit/)
    const select = (name, revision, junit, earlierFailure = false) => {
      const step = text.split('      - name: ' + name + '\n')[1]?.split('\n      - ')[0]
      assert.ok(step, name)
      let expression = /^        if: (.+)$/m.exec(step)?.[1]
      assert.ok(expression, name + ' must explicitly depend on verified revision')
      // GitHub implicitly adds success() unless the condition supplies a status function.
      if (earlierFailure && !expression.includes('always()')) return false
      expression = expression.replaceAll('always()', 'true').replaceAll('steps.revision.outcome', JSON.stringify(revision))
        .replaceAll('steps.junit.outcome', JSON.stringify(junit))
      assert.doesNotMatch(expression, /steps\.|github\./)
      return Function('return (' + expression + ')')()
    }
    const steps = ['Test the review-gate rules', ...(file === 'review-gate-test.yml' ? ['Test verdict recording'] : []),
      'Label JUnit receipts with their tested event and revision', 'Preserve named test results']
    for (const revision of ['failure', 'skipped']) for (const step of steps) assert.equal(select(step, revision, 'success'), false, file + step)
    // These conditions use always() where prior test failure must not hide a genuine failed testcase receipt.
    assert.equal(select('Label JUnit receipts with their tested event and revision', 'success', 'skipped', true), true)
    assert.equal(select('Preserve named test results', 'success', 'success', true), true)
    if (file === 'review-gate-test.yml') assert.equal(select('Test verdict recording', 'success', 'skipped', true), true)
    assert.equal(select('Preserve named test results', 'success', 'failure'), false)
    assert.equal(select('Preserve named test results', 'success', 'skipped'), false)
  }
})

// ADR-0159: a Claude BLOCK holds the PR; an ESCALATE makes it risky, so it passes once Codex's security review is clean
// and one reviewer passed it.
test('a Claude BLOCK blocks even when Codex passed both reviews', () => {
  const g = runGate({files: ['src/App.cs'], status: claudeSays('BLOCK'), comments: codexState({code: 'clean', security: 'clean'})})
  assert.equal(g.state, 'failure', g.out)
  assert.equal(g.desc, 'Blocked: Claude review: BLOCK (shadow, base main)')
})

test('a Claude ESCALATE with no other review waits for one clean review', () => {
  const g = runGate({files: ['src/App.cs'], status: claudeSays('ESCALATE')})
  assert.equal(g.state, 'pending', g.out)
  assert.equal(g.desc, NEEDS_REVIEW)
  assert.match(g.out, /risky=true/)
})

test('a Claude ESCALATE passes once Codex passes both its code and security reviews', () => {
  const g = runGate({files: ['src/App.cs'], status: claudeSays('ESCALATE'), comments: codexState({code: 'clean', security: 'clean'})})
  assert.equal(g.state, 'success', g.out)
  assert.equal(g.desc, 'Passed by Codex; Claude escalated, Codex security review clean')
  // risky=true is what keeps the auto-merge job from arming an escalated PR.
  assert.match(g.out, /risky=true/)
})

test('a Claude ESCALATE with a clean pass but no clean Codex security review waits for that review', () => {
  // CodeRabbit's approval on this head is the clean pass; Codex's security review hasn't run.
  const approved = [{user: {login: 'coderabbitai[bot]'}, commit_id: 'h1', state: 'APPROVED', submitted_at: '2026-11-02T00:00:00Z'}]
  const g = runGate({files: ['src/App.cs'], status: claudeSays('ESCALATE'), reviews: approved})
  assert.equal(g.state, 'pending', g.out)
  assert.equal(g.desc, 'Passed by CodeRabbit; a risky change also needs a clean Codex security review')
  // With it clean, the approval carries the PR.
  const h = runGate({files: ['src/App.cs'], status: claudeSays('ESCALATE'), reviews: approved,
    comments: codexState({security: 'clean'})})
  assert.equal(h.state, 'success', h.out)
  assert.equal(h.desc, 'Passed by CodeRabbit; Claude escalated, Codex security review clean')
  assert.match(h.out, /risky=true/)
})

// ADR-0159 decision 4: an escalated PR lands only when a person queues it. Auto-merge an app turned on before Claude
// escalated would land it anyway, so the gate holds it (Fable on platform 492). GitHub records who turned it on.
const armedBy = (login, type) => ({enabled_by: {login, type}, merge_method: 'squash'})
test('a Claude ESCALATE holds a PR that an app armed for auto-merge', () => {
  const g = runGate({files: ['src/App.cs'], status: claudeSays('ESCALATE'), comments: codexState({code: 'clean', security: 'clean'}),
    autoMerge: armedBy('harborline-merge[bot]', 'Bot')})
  assert.equal(g.state, 'failure', g.out)
  assert.equal(g.desc, 'Blocked: Claude escalated after harborline-merge[bot] armed auto-merge; turn it off and queue the PR yourself')
  // With no record of who turned it on, the PR is held too.
  const h = runGate({files: ['src/App.cs'], status: claudeSays('ESCALATE'), comments: codexState({code: 'clean', security: 'clean'}),
    autoMerge: {merge_method: 'squash'}})
  assert.equal(h.state, 'failure', h.out)
  assert.equal(h.desc, 'Blocked: Claude escalated after an unnamed account armed auto-merge; turn it off and queue the PR yourself')
})

test('a Claude ESCALATE passes when a person turned auto-merge on', () => {
  const g = runGate({files: ['src/App.cs'], status: claudeSays('ESCALATE'), comments: codexState({code: 'clean', security: 'clean'}),
    autoMerge: armedBy('ctwoodwa', 'User')})
  assert.equal(g.state, 'success', g.out)
  assert.equal(g.desc, 'Passed by Codex; Claude escalated, Codex security review clean')
})

// Codex security review on app #98: GitHub lets anyone with write access arm auto-merge, so a person counts only
// with the admin or maintain role, and a role that can't be read holds the PR.
test('a Claude ESCALATE holds a PR that a person without the maintain role armed', () => {
  const comments = codexState({code: 'clean', security: 'clean'})
  const escalated = {files: ['src/App.cs'], status: claudeSays('ESCALATE'), comments}
  const g = runGate({...escalated, autoMerge: armedBy('helper', 'User'), roles: {helper: 'write'}})
  assert.equal(g.state, 'failure', g.out)
  assert.equal(g.desc, 'Blocked: Claude escalated after helper armed auto-merge; turn it off and queue the PR yourself')
  const unread = runGate({...escalated, autoMerge: armedBy('helper', 'User'), roles: {}})
  assert.equal(unread.state, 'failure', unread.out)
  const failing = runGate({...escalated, autoMerge: armedBy('ctwoodwa', 'User'), fail: 'collaborators'})
  assert.equal(failing.state, 'failure', failing.out)
  const maintainer = runGate({...escalated, autoMerge: armedBy('keeper', 'User'), roles: {keeper: 'maintain'}})
  assert.equal(maintainer.state, 'success', maintainer.out)
  // A Claude PASS doesn't look at who armed it.
  const passed = runGate({files: ['src/App.cs'], status: claudeSays('PASS'), autoMerge: armedBy('helper', 'User'), roles: {}})
  assert.equal(passed.state, 'success', passed.out)
})

test('auto-merge an app armed does not hold a PR Claude passed', () => {
  const g = runGate({files: ['src/App.cs'], status: claudeSays('PASS'), autoMerge: armedBy('harborline-merge[bot]', 'Bot')})
  assert.equal(g.state, 'success', g.out)
  assert.equal(g.desc, 'Passed by Claude')
})

test('a Claude ESCALATE with open Codex security findings blocks', () => {
  const g = runGate({files: ['src/App.cs'], status: claudeSays('ESCALATE'), comments: codexState({code: 'clean', security: 'dirty'})})
  assert.equal(g.state, 'failure', g.out)
  assert.equal(g.desc, 'Blocked: Codex security review has open findings')
})

// Codex on App #98: an earlier version of the review workflow could post an ESCALATE over a BLOCK on the same head, so
// the gate reads back to the last PASS. Only the workflow's own failures count; an error (no verdict) says nothing.
test('a Claude ESCALATE over an earlier BLOCK or HELD on the same head still blocks', () => {
  const clean = codexState({code: 'clean', security: 'clean'})
  for (const earlier of ['BLOCK', 'HELD']) {
    const g = runGate({files: ['src/App.cs'], comments: clean, status: [...claudeAt(3, 'ESCALATE'), ...claudeAt(2, earlier)]})
    assert.equal(g.state, 'failure', `${earlier}: ${g.out}`)
    assert.equal(g.desc, `Blocked: an earlier Claude verdict on this head still holds: Claude review: ${earlier} (shadow, base main)`)
  }
  // A PASS after the BLOCK cleared it, a BLOCK someone else set never counted, and an error carries no verdict.
  for (const [name, history] of [
    ['PASS after BLOCK', [...claudeAt(3, 'ESCALATE'), ...claudeAt(2, 'PASS'), ...claudeAt(1, 'BLOCK')]],
    ['forged BLOCK', [...claudeAt(3, 'ESCALATE'), ...claudeAt(2, 'BLOCK').map(s => ({...s, creator: {login: 'ctwoodwa'}}))]],
    ['error', [...claudeAt(3, 'ESCALATE'), {context: 'claude-review', id: 2, state: 'error', updated_at: '2026-11-02T00:00:00Z',
      description: 'Claude review: no verdict'}]],
  ]) {
    const g = runGate({files: ['src/App.cs'], comments: clean, status: history})
    assert.equal(g.state, 'success', `${name}: ${g.out}`)
    assert.equal(g.desc, 'Passed by Codex; Claude escalated, Codex security review clean', name)
  }
})

test('Q42: a base tip move cannot release a previous BLOCK under ESCALATE', () => {
  const status = [...claudeAt(3, 'ESCALATE'), ...claudeAt(2, 'PASS'), ...claudeAt(1, 'BLOCK')]
  const g = runGate({files: ['src/App.cs'], baseSha: 'b2', status,
    comments: codexState({code: 'clean', security: 'clean'}),
    native: id => nativeReview(id, id === 3 ? 'ESCALATE' : id === 2 ? 'PASS' : 'BLOCK', id === 3 ? 'b2' : 'b1')})
  assert.equal(g.state, 'failure', g.out)
  assert.match(g.desc, /earlier Claude verdict.*BLOCK/)
})

// Q47 freshness is independent of another reviewer's pass; expected outcomes come from Control 7fb4bd065.
test('Q47: stale PASS or escalation cannot clear freshness with clean Codex reviews', () => {
  for (const verdict of ['PASS', 'ESCALATE']) {
    const g = runGate({files: ['src/App.cs'], baseSha: 'b2', status: claudeSays(verdict),
      comments: codexState({code: 'clean', security: 'clean'}), native: nativeReview(1, verdict, 'b1')})
    assert.notEqual(g.state, 'success', g.out)
    assert.match(g.desc, /current base|current pair/)
  }
})

test('Q47: an authenticated current pair clears freshness but stale native PASS cannot clear BLOCK or HELD', () => {
  for (const earlier of ['BLOCK', 'HELD']) {
    const g = runGate({files: ['src/App.cs'], baseSha: 'b2',
      status: [...claudeAt(3, 'ESCALATE'), ...claudeAt(2, 'PASS'), ...claudeAt(1, earlier)],
      comments: codexState({code: 'clean', security: 'clean'}),
      native: id => nativeReview(id, id === 3 ? 'ESCALATE' : id === 2 ? 'PASS' : earlier, id === 3 ? 'b2' : 'b1')})
    assert.equal(g.state, 'failure', g.out)
    assert.match(g.desc, new RegExp('earlier Claude verdict.*' + earlier))
  }
  for (const verdict of ['PASS', 'ESCALATE']) {
    const g = runGate({files: ['src/App.cs'], baseSha: 'b2', status: [...claudeAt(2, verdict), ...claudeAt(1, 'ESCALATE')],
      comments: codexState({code: 'clean', security: 'clean'}),
      native: id => nativeReview(id, id === 2 ? verdict : 'ESCALATE', id === 2 ? 'b2' : 'b1')})
    assert.equal(g.state, 'success', g.out)
  }
})

// Q48/Q49 owner rulings: PR 1 and PR 2 deliberately share h1, but their native verdict identities remain distinct.
test('Q48: an authenticated PASS for PR 2 cannot approve PR 1 on the same head', () => {
  const g = runGate({prNumber: 1, head: 'h1', files: ['src/App.cs'], status: claudeAt(2, 'PASS'),
    native: nativeReview(2, 'PASS', 'b1', 2)})
  assert.equal(g.state, 'pending', g.out)
  assert.equal(g.desc, 'Waiting for one clean review from Claude, Codex or CodeRabbit')
})

test('Q48: an authenticated PASS for PR 2 cannot clear PR 1 BLOCK or HELD on their shared head', () => {
  for (const adverse of ['BLOCK', 'HELD']) {
    const g = runGate({prNumber: 1, head: 'h1', files: ['src/App.cs'], status: [...claudeAt(2, 'PASS'), ...claudeAt(1, adverse)],
      comments: codexState({code: 'clean', security: 'clean'}),
      native: id => id === 2 ? nativeReview(2, 'PASS', 'b1', 2) : nativeReview(1, adverse, 'b1', 1)})
    assert.equal(g.state, 'failure', g.out)
    assert.match(g.desc, new RegExp(adverse))
  }
})

test('Q48: uncertain different-PR origin and dispatched PASS still fail closed', () => {
  for (const mutate of [n => n.jobs.jobs[0].steps.shift(), n => n.run.pull_requests[0].number = 1,
    n => n.run.event = 'workflow_dispatch', n => n.jobs.jobs[0].steps.push({
      name: 'claude-review pr=1 head=h1 base=b1 verdict=PASS', status: 'completed', conclusion: 'success'})]) {
    const n = nativeReview(2, 'PASS', 'b1', 2); mutate(n)
    refused(runGate({prNumber: 1, head: 'h1', files: ['SUPPORT.md'], status: claudeAt(2, 'PASS'), native: n}))
  }
})

// The real historical run 50026472487 keeps its event head while its nested PR head advances.
// These are synthetic native positives, not a claim that the startup-failed observed run produced a verdict.
test('Q48: PR 2 moving after the shared head cannot invalidate its proven historical PASS for PR 1', () => {
  const historical = nativeReview(2, 'PASS', 'b2', 2)
  historical.run.pull_requests[0].head.sha = 'h2'
  const g = runGate({prNumber: 1, head: 'h1', files: ['src/App.cs'],
    status: [...claudeAt(2, 'PASS'), ...claudeAt(1, 'ESCALATE')],
    comments: codexState({code: 'clean', security: 'clean'}),
    native: id => id === 2 ? historical : nativeReview(1, 'ESCALATE', 'b1', 1)})
  assert.equal(g.state, 'success', g.out)
  assert.equal(g.desc, 'Passed by Codex; Claude escalated, Codex security review clean')
})

test('Q48: historical other-PR PASS still requires an unambiguous repository association', () => {
  for (const mutate of [n => n.run.pull_requests = [], n => n.run.pull_requests[0].number = 3,
    n => n.run.pull_requests[0].base.repo.id = 99, n => n.run.pull_requests.push({...n.run.pull_requests[0], base: {repo: {id: 99}}}),
    n => n.run.repository.id = null, n => n.run.head_sha = 'h2',
    n => n.jobs.jobs[0].steps[1].name = 'claude-review pr=2 head=h2 base=b2 verdict=PASS']) {
    const n = nativeReview(2, 'PASS', 'b2', 2); n.run.pull_requests[0].head.sha = 'h2'; mutate(n)
    refused(runGate({prNumber: 1, head: 'h1', files: ['SUPPORT.md'], status: claudeAt(2, 'PASS'), native: n}))
  }
})

test('Q48: historical other-PR PASS cannot substitute unproved or split-job source and verdict markers', () => {
  for (const mutate of [n => n.jobs.jobs[0].steps.shift(),
    n => n.jobs.jobs.push({run_id: 2, steps: [n.jobs.jobs[0].steps.pop()]}),
    n => n.jobs.jobs[0].steps.push({name: 'review-source ref=o/r/.github/workflows/review.yml@refs/heads/main sha=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb event=pull_request_target', status: 'completed', conclusion: 'success'}),
    n => n.jobs.jobs[0].steps.push({name: 'claude-review pr=3 head=h1 base=b2 verdict=PASS', status: 'completed', conclusion: 'success'}),
    n => n.run.event = 'workflow_dispatch']) {
    const n = nativeReview(2, 'PASS', 'b2', 2); n.run.pull_requests[0].head.sha = 'h2'; mutate(n)
    refused(runGate({prNumber: 1, head: 'h1', files: ['SUPPORT.md'], status: claudeAt(2, 'PASS'), native: n}))
  }
})

test('Q48: same-PR mutable-head and exact-base requirements remain intact', () => {
  const moved = nativeReview(1, 'PASS', 'b1', 1); moved.run.pull_requests[0].head.sha = 'h2'
  refused(provenanceCase(moved))
  const stale = runGate({files: ['src/App.cs'], baseSha: 'b2', status: claudeSays('PASS'), native: nativeReview(1, 'PASS', 'b1', 1),
    comments: codexState({code: 'clean', security: 'clean'})})
  assert.equal(stale.state, 'pending', stale.out)
  assert.match(stale.desc, /current base/)
})

test('Q48: only the other PR PASS is excluded and raw status race detection remains active', () => {
  const status = [...claudeAt(2, 'PASS'), ...claudeAt(1, 'ESCALATE')]
  const args = {prNumber: 1, head: 'h1', files: ['src/App.cs'], status, post: true,
    comments: codexState({code: 'clean', security: 'clean'}),
    native: id => id === 2 ? nativeReview(2, 'PASS', 'b1', 2) : nativeReview(1, 'ESCALATE', 'b1', 1)}
  const stable = runGate(args)
  assert.equal(stable.state, 'success', stable.out)
  assert.equal(stable.posts.length, 1, stable.out)
  assert.equal(stable.outputs.state, 'success', stable.out)
  const changed = runGate({...args, statusAfter: [...claudeAt(3, 'PASS'), ...status]})
  assert.deepEqual(changed.posts, [], changed.out)
  assert.deepEqual(changed.outputs, {}, changed.out)
  for (const verdict of ['BLOCK', 'HELD', 'ESCALATE']) {
    refused(runGate({files: ['SUPPORT.md'], status: claudeSays(verdict), native: nativeReview(1, verdict, 'b1', 2)}))
  }
})

test('Q49: an authenticated stale same-PR PASS alone preserves a non-risky live exemption without review credit', () => {
  const g = runGate({files: ['SUPPORT.md'], baseSha: 'b2', status: claudeSays('PASS'), native: nativeReview(1, 'PASS', 'b1', 1)})
  assert.equal(g.state, 'success', g.out)
  assert.equal(g.desc, 'No review needed: every change is on the review-exempt list')
  assert.doesNotMatch(g.desc, /Passed by Claude/)
})

test('Q49: the same authenticated stale PASS still holds review-required or risky changes under Q47', () => {
  for (const files of [['src/App.cs'], ['.github/workflows/ordinary.yml']]) {
    const g = runGate({files, baseSha: 'b2', status: claudeSays('PASS'), native: nativeReview(1, 'PASS', 'b1', 1),
      comments: codexState({code: 'clean', security: 'clean'})})
    assert.equal(g.state, 'pending', g.out)
    assert.match(g.desc, /current base/)
  }
})

test('Q49: stale PASS cannot exempt adverse or uncertain history', () => {
  for (const earlier of ['BLOCK', 'HELD', 'ESCALATE']) {
    const g = runGate({files: ['SUPPORT.md'], baseSha: 'b2', status: [...claudeAt(2, 'PASS'), ...claudeAt(1, earlier)],
      native: id => nativeReview(id, id === 2 ? 'PASS' : earlier, 'b1', 1)})
    assert.notEqual(g.state, 'success', g.out)
  }
  const missing = runGate({files: ['SUPPORT.md'], baseSha: 'b2', status: [...claudeAt(2, 'PASS'), ...claudeAt(1, 'PASS')],
    native: id => id === 2 ? nativeReview(2, 'PASS', 'b1', 1) : {}})
  refused(missing)
  const unknown = runGate({files: ['SUPPORT.md'], baseSha: 'b2', status: [...claudeAt(2, 'PASS'),
    {context: 'claude-review', id: 1, state: 'error', description: 'Claude review: no verdict'}], native: nativeReview(2, 'PASS', 'b1', 1)})
  assert.notEqual(unknown.state, 'success', unknown.out)
  const unreadable = runGate({files: ['SUPPORT.md'], status: claudeSays('PASS'), fail: 'commits/h1/statuses'})
  assert.notEqual(unreadable.code, 0, unreadable.out)
})

test('Q49: uncertain history beyond an older current PASS still prevents the stale-PASS exception', () => {
  const g = runGate({files: ['SUPPORT.md'], baseSha: 'b2', status: [...claudeAt(3, 'PASS'), ...claudeAt(2, 'PASS'),
    {context: 'claude-review', id: 1, state: 'error', description: 'Claude review: no verdict'}],
    native: id => nativeReview(id, 'PASS', id === 2 ? 'b2' : 'b1', 1)})
  assert.equal(g.state, 'pending', g.out)
  assert.match(g.desc, /current base/)
})

test('Q49: the stale-PASS exemption still verifies the live head and base before publication', () => {
  for (const prAfter of [{base: {sha: 'b3'}}, {head: {sha: 'h2'}}, 'unreadable']) {
    const g = runGate({files: ['SUPPORT.md'], baseSha: 'b2', status: claudeSays('PASS'),
      native: nativeReview(1, 'PASS', 'b1', 1), post: true, prAfter})
    assert.deepEqual(g.posts.map(row => /state=(\w+)/.exec(row)?.[1]), ['pending'], g.out)
    assert.equal(g.outputs.state, 'pending', g.out)
  }
})

// Fable on platform #492: a PASS given to another PR with the same head, for another base, lands on top of this PR's
// verdicts. It clears nothing, so the gate reads past it, whatever the standing verdict is.
test('a Claude PASS for another base clears no BLOCK or ESCALATE beneath it', () => {
  const clean = codexState({code: 'clean', security: 'clean'})
  const at = (id, verdict, base = 'main') => claudeSays(verdict, base).map(s => ({...s, id}))
  const passBlock = runGate({files: ['src/App.cs'], comments: clean, status: [...at(2, 'PASS', 'develop'), ...at(1, 'BLOCK')]})
  assert.equal(passBlock.state, 'failure', passBlock.out)
  assert.equal(passBlock.desc, 'Blocked: an earlier Claude verdict on this head still holds: Claude review: BLOCK (shadow, base main)')
  const escPassBlock = runGate({files: ['src/App.cs'], comments: clean,
    status: [...at(3, 'ESCALATE'), ...at(2, 'PASS', 'develop'), ...at(1, 'BLOCK')]})
  assert.equal(escPassBlock.state, 'failure', escPassBlock.out)
  assert.equal(escPassBlock.desc, 'Blocked: an earlier Claude verdict on this head still holds: Claude review: BLOCK (shadow, base main)')
  // The escalation beneath a PASS for another base still makes the PR risky, so auto-merge stays off.
  const passEsc = runGate({prNumber: 1, head: 'h1', files: ['src/App.cs'], comments: clean,
    status: [...at(2, 'PASS', 'develop'), ...at(1, 'ESCALATE')],
    native: id => id === 2 ? nativeReview(2, 'PASS', 'b2', 2) : nativeReview(1, 'ESCALATE', 'b1', 1)})
  assert.equal(passEsc.state, 'success', passEsc.out)
  assert.equal(passEsc.desc, 'Passed by Codex; Claude escalated, Codex security review clean')
  assert.match(passEsc.out, /risky=true/)
  // A BLOCK beneath a run with no verdict still holds, and its whole description is named, | and all.
  const errorBlock = runGate({files: ['src/App.cs'], comments: clean, status: [
    {context: 'claude-review', id: 2, state: 'error', updated_at: '2026-11-02T00:00:00Z', description: 'Claude review: no verdict'},
    ...at(1, 'BLOCK', 'a|b')]})
  assert.equal(errorBlock.state, 'failure', errorBlock.out)
  assert.equal(errorBlock.desc, 'Blocked: an earlier Claude verdict on this head still holds: Claude review: BLOCK (shadow, base a|b)')
  // A PASS for this base, over the same, clears it.
  const cleared = runGate({files: ['src/App.cs'], comments: clean, status: [...at(3, 'PASS'), ...at(2, 'PASS', 'develop'), ...at(1, 'BLOCK')]})
  assert.equal(cleared.state, 'success', cleared.out)
  assert.doesNotMatch(cleared.out, /risky=true/)
})

// Claude review on api #497: an ESCALATE, like a pass, speaks only for the base it reviewed.
test('a Claude ESCALATE given for another base, or before a retarget, blocks until the new base is reviewed', () => {
  const clean = codexState({code: 'clean', security: 'clean'})
  const other = runGate({files: ['src/App.cs'], comments: clean, status: claudeSays('ESCALATE', 'develop')})
  assert.equal(other.state, 'failure', other.out)
  assert.equal(other.desc, 'Blocked: Claude escalated on an earlier base; waiting for a review of the current base')
  assert.match(other.out, /risky=true/)
  const retargeted = runGate({files: ['src/App.cs'], status: claudeSays('ESCALATE'),
    events: [{event: 'base_ref_changed', created_at: '2026-11-03T00:00:00Z'}]})
  assert.equal(retargeted.state, 'failure', retargeted.out)
  assert.equal(retargeted.desc, 'Blocked: Claude escalated on an earlier base; waiting for a review of the current base')
})

// Codex on App #98: the review workflow sets a new claude-review, resets review-gate to pending, then starts a gate run.
// A run that read the statuses before those writes must not leave its pass standing for a verdict it never read.
const gateIs = (id, state, description) => ({context: 'review-gate', id, state, updated_at: '2026-11-02T00:00:00Z', description})
const claudeAt = (id, verdict) => claudeSays(verdict).map(s => ({...s, id}))
const posted = g => g.posts.map(l => /state=(\w+)/.exec(l)?.[1])

test('publication: a same-branch base SHA move before publication never posts success', () => {
  const g = runGate({files: ['src/App.cs'], status: claudeSays('PASS'), post: true, prAfter: {base: {sha: 'b2'}}})
  assert.deepEqual(posted(g), ['pending'], g.out)
  assert.equal(g.outputs.state, 'pending', g.out)
})
test('publication: a head move or retarget before publication never posts success', () => {
  for (const prAfter of [{head: {sha: 'h2'}}, {base: {ref: 'release'}}]) {
    const g = runGate({files: ['src/App.cs'], status: claudeSays('PASS'), post: true, prAfter})
    assert.deepEqual(posted(g), ['pending'], g.out)
    assert.equal(g.outputs.state, 'pending', g.out)
  }
})
test('publication: a same-branch base SHA move after publication takes success back', () => {
  const g = runGate({files: ['src/App.cs'], status: claudeSays('PASS'), post: true,
    prAfter: {base: {sha: 'b2'}}, prAfterRead: 3})
  assert.deepEqual(posted(g), ['success', 'pending'], g.out)
  assert.equal(g.outputs.state, 'pending', g.out)
})
test('publication: an unreadable PR snapshot before or after publication refuses success', () => {
  for (const prAfterRead of [2, 3]) {
    const g = runGate({files: ['src/App.cs'], status: claudeSays('PASS'), post: true, prAfter: 'unreadable', prAfterRead})
    assert.deepEqual(posted(g), prAfterRead === 2 ? ['pending'] : ['success', 'pending'], g.out)
    assert.equal(g.outputs.state, 'pending', g.out)
  }
})
test('publication: an unchanged standing pass is rechecked before emitting success', () => {
  const g = runGate({files: ['src/App.cs'], status: [...claudeAt(1, 'PASS'), gateIs(2, 'success', 'pr=1 base=b1; Passed by Claude')],
    post: true, prAfter: {base: {sha: 'b2'}}, prAfterRead: 3})
  assert.deepEqual(posted(g), ['pending'], g.out)
  assert.equal(g.outputs.state, 'pending', g.out)
})

test('Q50 producer: a lagging PR base or unreadable ref holds even an otherwise exempt change', () => {
  for (const options of [{refSha: 'b2'}, {fail: 'git/ref/heads/'}]) {
    const g = runGate({files: ['SUPPORT.md'], post: true, ...options})
    assert.equal(g.state, 'pending', g.out)
    assert.deepEqual(posted(g), ['pending'], g.out)
    assert.equal(g.outputs.state, 'pending', g.out)
  }
})

test('Q50 producer: moving live main is checked before publication and after success', () => {
  for (const refAfterRead of [2, 3]) {
    const g = runGate({files: ['SUPPORT.md'], post: true, refAfter: 'b2', refAfterRead})
    assert.deepEqual(posted(g), refAfterRead === 2 ? ['pending'] : ['success', 'pending'], g.out)
    assert.equal(g.outputs.state, 'pending', g.out)
  }
})

test('Q50 producer: a mismatched live ref does not erase an existing adverse verdict', () => {
  for (const options of [{refSha: 'b2'}, {fail: 'git/ref/heads/'}]) {
    const g = runGate({files: ['SUPPORT.md'], status: claudeSays('BLOCK'), ...options})
    assert.equal(g.state, 'failure', g.out)
    assert.match(g.desc, /Claude review: BLOCK/)
  }
})

for (const [reviewer, code, rabbit, expected] of [
  ['Codex', 'clean', false, 'Passed by Codex; Claude escalated, Codex security review clean'],
  ['CodeRabbit', null, true, 'Passed by CodeRabbit; Claude escalated, Codex security review clean'],
  ['Codex and CodeRabbit', 'clean', true, 'Passed by Codex CodeRabbit; Claude escalated, Codex security review clean'],
]) test(`Q53 producer: full ${reviewer} escalation text is posted to the exact full reviewed commit`, () => {
  const head = 'a'.repeat(40), base = 'b'.repeat(40)
  const native = nativeReview(1, 'ESCALATE', base, 708)
  native.run.head_sha = head; native.run.pull_requests[0].head.sha = head
  native.jobs.jobs[0].steps[1].name = `claude-review pr=708 head=${head} base=${base} verdict=ESCALATE`
  const comments = codexState({code, security: 'clean'}).map(c => ({...c, body: c.body.replaceAll('"h1"', '"' + head + '"')}))
  const reviews = rabbit ? [{user: {login: 'coderabbitai[bot]'}, commit_id: head, state: 'APPROVED', submitted_at: '2026-11-02T00:00:00Z'}] : []
  const g = runGate({files: ['src/App.cs'], prNumber: 708, head, baseSha: base, native, post: true,
    status: claudeSays('ESCALATE'), comments, reviews})
  assert.equal(g.state, 'success', g.out)
  assert.equal(g.posts.length, 1, g.out)
  assert.ok(g.posts[0].startsWith(`POST repos/o/r/statuses/${head} state=success context=review-gate `), g.out)
  const description = / description=(.*?) target_url=/.exec(g.posts[0])?.[1]
  assert.equal(description, `pr=708 base=${base}; ${expected}`)
  assert.ok(description.length <= 140, 'GitHub commit-status description limit')
  assert.ok(g.statusEndpoints.length > 0)
  assert.ok(g.statusEndpoints.every(p => p === `repos/o/r/commits/${head}/statuses`), JSON.stringify(g.statusEndpoints))
})

test('Q50 producer: the emitted 140-character pair proof preserves the existing review workflow escalation answer', () => {
  const head = 'a'.repeat(40), base = 'b'.repeat(40)
  const native = nativeReview(1, 'ESCALATE', base, 1)
  native.run.head_sha = head; native.run.pull_requests[0].head.sha = head
  native.jobs.jobs[0].steps[1].name = `claude-review pr=1 head=${head} base=${base} verdict=ESCALATE`
  const comments = codexState({code: 'clean', security: 'clean'}).map(c => ({...c, body: c.body.replaceAll('"h1"', '"' + head + '"')}))
  const g = runGate({files: ['src/App.cs'], head, baseSha: base, native, post: true, status: claudeSays('ESCALATE'), comments,
    reviews: [{user: {login: 'coderabbitai[bot]'}, commit_id: head, state: 'APPROVED', submitted_at: '2026-11-02T00:00:00Z'}]})
  assert.equal(g.state, 'success', g.out)
  assert.equal(g.desc, 'Passed by Codex CodeRabbit; Claude escalated, Codex security review clean')
  const description = / description=(.*?) target_url=/.exec(g.posts.find(p => p.includes('state=success')) ?? '')?.[1]
  assert.equal(description, `pr=1 base=${base}; Passed by Codex CodeRabbit; Claude escalated, Codex security review clean`)
  assert.ok(description.length <= 140, 'GitHub commit-status description limit')
  const dir = mkdtempSync(join(tmpdir(), 'review-bound-escalation-'))
  try {
    const bin = join(dir, 'bin'); mkdirSync(bin)
    // Only the network boundary and wall-clock wait are mocked; execute the existing workflow consumer verbatim.
    writeFileSync(join(bin, 'gh'), '#!/usr/bin/env bash\nif [ "$1" = workflow ]; then echo DISPATCH >>"$FIX/consumer-calls"; exit 0; fi\nif [ "$1" = api ] && [ "$2" = -X ]; then echo POST >>"$FIX/consumer-calls"; echo 100; exit 0; fi\n' + stub)
    writeFileSync(join(bin, 'sleep'), '#!/usr/bin/env bash\nexit 0\n')
    chmodSync(join(bin, 'gh'), 0o755); chmodSync(join(bin, 'sleep'), 0o755)
    writeFileSync(join(dir, 'pr.json'), JSON.stringify({state: 'open', draft: false, head: {sha: head}, base: {ref: 'main', sha: base}}))
    writeFileSync(join(dir, 'ref.json'), JSON.stringify({object: {sha: base}}))
    writeFileSync(join(dir, 'rules.json'), JSON.stringify([{type: 'required_status_checks', parameters: {required_status_checks: [{context: 'review-gate'}]}}]))
    writeFileSync(join(dir, 'statuses.json'), JSON.stringify([{context: 'review-gate', id: 101, state: 'success', creator: {login: 'github-actions[bot]'}, description}]))
    const script = workflowRun('review.yml', 'Record the verdict').replaceAll('${{ github.event.repository.default_branch }}', 'main')
    const consumed = spawnSync('bash', ['-e', '-c', script], {cwd: dir, encoding: 'utf8', env: {...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH}`, FIX: dir, GH_TOKEN: 'fixture', GITHUB_REPOSITORY: 'o/r',
      GITHUB_EVENT_NAME: 'pull_request_target', GITHUB_WORKFLOW_REF: 'o/r/.github/workflows/review.yml@refs/heads/main',
      GITHUB_SERVER_URL: 'https://github.com', GITHUB_RUN_ID: '9', PR: '1', HEAD_SHA: head, BASE_REF: 'main', BASE_SHA: base,
      verdict: 'ESCALATE', st: 'failure', desc: 'Claude review: ESCALATE (enforced, base main)', mode: 'enforced', held_before: 'false'}})
    assert.equal(consumed.status, 0, consumed.stdout + consumed.stderr)
    assert.match(description, /Claude escalated/)
    assert.equal(readFileSync(join(dir, 'status-reads'), 'utf8').trim().split('\n').length, 1, 'the actual answer is consumed on its first read')
  } finally {rmSync(dir, {recursive: true, force: true})}
})

test('the gate posts its pass when nothing changed while it read the PR', () => {
  const status = [...claudeAt(1, 'PASS'), gateIs(2, 'pending', 'Waiting')]
  const g = runGate({files: ['src/App.cs'], status, post: true})
  assert.equal(g.code, 0, g.out)
  assert.deepEqual(posted(g), ['success'], g.out)
})

test('a gate run that read an earlier verdict posts nothing once a new verdict and the reset land', () => {
  const status = [...claudeAt(1, 'PASS'), gateIs(2, 'pending', 'Waiting')]
  const statusAfter = [...claudeAt(3, 'ESCALATE'), gateIs(4, 'pending', 'Waiting for review-gate to read the latest Claude review')]
  const g = runGate({files: ['src/App.cs'], status, statusAfter, post: true})
  assert.equal(g.code, 0, g.out)
  assert.deepEqual(g.posts, [], g.out)
  assert.match(g.out, /review-gate left as it is/)
})

test('a gate run takes its pass back when a new verdict lands between its check and its post', () => {
  const status = [...claudeAt(1, 'PASS'), gateIs(2, 'pending', 'Waiting')]
  // The check (second read) still sees what the run read; the read after the post (third) sees the new verdict.
  const statusAfter = [...claudeAt(3, 'ESCALATE'), gateIs(2, 'pending', 'Waiting')]
  const g = runGate({files: ['src/App.cs'], status, statusAfter, afterRead: 3, post: true})
  assert.equal(g.code, 0, g.out)
  assert.deepEqual(posted(g), ['success', 'pending'], g.out)
  assert.match(g.posts[1], /The Claude review changed while review-gate read it/)
})

// Claude review on App #98: when taking the pass back fails, the gate errors rather than leave the pass standing.
test('a gate run whose take-back fails sets review-gate to error', () => {
  const status = [...claudeAt(1, 'PASS'), gateIs(2, 'pending', 'Waiting')]
  const statusAfter = [...claudeAt(3, 'ESCALATE'), gateIs(2, 'pending', 'Waiting')]
  const g = runGate({files: ['src/App.cs'], status, statusAfter, afterRead: 3, post: true, postFail: 2})
  assert.notEqual(g.code, 0, g.out)
  assert.deepEqual(posted(g), ['success', 'pending', 'error'], g.out)
  assert.match(g.posts[2], /review-gate could not finish/)
})

// Claude review on App #98: runs of one PR cancel the older one, which can still post as it goes. A newer run posts its
// hold over a review-gate that changed under an unchanged claude-review, so an older run's pass doesn't stand.
test('a gate run posts a hold over a status another gate run set while the Claude review stayed the same', () => {
  const status = [...claudeAt(1, 'ESCALATE'), gateIs(2, 'pending', 'Waiting')]
  const statusAfter = [...claudeAt(1, 'ESCALATE'), gateIs(5, 'success', 'Passed by Codex; Claude escalated, Codex security review clean')]
  const g = runGate({files: ['src/App.cs'], status, statusAfter, post: true, comments: codexState({code: 'clean', security: 'dirty'})})
  assert.equal(g.code, 0, g.out)
  assert.deepEqual(posted(g), ['failure'], g.out)
})

// Codex on platform #492: nothing says which gate run is newer, so a run never posts a pass over a review-gate another
// run set while it read the PR; that status may be a newer run's hold. The sweep settles it.
test('a gate run posts no pass over a status another gate run set while the Claude review stayed the same', () => {
  const g = runGate({files: ['src/App.cs'], post: true, status: [...claudeAt(1, 'PASS'), gateIs(2, 'success', 'Passed by Claude')],
    statusAfter: [...claudeAt(1, 'PASS'), gateIs(5, 'failure', 'Blocked: Claude escalated on an earlier base')]})
  assert.equal(g.code, 0, g.out)
  assert.deepEqual(g.posts, [], g.out)
  assert.match(g.out, /review-gate left as it is: another gate run set it/)
})

// CodeRabbit on api #497: an app that arms auto-merge on an escalated PR after the gate read the PR would have it
// merge on the gate's pass, so after posting the pass the gate reads the PR again and takes the pass back.
test('an escalated pass is taken back when an app arms auto-merge while the gate reads the PR', () => {
  const comments = codexState({code: 'clean', security: 'clean'})
  const status = [...claudeAt(1, 'ESCALATE'), gateIs(2, 'pending', 'Waiting')]
  const app = {enabled_by: {login: 'merge-app[bot]', type: 'Bot'}}
  const g = runGate({files: ['src/App.cs'], status, comments, post: true, autoMergeAfter: app})
  assert.equal(g.code, 0, g.out)
  assert.deepEqual(posted(g), ['success', 'failure'], g.out)
  assert.match(g.posts[1], /Claude escalated after merge-app\[bot\] armed auto-merge/)
  // A person arming it, or nobody, leaves the pass standing; a PR that can't be read again counts as armed.
  const person = {enabled_by: {login: 'ctwoodwa', type: 'User'}}
  assert.deepEqual(posted(runGate({files: ['src/App.cs'], status, comments, post: true, autoMergeAfter: person})), ['success'])
  assert.deepEqual(posted(runGate({files: ['src/App.cs'], status, comments, post: true, autoMergeAfter: null})), ['success'])
  const lost = runGate({files: ['src/App.cs'], status, comments, post: true, autoMergeAfter: 'unreadable'})
  assert.deepEqual(posted(lost), ['success', 'failure'], lost.out)
  // A person without the maintain role arming it takes the pass back too (Codex security review on app #98).
  const helper = {enabled_by: {login: 'helper', type: 'User'}}
  const h = runGate({files: ['src/App.cs'], status, comments, post: true, autoMergeAfter: helper, roles: {helper: 'write'}})
  assert.deepEqual(posted(h), ['success', 'failure'], h.out)
  assert.match(h.posts[1], /Claude escalated after helper armed auto-merge/)
})

// Claude review on api #497: the gate reads each status as one line, so a line break in a description, here in a
// review-gate status someone posted, must not read as a Claude PASS from the workflow.
test('a line break in a status description cannot pass for a Claude verdict', () => {
  const forged = {context: 'review-gate', id: 9, state: 'pending', updated_at: '2026-11-03T00:00:00Z', creator: {login: 'ctwoodwa'},
    description: 'x\nclaude-review|success|2026-11-03T00:00:00Z|github-actions[bot]|8|Claude review: PASS (shadow, base main)'}
  const g = runGate({files: ['src/App.cs'], comments: codexState({code: 'clean', security: 'clean'}),
    status: [forged, ...claudeAt(1, 'BLOCK')]})
  assert.equal(g.state, 'failure', g.out)
  assert.equal(g.desc, 'Blocked: Claude review: BLOCK (shadow, base main)')
})

// Claude review on Platform #492: an ESCALATE run that can't read the earlier verdict posts HELD rather than nothing.
test('a Claude HELD blocks even when Codex passed both reviews', () => {
  // The description review.yml writes, which has ESCALATE inside it; the verdict is read by position, so it stays HELD.
  const held = 'Claude review: HELD (ESCALATE, earlier verdict unreadable; shadow, base main)'
  const status = [{context: 'claude-review', state: 'failure', updated_at: '2026-11-02T00:00:00Z', description: held}]
  const g = runGate({files: ['src/App.cs'], status, comments: codexState({code: 'clean', security: 'clean'})})
  assert.equal(g.state, 'failure', g.out)
  assert.equal(g.desc, `Blocked: ${held}`)
})

// Fable risky-change pass on Platform #492: the description carries the base branch, so the verdict is read by position.
test('a Claude BLOCK into a branch whose name contains ESCALATE still blocks', () => {
  const base = {base: 'release/ESCALATE-fix', rules: [{type: 'pull_request'}], baseLists: {risky: 'scripts/release/\n'}}
  const g = runGate({...base, files: ['src/App.cs'], status: claudeSays('BLOCK', 'release/ESCALATE-fix'),
    comments: codexState({code: 'clean', security: 'clean'})})
  assert.equal(g.state, 'failure', g.out)
  assert.equal(g.desc, 'Blocked: Claude review: BLOCK (shadow, base release/ESCALATE-fix)')
  assert.match(g.out, /risky=false/)
  // A PASS into that branch is a pass, not an escalation.
  const p = runGate({...base, files: ['src/App.cs'], status: claudeSays('PASS', 'release/ESCALATE-fix')})
  assert.equal(p.state, 'success', p.out)
  assert.equal(p.desc, 'Passed by Claude')
  assert.match(p.out, /risky=false/)
})

test('a Claude verdict set by anyone but the review workflow blocks', () => {
  for (const verdict of ['ESCALATE', 'PASS']) {
    const g = runGate({files: ['src/App.cs'], comments: codexState({code: 'clean', security: 'clean'}),
      status: claudeSays(verdict).map(s => ({...s, creator: {login: 'ctwoodwa'}}))})
    assert.equal(g.state, 'failure', `${verdict}: ${g.out}`)
    assert.equal(g.desc, 'Blocked: claude-review was not set by the review workflow', verdict)
  }
  // Only the newest claude-review counts: a workflow BLOCK set after a forged PASS still blocks as a BLOCK.
  const later = runGate({files: ['src/App.cs'], status: [...claudeSays('BLOCK'),
    ...claudeSays('PASS').map(s => ({...s, creator: {login: 'ctwoodwa'}}))]})
  assert.equal(later.desc, 'Blocked: Claude review: BLOCK (shadow, base main)', later.out)
})

test('a Claude ESCALATE on an exempt-only change still waits for a review', () => {
  const g = runGate({files: ['SUPPORT.md'], status: claudeSays('ESCALATE')})
  assert.equal(g.state, 'pending', g.out)
  assert.equal(g.desc, NEEDS_REVIEW)
  assert.match(g.out, /risky=true/)
})

// Fable on platform #492: an ESCALATE beneath a PASS for another base still makes the PR risky, even one given before a
// retarget, so an exempt change still waits for a review and is never armed for auto-merge.
test('a Claude ESCALATE beneath a PASS for another base still makes an exempt change wait for a review', () => {
  const g = runGate({files: ['SUPPORT.md'], status: [...claudeAt(2, 'PASS').map(s => ({...s, description: 'Claude review: PASS (shadow, base develop)'})),
    ...claudeAt(1, 'ESCALATE')], events: [{event: 'base_ref_changed', created_at: '2026-11-03T00:00:00Z'}]})
  assert.equal(g.state, 'pending', g.out)
  assert.equal(g.desc, 'Waiting for a clean review of the current base (Claude reviewed an earlier one)')
  assert.match(g.out, /risky=true/)
})

test('a Claude ESCALATE needs a clean Codex security review, not one with resolved findings', () => {
  // Resolved findings are not a clean review: CodeRabbit's pass stands, but the security review is still owed.
  const approved = [{user: {login: 'coderabbitai[bot]'}, commit_id: 'h1', state: 'APPROVED', submitted_at: '2026-11-02T00:00:00Z'}]
  const resolved = codexState({security: 'clean'})
  resolved[0].body = resolved[0].body.replace('"has_any_findings":false', '"has_any_findings":true')
  const g = runGate({files: ['src/App.cs'], status: claudeSays('ESCALATE'), reviews: approved, comments: resolved})
  assert.equal(g.state, 'pending', g.out)
  assert.equal(g.desc, 'Passed by CodeRabbit; a risky change also needs a clean Codex security review')
})

test('a Claude failure with no verdict in its description still blocks', () => {
  const g = runGate({files: ['src/App.cs'], comments: codexState({code: 'clean', security: 'clean'}),
    status: [{context: 'claude-review', state: 'failure', updated_at: '2026-11-02T00:00:00Z', description: ''}]})
  assert.equal(g.state, 'failure', g.out)
  assert.equal(g.desc, 'Blocked: Claude review: not PASS')
})

test('a PR into a protected branch other than the default gets no exemption, but is judged by its risky list', () => {
  // Codex security finding on Platform #398: a pass sits on the head commit, so one minted against one protected base
  // would stand after a retarget to another. Only the default branch grants one.
  const protectedBase = {base: 'release', rules: [{type: 'pull_request'}],
                         baseLists: {risky: 'docs/guide/\n', exempt: 'docs/release-notes/\n'}}
  const g = runGate({...protectedBase, files: ['docs/release-notes/1.2.md']})
  assert.equal(g.desc, NEEDS_REVIEW, g.out)
  assert.match(g.out, /no review exemption: base release is not main/)
  assert.match(g.out, /risky=false/)
  // main's exempt list doesn't apply there either.
  assert.equal(runGate({...protectedBase, files: ['SUPPORT.md']}).desc, NEEDS_REVIEW)
  const bot = runGate({...protectedBase, user: 'dependabot[bot]', files: ['src/App.csproj'], commits: [dependabotCommit()]})
  assert.equal(bot.desc, NEEDS_REVIEW, bot.out)
  // The base's own risky list still applies.
  assert.match(runGate({...protectedBase, files: ['docs/guide/setup.md']}).out, /risky=true/)
})

test('a PR into an unprotected branch gets no exemption and is judged by main\'s risky list', () => {
  // Codex security finding on App #88: a pass minted against an unprotected base stays on the head after a retarget.
  const opts = {base: 'feature', rules: [], baseLists: {risky: 'docs/guide/\n', exempt: 'src/\n'}}
  const doc = runGate({...opts, files: ['docs/guide/setup.md']})
  assert.equal(doc.desc, NEEDS_REVIEW, doc.out)
  assert.match(doc.out, /risky=false/)
  assert.equal(runGate({...opts, files: ['src/App.cs']}).desc, NEEDS_REVIEW)
  const bot = runGate({...opts, user: 'dependabot[bot]', files: ['src/App.csproj'], commits: [dependabotCommit()]})
  assert.equal(bot.desc, NEEDS_REVIEW, bot.out)
})

test('a Dependabot patch or minor update of a file that is not risky needs no review', () => {
  const g = runGate({user: 'dependabot[bot]', files: ['src/App.csproj'],
    commits: [dependabotCommit(dependabotMessage('version-update:semver-patch', 'version-update:semver-minor'))]})
  assert.equal(g.state, 'success', g.out)
  assert.equal(g.desc, 'No review needed: a Dependabot patch or minor update')
})

test('a Dependabot bump of a risky path needs a review and the security review, even with Codex security clean', () => {
  for (const f of ['.github/workflows/verify.yml', 'Directory.Packages.props', 'package.json']) {
    const g = runGate({user: 'dependabot[bot]', files: [f], commits: [dependabotCommit()]})
    assert.equal(g.desc, NEEDS_REVIEW, `${f}: ${g.out}`)
  }
  const clean = '<!-- codex-review-state:v1 &#123;"code_review":&#123;"commit_sha":null,"status":null&#125;,' +
    '"security_review":&#123;"commit_sha":"h1","has_any_findings":false,"has_unresolved_findings":false,"status":"completed"&#125;&#125; -->'
  const g = runGate({user: 'dependabot[bot]', files: ['.github/workflows/verify.yml'], commits: [dependabotCommit()],
    comments: [{user: {login: 'chatgpt-codex-connector[bot]'}, body: clean}]})
  assert.equal(g.state, 'pending', g.out)
  assert.equal(g.desc, NEEDS_REVIEW)
})

test('a commit someone else pushed under Dependabot\'s name means a review', () => {
  // Signed with the pusher's own verified key: Dependabot is still the author, but GitHub is not the committer.
  const g = runGate({user: 'dependabot[bot]', files: ['src/App.csproj'],
    commits: [dependabotCommit(), dependabotCommit(undefined, {committer: 'someone'})]})
  assert.equal(g.desc, NEEDS_REVIEW, g.out)
})

test('an unverified, human-written, major or untyped Dependabot update means a review', () => {
  const cases = {
    unverified: [dependabotCommit(undefined, {verified: false})],
    'extra human commit': [dependabotCommit(), {author: {login: 'ctwoodwa'}, committer: {login: 'ctwoodwa'},
                                                commit: {message: 'fix', verification: {verified: true}}}],
    major: [dependabotCommit(dependabotMessage('version-update:semver-patch', 'version-update:semver-major'))],
    'no update-type': [dependabotCommit('Bump x (security)')],
    'one commit with no update-type': [dependabotCommit(), dependabotCommit('Bump x (security)')],
  }
  for (const [name, commits] of Object.entries(cases)) {
    assert.equal(runGate({user: 'dependabot[bot]', files: ['src/App.csproj'], commits}).desc, NEEDS_REVIEW, name)
  }
})

test('a Dependabot PR with more commits than GitHub listed means a review', () => {
  // The commits listing stops at 250; an unlisted commit could be anyone's.
  const commits = Array.from({length: 250}, () => dependabotCommit())
  assert.equal(runGate({user: 'dependabot[bot]', files: ['src/App.csproj'], commits}).state, 'success')
  const g = runGate({user: 'dependabot[bot]', files: ['src/App.csproj'], commits, commitCount: 251})
  assert.equal(g.desc, NEEDS_REVIEW, g.out)
  const s = runGate({user: 'dependabot[bot]', files: ['src/App.csproj'], commits, totalCommits: 251})
  assert.equal(s.desc, NEEDS_REVIEW, s.out)
})

test('a PR not opened by Dependabot gets no Dependabot exemption', () => {
  assert.equal(runGate({files: ['src/App.csproj'], commits: [dependabotCommit()]}).desc, NEEDS_REVIEW)
})

test('an exemption is judged from the base and head commits, so a listing that doesn\'t match them grants none', () => {
  // Codex security finding on App #88: the files are listed by PR number after the head is read, so a push in between
  // could swap them. GitHub's comparison of the recorded commits must list the same files.
  const docs = ['docs/guide/setup.md']
  assert.equal(runGate({files: docs}).state, 'success')
  const swapped = runGate({files: docs, snapshotFiles: [...docs, 'src/App.cs']})
  assert.equal(swapped.desc, NEEDS_REVIEW, swapped.out)
  assert.match(swapped.out, /don't match the comparison/)
  assert.equal(runGate({files: docs, snapshotFiles: ['src/App.cs']}).desc, NEEDS_REVIEW)
  const failed = runGate({files: docs, fail: 'compare'})
  assert.equal(failed.code, 0, failed.out)
  assert.equal(failed.desc, NEEDS_REVIEW, failed.out)
  assert.match(failed.out, /could not compare/)
  const bot = runGate({user: 'dependabot[bot]', files: ['src/App.csproj'], commits: [dependabotCommit()], fail: 'compare'})
  assert.equal(bot.desc, NEEDS_REVIEW, bot.out)
})

test('a PR bigger than the comparison can list gets no exemption', () => {
  const docs = n => Array.from({length: n}, (_, i) => `docs/guide/page${i}.md`)
  assert.equal(runGate({files: docs(300)}).state, 'success')
  const big = runGate({files: docs(301)})
  assert.equal(big.state, 'pending', big.out)
  assert.match(big.desc, /^Waiting for a clean review/)
})

test('nothing on this repo\'s exempt list is risky', () => {
  const read = name => readFileSync(new URL(name, import.meta.url), 'utf8').split('\n')
    .map(l => l.replace(/#.*/, '').trim()).filter(Boolean)
  const exempt = read('./review-exempt-paths').filter(l => !l.startsWith('!'))
  const risky = read('./review-risky-paths')
  const pattern = new RegExp(/^RISKY=\$\{RISKY_PATHS:-'([^']+)'\}/m.exec(readFileSync(script, 'utf8'))[1])
  for (const e of exempt) {
    assert.ok(!pattern.test(e), `${e} matches the risky pattern`)
    for (const r of risky) assert.ok(!(e === r || (r.endsWith('/') && e.startsWith(r)) || (e.endsWith('/') && r.startsWith(e))),
      `${e} overlaps risky ${r}`)
  }
})

for (const [file, first, last] of [
  ['review-gate.test.sh', "run 'main: a change under a listed path is risky' risky=true FILES=\"$listed\"", 'protection lookup fails: the gate fails'],
  ['review-record.test.sh', "run 'shadow PASS is recorded as success' pass PASS ENFORCE=", 'the base name is encoded in the rules path'],
]) {
  test(`JUnit accounting: ${file} keeps a passing final assertion after an earlier failure`, () => {
    const directory = mkdtempSync(join(tmpdir(), 'review-junit-'))
    try {
      cpSync(fileURLToPath(new URL('.', import.meta.url)), join(directory, '.github'), {recursive: true})
      const path = join(directory, '.github/tests', file)
      const source = readFileSync(path, 'utf8'); assert.ok(source.includes(first + '\n'))
      writeFileSync(path, source.replace(first + '\n', first + '\nfailures=$((failures + 1))\n'))
      const report = join(directory, 'report.xml')
      const run = spawnSync('bash', [path], {encoding: 'utf8', env: {...process.env, JUNIT_REPORT: report}})
      assert.equal(run.status, 1, run.stdout + run.stderr)
      const xml = readFileSync(report, 'utf8')
      assert.equal((xml.match(/<failure /g) ?? []).length, 1, xml)
      assert.match(xml, /<testsuite [^>]*failures="1"/)
      const final = xml.split('<testcase ').find(entry => entry.includes(`name="${last}"`))
      assert.ok(final, xml); assert.doesNotMatch(final.split('</testcase>')[0], /<failure/)
    } finally { rmSync(directory, {recursive: true, force: true}) }
  })
  test(`JUnit accounting: ${file} attributes an unexpected exit to its active case`, () => {
    const directory = mkdtempSync(join(tmpdir(), 'review-junit-'))
    try {
      cpSync(fileURLToPath(new URL('.', import.meta.url)), join(directory, '.github'), {recursive: true})
      const path = join(directory, '.github/tests', file)
      const source = readFileSync(path, 'utf8'); assert.ok(source.includes(first + '\n'))
      writeFileSync(path, source.replace(first + '\n', first + '\nexit 7\n'))
      const report = join(directory, 'report.xml')
      const run = spawnSync('bash', [path], {encoding: 'utf8', env: {...process.env, JUNIT_REPORT: report}})
      assert.equal(run.status, 7, run.stdout + run.stderr)
      const xml = readFileSync(report, 'utf8')
      assert.equal((xml.match(/<failure /g) ?? []).length, 1, xml)
      assert.match(xml, /<testsuite [^>]*tests="1" failures="1"/)
    } finally { rmSync(directory, {recursive: true, force: true}) }
  })
}
