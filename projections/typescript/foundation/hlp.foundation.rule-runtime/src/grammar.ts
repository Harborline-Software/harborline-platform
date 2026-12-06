/**
 * The neutral compiler's grammar-lowering half (SPINE-1 §1.2) — TS port of
 * `ScopeGrammar`. Lowers the scope-grammar into a canonical normalized AST (`field.` / `row.`
 * vars + the `agg` operator, plus the WF-KEY `wf.` / `timer.` process-context
 * prefixes which pass through canonically). Performed ONCE so both tiers consume
 * the identical normalized AST (the corpus pins `expectedAst`).
 */
import { Codes } from './codes.js'
import type { Json, OutputType, RuleActionKind, RuleScope } from './model.js'
import type { RuleEngineLimits } from './limits.js'
import { aggregateFolds } from './jsonlogic.js'
import { isIntegerToken, keepIntegerToken } from './integer-token.js'

export interface LowerContext {
  scope: RuleScope
  scopeTarget: string
  sectionId: string | null
}

export type RuleRef =
  | { kind: 'field'; name: string }
  | { kind: 'dynamic-read' }
  | { kind: 'row'; field: string }
  | { kind: 'agg'; section: string; fn: string; col: string }

export class CompileError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly ruleId?: string,
    readonly cyclePath?: string[],
    /** Stable string params (for `rule.compile.work_exceeded`: `proof` and `ceiling`). */
    readonly params: Readonly<Record<string, string>> = {},
  ) {
    super(message)
  }
}

export function outputTypeFor(action: RuleActionKind): OutputType {
  switch (action) {
    case 'Compute': return 'Value'
    case 'Validate': return 'Validity'
    case 'Presentation': return 'Presentation'
    case 'Options': return 'Options'
    default: return 'Visibility' // Visibility | Required | ReadOnly
  }
}

/** A JSON object; an exact integer token (integer-token.ts) is a literal number, not one. */
function isObj(n: Json): n is { [k: string]: Json } {
  return typeof n === 'object' && n !== null && !Array.isArray(n) && !isIntegerToken(n)
}

export function lower(expression: string | Json, ctx: LowerContext, ruleId: string): Json {
  let parsed: Json
  if (typeof expression === 'string') {
    try {
      parsed = JSON.parse(expression, keepIntegerToken) as Json
    } catch (e) {
      throw new CompileError(Codes.compileInvalidExpression,
        `rule '${ruleId}': expression is not valid JSON: ${(e as Error).message}`, ruleId)
    }
  } else {
    parsed = expression
  }
  return rewrite(parsed, ctx, ruleId)
}

function rewrite(node: Json, ctx: LowerContext, ruleId: string, element = false): Json {
  if (isObj(node) && Object.keys(node).length === 1 && 'var' in node) {
    const pathNode = node['var']
    const path = Array.isArray(pathNode) ? pathNode[0] : pathNode
    const def = Array.isArray(pathNode) ? pathNode[1] : undefined
    // rules-ck-7 addresses named cells with static strings lowered here, once. A numeric
    // (array-index), computed, null or empty operand has no canonical cell, and lowering it
    // to field '' reads the wrong value and hides a dynamic read from the work proof.
    if (typeof path !== 'string' || (!element && path.length === 0)) {
      throw bad(ruleId, 'a var path must be a non-empty string from the scope-addressing grammar')
    }
    if (!element && path.startsWith('table.') && path.includes('(')) {
      return lowerAgg(path, ctx, ruleId)
    }
    const canonical = element ? path : lowerVarPath(path, ctx, ruleId)
    return def !== undefined ? { var: [canonical, rewrite(def, ctx, ruleId, element)] } : { var: canonical }
  }
  if (isObj(node)) {
    const entries = Object.entries(node)
    if (entries.length !== 1) return cloneJson(node)
    const [key, value] = entries[0]
    return { [key]: Array.isArray(value) ? value.map((item, index) => rewrite(item, ctx, ruleId, element || (index === 1 && ['some', 'all', 'none'].includes(key)))) : rewrite(value, ctx, ruleId, element) }
  }
  if (Array.isArray(node)) return cloneJson(node)
  return node
}

function cloneJson(node: Json): Json {
  if (Array.isArray(node)) return node.map(cloneJson)
  if (isObj(node)) return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, cloneJson(value)]))
  return node
}

