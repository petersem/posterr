'use strict';
const fs = require('node:fs');
const path = require('node:path');

// The bridge owns these files. The display has a read-only mount, never follows
// symlinks, never opens a network URL, and never reads more than the stated cap.
function readBounded(file, maxBytes) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('Absolute file path required');
  const resolved = path.resolve(file);
  if (fs.realpathSync(resolved) !== resolved) throw new Error('Symlink paths are not allowed');
  const before = fs.lstatSync(resolved);
  if (!before.isFile() || before.size < 1 || before.size > maxBytes) throw new Error('Invalid file size or type');
  const fd = fs.openSync(resolved, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.size < 1 || stat.size > maxBytes || fs.realpathSync(resolved) !== resolved) throw new Error('File changed while opening');
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const n = fs.readSync(fd, bytes, length, bytes.length - length, null);
      if (!n) break;
      length += n;
    }
    if (length !== stat.size) throw new Error('File changed while reading');
    return bytes.subarray(0, length);
  } finally { fs.closeSync(fd); }
}

const safeArtName = name => typeof name === 'string' && name.length <= 100 && !name.includes('..') && /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:jpe?g|png|webp)$/i.test(name);
const dimensionsOK = (w, h) => Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= 8192 && h <= 8192 && w * h <= 25000000;

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Structural validation is deliberately independent of file extensions. Raster
// bytes are never interpreted as HTML, SVG or script. Full image decoding belongs
// in the bridge/import workflow; the browser remains the raster decoder.
function rasterType(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 20 || bytes.length > 5 * 1024 * 1024) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) {
    let pos = 8, header = false, data = false, end = false;
    while (pos + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(pos), next = pos + 12 + length;
      if (next > bytes.length) return null;
      const kind = bytes.toString('ascii', pos + 4, pos + 8);
      if (!/^[A-Za-z]{4}$/.test(kind) || crc32(bytes.subarray(pos + 4, pos + 8 + length)) !== bytes.readUInt32BE(pos + 8 + length)) return null;
      if (!header && kind !== 'IHDR') return null;
      if (kind === 'IHDR') {
        if (header || length !== 13 || !dimensionsOK(bytes.readUInt32BE(pos + 8), bytes.readUInt32BE(pos + 12))) return null;
        const depth = bytes[pos + 16], color = bytes[pos + 17];
        if (!({0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]}[color] || []).includes(depth) || bytes[pos + 18] !== 0 || bytes[pos + 19] !== 0 || bytes[pos + 20] > 1) return null;
        header = true;
      }
      if (kind === 'IDAT' && length > 0) data = true;
      if (kind === 'IEND') { if (length !== 0 || !data || next !== bytes.length) return null; end = true; break; }
      pos = next;
    }
    return header && end ? 'image/png' : null;
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[bytes.length-2] === 0xff && bytes[bytes.length-1] === 0xd9) {
    let pos = 2, frame = false, scan = false;
    while (pos < bytes.length) {
      if (bytes[pos++] !== 0xff) return null;
      while (bytes[pos] === 0xff) pos++;
      const marker = bytes[pos++];
      if (marker === 0xd9) return frame && scan && pos === bytes.length ? 'image/jpeg' : null;
      if (marker === 0x00 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || pos + 2 > bytes.length) return null;
      const length = bytes.readUInt16BE(pos);
      if (length < 2 || pos + length > bytes.length) return null;
      if ([0xc0,0xc1,0xc2].includes(marker)) {
        if (length < 8 || !dimensionsOK(bytes.readUInt16BE(pos + 5), bytes.readUInt16BE(pos + 3))) return null;
        const components = bytes[pos + 7];
        if (![1,3,4].includes(components) || length !== 8 + 3 * components) return null;
        frame = true;
      }
      pos += length;
      if (marker === 0xda) {
        if (!frame) return null;
        scan = true;
        while (pos < bytes.length) {
          if (bytes[pos] !== 0xff) { pos++; continue; }
          const next = bytes[pos + 1];
          if (next === 0 || (next >= 0xd0 && next <= 0xd7)) { pos += 2; continue; }
          break;
        }
      }
    }
    return null;
  }
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' && bytes.readUInt32LE(4) + 8 === bytes.length) {
    let pos = 12, image = false;
    while (pos + 8 <= bytes.length) {
      const kind = bytes.toString('ascii', pos, pos + 4), length = bytes.readUInt32LE(pos + 4), body = pos + 8;
      if (body + length + (length & 1) > bytes.length) return null;
      if (kind === 'VP8 ') {
        if (image || length < 10 || (bytes[body] & 1) || !bytes.subarray(body + 3, body + 6).equals(Buffer.from([157,1,42])) || !dimensionsOK(bytes.readUInt16LE(body+6)&0x3fff, bytes.readUInt16LE(body+8)&0x3fff)) return null;
        image = true;
      } else if (kind === 'VP8L') {
        if (image || length < 5 || bytes[body] !== 0x2f || (bytes[body+4] & 0xe0)) return null;
        const bits = bytes.readUInt32LE(body + 1);
        if (!dimensionsOK((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)) return null;
        image = true;
      } else if (kind === 'VP8X') {
        if (pos !== 12 || length !== 10 || (bytes[body] & 0x02) || !dimensionsOK(bytes.readUIntLE(body+4,3)+1, bytes.readUIntLE(body+7,3)+1)) return null;
      } else if (!['ALPH','ICCP','EXIF','XMP '].includes(kind)) return null;
      pos = body + length + (length & 1);
    }
    return pos === bytes.length && image ? 'image/webp' : null;
  }
  return null;
}

function readArt(dir, name) {
  if (!safeArtName(name) || typeof dir !== 'string' || !path.isAbsolute(dir)) return null;
  try {
    const bytes = readBounded(path.join(dir, name), 5 * 1024 * 1024);
    const type = rasterType(bytes);
    const ext = path.extname(name).toLowerCase();
    const matches = {'image/png':['.png'], 'image/jpeg':['.jpg','.jpeg'], 'image/webp':['.webp']};
    return type && matches[type].includes(ext) ? {bytes, type} : null;
  } catch (_) { return null; }
}
module.exports = {readBounded, safeArtName, rasterType, readArt};
