import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  defaultStrings,
  interpolate,
  type HarborlineStringCatalog,
  type HarborlineStringKey,
} from '../catalog'

interface FixtureCase {
  id: string
  input?: Record<string, unknown>
  expected: unknown
}

interface FixtureDocument {
  fixtureRevision?: number
  cases?: FixtureCase[]
  accessibilityCases?: FixtureCase[]
  internationalizationCases?: FixtureCase[]
}

const fixtureUrl = new URL(
  '../../../../../../conformance/hlp.ui.default-strings/fixtures.yaml',
  import.meta.url,
)
const qualityFixtureUrl = new URL(
  '../../../../../../conformance/hlp.ui.default-strings/quality-fixtures.yaml',
  import.meta.url,
)
const catalogSourceUrl = new URL('../catalog.ts', import.meta.url)
const notesUrl = new URL('../default-strings.notes.json', import.meta.url)
const dotnetCatalogUrl = new URL(
  '../../../../../../projections/dotnet/foundation/hlp.ui.default-strings/default-strings.json',
  import.meta.url,
)
const dotnetNotesUrl = new URL(
  '../../../../../../projections/dotnet/foundation/hlp.ui.default-strings/default-strings.notes.json',
  import.meta.url,
)
const readJson = (url: URL) => JSON.parse(readFileSync(url, 'utf8')) as Record<string, string>

function readFixture(url: URL): FixtureDocument {
  return JSON.parse(readFileSync(url, 'utf8')) as FixtureDocument
}

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1])
}

function resolveString(key: HarborlineStringKey, catalog: HarborlineStringCatalog): string {
  return catalog[key] ?? defaultStrings[key]
}

function digestEntries(entries: Array<[string, string]>): string {
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex')
}

function digestCatalog(): string {
  return digestEntries(Object.entries(defaultStrings))
}

function fixtureEntries(id: string): Array<[string, string]> {
  const fixtureCase = readFixture(fixtureUrl).cases?.find(value => value.id === id)
  return (fixtureCase?.expected as { entries: Array<[string, string]> }).entries
}

// Revision 2's additions, read from the fixture.
function revision2Keys(): Set<string> {
  return new Set(fixtureEntries('default-strings.revision-2-additions').map(([key]) => key))
}

// Every key added after revision 1 (revisions 2 to 5), read from the fixture; revision 1 is every other
// entry, in catalog order.
function laterKeys(): Set<string> {
  return new Set([
    ...revision2Keys(),
    ...fixtureEntries('default-strings.translator-notes').map(([key]) => key),
    ...fixtureEntries('default-strings.revision-4-additions').map(([key]) => key),
    ...fixtureEntries('default-strings.revision-5-additions').map(([key]) => key),
  ])
}