function lowerAgg(path: string, ctx: LowerContext, ruleId: string): Json {
  const open = path.indexOf('(')
  const close = path.indexOf(')')
  if (close <= open) throw bad(ruleId, `malformed table aggregate '${path}'`)
  const fn = path.slice(6, open)
  const arg = path.slice(open + 1, close)
  let section: string
  let col: string
  const dot = arg.indexOf('.')
  if (dot >= 0) {
    section = arg.slice(0, dot)
    col = arg.slice(dot + 1)
  } else {
    if (ctx.sectionId === null) {
      throw bad(ruleId, `table aggregate '${path}' needs an explicit section (table.${fn}(section.${arg})) outside a row/table-scoped rule`)
    }
    section = ctx.sectionId
    col = arg
  }
  if (fn.length === 0 || section.length === 0 || col.length === 0) throw bad(ruleId, `malformed table aggregate '${path}'`)
  return { agg: [fn, section, col] }
}

// Scope roots a borrower may declare (Forms forms-ck-13, Documents documents-ck-25) that no R1
// evaluator supplies. Lowering them as bare field names let a rule read a client-supplied candidate
// property in place of the authenticated principal, the evaluation instant or the record type, so the
// compiler refuses them (fail closed) until an evaluator binds them; mirrors the .NET ScopeGrammar.
// A record field of the same name stays addressable as field.<name>.
const unsuppliedRoots: ReadonlySet<string> = new Set(['caller', 'clock', 'record_type'])

function refuseUnsuppliedRoot(path: string, ruleId: string): void {
  const dot = path.indexOf('.')
  if (unsuppliedRoots.has(dot < 0 ? path : path.slice(0, dot))) {
    throw bad(ruleId, `'${path}' addresses a scope root no evaluator supplies; use field.${path} for a record field`)
  }
}

function lowerVarPath(path: string, ctx: LowerContext, ruleId: string): string {
  refuseUnsuppliedRoot(path, ruleId)
  if (path === 'self') {
    if (ctx.scope === 'Row') return 'row.' + rowFieldOf(ctx, ruleId)
    if (ctx.scope === 'Field') return 'field.' + ctx.scopeTarget
    throw bad(ruleId, "'self' is only valid in a Field- or Row-scoped rule")
  }
  if (path.startsWith('row.')) {
    if (ctx.scope !== 'Row') throw bad(ruleId, `'row.' reference '${path}' is only valid in a Row-scoped rule`)
    return path
  }
  if (path.startsWith('parent.')) return 'field.' + path.slice('parent.'.length)
  if (path.startsWith('field.')) return path
  if (path.startsWith('section.')) {
    const rest = path.slice('section.'.length)
    const firstDot = rest.indexOf('.')
    if (firstDot <= 0 || firstDot === rest.length - 1) {
      throw bad(ruleId, `malformed section reference '${path}' (expected section.<id>.<field> with non-empty id and field)`)
    }
    return 'field.' + rest.slice(firstDot + 1)
  }
  // WF-KEY (ADR 0140) process-context prefixes: wf.state / wf.actor / wf.iteration /
  // timer.<id>. A workflow guard reads the PROCESS context bag, not a record cell, so
  // these pass through CANONICALLY (no `field.` rewrite) and are NOT extracted as field
  // deps (see `extractRefs` below — only field./row./agg participate in the form graph).
  // Additive: no form rule addresses a `wf.`/`timer.`-prefixed cell, so existing lowering
  // is byte-identical. The contract that authors these is @harborline-software/contracts WorkflowDefinition.
  // T-741: `candidate.` is a third declared context prefix, mirrored from the .NET tier's
  // ScopeGrammar so Rules' borrower-admission check (DES-0018 rules-ck-28) can refuse an
  // undeclared reference on both tiers rather than only where it happens to run first.
  if (path.startsWith('wf.') || path.startsWith('timer.') || path.startsWith('candidate.')) {
    return path
  }
  return 'field.' + path
}

function rowFieldOf(ctx: LowerContext, ruleId: string): string {
  const slash = ctx.scopeTarget.indexOf('/')
  if (slash < 0) throw bad(ruleId, `Row rule ScopeTarget '${ctx.scopeTarget}' must be 'section/field'`)
  return ctx.scopeTarget.slice(slash + 1)
}

function bad(ruleId: string, message: string): CompileError {
  return new CompileError(Codes.compileBadGrammar, `rule '${ruleId}': ${message}`, ruleId)
}

// ── reference extraction ────────────────────────────────────────────────────

export function extractRefs(ast: Json, ruleId = ''): RuleRef[] {
  const refs: RuleRef[] = []
  walk(ast, refs, ruleId)
  return refs
}

