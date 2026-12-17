#!/usr/bin/env bash
# Tests for the "Record the verdict" step of .github/workflows/review.yml: which claude-review status it posts or
# keeps, that it resets and starts review-gate, and when an enforced run fails (ADR-0159). It runs the step's own
# script, cut from the workflow, against a stand-in `gh`, so a change to the step is tested as written.
# Needs bash, awk and jq. Usage: bash .github/tests/review-record.test.sh
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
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
  printf '<testcase classname="review-record.shell" name="%s">' "$escaped" >>"$work/cases.xml"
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
    { printf '<testsuite name="review-record.shell" tests="%s" failures="%s">\n' "$case_count" "$failed_cases"
      cat "$work/cases.xml"
      printf '</testsuite>\n'
    } >"$JUNIT_REPORT"
  fi
  rm -rf "$work"
  exit "$rc"
}
trap finish_report EXIT
mkdir "$work/bin"

# Run both real workflow scripts in separate step environments, joined by GITHUB_OUTPUT like Actions.
for step in 'Prepare the verdict' 'Record the verdict'; do
  awk -v step="$step" '$0 ~ "- name: " step "$" {f = 1} f && /run: \|/ {r = 1; next}
       r { if ($0 !~ /^          / && $0 !~ /^[[:space:]]*$/) exit; print }' "$root/workflows/review.yml" \
    | sed -e 's/^          //' -e 's/\${{ github\.event\.repository\.default_branch }}/main/' >"$work/$step.sh"
done
cat >"$work/step.sh" <<'STEP'
bash --noprofile --norc -e "$STEP_DIR/Prepare the verdict.sh" || exit $?
while IFS='=' read -r key value; do export "$key=$value"; done <"$GITHUB_OUTPUT"
bash --noprofile --norc -e "$STEP_DIR/Record the verdict.sh"
STEP
if [ "$(wc -l <"$work/Record the verdict.sh")" -lt 50 ] || grep -q '\${{' "$work/Record the verdict.sh"; then
  echo "FAIL could not cut the verdict steps from review.yml"; exit 1
fi

