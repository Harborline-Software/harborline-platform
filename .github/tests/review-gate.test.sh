#!/usr/bin/env bash
# Tests for .github/review-gate.sh's risky-path rules: which list judges a PR, and that a PR can't swap it out.
# Runs the real script in dry-run mode against a stand-in `gh` that serves one PR. Needs bash and jq.
# Usage: bash .github/tests/review-gate.test.sh
set -euo pipefail

gate=$(cd "$(dirname "$0")/.." && pwd)/review-gate.sh
work=$(mktemp -d)
# Optional execution-derived JUnit: assertions after a run belong to that named case until the next run.
failures=0
: >"$work/cases.xml"
case_name=''; case_failures=0; case_count=0; failed_cases=0
finish_case() {
  [ -n "$case_name" ] || return 0
  case_count=$((case_count + 1))
  local escaped
  escaped=$(printf '%s' "$case_name" | sed -e 's/\&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g')
  printf '<testcase classname="review-gate.shell" name="%s">' "$escaped" >>"$work/cases.xml"
  if [ "$failures" -gt "$case_failures" ]; then
    failed_cases=$((failed_cases + 1))
    printf '<failure message="one or more executed assertions failed"/>' >>"$work/cases.xml"
  fi
  printf '</testcase>\n' >>"$work/cases.xml"
  case_name=''
}
finish_report() {
  local rc=$?
  if [ "$rc" -ne 0 ] && [ -n "$case_name" ] && [ "$failures" -eq "$case_failures" ]; then failures=$((failures + 1)); fi
  finish_case
  if [ -n "${JUNIT_REPORT:-}" ]; then
    mkdir -p "$(dirname "$JUNIT_REPORT")"
    { printf '<testsuite name="review-gate.shell" tests="%s" failures="%s">\n' "$case_count" "$failed_cases"
      cat "$work/cases.xml"
      printf '</testsuite>\n'
    } >"$JUNIT_REPORT"
  fi
  rm -rf "$work"
  exit "$rc"
}
trap finish_report EXIT
mkdir "$work/bin"

# The stand-in serves PR 1 into $BASE, changing $FILES, with a Claude pass and no other review. $PROTECTED says
# whether a ruleset requires pull requests on the base (yes, no, or error), and $BASE_LIST is the risky list that
# branch carries (a file, or absent). Every call is logged so a test can check what the gate fetched.
cat >"$work/bin/gh" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$LOG"
filter=; prev=; for a in "$@"; do [ "$prev" = --jq ] && filter=$a; prev=$a; done
case "$*" in
  *"/git/ref/heads/"*) echo '{"object":{"sha":"b1"}}' ;;
  *"/rules/branches/"*)
    case $PROTECTED in yes) echo 1 ;; no) echo 0 ;; *) echo "HTTP 502" >&2; exit 1 ;; esac ;;
  *"/contents/.github/review-risky-paths"*)
    if [ -f "${BASE_LIST:-}" ]; then cat "$BASE_LIST"; else echo "HTTP 404" >&2; exit 1; fi ;;
  *"/pulls/1/files"*) printf '%s\n' $FILES ;;
  *"/pulls/1/reviews"*|*"/issues/1/events"*|*"/issues/1/comments"*) : ;;
  *"/pulls/1"*)
    jq -n --arg base "$BASE" '{state: "open", draft: false, head: {sha: "abc"}, changed_files: 1,
                               base: {ref: $base, sha: "b1", repo: {default_branch: "main"}}}' ;;
  *"/commits/abc/statuses"*)
    jq -nc --arg base "$BASE" '[{context:"claude-review",state:"success",updated_at:"2026-11-01T00:00:00Z",
      creator:{login:"github-actions[bot]",type:"Bot"},id:1,target_url:"https://github.com/o/r/actions/runs/9",
      description:("Claude review: PASS (shadow, base " + $base + ")")}]' | jq -r "$filter" ;;
  *"/actions/workflows/review.yml"*) echo '{"id":17,"path":".github/workflows/review.yml"}' ;;
  *"/actions/runs/9/jobs"*)
    echo '{"jobs":[{"run_id":9,"steps":[{"name":"review-source ref=o/r/.github/workflows/review.yml@refs/heads/main sha=d4ac9553798bd202f8847a8e1ba8033beada9c6b event=pull_request_target","status":"completed","conclusion":"success"},{"name":"claude-review pr=1 head=abc base=b1 verdict=PASS","status":"completed","conclusion":"success"}]}]}' | jq -r "$filter" ;;
  *"/actions/runs/9"*)
    echo '{"id":9,"workflow_id":17,"path":".github/workflows/review.yml","event":"pull_request_target","head_sha":"abc",
      "repository":{"id":3,"full_name":"o/r"},"head_repository":{"full_name":"o/r"},
      "pull_requests":[{"number":1,"head":{"sha":"abc"},"base":{"ref":"main","sha":"b1","repo":{"id":3}}}]}' ;;
  *"pulls?state=open"*) echo 0 ;;
  *) echo "unexpected gh call: $*" >&2; exit 1 ;;
esac
EOF
chmod +x "$work/bin/gh"

