export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

/**
 * Map a selection drawn on the overlay (CSS pixels, relative to the display's
 * top-left) to the pixel rectangle of the captured image.
 *
 * The scale comes from the image itself rather than the display's scaleFactor:
 * on fractional Windows scaling (125% / 150%) the captured bitmap is not always
 * exactly `display size * scaleFactor`, and the two axes can round differently.
 *
 * @returns the crop rectangle clamped to the image, or null when the selection
 *   is invalid or lies outside the display.
 */
export function selectionToCrop(selection: Rect, display: Size, image: Size): Rect | null {
  const values = [selection?.x, selection?.y, selection?.width, selection?.height].map(Number)
  if (values.some((n) => !Number.isFinite(n))) return null
  if (!(display.width > 0 && display.height > 0 && image.width > 0 && image.height > 0)) return null

  const scaleX = image.width / display.width
  const scaleY = image.height / display.height
  const left = Math.max(0, Math.round(values[0] * scaleX))
  const top = Math.max(0, Math.round(values[1] * scaleY))
  const right = Math.min(image.width, Math.round((values[0] + values[2]) * scaleX))
  const bottom = Math.min(image.height, Math.round((values[1] + values[3]) * scaleY))
  if (right <= left || bottom <= top) return null

  return { x: left, y: top, width: right - left, height: bottom - top }
}