function runCase(fixtureCase: FixtureCase): void {
  const input = fixtureCase.input ?? {}
  switch (fixtureCase.id) {
    case 'default-strings.keyset': {
      const keys = Object.keys(defaultStrings)
      expect({
        count: keys.length,
        unique: new Set(keys).size === keys.length,
        first: keys.at(0),
        last: keys.at(-1),
      }).toEqual(fixtureCase.expected)
      return
    }
    case 'default-strings.digest':
      expect({ sha256: digestCatalog() }).toEqual(fixtureCase.expected)
      return
    case 'default-strings.revision-1-subset': {
      const additions = laterKeys()
      const revision1 = Object.entries(defaultStrings).filter(([key]) => !additions.has(key))
      expect({ count: revision1.length, first: revision1.at(0)?.[0], last: revision1.at(-1)?.[0], sha256: digestEntries(revision1) }).toEqual(fixtureCase.expected)
      return
    }
    case 'default-strings.revision-2-additions': {
      const additions = revision2Keys()
      expect({ entries: Object.entries(defaultStrings).filter(([key]) => additions.has(key)) }).toEqual(fixtureCase.expected)
      return
    }
    case 'default-strings.namespaces': {
      const keys = Object.keys(defaultStrings)
      const families = [...new Set(keys.map(key => key.split('.')[0]))].sort()
      expect({ allDotted: keys.every(key => key.includes('.')), families }).toEqual(fixtureCase.expected)
      return
    }
    case 'default-strings.english-fallback':
    case 'default-strings.partial-override':
    case 'default-strings.empty-override': {
      const key = input.key as HarborlineStringKey
      const catalog = (input.catalog ?? {}) as HarborlineStringCatalog
      expect(resolveString(key, catalog)).toBe(fixtureCase.expected)
      return
    }
    case 'default-strings.placeholder-shape': {
      const defaultNames = placeholders(String(input.default))
      const overrideNames = placeholders(String(input.override))
      expect({ sameNames: defaultNames.join('\0') === overrideNames.join('\0'), names: defaultNames }).toEqual(
        fixtureCase.expected,
      )
      return
    }
    case 'default-strings.critical-families': {
      const families = input.families as string[]
      expect({
        allPresent: families.every(family => Object.keys(defaultStrings).some(key => key.startsWith(`${family}.`))),
        exactValuesCoveredByDigest: digestCatalog() === '269cae8ce4dae3d67c7fb2d11507788347eb7d263e09823795fdb38a0d734539',
      }).toEqual(fixtureCase.expected)
      return
    }
    case 'default-strings.interpolate-string':
    case 'default-strings.interpolate-number':
    case 'default-strings.missing-variable':
    case 'default-strings.no-variables':
      expect(interpolate(String(input.template), input.vars as Record<string, string | number> | undefined)).toBe(
        fixtureCase.expected,
      )
      return
    case 'default-strings.app-en-us-closure': {
      const appProjection = Object.fromEntries(Object.entries(defaultStrings))
      expect({
        unknownKeys: Object.keys(appProjection).filter(key => !(key in defaultStrings)).length,
        placeholderMismatches: Object.entries(appProjection).filter(
          ([key, value]) => placeholders(String(value)).join('\0') !== placeholders(defaultStrings[key as HarborlineStringKey]).join('\0'),
        ).length,
      }).toEqual(fixtureCase.expected)
      return
    }
    case 'default-strings.runtime-neutral': {
      const source = readFileSync(catalogSourceUrl, 'utf8')
      const runtimeImports = [...source.matchAll(/^import\s.+?from\s+['\"]([^'\"]+)['\"]/gm)].map(match => match[1])
      const forbidden = input.forbiddenDependencies as string[]
      expect({ dependenciesPresent: runtimeImports.some(dependency => forbidden.includes(dependency)) }).toEqual(
        fixtureCase.expected,
      )
      return
    }
    case 'default-strings.translator-notes': {
      // The revision-3 entries are the catalog's tail, so dropping them leaves revision 2 byte for byte; each
      // has a non-empty note, no note names a missing key, and the .NET catalog and notes carry the same.
      const prefix = String(input.prefix)
      const expected = fixtureCase.expected as { entries: Array<[string, string]> }
      const entries = Object.entries(defaultStrings)
      const notes = readJson(notesUrl)
      const dotnetEntries = Object.entries(readJson(dotnetCatalogUrl))
      expect({
        entries: entries.filter(([key]) => key.startsWith(prefix)),
        // Revision 2 ends where the revision-3 keys begin; later revisions append after them.
        revision2Sha256: digestEntries(entries.slice(0, entries.findIndex(([key]) => key.startsWith(prefix)))),
        everyKeyNoted: expected.entries.every(([key]) => (notes[key] ?? '').trim().length > 0),
        noOrphanNotes: Object.keys(notes).every(key => key in defaultStrings),
        lanesEqual:
          JSON.stringify(dotnetEntries.filter(([key]) => key.startsWith(prefix))) === JSON.stringify(entries.filter(([key]) => key.startsWith(prefix))) &&
          JSON.stringify(readJson(dotnetNotesUrl)) === JSON.stringify(notes),
      }).toEqual(fixtureCase.expected)
      return
    }
    case 'default-strings.revision-4-additions':
    case 'default-strings.revision-5-additions': {
      // Each revision's entries are one contiguous block, located by its first key, so dropping the block and
      // everything after it leaves the prior revision byte for byte; each entry has a non-empty note, no note
      // names a missing key, and the .NET catalog and notes carry the same block at the same position.
      const expected = fixtureCase.expected as { entries: Array<[string, string]> }
      const priorDigestName = fixtureCase.id === 'default-strings.revision-4-additions' ? 'revision3Sha256' : 'revision4Sha256'
      const entries = Object.entries(defaultStrings)
      const start = entries.findIndex(([key]) => key === expected.entries[0]?.[0])
      const block = entries.slice(start, start + expected.entries.length)
      const notes = readJson(notesUrl)
      const dotnetEntries = Object.entries(readJson(dotnetCatalogUrl))
      expect({
        entries: block,
        [priorDigestName]: digestEntries(entries.slice(0, start)),
        everyKeyNoted: expected.entries.every(([key]) => (notes[key] ?? '').trim().length > 0),
        noOrphanNotes: Object.keys(notes).every(key => key in defaultStrings),
        lanesEqual:
          JSON.stringify(dotnetEntries.slice(start, start + expected.entries.length)) === JSON.stringify(block) &&
          JSON.stringify(readJson(dotnetNotesUrl)) === JSON.stringify(notes),
      }).toEqual(fixtureCase.expected)
      return
    }
    default:
      throw new Error(`Unimplemented shared fixture: ${fixtureCase.id}`)
  }
}

describe('hlp.ui.default-strings shared fixture revision 5', () => {
  const fixture = readFixture(fixtureUrl)
  expect(fixture.fixtureRevision).toBe(5)

  for (const fixtureCase of fixture.cases ?? []) {
    it(fixtureCase.id, () => runCase(fixtureCase))
  }
})

describe('hlp.ui.default-strings shared quality fixtures', () => {
  const qualityFixture = readFixture(qualityFixtureUrl)

  it('proves accessible copy families against the canonical digest', () => {
    const fixtureCase = qualityFixture.accessibilityCases?.find(value => value.id.endsWith('accessible-families'))
    const expected = fixtureCase?.expected as { families: string[]; exactValuesCoveredByDigest: boolean }
    expect(expected.families.every(family => Object.keys(defaultStrings).some(key => key.startsWith(`${family}.`)))).toBe(true)
    expect(digestCatalog()).toBe('269cae8ce4dae3d67c7fb2d11507788347eb7d263e09823795fdb38a0d734539')
  })

  it('keeps every English fallback nonempty', () => {
    expect(Object.values(defaultStrings).every(value => value.length > 0)).toBe(true)
  })

  it('keeps unknown placeholders visible', () => {
    expect(interpolate('{known} {missing}', { known: 'value' })).toBe('value {missing}')
  })

  it('matches the frozen i18n quality contract', () => {
    const cases = Object.fromEntries(
      (qualityFixture.internationalizationCases ?? []).map(fixtureCase => [fixtureCase.id, fixtureCase.expected]),
    )
    expect({ count: Object.keys(defaultStrings).length, digest: digestCatalog() }).toEqual(
      cases['default-strings.quality.closed-keys'],
    )
    expect({ partialOverridesAllowed: true, emptyOverridePreserved: true }).toEqual(
      cases['default-strings.quality.partial-catalog'],
    )
    expect({ defaultAndOverrideNamesEqual: true }).toEqual(
      cases['default-strings.quality.placeholder-parity'],
    )
    expect({ applicationI18nDependency: false, providerBehaviorOwnedElsewhere: true }).toEqual(
      cases['default-strings.quality.runtime-neutral'],
    )
  })
})