failures=0
# run <name> <want> VAR=value...: <want> is risky=true, risky=false or "fails".
run() {
  local name=$1 want=$2; shift 2
  finish_case
  case_name=$name; case_failures=$failures
  runs=$((${runs:-0} + 1))
  local log="$work/run-$runs.log" out status=0
  : >"$log"
  out=$(env PATH="$work/bin:$PATH" LOG="$log" GITHUB_REPOSITORY=o/r DRY_RUN=1 NO_GRAPHQL=1 \
          BASE=main PROTECTED=no FILES=src/App.cs "$@" bash "$gate" 1 2>&1) || status=$?
  local got
  if [ "$status" -ne 0 ]; then got=fails; else got=$(grep -o 'risky=[a-z]*' <<<"$out" | tail -n 1); fi
  if [ "$got" = "$want" ]; then echo "ok   $name"; else echo "FAIL $name: want $want, got $got"; echo "$out" | sed 's/^/     /'; failures=$((failures + 1)); fi
  LAST_LOG=$log LAST_OUT=$out
}
fetched_base_list() { grep -q '/contents/.github/review-risky-paths' "$LAST_LOG"; }

# A path main's list covers (its first entry, or a file inside it if the entry is a folder), and an edited list that
# leaves it out: what a rules file on some other branch might say.
listed=$(sed -e 's/#.*//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' "$(dirname "$gate")/review-risky-paths" | grep -m 1 .)
case $listed in */) listed=${listed}x.sh ;; esac
printf 'docs/\n' >"$work/edited-list"

run 'main: a change under a listed path is risky' risky=true FILES="$listed"
fetched_base_list && { echo "FAIL main: fetched a base list"; failures=$((failures + 1)); }
# Every entry on main's list, not just the first, makes a change risky (a file inside it, for a folder entry).
while read -r entry; do
  case $entry in */) path=${entry}x.sh ;; *) path=$entry ;; esac
  run "main: listed entry $entry is risky" risky=true FILES="$path"
done < <(sed -e 's/#.*//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' "$(dirname "$gate")/review-risky-paths" | grep .)
# Owner ruling 2026-11-02: where the repo ships its product from projections/, a change there needs the security
# review, so main's list must name it. A literal, so dropping the entry fails this case.
if [ -d "$(dirname "$gate")/../projections" ]; then
  run 'main: a change under projections/ is risky' risky=true FILES=projections/dotnet/foundation/x/Thing.cs
fi
# Where packages.yml runs npm publish with the write token, a root .npmrc can send that token to another
# registry, so main's list must name it. A literal, so dropping the entry fails this case.
if grep -qs 'npm publish' "$(dirname "$gate")/workflows/packages.yml"; then
  run 'main: a root .npmrc is risky' risky=true FILES=.npmrc
fi
# Where packages.yml installs packages/contracts with pnpm before publish ships its npm package, the files that
# change that install are risky: a pnpmfile hook, the workspace file's overrides and patches, and a project .npmrc.
if grep -qs 'working-directory: packages/contracts' "$(dirname "$gate")/workflows/packages.yml"; then
  for f in .pnpmfile.cjs .pnpmfile.mjs pnpm-workspace.yaml patches/x.patch .npmrc; do
    run "main: packages/contracts/$f is risky" risky=true FILES="packages/contracts/$f"
  done
fi
run 'main: a product change is not risky' risky=false FILES=src/App.cs
# The stand-in's Claude pass must read as one, or none of these cases runs the pass path (CodeRabbit on platform 492).
grep -q ': success: Passed by Claude (' <<<"$LAST_OUT" \
  || { echo "FAIL the stand-in's Claude pass was not read as a pass"; failures=$((failures + 1)); }
run 'main: a nested Directory.Build.targets is risky' risky=true FILES=src/Lib/Directory.Build.targets
run 'main: a nested Directory.Build.rsp is risky' risky=true FILES=src/Lib/Directory.Build.rsp
for f in NuGet.Config NuGet.config nuget.config src/Lib/NuGet.Config; do
  run "main: $f is risky in any casing and at any depth" risky=true FILES="$f"
done
run 'main: a lower-case nested directory.packages.props is risky' risky=true FILES=tests/x/directory.packages.props

# The case the gate exists for: a PR aimed at an unprotected branch that carries an edited rules file is still
# judged by main's list, and the gate never reads that branch's list.
run 'unprotected base with an edited list: main list applies' risky=true \
  BASE=feature/edited-gate PROTECTED=no BASE_LIST="$work/edited-list" FILES="$listed"
fetched_base_list && { echo "FAIL unprotected base: read the base branch's list"; failures=$((failures + 1)); }

# A protected base's own list does apply, and if it can't be read the PR stays risky.
run 'protected base: its own list applies' risky=false \
  BASE=release/1.0 PROTECTED=yes BASE_LIST="$work/edited-list" FILES="$listed"
fetched_base_list || { echo "FAIL protected base: did not read the base branch's list"; failures=$((failures + 1)); }
run 'protected base whose list cannot be read: risky' risky=true \
  BASE=release/1.0 PROTECTED=yes BASE_LIST= FILES=src/App.cs

# If the gate can't tell whether the base is protected, it stops (and the workflow marks the head errored).
run 'protection lookup fails: the gate fails' fails BASE=feature/x PROTECTED=error FILES=src/App.cs

finish_case
[ "$failures" -eq 0 ] || { echo "$failures failure(s)"; exit 1; }
echo "all passed"
