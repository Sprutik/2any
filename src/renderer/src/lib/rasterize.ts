/**
 * FFmpeg can only decode SVG when built with librsvg, which neither the
 * bundled native build nor ffmpeg.wasm includes. Both runtimes render in
 * Chromium though, so SVGs are rasterized to PNG via <img> + canvas and the
 * PNG is fed through the normal FFmpeg pipeline.
 */
export async function rasterizeSvgToPng(
  file: File,
  width: number | null,
  height: number | null
): Promise<Uint8Array> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error(`Could not parse ${file.name} as SVG`))
      img.src = url
    })
    // SVGs without explicit dimensions report 0×0 — fall back to a sane raster size
    const intrinsicW = img.naturalWidth || 1024
    const intrinsicH = img.naturalHeight || 1024
    let w = width && width > 0 ? Math.round(width) : null
    let h = height && height > 0 ? Math.round(height) : null
    if (w && !h) h = Math.max(1, Math.round((w * intrinsicH) / intrinsicW))
    else if (h && !w) w = Math.max(1, Math.round((h * intrinsicW) / intrinsicH))
    else if (!w || !h) {
      w = intrinsicW
      h = intrinsicH
    }

    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D context unavailable')
    ctx.drawImage(img, 0, 0, w, h)

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error(`Rasterizing ${file.name} failed`)
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    URL.revokeObjectURL(url)
  }
}
