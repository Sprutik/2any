import { ipcMain, dialog, BrowserWindow } from 'electron'
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { writeFile, unlink } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import ffmpegBinary from 'ffmpeg-static'

// electron-builder unpacks the binary next to the asar (see asarUnpack)
const ffmpegPath = (ffmpegBinary ?? 'ffmpeg').replace('app.asar', 'app.asar.unpacked')

export interface ConvertRequest {
  /** Path of the source file, OR raw bytes for sources produced in the renderer (e.g. rasterized SVG). */
  inputPath?: string
  inputBytes?: Uint8Array
  inputExt?: string
  /** Pre-rendered watermark PNG; staged to a temp file replacing the __WM__ token in args. */
  watermarkBytes?: Uint8Array
  outputDir: string
  baseName: string
  ext: string
  args: string[]
}

export interface ConvertResult {
  ok: boolean
  log: string
  outputPath: string
}

/** Batch converts write straight into a folder — dodge collisions with " (n)" suffixes. */
function uniquePath(dir: string, base: string, ext: string): string {
  let candidate = join(dir, `${base}.${ext}`)
  for (let i = 1; existsSync(candidate); i++) {
    candidate = join(dir, `${base} (${i}).${ext}`)
  }
  return candidate
}

function parseTimeMs(text: string, pattern: RegExp): number {
  const m = pattern.exec(text)
  if (!m) return 0
  return (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000
}

function runFFmpeg(
  inputPath: string,
  outputPath: string,
  args: string[],
  onProgress: (percent: number) => void
): Promise<{ ok: boolean; log: string }> {
  return new Promise((resolve) => {
    const proc = spawn(ffmpegPath, ['-y', '-i', inputPath, ...args, outputPath])
    let log = ''
    let durationMs = 0

    proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      log += text
      if (log.length > 100_000) log = log.slice(-50_000)

      if (!durationMs) {
        durationMs = parseTimeMs(text, /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/)
      }
      const timeMs = parseTimeMs(text, /time=(\d+):(\d+):(\d+(?:\.\d+)?)/)
      if (durationMs && timeMs) {
        onProgress(Math.min(99, Math.round((timeMs / durationMs) * 100)))
      }
    })

    proc.on('error', (err) => resolve({ ok: false, log: `${log}\n${String(err)}` }))
    proc.on('close', (code) => {
      if (code === 0) onProgress(100)
      resolve({ ok: code === 0, log })
    })
  })
}

export function registerConverterIpc(): void {
  ipcMain.handle(
    'converter:select-output-dir',
    async (event, defaultDir?: string): Promise<string | null> => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) return null
      const result = await dialog.showOpenDialog(win, {
        title: 'Choose output folder',
        defaultPath: defaultDir && existsSync(defaultDir) ? defaultDir : undefined,
        properties: ['openDirectory', 'createDirectory']
      })
      return result.canceled || !result.filePaths[0] ? null : result.filePaths[0]
    }
  )

  // documents are generated in the renderer (no FFmpeg) — just persist the bytes
  ipcMain.handle(
    'converter:save-bytes',
    async (
      _event,
      req: { outputDir: string; baseName: string; ext: string; bytes: Uint8Array }
    ): Promise<string> => {
      const outputPath = uniquePath(req.outputDir, req.baseName, req.ext)
      await writeFile(outputPath, Buffer.from(req.bytes))
      return outputPath
    }
  )

  ipcMain.handle('converter:convert', async (event, req: ConvertRequest): Promise<ConvertResult> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const outputPath = uniquePath(req.outputDir, req.baseName, req.ext)

    const tempFiles: string[] = []
    const stageTemp = async (bytes: Uint8Array, ext: string): Promise<string> => {
      const path = join(
        tmpdir(),
        `2any-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
      )
      await writeFile(path, Buffer.from(bytes))
      tempFiles.push(path)
      return path
    }

    let inputPath = req.inputPath
    if (!inputPath && req.inputBytes) {
      inputPath = await stageTemp(req.inputBytes, req.inputExt ?? 'bin')
    }
    if (!inputPath) return { ok: false, log: 'No input provided', outputPath }

    let args = req.args
    if (req.watermarkBytes) {
      const wmPath = await stageTemp(req.watermarkBytes, 'png')
      args = args.map((arg) => (arg === '__WM__' ? wmPath : arg))
    }

    try {
      const result = await runFFmpeg(inputPath, outputPath, args, (percent) => {
        if (win && !win.isDestroyed()) win.webContents.send('converter:progress', percent)
      })
      return { ...result, outputPath }
    } finally {
      for (const temp of tempFiles) unlink(temp).catch(() => {})
    }
  })
}
