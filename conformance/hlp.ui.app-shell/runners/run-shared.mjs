import { runUiModuleShared } from '../../../tooling/run-ui-module-shared.mjs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const browser = spawnSync(process.execPath, ['--test', fileURLToPath(new URL('../divider-browser.test.mjs', import.meta.url))], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' })
// The gate parses this runner's stdout as ONE JSON report, so the browser test's reporter goes to stderr.
if (browser.stdout) process.stderr.write(browser.stdout)
// Rev7 geometry: the shared module against the hand-worked case table the React and Blazor lanes also pass.
const rev7 = spawnSync(process.execPath, ['--test', fileURLToPath(new URL('../rev7/geometry.test.mjs', import.meta.url))], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' })
if (rev7.stdout) process.stderr.write(rev7.stdout)
process.exitCode = runUiModuleShared('hlp.ui.app-shell') && browser.status === 0 && rev7.status === 0 ? 0 : 1
