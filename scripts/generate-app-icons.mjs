import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const root = process.cwd();
const src = path.join(root, "public", "logo.png");
const app = path.join(root, "src", "app");

async function squarePng(size, outPath) {
  const meta = await sharp(src).metadata();
  const scale = Math.min(size / meta.width, size / meta.height);
  const w = Math.max(1, Math.round(meta.width * scale));
  const h = Math.max(1, Math.round(meta.height * scale));
  const resized = await sharp(src)
    .ensureAlpha()
    .resize(w, h, {
      fit: "inside",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();

  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: resized, gravity: "centre" }])
    .png()
    .toFile(outPath);

  console.log(`wrote ${outPath} (${size}x${size})`);
}

/** Multi-size ICO with PNG-compressed frames (modern browsers / Next). */
function buildIco(pngBuffers) {
  const count = pngBuffers.length;
  const headerSize = 6 + count * 16;
  let offset = headerSize;
  const entries = pngBuffers.map((buf) => {
    const entry = {
      buf,
      offset,
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
    offset += buf.length;
    return entry;
  });

  const out = Buffer.alloc(offset);
  out.writeUInt16LE(0, 0);
  out.writeUInt16LE(1, 2);
  out.writeUInt16LE(count, 4);

  let dir = 6;
  for (const entry of entries) {
    out.writeUInt8(entry.width >= 256 ? 0 : entry.width, dir);
    out.writeUInt8(entry.height >= 256 ? 0 : entry.height, dir + 1);
    out.writeUInt8(0, dir + 2);
    out.writeUInt8(0, dir + 3);
    out.writeUInt16LE(1, dir + 4);
    out.writeUInt16LE(32, dir + 6);
    out.writeUInt32LE(entry.buf.length, dir + 8);
    out.writeUInt32LE(entry.offset, dir + 12);
    entry.buf.copy(out, entry.offset);
    dir += 16;
  }
  return out;
}

async function sizedPngBuffer(size) {
  const tmp = path.join(root, `tmp-icon-${size}.png`);
  await squarePng(size, tmp);
  const buf = fs.readFileSync(tmp);
  fs.unlinkSync(tmp);
  return buf;
}

await squarePng(512, path.join(app, "icon.png"));
await squarePng(180, path.join(app, "apple-icon.png"));

const pngs = [];
for (const size of [16, 32, 48]) {
  pngs.push(await sizedPngBuffer(size));
}

const icoPath = path.join(app, "favicon.ico");
const ico = buildIco(pngs);
fs.writeFileSync(icoPath, ico);
console.log(`wrote ${icoPath} (${ico.length} bytes)`);
console.log(`header ${ico.subarray(0, 6).toString("hex")}`);
