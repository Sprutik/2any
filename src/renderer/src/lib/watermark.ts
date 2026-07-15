/**
 * Renders watermark text to a transparent PNG via canvas. FFmpeg then
 * composites it with the overlay filter — this works in both runtimes,
 * unlike drawtext (missing in ffmpeg.wasm and needs font files natively).
 */
export async function renderTextWatermark(
  text: string,
  size: number,
  color: string,
  opacity: number
): Promise<Uint8Array> {
  const font = `bold ${size}px Arial, "Segoe UI", sans-serif`
  const measure = document.createElement('canvas').getContext('2d')
  if (!measure) throw new Error('Canvas 2D context unavailable')
  measure.font = font
  const textWidth = measure.measureText(text).width

  const pad = Math.ceil(size * 0.3)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(textWidth) + pad * 2)
  canvas.height = Math.ceil(size * 1.5)
  const ctx = canvas.getContext('2d')!
  ctx.font = font
  ctx.textBaseline = 'middle'
  ctx.globalAlpha = Math.min(1, Math.max(0.05, opacity / 100))
  // thin dark outline keeps light text readable on light backgrounds
  ctx.strokeStyle = 'rgba(0,0,0,0.4)'
  ctx.lineWidth = Math.max(1, size / 16)
  ctx.strokeText(text, pad, canvas.height / 2)
  ctx.fillStyle = color
  ctx.fillText(text, pad, canvas.height / 2)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Watermark rendering failed')
  return new Uint8Array(await blob.arrayBuffer())
}
