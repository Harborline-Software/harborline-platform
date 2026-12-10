/// <reference lib="dom" />
export interface CatalogueSnapshotTuple {
  readonly kind: string
  readonly id: string
  readonly version: string
  readonly digest: string
}

export function encodeCatalogueSnapshot(tuples: readonly CatalogueSnapshotTuple[], validKinds: ReadonlySet<string>): string {
  for (const item of tuples) {
    if (!item || typeof item.kind !== 'string' || !validKinds.has(item.kind)) throw new Error('catalogue-snapshot-unknown-kind')
    for (const value of [item.kind, item.id, item.version, item.digest]) {
      if (typeof value !== 'string' || /^\p{White_Space}*$/u.test(value)) throw new Error('catalogue-snapshot-invalid-tuple')
    }
  }
  const sorted = [...tuples].sort((a, b) => {
    for (const key of ['kind', 'id', 'version', 'digest'] as const) {
      if (a[key] < b[key]) return -1
      if (a[key] > b[key]) return 1
    }
    return 0
  })
  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i]
    if (!validKinds.has(item.kind)) throw new Error('catalogue-snapshot-unknown-kind')
    const previous = sorted[i - 1]
    if (previous && item.kind === previous.kind && item.id === previous.id && item.version === previous.version)
      throw new Error('catalogue-snapshot-duplicate-definition')
    for (const value of [item.kind, item.id, item.version, item.digest]) {
      if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value)) throw new Error('catalogue-snapshot-invalid-string')
    }
  }
  return JSON.stringify(['closure-v1', sorted.map(({ kind, id, version, digest }) => [kind, id, version, digest])])
}

export async function digestCatalogueSnapshot(tuples: readonly CatalogueSnapshotTuple[], validKinds: ReadonlySet<string>): Promise<string> {
  const bytes = new TextEncoder().encode(encodeCatalogueSnapshot(tuples, validKinds))
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

// This API receives JavaScript values: duplicate names cannot survive object construction or JSON.parse.
// Callers must decode UTF-8 fatally and reject a BOM and duplicate members before parsing.
function canonicalBody(value: unknown, depth = 0): string {
  if (value !== null && typeof value === 'object' && depth >= 64) throw new TypeError('catalogue-snapshot-body-too-deep')
  if (value === null || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'string') {
    if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value)) throw new TypeError('catalogue-snapshot-invalid-string')
    return JSON.stringify(value)
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('catalogue-snapshot-unsupported-number')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i)) throw new TypeError('catalogue-snapshot-invalid-body')
    const elements: string[] = []
    for (let i = 0; i < value.length; i++) elements.push(canonicalBody(value[i], depth + 1))
    return '[' + elements.join(',') + ']'
  }
  if (typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== null && (Object.getPrototypeOf(prototype) !== null ||
      !Object.hasOwn(prototype, 'constructor') || typeof prototype.constructor !== 'function' ||
      Function.prototype.toString.call(prototype.constructor) !== Function.prototype.toString.call(Object))) throw new TypeError('catalogue-snapshot-invalid-body')
    return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => canonicalBody(key) + ':' + canonicalBody(item, depth + 1)).join(',') + '}'
  }
  throw new TypeError('catalogue-snapshot-invalid-body')
}

export async function catalogueSnapshotDefinition(kind: string, id: string, body: unknown, publishedVersion?: string): Promise<CatalogueSnapshotTuple> {
  if (publishedVersion !== undefined && /^\p{White_Space}*$/u.test(publishedVersion)) throw new TypeError('catalogue-snapshot-invalid-version')
  const hash = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalBody(body)))
  const digest = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
  if (publishedVersion?.startsWith('seed-sha256:') && publishedVersion !== 'seed-sha256:' + digest) throw new TypeError('catalogue-snapshot-invalid-version')
  return { kind, id, version: publishedVersion ?? 'seed-sha256:' + digest, digest }
}
