#!/usr/bin/env bun
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import sharp from "sharp"

// Regenerates the desktop icon set (all channels) from one master PNG.
// Usage: bun script/generate-icons.ts [path/to/master.png]
// Default master: ~/Downloads/Kawaii Face Orb Icon.png
// Top-level Linux/macOS/Windows sets are generated at fixed sizes; the
// android/, ios/, and icon.icon/ subtrees are resized in place to each
// existing file's dimensions so their layout stays intact.

const master = process.argv[2] ?? path.join(os.homedir(), "Downloads", "Kawaii Face Orb Icon.png")
const iconsRoot = path.resolve(import.meta.dir, "../icons")
const channels = ["prod", "dev", "beta"] as const

const source = Bun.file(master)
if (!(await source.exists())) throw new Error(`Master icon not found: ${master}`)
const bytes = Buffer.from(await source.arrayBuffer())
const meta = await sharp(bytes).metadata()
if (!meta.width || !meta.height) throw new Error(`Could not read master icon dimensions: ${master}`)
console.log(`master: ${master} ${meta.width}x${meta.height}`)

async function png(size: number): Promise<Buffer> {
  return sharp(bytes).resize(size, size, { fit: "cover" }).png().toBuffer()
}

async function writePNG(file: string, size: number) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await Bun.write(file, await png(size))
}

async function resizeInPlace(file: string) {
  const info = await sharp(file).metadata()
  if (!info.width || !info.height) return
  const out = await sharp(bytes).resize(info.width, info.height, { fit: "cover" }).png().toBuffer()
  await Bun.write(file, out)
}

async function walkPNGs(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])

  return (
    await Promise.all(
      entries.map(async (entry) => {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) return walkPNGs(full)
        if (entry.isFile() && entry.name.endsWith(".png")) return [full]

        return []
      }),
    )
  ).flat()
}

function ico(images: ReadonlyArray<{ size: number; data: Buffer }>): Buffer {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  const offset = 6 + images.length * 16
  const entries = Buffer.alloc(images.length * 16)
  let cursor = offset
  images.forEach((image, index) => {
    const at = index * 16
    entries[at] = image.size >= 256 ? 0 : image.size
    entries[at + 1] = image.size >= 256 ? 0 : image.size
    entries.writeUInt16LE(1, at + 4)
    entries.writeUInt16LE(32, at + 6)
    entries.writeUInt32LE(image.data.length, at + 8)
    entries.writeUInt32LE(cursor, at + 12)
    cursor += image.data.length
  })

  return Buffer.concat([header, entries, ...images.map((image) => image.data)])
}

function icns(images: ReadonlyArray<{ type: string; data: Buffer }>): Buffer {
  const chunks = images.map((image) => {
    const head = Buffer.alloc(8)
    head.write(image.type, 0, "ascii")
    head.writeUInt32BE(image.data.length + 8, 4)

    return Buffer.concat([head, image.data])
  })
  const body = Buffer.concat(chunks)
  const head = Buffer.alloc(8)
  head.write("icns", 0, "ascii")
  head.writeUInt32BE(body.length + 8, 4)

  return Buffer.concat([head, body])
}

const linuxSizes = [16, 24, 32, 48, 64, 128, 256, 512] as const
const squareSizes = [30, 44, 71, 89, 107, 142, 150, 284, 310] as const

for (const channel of channels) {
  const dir = path.join(iconsRoot, channel)
  if (!(await Bun.file(path.join(dir, "icon.png")).exists()) && channel !== "prod") {
    // Channels without an existing icon set keep whatever they have.
    const stat = await fs.stat(dir).catch(() => undefined)
    if (!stat) continue
  }

  for (const size of linuxSizes) {
    await writePNG(path.join(dir, `${size}x${size}.png`), size)
  }
  await writePNG(path.join(dir, "128x128@2x.png"), 256)
  await writePNG(path.join(dir, "icon.png"), 512)
  await writePNG(path.join(dir, "dock.png"), 512)
  for (const size of squareSizes) {
    await writePNG(path.join(dir, `Square${size}x${size}Logo.png`), size)
  }
  await writePNG(path.join(dir, "StoreLogo.png"), 50)

  const icoSizes = [16, 24, 32, 48, 64, 128, 256]
  await Bun.write(
    path.join(dir, "icon.ico"),
    ico(await Promise.all(icoSizes.map(async (size) => ({ size, data: await png(size) })))),
  )

  const icnsTypes: Record<number, string> = { 16: "icp4", 32: "icp5", 64: "icp6", 128: "ic07", 256: "ic08", 512: "ic09", 1024: "ic10" }
  await Bun.write(
    path.join(dir, "icon.icns"),
    icns(await Promise.all(Object.entries(icnsTypes).map(async ([size, type]) => ({ type, data: await png(Number(size)) })))),
  )

  for (const subtree of ["android", "ios", "icon.icon"]) {
    for (const file of await walkPNGs(path.join(dir, subtree))) {
      await resizeInPlace(file)
    }
  }

  console.log(`generated ${channel} icons`)
}
