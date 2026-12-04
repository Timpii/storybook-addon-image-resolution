// Writes the image fixtures used by the browser tests: npm run fixtures
//
// PNGs are written with node:zlib so no image library is needed. orient6.jpg is
// checked in instead: it is an 800×400 JPEG with EXIF orientation 6 (displayed as
// 400×800), made with Pillow during the research in docs/measurement-research.md.
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const directory = new URL('../browser-test/fixtures/', import.meta.url);
mkdirSync(directory, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

/** @param {Uint8Array} buffer */
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * @param {string} type
 * @param {Buffer} data
 */
function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/**
 * A striped RGB PNG, so scaling is visible when a fixture is viewed by eye.
 * @param {number} width
 * @param {number} height
 * @param {[number, number, number]} colour
 */
function png(width, height, [r, g, b]) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x += 1) {
      const stripe = x % 20 === 0 ? 255 : 0;
      row.set([stripe || r, stripe || g, stripe || b], 1 + x * 3);
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const files = {
  'lie800.png': png(800, 400, [120, 120, 0]),
  'r400.png': png(400, 200, [200, 0, 0]),
  'r800.png': png(800, 400, [0, 150, 0]),
  'r1600.png': png(1600, 800, [0, 0, 200]),
  'vector.svg':
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">' +
    '<rect width="100" height="50" fill="#c33"/><circle cx="50" cy="25" r="20" fill="#fff"/></svg>\n',
  'viewbox.svg':
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50">' +
    '<rect width="100" height="50" fill="#3c3"/><circle cx="50" cy="25" r="20" fill="#fff"/></svg>\n',
};

for (const [name, content] of Object.entries(files)) {
  writeFileSync(new URL(name, directory), content);
}
