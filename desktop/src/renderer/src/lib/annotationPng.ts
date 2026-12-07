// Compose the exported classroom preview: the live deck (captured by the
// Electron shell) under the transparent annotation PNG Excalidraw exports.
// Browser-only, so it stays out of the node --test surface; the backend test
// proves the resulting bytes reach a record as a real, non-empty PNG.

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('无法读取批注图片'))
    reader.readAsDataURL(blob)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('无法读取课堂底图'))
    image.src = src
  })
}

/**
 * Draw `base` and then the annotation blob at the deck's native pixel size.
 * Either side may be missing: with only annotations the result is still a
 * usable PNG; with neither there is no preview to attach.
 */
export async function composeAnnotationPng(
  baseDataUrl: string | null,
  annotation: Blob | null,
  width = 1280,
  height = 720,
): Promise<string | null> {
  if (!baseDataUrl && !annotation) return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return baseDataUrl || (annotation ? await blobToDataUrl(annotation) : null)
  if (baseDataUrl) {
    try {
      ctx.drawImage(await loadImage(baseDataUrl), 0, 0, width, height)
    } catch {
      // The capture failed; an annotation-only preview still shows the marks.
    }
  }
  if (annotation) {
    try {
      const src = await blobToDataUrl(annotation)
      ctx.drawImage(await loadImage(src), 0, 0, width, height)
    } catch {
      // Excalidraw could not export; keep the deck capture alone.
    }
  }
  const composed = canvas.toDataURL('image/png')
  return composed.startsWith('data:image/png') ? composed : null
}
