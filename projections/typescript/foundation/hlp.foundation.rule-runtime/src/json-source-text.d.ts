// Minimal ambient declarations for JSON.parse source text access (TC39, ES2025):
// `JSON.rawJSON`, `JSON.isRawJSON` and the reviver's third `context` argument.
//
// The package compiles against `lib: ["ES2022"]`, which predates them; the runtime
// (Node 21 and later, current browsers) has them. Like `abort-signal.d.ts`, this is a
// build-time input only: `tsc` does not emit hand-authored `.d.ts` files, and no exported
// signature names these types, so consumers never see them.
interface RawJSON {
  readonly rawJSON: string
}

interface JSONParseContext {
  /** The token's source text. The engine gives it for primitive values only; this package reads it for numbers alone. */
  readonly source: string
}

interface JSON {
  parse(text: string, reviver: (this: unknown, key: string, value: unknown, context: JSONParseContext) => unknown): unknown
  rawJSON(text: string): RawJSON
  isRawJSON(value: unknown): value is RawJSON
}
