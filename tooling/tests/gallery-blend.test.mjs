import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'

import {applyMatrix, groupPairs, inkMatrix, isGalleryOrigin, pairStories, plusLighter, toHex, GALLERY_ORIGIN, TINTS} from '../../gallery/blend/blend.mjs'

const story = (id, title, name) => ({[id]: {id, title, name, type: 'story'}})

test('stories pair by title and name, not by id', () => {
  const react = {entries: {
    ...story('platform-tooltip--interaction', 'Platform/Tooltip', 'Focus and dismissal'),
    ...story('platform-tooltip--lifecycle', 'Platform/Tooltip', 'Delayed lifecycle'),
    ...story('platform-only-react--a', 'Platform/Only React', 'A'),
    'platform-tooltip--docs': {id: 'platform-tooltip--docs', title: 'Platform/Tooltip', name: 'Docs', type: 'docs'},
  }}
  const blazor = {entries: {
    ...story('platform-tooltip--focus-and-dismissal', 'Platform/Tooltip', 'Focus and dismissal'),
    ...story('platform-tooltip--delayed-lifecycle', 'Platform/Tooltip', 'Delayed lifecycle'),
    ...story('platform-only-blazor--b', 'Platform/Only Blazor', 'B'),
  }}
  assert.deepEqual(pairStories(react, blazor), {
    pairs: [
      {title: 'Platform/Tooltip', name: 'Delayed lifecycle', react: 'platform-tooltip--lifecycle', blazor: 'platform-tooltip--delayed-lifecycle'},
      {title: 'Platform/Tooltip', name: 'Focus and dismissal', react: 'platform-tooltip--interaction', blazor: 'platform-tooltip--focus-and-dismissal'},
    ],
    reactOnly: [{title: 'Platform/Only React', name: 'A', react: 'platform-only-react--a'}],
    blazorOnly: [{title: 'Platform/Only Blazor', name: 'B', blazor: 'platform-only-blazor--b'}],
  })
})

test('cyan/yellow matrices turn white to black and ink to half channels', () => {
  const react = inkMatrix([0, 0.5, 0.5])
  const blazor = inkMatrix([0.5, 0.5, 0])
  assert.equal(toHex(applyMatrix(react, [1, 1, 1, 1])), '#000000')
  assert.equal(toHex(applyMatrix(blazor, [1, 1, 1, 1])), '#000000')
  assert.equal(toHex(applyMatrix(react, [0, 0, 0, 1])), '#008080')
  assert.equal(toHex(applyMatrix(blazor, [0, 0, 0, 1])), '#808000')
})

test('aligned ink overlaps green, a lone stroke keeps its host colour', () => {
  const ink = [0, 0, 0, 1]
  const paper = [1, 1, 1, 1]
  const react = inkMatrix([0, 0.5, 0.5])
  const blazor = inkMatrix([0.5, 0.5, 0])
  assert.equal(toHex(plusLighter(applyMatrix(react, ink), applyMatrix(blazor, ink))), '#80ff80')
  assert.equal(toHex(plusLighter(applyMatrix(react, ink), applyMatrix(blazor, paper))), '#008080')
  assert.equal(toHex(plusLighter(applyMatrix(react, paper), applyMatrix(blazor, ink))), '#808000')
})

test('the page tints are cyan for React and yellow for Blazor', () => {
  assert.deepEqual(TINTS, {react: [0, 0.5, 0.5], blazor: [0.5, 0.5, 0]})
})

test('the matrix is a 20-value feColorMatrix that keeps alpha', () => {
  const values = inkMatrix([0, 0.5, 0.5])
  assert.equal(values.length, 20)
  assert.deepEqual(values.slice(15), [0, 0, 0, 1, 0])
})

test('only plain-http loopback origins pass the origin check', () => {
  assert.equal(isGalleryOrigin('http://127.0.0.1:6108'), true)
  assert.equal(isGalleryOrigin('http://localhost:6116'), true)
  assert.equal(isGalleryOrigin('http://127.0.0.1:6206'), true)
  assert.equal(isGalleryOrigin('http://127.0.0.1:7000'), true)
  assert.equal(isGalleryOrigin('http://127.0.0.1'), false)
  assert.equal(isGalleryOrigin('http://127.0.0.1:6108.evil.test'), false)
  assert.equal(isGalleryOrigin('https://127.0.0.1:6108'), false)
  assert.equal(isGalleryOrigin('http://evil.test:6108'), false)
  assert.equal(isGalleryOrigin('http://127.0.0.1:610800'), false)
  assert.equal(isGalleryOrigin('null'), false)
})

test('the preview relay uses the same origin check as the blend page', () => {
  const relay = readFileSync(new URL('../../gallery/blend/relay/blend-relay.js', import.meta.url), 'utf8')
  assert.ok(relay.includes(GALLERY_ORIGIN.source), 'blend-relay.js must carry the GALLERY_ORIGIN pattern')
})

test('the sidebar groups pairs by the first title segment, then by component', () => {
  const pair = (title, name) => ({title, name, react: 'r', blazor: 'b'})
  const tree = groupPairs([
    pair('Experimental/App Shell Rev6 State', 'Sign Out'),
    pair('Platform/Tooltip', 'Focus and dismissal'),
    pair('Platform/Tooltip', 'Delayed lifecycle'),
    pair('Solo', 'Default'),
  ])
  assert.deepEqual(tree.map(group => [group.group, group.components.map(component => [component.name, component.stories.map(story => story.name)])]), [
    ['Experimental', [['App Shell Rev6 State', ['Sign Out']]]],
    ['Platform', [['Tooltip', ['Focus and dismissal', 'Delayed lifecycle']]]],
    ['', [['Solo', ['Default']]]],
  ])
})
