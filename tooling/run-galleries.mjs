#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { prepareGalleries } from './prepare-galleries.mjs'
import { resolveCommand } from './resolve-command.mjs'

const mode = process.argv[2] ?? 'both'
if (!['react', 'blazor', 'blend', 'both'].includes(mode)) throw new Error(`unknown gallery mode ${mode}`)

// The port variables the gallery gate reads, so a second checkout can run beside the default ports.
const ports = {
  react: process.env.HARBORLINE_GALLERY_REACT_PORT ?? '6106',
  blazor: process.env.HARBORLINE_GALLERY_BLAZOR_PORT ?? '6107',
  blend: process.env.HARBORLINE_GALLERY_BLEND_PORT ?? '6108',
}
// The blend page is static and only frames the other two galleries, so it needs no prepare.
const prepared = mode === 'blend' ? null : prepareGalleries({ packagesReady: process.argv.includes('--packages-ready') })
const children = []
const detached = process.platform !== 'win32'

function start(executable, args, cwd) {
  const resolved = resolveCommand(executable, args)
  const child = spawn(resolved.executable, resolved.args, { cwd, stdio: 'inherit', detached, env: { ...process.env, NO_COLOR: '1' } })
  children.push(child)
  child.on('exit', code => {
    if (code && !process.exitCode) process.exitCode = code
  })
}

function stop() {
  for (const child of children) {
    if (!child.pid || child.killed) continue
    try {
      if (detached) process.kill(-child.pid, 'SIGTERM')
      // On Windows child.kill() reaches only the direct child; taskkill /T fells the tree.
      else if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      else child.kill('SIGTERM')
    } catch {
      // The process already exited.
    }
  }
}

function serveBlend() {
  const root = fileURLToPath(new URL('../gallery/blend/', import.meta.url))
  const types = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript' }
  const server = createServer(async (request, response) => {
    try {
      // Inside the try: a malformed escape such as /%E0 must answer 404, not crash every gallery.
      const path = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname)
      const file = resolve(root, `.${path.endsWith('/') ? `${path}index.html` : path}`)
      if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error('outside gallery/blend')
      const body = await readFile(file)
      response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  server.on('error', error => {
    process.stderr.write(`Blend gallery: ${error.message}\n`)
    process.exitCode = 1
  })
  server.listen(Number(ports.blend), '127.0.0.1')
}

process.on('SIGINT', () => { stop(); process.exit(130) })
process.on('SIGTERM', () => { stop(); process.exit(143) })
process.on('exit', stop)

if (mode === 'react' || mode === 'both') {
  start('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', ports.react], prepared.reactGallery)
  process.stdout.write(`React Storybook: http://127.0.0.1:${ports.react}\n`)
}
if (mode === 'blazor' || mode === 'both') {
  start(prepared.dotnet.executable, [
    'run', '--project', prepared.blazorProject,
    '--configuration', 'Release', '--no-restore',
    '--urls', `http://127.0.0.1:${ports.blazor}`,
  ], resolve(prepared.blazorProject, '..'))
  process.stdout.write(`Blazor Blazing Story: http://127.0.0.1:${ports.blazor}\n`)
}
if (mode === 'blend' || mode === 'both') {
  serveBlend()
  const query = ports.react === '6106' && ports.blazor === '6107' ? '' : `?react=http://127.0.0.1:${ports.react}&blazor=http://127.0.0.1:${ports.blazor}`
  process.stdout.write(`Blend gallery: http://127.0.0.1:${ports.blend}/${query}\n`)
}

await Promise.all(children.map(child => new Promise(resolveExit => child.on('exit', resolveExit))))
// The blend server keeps the process alive on its own; once the framed galleries exit, it has nothing to show.
if (mode === 'both') process.exit()
