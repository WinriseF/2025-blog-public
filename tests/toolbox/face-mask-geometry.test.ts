import { describe, expect, it } from 'vitest'
import { centerIfFits, dragRect, editInCrop, editRect, fitView, transformView } from '../../src/lib/face-mask/interactions'
import { clampRect, expandBox } from '../../src/lib/face-mask/geometry'

describe('face-mask geometry', () => {
  it('keeps cropped edits reachable, including marks crossing a crop boundary', () => {
    const crop = { x: 50, y: 20, width: 100, height: 80 }
    const mark = { x: 40, y: 30, width: 30, height: 20 }
    expect(editInCrop(mark, { x: 200, y: 200 }, undefined, crop)).toEqual({ x: 120, y: 80, width: 30, height: 20 })
    expect(editInCrop(mark, { x: -100, y: 0 }, undefined, crop)).toEqual(mark)
  })

  it('keeps rectangles fully inside the image', () => {
    const rect = clampRect({ x: -50, y: 90, width: 80, height: 80 }, 100, 100, 10)
    expect(rect.x).toBeGreaterThanOrEqual(0); expect(rect.y).toBeGreaterThanOrEqual(0)
    expect(rect.x + rect.width).toBeLessThanOrEqual(100); expect(rect.y + rect.height).toBeLessThanOrEqual(100)
  })

  it('clamps oversized masks to the image dimensions', () => {
    expect(clampRect({ x: 10, y: 10, width: 1000, height: 1000 }, 200, 100, 10)).toEqual({ x: 0, y: 0, width: 200, height: 100 })
  })

  it('expands a box symmetrically when there is room', () => {
    expect(expandBox({ x: 40, y: 40, width: 20, height: 20 }, 100, 100, 1)).toEqual({ x: 30, y: 30, width: 40, height: 40 })
  })

})

describe('image masking gestures', () => {
  const image = { width: 120, height: 80 }

  it('centers a zoomed-out image at its current scale only when both dimensions fit', () => {
    const view = { x: -16, y: 28, scale: 0.5 }
    expect(centerIfFits(view, image, image)).toEqual({ x: 30, y: 20, scale: 0.5 })
    expect(centerIfFits(view, image, { width: 120, height: 240 })).toEqual(view)
  })

  it.each([
    { width: 240, height: 80 },
    { width: 120, height: 320 },
    { width: 24, height: 16 }
  ])('stops repeated zoom-out at the initial fitted size for $width × $height', source => {
    const fit = fitView(image, source)
    expect(fit.scale).toBe(Math.min(1, image.width / source.width, image.height / source.height))
    const anchor = { x: 10, y: 20 }
    const enlarged = transformView(fit, anchor, anchor, 2, image, source)
    const minimum = transformView(enlarged, anchor, anchor, 0.1, image, source)
    expect(minimum).toEqual(fit)
    expect(transformView(minimum, anchor, anchor, 0.5, image, source)).toEqual(fit)
  })

  it('draws in reverse and clips the dragged endpoint to the image', () => {
    expect(dragRect({ x: 44, y: 6 }, { x: -30, y: 2 }, image)).toEqual({ x: 0, y: 2, width: 44, height: 4 })
  })

  it('preserves short text-sized masks when moving or dragging their left edge', () => {
    const rect = { x: 35, y: 20, width: 68, height: 6 }
    expect(editRect(rect, { x: -90, y: 1 }, undefined, image)).toEqual({ ...rect, x: 0, y: 21 })
    expect(editRect(rect, { x: -10, y: 15 }, 'w', image)).toEqual({ ...rect, x: 25, width: 78 })
  })

  it('keeps the image point under the moving pinch midpoint', () => {
    const start = { x: 20, y: 10, scale: 1 }
    const result = transformView(start, { x: 80, y: 40 }, { x: 90, y: 50 }, 2, image, image)
    expect((90 - result.x) / result.scale).toBe(60)
    expect((50 - result.y) / result.scale).toBe(30)
  })
})
