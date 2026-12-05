/**
 * Exact JSON integer tokens (T-588, the slice Log's representation decision of 2026-12-01).
 *
 * A JSON integer token's value is its exact decimal value wherever a `money.*` operator reads
 * it; every other operator keeps IEEE 754 double semantics. The .NET tier gets this from
 * `JsonNode.Parse`, which keeps each token's text. Here JSON.parse would round a token no double
 * holds (beyond 2^53) before any operator sees it, so the parse keeps such a token as the
 * standard `JSON.rawJSON` object: frozen, null-prototype, branded, and written back by
 * JSON.stringify as its exact digits, as the .NET `ToJsonString` writes the token.
 *
 * Every reader other than money treats that object as the double JSON.parse would have given
 * (`nearestDouble`), so nothing but money sees a difference. Truthiness needs no case: such a
 * token is never zero, and a one-key object is truthy too.
 */

/** RFC 8259 section 6: an integer token is `[ minus ] int`, with no fraction or exponent. */
const integerTokenText = /^-?\d+$/

/** JSON.parse reviver: keeps the digits of an integer token beyond the safe-integer range. */
export function keepIntegerToken(_key: string, value: unknown, context: JSONParseContext): unknown {
  return typeof value === 'number' && !Number.isSafeInteger(value) && integerTokenText.test(context.source)
    ? JSON.rawJSON(context.source)
    : value
}

export function isIntegerToken(value: unknown): value is RawJSON {
  return JSON.isRawJSON(value)
}

/** The double JSON.parse gives for the token: what every non-money reader sees. */
export function nearestDouble(token: RawJSON): number {
  return Number(token.rawJSON)
}
