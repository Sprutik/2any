import { spawn } from 'node:child_process'
import { expect } from 'vitest'
import ffmpegBinary from 'ffmpeg-static'

const ffmpegPath = ffmpegBinary as unknown as string

export function ffmpeg(args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args)
    let stderr = ''
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    proc.on('error', reject)
    proc.on('close', (code) => resolve({ code: code ?? -1, stderr }))
  })
}

export async function ffmpegOrThrow(args: string[]): Promise<void> {
  const result = await ffmpeg(args)
  if (result.code !== 0) {
    throw new Error(`ffmpeg ${args.join(' ')} failed:\n${result.stderr.slice(-1500)}`)
  }
}

/** "Readable" = FFmpeg can fully decode the file without errors. */
export async function assertDecodable(file: string): Promise<void> {
  const result = await ffmpeg(['-v', 'error', '-i', file, '-f', 'null', '-'])
  expect(result.code, `decode ${file}:\n${result.stderr.slice(0, 800)}`).toBe(0)
}
