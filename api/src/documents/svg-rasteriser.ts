import { spawn } from 'node:child_process'

/** Design §3: a render that takes longer is killed and the upload refused. */
const SVG_RENDER_TIMEOUT_MS = 5_000
/** A 1024 × 1024 RGBA PNG is at most ~4 MB: anything far larger is not ours. */
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024
/** Each render is a node process (~50 MB): uploads beyond these wait for a free slot. */
const MAX_PARALLEL_RENDERS = 2

/**
 * The child: reads the (already allowlisted) SVG from stdin and writes a PNG that fits inside `maxSide` to stdout.
 * Rasterised straight at the output size so a tiny viewBox stays sharp; the density is clamped to sharp's minimum of
 * 1, so a huge declared size is rendered small and scaled down instead of being refused. Kept as source text so the
 * same code runs from `dist/` and under ts-jest; it needs nothing but sharp, whose path is its first argument.
 */
const CHILD_SOURCE = `
const sharp = require(process.argv[1])
const maxSide = Number(process.argv[2])
const maxPixels = Number(process.argv[3])
sharp.cache(false)
sharp.concurrency(1)
const chunks = []
process.stdin.on('data', (chunk) => chunks.push(chunk))
process.stdin.on('end', async () => {
  try {
    const svg = Buffer.concat(chunks)
    const { format, width, height } = await sharp(svg, { limitInputPixels: false }).metadata()
    if (format !== 'svg' || !width || !height) process.exit(2)
    const density = Math.max(1, (72 * maxSide) / Math.max(width, height))
    const png = await sharp(svg, { density, limitInputPixels: maxPixels })
      .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 1 })
      .toBuffer()
    process.stdout.write(png, () => process.exit(0))
  } catch {
    process.exit(3)
  }
})
`

/** Only what the OS needs to start node: the child never sees the api's secrets. */
const childEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {}
  for (const name of ['SystemRoot', 'TEMP', 'TMP', 'TMPDIR']) {
    const value = process.env[name]
    if (value !== undefined) env[name] = value
  }
  return env
}

let running = 0
const waiting: (() => void)[] = []

async function withRenderSlot<T>(render: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL_RENDERS) await new Promise<void>((resolve) => waiting.push(resolve))
  running += 1
  try {
    return await render()
  } finally {
    running -= 1
    waiting.shift()?.()
  }
}

function renderInChild(svg: Buffer, maxSide: number, maxPixels: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // A child process, not a worker thread: librsvg cannot be interrupted, a process can be killed.
    const child = spawn(
      process.execPath,
      ['-e', CHILD_SOURCE, require.resolve('sharp'), String(maxSide), String(maxPixels)],
      { stdio: ['pipe', 'pipe', 'ignore'], env: childEnv(), windowsHide: true },
    )
    const chunks: Buffer[] = []
    let size = 0
    let failure: string | null = null
    const kill = (reason: string) => {
      failure ??= reason
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => {
      kill('The SVG render timed out.')
    }, SVG_RENDER_TIMEOUT_MS)
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_OUTPUT_BYTES) kill('The SVG render produced too much output.')
      else chunks.push(chunk)
    })
    child.on('error', (err) => {
      kill(err.message)
    })
    // EPIPE when the child exits before reading everything: its exit code decides.
    child.stdin.on('error', () => undefined)
    child.on('close', (code) => {
      clearTimeout(timer)
      if (failure === null && code === 0) resolve(Buffer.concat(chunks))
      else reject(new Error(failure ?? `The SVG render failed (exit code ${String(code)}).`))
    })
    child.stdin.end(svg)
  })
}

/**
 * Rasterises an allowlisted SVG to a PNG inside `maxSide` × `maxSide`, in a child process killed after 5 s.
 * Rejects when the render fails, times out or exceeds the pixel limit.
 */
export function rasteriseSvg(svg: Buffer, maxSide: number, maxPixels: number): Promise<Buffer> {
  return withRenderSlot(() => renderInChild(svg, maxSide, maxPixels))
}
