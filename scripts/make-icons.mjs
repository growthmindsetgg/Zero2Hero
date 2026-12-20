// Renders the PNG and ICO icons from web/public/favicon.svg. Run it after changing the favicon:
//
//   npm install --no-save sharp
//   node scripts/make-icons.mjs
//
// sharp is only a dev tool for this script (--no-save keeps it out of package.json); the site itself has no
// runtime dependency on it. Outputs, all in web/public:
//   favicon-32.png        32x32, for browsers that don't take SVG icons
//   favicon.ico           16, 32 and 48 px PNGs in one ICO, for /favicon.ico requests
//   apple-touch-icon.png  180x180, full-bleed square (iOS rounds the corners itself)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

let sharp;
try {
  sharp = (await import('sharp')).default;
} catch {
  console.error('sharp is not installed. Run: npm install --no-save sharp');
  process.exit(1);
}

const pub = (f) => fileURLToPath(new URL(`../web/public/${f}`, import.meta.url));
const svg = readFileSync(pub('favicon.svg'), 'utf8');
// iOS draws its own rounded corners, so the touch icon is a square tile with no transparent corners.
const square = svg.replace(/(<rect id="tile"[^>]*?) rx="[\d.]+"/, '$1');
if (square === svg) throw new Error('favicon.svg: could not find <rect id="tile" ... rx="...">');

const png = (src, size) => sharp(Buffer.from(src), { density: Math.ceil((72 * size) / 32) * 2 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

/** ICO container holding PNG images (supported by every browser since IE Vista era). */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt8(0, e + 2); // palette
    head.writeUInt8(0, e + 3);
    head.writeUInt16LE(1, e + 4); // colour planes
    head.writeUInt16LE(32, e + 6); // bits per pixel
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((x) => x.data)]);
}

const sizes = [16, 32, 48];
const icoImages = [];
for (const size of sizes) icoImages.push({ size, data: await png(svg, size) });

writeFileSync(pub('favicon-32.png'), icoImages[1].data);
writeFileSync(pub('favicon.ico'), ico(icoImages));
writeFileSync(pub('apple-touch-icon.png'), await png(square, 180));
console.log('Wrote favicon-32.png, favicon.ico (16/32/48) and apple-touch-icon.png in web/public');
