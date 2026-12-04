#!/usr/bin/env node
// Read-only report: for each projection lane, the number of distinct UI modules (`hlp.ui.*`)
// registered in catalog/projections.yaml. Usage: `npm run report:ui-projections`.
//
// The totals describe catalog REGISTRATIONS. They are not passing tests, conformance or
// production readiness; inspect each row's recorded status and run the relevant checks before
// making any such claim.
//
// catalog/projections.yaml is JSON despite its extension (it is generated from
// catalog/modules.yaml), so it is parsed with JSON.parse, exactly as the README's former inline
// command did. Output format is unchanged from that command: one `<projection> <count>` line per
// lane, lanes in default sort order.
import {readFileSync} from 'node:fs'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const UI_MODULE_PREFIX = 'hlp.ui.'

// Pure: projection rows in, sorted [lane, distinctModuleCount] pairs out.
export function countUiModulesByProjection(rows) {
  const uiRows = rows.filter(row => row.moduleId.startsWith(UI_MODULE_PREFIX))
  const lanes = [...new Set(uiRows.map(row => row.projection))].sort()
  return lanes.map(lane => [lane, new Set(uiRows.filter(row => row.projection === lane).map(row => row.moduleId)).size])
}

if (import.meta.main) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const catalog = JSON.parse(readFileSync(resolve(root, 'catalog/projections.yaml'), 'utf8'))
  for (const [lane, count] of countUiModulesByProjection(catalog.projections)) console.log(lane, count)
}