function walk(node: Json, refs: RuleRef[], ruleId: string, element = false): void {
  if (!element && isObj(node) && Object.keys(node).length === 1 && ('missing' in node || 'missing_some' in node)) {
    const raw = Object.values(node)[0]
    const args = Array.isArray(raw) ? raw : [raw]
    if ('missing_some' in node) {
      if (args.length > 0) walk(args[0], refs, ruleId)
      if (args.length > 1) collectMissingKeys(args[1], refs, ruleId)
    } else for (const arg of args) collectMissingKeys(arg, refs, ruleId)
    return
  }
  if (isObj(node) && Object.keys(node).length === 1 && 'var' in node) {
    const path = varPathOf(node['var'])
    if (!element && path.startsWith('field.')) refs.push({ kind: 'field', name: path.slice('field.'.length) })
    else if (!element && path.startsWith('row.')) refs.push({ kind: 'row', field: path.slice('row.'.length) })
    if (Array.isArray(node['var']) && node['var'].length > 1) walk(node['var'][1], refs, ruleId, element)
    return
  }
  if (isObj(node) && Object.keys(node).length === 1 && 'agg' in node) {
    const a = node['agg']
    // Ticket 162 review (150-family direction): an agg node the graph cannot statically
    // register — wrong arity, or expression-valued/non-string args — used to be SKIPPED here,
    // leaving no fold cell. It then refused per-keystroke at runtime with no authoring-time
    // signal (and a dynamic arg registered a phantom String()-coerced cell). The compiler
    // refuses it instead: publish rejects it with a stable code; nothing un-saveable ships.
    if (!Array.isArray(a) || a.length !== 3 || a.some((part) => typeof part !== 'string')) {
      throw new CompileError(Codes.compileBadGrammar,
        `rule '${ruleId}': a table aggregate must be a static [fn, section, col] string triple`, ruleId)
    }
    // rules-eng-16: a fold is one of the register's bounded folds over a named child collection;
    // anything else (a search, a query, a catalogue measure) is not a fold.
    if (!(aggregateFolds as readonly string[]).includes(a[0] as string)) {
      throw new CompileError(Codes.compileBadGrammar, `rule '${ruleId}': '${a[0] as string}' is not a registered bounded fold`, ruleId)
    }
    if (!element) refs.push({ kind: 'agg', fn: a[0] as string, section: a[1] as string, col: a[2] as string })
    return
  }
  if (isObj(node) && Object.keys(node).length === 1) {
    const argument = Object.values(node)[0]
    if (Array.isArray(argument)) {
      for (let i = 0; i < argument.length; i++) walk(argument[i], refs, ruleId, element || (i === 1 && ['some', 'all', 'none'].includes(Object.keys(node)[0])))
    } else {
      walk(argument, refs, ruleId, element)
    }
  }
}

function collectMissingKeys(value: Json, refs: RuleRef[], ruleId: string): void {
  if (Array.isArray(value)) { for (const item of value) collectMissingKeys(item, refs, ruleId); return }
  if (typeof value === 'string' && value.length > 0) {
    refuseUnsuppliedRoot(value, ruleId)
    if (value.startsWith('row.')) refs.push({ kind: 'row', field: value.slice('row.'.length) })
    else refs.push({ kind: 'field', name: value.startsWith('field.') ? value.slice('field.'.length) : value })
    return
  }
  if (isObj(value) && Object.keys(value).length === 1) {
    walk(value, refs, ruleId)
    refs.push({ kind: 'dynamic-read' })
    return
  }
  refs.push({ kind: 'dynamic-read' })
}

function varPathOf(varNode: Json): string {
  if (Array.isArray(varNode)) return varNode.length > 0 ? String(varNode[0]) : ''
  return typeof varNode === 'string' ? varNode : ''
}

// ── AST metrics (static bounds) ─────────────────────────────────────────────

export function measure(node: Json, limits: RuleEngineLimits, ruleId: string): number {
  let count = 1
  if (isObj(node)) {
    for (const v of Object.values(node)) count += measure(v, limits, ruleId)
  } else if (Array.isArray(node)) {
    for (const item of node) count += measure(item, limits, ruleId)
  } else if (typeof node === 'string' && node.length > limits.maxLiteralLength) {
    throw new CompileError(Codes.compileLiteralTooLong,
      `rule '${ruleId}': a string literal of length ${node.length} exceeds the bound ${limits.maxLiteralLength}`, ruleId)
  }
  return count
}
