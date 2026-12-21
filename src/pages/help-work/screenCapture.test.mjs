import assert from 'node:assert/strict'
import test from 'node:test'

import { computeSelfExclusion, parseCssRgb } from './screenCapture.ts'

const darkSurface = [34, 35, 37]
const greenButton = [107, 205, 152]
const blueButton = [164, 202, 250]

function makeMonitorPixels(width, height, selfRect, drawSelf = true) {
  return (x, y) => {
    if (
      drawSelf &&
      x >= selfRect.x &&
      x < selfRect.x + selfRect.width &&
      y >= selfRect.y &&
      y < selfRect.y + selfRect.height
    ) {
      if (y > selfRect.y + selfRect.height - 180 && x < selfRect.x + selfRect.width / 2) {
        return greenButton
      }
      if (y > selfRect.y + selfRect.height - 180 && x >= selfRect.x + selfRect.width / 2) {
        return blueButton
      }
      return darkSurface
    }
    return [245, 246, 248] // Workspace (IDE / Zoom)
  }
}

test('crops out helper window cleanly when docked on the right side of Retina macOS screen', () => {
  // CSS screen 1512x982 -> Retina capture 3024x1964; helper docked on right: x=1080..1512, y=37..982
  const geom = {
    screenWidth: 1512,
    screenHeight: 982,
    availLeft: 0,
    availTop: 37,
    windowX: 1080,
    windowY: 37,
    outerWidth: 432,
    outerHeight: 945,
    innerWidth: 432,
    innerHeight: 858,
    visible: true,
  }
  const probes = [
    { viewportX: 200, viewportY: 120, rgb: darkSurface },
    { viewportX: 90, viewportY: 810, rgb: greenButton },
    { viewportX: 330, viewportY: 810, rgb: blueButton },
  ]
  const selfVideoRect = { x: 2160, y: 74, width: 864, height: 1890 }
  const result = computeSelfExclusion(
    3024,
    1964,
    geom,
    probes,
    makeMonitorPixels(3024, 1964, selfVideoRect, true),
  )

  assert.equal(result.kind, 'exclude')
  assert.deepEqual(result.crop, { x: 0, y: 0, width: 2160, height: 1964 })
  assert.equal(result.mask, null)
})

test('masks only floating corner helper rectangle without cutting workspace above it', () => {
  const geom = {
    screenWidth: 1512,
    screenHeight: 982,
    availLeft: 0,
    availTop: 25,
    windowX: 1092,
    windowY: 520,
    outerWidth: 420,
    outerHeight: 462,
    innerWidth: 420,
    innerHeight: 380,
    visible: true,
  }
  const probes = [
    { viewportX: 180, viewportY: 80, rgb: darkSurface },
    { viewportX: 80, viewportY: 340, rgb: greenButton },
    { viewportX: 320, viewportY: 340, rgb: blueButton },
  ]
  const selfVideoRect = { x: 2184, y: 1040, width: 840, height: 924 }
  const result = computeSelfExclusion(
    3024,
    1964,
    geom,
    probes,
    makeMonitorPixels(3024, 1964, selfVideoRect, true),
  )

  assert.equal(result.kind, 'exclude')
  assert.deepEqual(result.crop, { x: 0, y: 0, width: 3024, height: 1964 })
  assert.deepEqual(result.mask, selfVideoRect)
})

test('keeps full frame intact when captured monitor is a second display without helper window', () => {
  const geom = {
    screenWidth: 1512,
    screenHeight: 982,
    availLeft: 0,
    availTop: 37,
    windowX: 1080,
    windowY: 37,
    outerWidth: 432,
    outerHeight: 945,
    innerWidth: 432,
    innerHeight: 858,
    visible: true,
  }
  const probes = [
    { viewportX: 200, viewportY: 120, rgb: darkSurface },
    { viewportX: 90, viewportY: 810, rgb: greenButton },
    { viewportX: 330, viewportY: 810, rgb: blueButton },
  ]
  const selfVideoRect = { x: 2160, y: 74, width: 864, height: 1890 }
  // drawSelf = false simulates capturing Monitor 1 while helper sits on Monitor 2
  const result = computeSelfExclusion(
    3024,
    1964,
    geom,
    probes,
    makeMonitorPixels(3024, 1964, selfVideoRect, false),
  )

  assert.equal(result.kind, 'keep')
  assert.deepEqual(result.crop, { x: 0, y: 0, width: 3024, height: 1964 })
  assert.equal(result.mask, null)
})

test('reports covered when helper window itself is maximized over >=85% of screen', () => {
  const geom = {
    screenWidth: 1512,
    screenHeight: 982,
    availLeft: 0,
    availTop: 25,
    windowX: 0,
    windowY: 25,
    outerWidth: 1512,
    outerHeight: 957,
    innerWidth: 1512,
    innerHeight: 875,
    visible: true,
  }
  const probes = [
    { viewportX: 400, viewportY: 200, rgb: darkSurface },
    { viewportX: 200, viewportY: 830, rgb: greenButton },
  ]
  const selfVideoRect = { x: 0, y: 50, width: 3024, height: 1914 }
  const result = computeSelfExclusion(
    3024,
    1964,
    geom,
    probes,
    makeMonitorPixels(3024, 1964, selfVideoRect, true),
  )

  assert.equal(result.kind, 'covered')
  assert.deepEqual(parseCssRgb('rgb(34, 35, 37)'), [34, 35, 37])
})
