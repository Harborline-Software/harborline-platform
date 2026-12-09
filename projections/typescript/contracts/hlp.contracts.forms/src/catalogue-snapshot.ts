/// <reference lib="dom" />
export interface CatalogueSnapshotTuple {
  readonly kind: string
  readonly id: string
  readonly version: string
  readonly digest: string
}

export function encodeCatalogueSnapshot(tuples: readonly CatalogueSnapshotTuple[], validKinds: ReadonlySet<string>): string {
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
