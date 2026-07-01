const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');
const { nativeImage } = require('electron');

const ASSET_PNG = path.join(__dirname, '..', '..', 'assets', 'app-icon.png');
const ASSET_ICO = path.join(__dirname, '..', '..', 'assets', 'app-icon.ico');

const CRC_TABLE = (() => {
  const table = new Array(256);

  for (let n = 0; n < 256; n += 1) {
    let c = n;

    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }

    table[n] = c >>> 0;
  }

  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;

  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function createChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);

  const typeBuffer = Buffer.from(type, 'ascii');
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);

  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8);
  ihdr.writeUInt8(6, 9);
  ihdr.writeUInt8(0, 10);
  ihdr.writeUInt8(0, 11);
  ihdr.writeUInt8(0, 12);

  const rowLength = width * 4;
  const raw = Buffer.alloc((rowLength + 1) * height);

  for (let y = 0; y < height; y += 1) {
    raw[y * (rowLength + 1)] = 0;
    rgba.copy(raw, y * (rowLength + 1) + 1, y * rowLength, y * rowLength + rowLength);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    createChunk('IHDR', ihdr),
    createChunk('IDAT', idat),
    createChunk('IEND', Buffer.alloc(0))
  ]);
}

function drawTrayPixels(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const center = (size - 1) / 2;
  const outerRadius = size * 0.46;
  const ringInner = size * 0.34;
  const lensRadius = size * 0.16;

  const accent = [66, 231, 164];
  const lens = [10, 20, 17];

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = x - center;
      const dy = y - center;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const offset = (y * size + x) * 4;

      let color = null;
      let alpha = 0;

      if (distance <= outerRadius) {
        const edge = Math.min(1, (outerRadius - distance) / 1.5);

        if (distance >= ringInner) {
          color = accent;
          alpha = 255 * edge;
        } else if (distance <= lensRadius) {
          color = accent;
          alpha = 255;
        } else {
          color = lens;
          alpha = 235 * edge;
        }
      }

      if (color) {
        rgba[offset] = color[0];
        rgba[offset + 1] = color[1];
        rgba[offset + 2] = color[2];
        rgba[offset + 3] = Math.round(alpha);
      }
    }
  }

  return rgba;
}

function createGeneratedIcon() {
  const size = 32;
  const pixels = drawTrayPixels(size);
  const png = encodePng(size, size, pixels);
  const image = nativeImage.createFromBuffer(png);

  image.setTemplateImage(false);
  return image;
}

function cropToSquare(image) {
  const { width, height } = image.getSize();

  if (width === height) {
    return image;
  }

  const side = Math.min(width, height);

  return image.crop({
    x: Math.round((width - side) / 2),
    y: Math.round((height - side) / 2),
    width: side,
    height: side
  });
}

function loadAssetIcon() {
  try {
    if (fs.existsSync(ASSET_PNG)) {
      const image = nativeImage.createFromPath(ASSET_PNG);

      if (!image.isEmpty()) {
        return cropToSquare(image);
      }
    }
  } catch (error) {
    // fall back to the generated icon below
  }

  return null;
}

function createTrayIcon() {
  const asset = loadAssetIcon();
  const source = asset || createGeneratedIcon();
  const tray = source.resize({ width: 18, height: 18, quality: 'best' });

  tray.setTemplateImage(false);
  return tray;
}

function getWindowIconPath() {
  if (fs.existsSync(ASSET_ICO)) {
    return ASSET_ICO;
  }

  if (fs.existsSync(ASSET_PNG)) {
    return ASSET_PNG;
  }

  return null;
}

module.exports = { createTrayIcon, getWindowIconPath };