# The stand-in logs each call. $POST and $RESET say whether the claude-review and review-gate posts work, $DISPATCH
# whether the gate starts, $COMMENT whether the PR comment posts, and $RULES what the base's rules require (has, lacks
# or fail); the rules are served as JSON and the path asked for is logged. Status listings and rules are built as JSON
# and read with the step's own --jq filter, so the filters are tested too: the file $PRIOR holds claude-review
# statuses, newest first (state|creator|description, or FAIL), and the file $GATE holds, a line per read, the newest
# review-gate status (id|state|creator|description, or FAIL). The file $BASES holds the PR's base, a line per read.
# For $GATE and $BASES the last line repeats.
cat >"$work/bin/gh" <<'STUB'
#!/usr/bin/env bash
nth() { local n; n=$(grep -c "^$2\$" "$LOG"); sed -n "${n}p" "$1" | grep . || tail -n 1 "$1"; }
filter=; prev=; for a in "$@"; do [ "$prev" = --jq ] && filter=$a; prev=$a; done
# listing <context> <other context> <fields>: JSON statuses from "|" lines on stdin, plus one of another context.
listing() {
  jq -R --arg c "$1" --argjson f "$3" 'split("|") as $p
    | if $f == 4 then {id: ($p[0] | tonumber), state: $p[1], creator: {login: $p[2]}, description: ($p[3:] | join("|"))}
      else {id: 50, state: $p[0], creator: {login: $p[1]}, description: ($p[2:] | join("|"))} end
    | . + {context: $c}' \
  | jq -s --arg o "$2" '. + [{context: $o, state: "success", id: 1, creator: {login: "github-actions[bot]"},
                               description: "other"}]'
}
case "$1 $2" in
  "pr comment") echo COMMENT >>"$LOG"; [ "$COMMENT" = ok ]; exit ;;
  "workflow run") echo DISPATCH >>"$LOG"; [ "$DISPATCH" = ok ]; exit ;;
  "api -X")
    ctx=; st=; desc=
    for a in "$@"; do
      case $a in context=*) ctx=${a#context=} ;; state=*) st=${a#state=} ;; description=*) desc=${a#description=} ;; esac
    done
    echo "POST $ctx $st $desc" >>"$LOG"
    printf '%s\n' "$4" >>"$LOG.targets"
    if [ "$ctx" = review-gate ]; then [ "$RESET" = ok ] || exit 1; echo 100; exit 0; fi
    [ "$POST" = ok ]; exit ;;
esac
case "$*" in
  *"/git/ref/heads/"*)
    echo TIP >>"$LOG"; t=$(nth "$TIPS" TIP); [ "$t" = FAIL ] && exit 1
    for a in "$@"; do case $a in repos/*) printf '%s\n' "$a" >>"$LOG.tip-paths" ;; esac; done
    jq -n --arg sha "$t" '{object:{sha:$sha}}' | jq -r "${filter:-.}" ;;
  *"/rules/branches/"*)
    for a in "$@"; do case $a in repos/*) echo "RULES ${a#repos/o/r/rules/branches/}" >>"$LOG" ;; esac; done
    case $RULES in has) c='["verify","review-gate"]' ;; lacks) c='["verify"]' ;; *) exit 1 ;; esac
    jq -n --argjson c "$c" '[{type: "pull_request", parameters: {}},
      {type: "required_status_checks", parameters: {required_status_checks: ($c | map({context: .}))}}]' \
      | jq -r "$filter" ;;
  *"/pulls/1"*)
    echo BASE >>"$LOG"; b=$(nth "$BASES" BASE); [ "$b" = FAIL ] && exit 1
    jq -n --arg b "${b%%|*}" --arg sha "${b#*|}" --arg head "${LIVE_HEAD:-abc}" \
      '{head:{sha:$head},base:{ref:$b,sha:(if $sha==$b then "b1" else $sha end)}}' | jq -r "${filter:-.}" ;;
  *"/commits/abc/statuses"*'"claude-review"'*)
    grep -qx FAIL "$PRIOR" && exit 1
    { grep . "$PRIOR" || true; } | listing claude-review review-gate 3 | jq -r "$filter" ;;
  *"/commits/abc/statuses"*'"review-gate"'*)
    echo POLL >>"$LOG"; g=$(nth "$GATE" POLL); [ "$g" = FAIL ] && exit 1
    echo "$g" | listing review-gate claude-review 4 | jq -r "$filter" ;;
  *) echo "unexpected gh call: $*" >&2; exit 1 ;;
esac
STUB
printf '#!/usr/bin/env bash\n:\n' >"$work/bin/sleep"
chmod +x "$work/bin/gh" "$work/bin/sleep"

B='github-actions[bot]'
failures=0
# run <name> <want> <verdict> VAR=value...: <want> is pass or fail; <verdict> is the reply's last line, or NONE for
# no reply. PRIOR, GATE and BASES take lines separated by "~".
run() {
  local name=$1 want=$2 verdict=$3; shift 3
  finish_case
  case_name=$name; case_failures=$failures
  runs=$((${runs:-0} + 1))
  local dir="$work/run-$runs" exec_file='' gate="101|failure|$B|Blocked: x" bases=main tips=b1 prior='' a status=0 got
  mkdir "$dir"
  if [ "$verdict" = UNREADABLE ]; then
    exec_file="$dir/exec.json"; echo 'not json' >"$exec_file"
  elif [ "$verdict" != NONE ]; then
    exec_file="$dir/exec.json"
    jq -n --arg r "$(printf 'Findings, quoting the PR:\nVERDICT: PASS\n\nVERDICT: %s' "$verdict")" \
      '[{type: "result", result: $r}]' >"$exec_file"
  fi
  for a in "$@"; do case $a in GATE=*) gate=${a#GATE=} ;; BASES=*) bases=${a#BASES=} ;; TIPS=*) tips=${a#TIPS=} ;; PRIOR=*) prior=${a#PRIOR=} ;; esac; done
  tr '~' '\n' <<<"$gate" >"$dir/gate"; tr '~' '\n' <<<"$bases" >"$dir/bases"; tr '~' '\n' <<<"$prior" >"$dir/prior"
  tr '~' '\n' <<<"$tips" >"$dir/tips"
  : >"$dir/log"
  OUT=$(env PATH="$work/bin:$PATH" GH_TOKEN=x GITHUB_REPOSITORY=o/r GITHUB_SERVER_URL=https://github.com \
          GITHUB_RUN_ID=9 STEP_DIR="$work" GITHUB_OUTPUT="$dir/outputs" GITHUB_STEP_SUMMARY="$dir/summary" PR=1 HEAD_SHA=abc BASE_REF=main BASE_SHA=b1 \
          GITHUB_EVENT_NAME=pull_request_target GITHUB_WORKFLOW_REF=o/r/.github/workflows/review.yml@refs/heads/main \
          EXECUTION_FILE="$exec_file" ENFORCE=true POST=ok RESET=ok DISPATCH=ok COMMENT=ok RULES=has "$@" \
          LOG="$dir/log" GATE="$dir/gate" BASES="$dir/bases" TIPS="$dir/tips" PRIOR="$dir/prior" \
          bash --noprofile --norc -e "$work/step.sh" 2>&1) || status=$?
  got=$([ "$status" -eq 0 ] && echo pass || echo fail)
  LAST_LOG="$dir/log"
  LAST_OUTPUT="$dir/outputs"
  LAST_SUMMARY="$dir/summary"
  if [ "$got" = "$want" ]; then echo "ok   $name"; else
    echo "FAIL $name: want $want, got $got"; sed 's/^/     /' <<<"$OUT"; failures=$((failures + 1)); fi
}
# expect/refute <description> <pattern>: the last run's log has, or hasn't, a line matching the pattern.
expect() { finish_case; case_name=$1; case_failures=$failures; grep -q -- "$2" "$LAST_LOG" || { echo "FAIL $1"; sed 's/^/     /' "$LAST_LOG"; failures=$((failures + 1)); }; }
refute() { finish_case; case_name=$1; case_failures=$failures; ! grep -q -- "$2" "$LAST_LOG" || { echo "FAIL $1"; sed 's/^/     /' "$LAST_LOG"; failures=$((failures + 1)); }; }
polls() { grep -c '^POLL$' "$LAST_LOG" || true; }

# What gets posted. Literals from the step's comments and ADR-0159 decision 2: success is PASS, failure is BLOCK or
# ESCALATE (or HELD), error is no verdict, and only the reply's last line counts.
run 'shadow PASS is recorded as success' pass PASS ENFORCE=
grep -qx 'native_verdict=PASS' "$LAST_OUTPUT" || { echo 'FAIL native PASS binding'; failures=$((failures + 1)); }
expect 'shadow PASS posts success' '^POST claude-review success Claude review: PASS (shadow, base main)$'
expect 'every run resets review-gate' '^POST review-gate pending '
expect 'every run starts review-gate' '^DISPATCH$'
finish_case; case_name='Q47 current pair is checked before and after verdict reset and start ordering'; case_failures=$failures
[ "$(cut -d' ' -f1-2 "$LAST_LOG" | tr '\n' ,)" = 'BASE,TIP,POST claude-review,POST review-gate,DISPATCH,BASE,TIP,' ] \
  || { echo 'FAIL order: exact pair, claude-review, review-gate, start, then exact pair'; failures=$((failures + 1)); }
run 'shadow BLOCK passes the job' pass BLOCK ENFORCE=
expect 'BLOCK posts failure' '^POST claude-review failure Claude review: BLOCK (shadow, base main)$'
run 'shadow ESCALATE passes the job' pass ESCALATE ENFORCE=
expect 'ESCALATE posts failure' '^POST claude-review failure Claude review: ESCALATE (shadow, base main)$'
[ "$(polls)" = 0 ] || { echo 'FAIL shadow ESCALATE waited for the gate'; failures=$((failures + 1)); }
run 'no verdict with nothing earlier posts error' fail NONE
expect 'no verdict posts error' '^POST claude-review error Claude review: NONE (enforced, base main)$'
run 'no verdict keeps an earlier verdict' fail NONE PRIOR="success|$B|Claude review: PASS (enforced, base main)"
refute 'no verdict keeps an earlier PASS' '^POST claude-review'
run 'no verdict with the earlier verdict unreadable posts nothing' fail NONE PRIOR=FAIL
refute 'no verdict, unreadable earlier' '^POST claude-review'
run 'no verdict over a status someone else set posts error' fail NONE PRIOR="success|someone|Claude review: PASS (enforced, base main)"
expect 'a status someone else set is not an earlier verdict' '^POST claude-review error '

# The PR comment is for people: a failed one, or a result that can't be read, still records a verdict and starts
# the gate, so an earlier gate pass can't stand (Fable on platform 492).
run 'a failed comment still records the BLOCK' pass BLOCK COMMENT=fail ENFORCE=
expect 'BLOCK recorded after a failed comment' '^POST claude-review failure Claude review: BLOCK (shadow, base main)$'
expect 'the gate starts after a failed comment' '^DISPATCH$'
run 'an unreadable result records no verdict' fail UNREADABLE
expect 'an unreadable result posts error' '^POST claude-review error Claude review: NONE (enforced, base main)$'
expect 'the gate starts after an unreadable result' '^DISPATCH$'

# Enforced PASS and BLOCK.
run 'enforced PASS passes' pass PASS
run 'enforced BLOCK fails' fail BLOCK
run 'enforced PASS that was not recorded fails' fail PASS POST=fail

# An ESCALATE keeps a BLOCK or HELD, posts HELD when the earlier verdict can't be read, and enforced, fails in all
# three cases, as the gate holds the PR. It reads back to the last PASS for this base; only statuses this workflow
# set count.
run 'enforced ESCALATE that kept a BLOCK fails' fail ESCALATE \
  PRIOR="failure|$B|Claude review: BLOCK (enforced, base main)" \
  GATE="101|success|$B|Passed by Codex; Claude escalated, Codex security review clean"
refute 'ESCALATE keeps a BLOCK' '^POST claude-review'
run 'enforced ESCALATE that kept a HELD fails' fail ESCALATE \
  PRIOR="failure|$B|Claude review: HELD (ESCALATE, earlier verdict unreadable; enforced, base main)"
refute 'ESCALATE keeps a HELD' '^POST claude-review'
run 'enforced ESCALATE with the earlier verdict unreadable posts HELD and fails' fail ESCALATE PRIOR=FAIL
grep -qx 'native_verdict=HELD' "$LAST_OUTPUT" || { echo 'FAIL native HELD binding'; failures=$((failures + 1)); }
expect 'ESCALATE posts HELD' \
  '^POST claude-review failure Claude review: HELD (ESCALATE, earlier verdict unreadable; enforced, base main)$'
run 'shadow ESCALATE that kept a BLOCK passes the job' pass ESCALATE ENFORCE= \
  PRIOR="failure|$B|Claude review: BLOCK (shadow, base main)"
refute 'shadow ESCALATE keeps a BLOCK' '^POST claude-review'
run 'ESCALATE replaces an earlier PASS' pass ESCALATE PRIOR="success|$B|Claude review: PASS (enforced, base main)"
expect 'ESCALATE replaces a PASS' '^POST claude-review failure Claude review: ESCALATE'
run 'ESCALATE replaces a BLOCK that a newer PASS replaced' pass ESCALATE \
  PRIOR="success|$B|Claude review: PASS (enforced, base main)~failure|$B|Claude review: BLOCK (enforced, base main)"
expect 'only the newest verdict counts' '^POST claude-review failure Claude review: ESCALATE'
run 'ESCALATE keeps a BLOCK beneath a PASS for another base' fail ESCALATE \
  PRIOR="success|$B|Claude review: PASS (enforced, base develop)~failure|$B|Claude review: BLOCK (enforced, base main)"
refute 'a PASS for another base does not clear a BLOCK' '^POST claude-review'
run 'ESCALATE keeps a BLOCK beneath an earlier ESCALATE' fail ESCALATE \
  PRIOR="failure|$B|Claude review: ESCALATE (enforced, base main)~failure|$B|Claude review: BLOCK (enforced, base main)"
refute 'an earlier ESCALATE does not clear a BLOCK' '^POST claude-review'
run 'ESCALATE does not keep a BLOCK someone else set' pass ESCALATE \
  PRIOR="failure|someone|Claude review: BLOCK (enforced, base main)"
expect 'a BLOCK someone else set is not kept' '^POST claude-review failure Claude review: ESCALATE'

# Enforced ESCALATE: it passes only once review-gate, required on the base, answers this verdict.
run 'gate holds the PR' pass ESCALATE
[ "$(polls)" -ge 1 ] || { echo 'FAIL the job did not wait for the gate'; failures=$((failures + 1)); }
run 'gate passes with the escalation' pass ESCALATE \
  GATE="101|success|$B|pr=1 base=b1; Passed by Codex; Claude escalated, Codex security review clean"
run 'a stale pass, then the answer' pass ESCALATE \
  GATE="101|success|$B|Passed by Claude~101|success|$B|Passed by Claude~102|failure|$B|Blocked: x"
run 'a stale pass that stays' fail ESCALATE GATE="101|success|$B|Passed by Claude"
[ "$(polls)" = 40 ] || { echo 'FAIL the wait is 40 reads'; failures=$((failures + 1)); }
run 'only the reset is there' fail ESCALATE GATE="100|pending|$B|Waiting for review-gate to read the latest Claude review"
run 'an escalated pass someone else set' fail ESCALATE GATE="101|success|someone|Passed by Codex; Claude escalated"
run 'a failed read, then the answer' pass ESCALATE GATE="FAIL~101|pending|$B|Passed by Codex; a risky change"
run 'review-gate reset fails' fail ESCALATE RESET=fail
run 'review-gate does not start' fail ESCALATE DISPATCH=fail
run 'base rules lack review-gate' fail ESCALATE RULES=lacks
run 'base rules cannot be read' fail ESCALATE RULES=fail
run 'ESCALATE not recorded' fail ESCALATE POST=fail

# A retarget doesn't start this workflow, so the base is read again before the rules and after the wait.
run 'base changed before the rules lookup' fail ESCALATE BASES=release/x
[ "$(polls)" = 0 ] || { echo 'FAIL waited on a changed base'; failures=$((failures + 1)); }
run 'base changed during the wait' fail ESCALATE BASES='main~main~release/x'
[ "$(polls)" -ge 1 ] || { echo 'FAIL the base was not read again after the wait'; failures=$((failures + 1)); }
run 'base cannot be read' fail ESCALATE BASES=FAIL
run 'Q42 same-branch base tip move before posting refuses a fresh verdict' fail ESCALATE BASES='main|b2'
expect 'Q47 moved base preserves adverse Claude evidence' '^POST claude-review failure Claude review: ESCALATE'
run 'Q42 same-branch base tip move during escalation wait refuses' fail ESCALATE BASES='main|b1~main|b1~main|b2'

# Q47: literals from Control 7fb4bd065. Only the reviewed head receives evidence and a reset, never the new head.
run 'Q47 moved base preserves reviewed BLOCK and holds freshness' fail BLOCK BASES='main|b2'
expect 'Q47 reviewed BLOCK is recorded before stale refusal' '^POST claude-review failure Claude review: BLOCK'
expect 'Q47 stale pair resets the gate' '^POST review-gate pending '
expect 'Q47 stale pair starts existing recomputation' '^DISPATCH$'
run 'Q47 unreadable pair preserves reviewed BLOCK' fail BLOCK BASES=FAIL
expect 'Q47 unreadable pair retains adverse evidence' '^POST claude-review failure Claude review: BLOCK'
expect 'Q47 unreadable pair resets freshness' '^POST review-gate pending '
run 'Q47 moved head never transfers BLOCK' fail BLOCK LIVE_HEAD=def
expect 'Q47 moved head retains reviewed adverse evidence' '^POST claude-review failure Claude review: BLOCK'
finish_case; case_name='Q47 every status targets only the reviewed head'; case_failures=$failures
[ "$(sort -u "$LAST_LOG.targets")" = 'repos/o/r/statuses/abc' ] \
  || { echo 'FAIL a verdict or reset targeted another head'; failures=$((failures + 1)); }
run 'Q47 stale PASS never clears an earlier BLOCK' fail PASS BASES='main|b2' \
  PRIOR="failure|$B|Claude review: BLOCK (enforced, base main)"
refute 'Q47 stale PASS never posts success' '^POST claude-review success '
expect 'Q47 stale PASS resets freshness hold' '^POST review-gate pending '
expect 'Q47 stale PASS recomputes safely' '^DISPATCH$'
run 'Q47 stale ESCALATE keeps an earlier BLOCK' fail ESCALATE BASES='main|b2' \
  PRIOR="failure|$B|Claude review: BLOCK (enforced, base main)"
refute 'Q47 stale ESCALATE cannot replace a held verdict' '^POST claude-review'
expect 'Q47 stale ESCALATE resets freshness hold' '^POST review-gate pending '
run 'Q47 stale ESCALATE without a prior BLOCK still holds freshness' fail ESCALATE BASES='main|b2'
expect 'Q47 stale escalation remains adverse evidence' '^POST claude-review failure Claude review: ESCALATE'
expect 'Q47 stale escalation starts existing gate' '^DISPATCH$'
run 'Q47 unreadable ESCALATE retains HELD' fail ESCALATE BASES=FAIL PRIOR=FAIL
expect 'Q47 HELD persists when the pair cannot be read' '^POST claude-review failure Claude review: HELD'
run 'Q47 a base move after PASS publication resets again' fail PASS BASES='main|b1~main|b2'
finish_case; case_name='Q47 post-publication movement does not leave a previous gate pass standing'; case_failures=$failures
[ "$(grep -c '^POST review-gate pending ' "$LAST_LOG")" = 2 ] \
  || { echo 'FAIL post-publication freshness reset missing'; failures=$((failures + 1)); }
run 'Q47 base movement after escalation answer resets again' fail ESCALATE BASES='main|b1~main|b1~main|b2' \
  GATE="101|success|$B|pr=1 base=b1; Passed by Codex; Claude escalated, Codex security review clean"
finish_case; case_name='Q47 an escalation answer cannot clear freshness after movement'; case_failures=$failures
[ "$(grep -c '^POST review-gate pending ' "$LAST_LOG")" = 2 ] \
  || { echo 'FAIL stale escalation answer left standing'; failures=$((failures + 1)); }

# The rules are looked up for the base by name, encoded but keeping its slashes, so x#y is read as itself.
run 'rules of a base named with # and /' pass ESCALATE BASE_REF='rel/x#y' BASES='rel/x#y'
expect 'the base name is encoded in the rules path' '^RULES rel/x%23y$'
finish_case; case_name='live base lookup encodes the exact branch name'; case_failures=$failures
[ "$(sort -u "$LAST_LOG.tip-paths")" = 'repos/o/r/git/ref/heads/rel/x%23y' ] \
  || { echo 'FAIL live base ref was not read by exact encoded name'; failures=$((failures + 1)); }

run 'live tip lag suppresses a PASS despite unchanged pulls base' fail PASS TIPS=b2
refute 'lagging PR base never publishes fresh PASS' '^POST claude-review success '
expect 'lagging live tip resets the gate hold' '^POST review-gate pending '
run 'unreadable live tip suppresses PASS' fail PASS TIPS=FAIL
refute 'unreadable live tip cannot publish fresh PASS' '^POST claude-review success '
run 'moving live tip after publication holds and resets again' fail PASS TIPS='b1~b2'
finish_case; case_name='live tip movement after publication resets twice'; case_failures=$failures
[ "$(grep -c '^POST review-gate pending ' "$LAST_LOG")" = 2 ] || { echo 'FAIL no second reset after live tip movement'; failures=$((failures + 1)); }
run 'live tip movement after escalation answer cannot pass' fail ESCALATE TIPS='b1~b1~b2' \
  GATE="101|success|$B|pr=1 base=b1; Passed by Codex; Claude escalated, Codex security review clean"
run 'a lagging live tip still preserves BLOCK' fail BLOCK TIPS=b2
expect 'live tip lag preserves adverse BLOCK' '^POST claude-review failure Claude review: BLOCK'
for answer in 'pr=2 base=b1; Passed by Codex; Claude escalated, Codex security review clean' \
  'pr=1 base=b2; Passed by Codex; Claude escalated, Codex security review clean' \
  'Passed by Codex; Claude escalated, Codex security review clean' \
  'pr=1 base=b1; Passed by Codex; Claude escalated'; do
  run "ESCALATE answer refuses wrong or incomplete binding: $answer" fail ESCALATE GATE="101|success|$B|$answer"
done
run 'a stale bound success then a current hold is accepted' pass ESCALATE \
  GATE="101|success|$B|pr=1 base=b2; Passed by Codex; Claude escalated, Codex security review clean~102|pending|$B|Waiting"

run 'Q55 manual PASS cannot replace a native PASS' pass PASS GITHUB_EVENT_NAME=workflow_dispatch \
  PRIOR="success|$B|Claude review: PASS (enforced, base main)"
refute 'Q55 manual PASS writes no standing status or reset' '^POST '
refute 'Q55 manual PASS starts no gate recomputation' '^DISPATCH$'
finish_case; case_name='Q55 manual PASS remains visible in its run'; case_failures=$failures
grep -q 'Review: PASS (enforced)' "$LAST_SUMMARY" || { echo 'FAIL manual result not visible'; failures=$((failures + 1)); }
run 'Q55 manual PASS cannot clear an earlier BLOCK' pass PASS GITHUB_EVENT_NAME=workflow_dispatch \
  PRIOR="failure|$B|Claude review: BLOCK (enforced, base main)"
refute 'Q55 manual PASS leaves an adverse verdict and gate untouched' '^POST '
run 'Q55 manual enforced BLOCK still fails' fail BLOCK GITHUB_EVENT_NAME=workflow_dispatch
refute 'Q55 manual BLOCK cannot publish a standing verdict or reset' '^POST '
run 'Q55 manual shadow BLOCK remains diagnostic' pass BLOCK GITHUB_EVENT_NAME=workflow_dispatch ENFORCE=
refute 'Q55 manual shadow review cannot publish or reset' '^POST '
run 'Q55 manual enforced ESCALATE still fails without clearing a hold' fail ESCALATE GITHUB_EVENT_NAME=workflow_dispatch
refute 'Q55 manual ESCALATE writes no status or reset' '^POST '
run 'Q55 manual missing verdict still fails' fail NONE GITHUB_EVENT_NAME=workflow_dispatch
run 'Q55 wrong workflow source cannot publish even on native event' fail PASS \
  GITHUB_WORKFLOW_REF=o/r/.github/workflows/review.yml@refs/heads/other
refute 'Q55 unproved native source cannot publish or reset' '^POST '

finish_case
[ "$failures" -eq 0 ] || { echo "$failures failure(s)"; exit 1; }
echo "all passed"
