const { app, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = path.join(__dirname, '..', 'assets', 'app-icon.png');
const OUTPUT = path.join(__dirname, '..', 'assets', 'app-icon.ico');
const OUTPUT_256 = path.join(__dirname, '..', 'assets', 'app-icon-256.png');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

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

function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const directory = Buffer.alloc(images.length * 16);
  let offset = header.length + directory.length;
  const payloads = [];

  images.forEach((image, index) => {
    const entryOffset = index * 16;
    directory.writeUInt8(image.size >= 256 ? 0 : image.size, entryOffset);
    directory.writeUInt8(image.size >= 256 ? 0 : image.size, entryOffset + 1);
    directory.writeUInt8(0, entryOffset + 2);
    directory.writeUInt8(0, entryOffset + 3);
    directory.writeUInt16LE(1, entryOffset + 4);
    directory.writeUInt16LE(32, entryOffset + 6);
    directory.writeUInt32LE(image.buffer.length, entryOffset + 8);
    directory.writeUInt32LE(offset, entryOffset + 12);

    payloads.push(image.buffer);
    offset += image.buffer.length;
  });

  return Buffer.concat([header, directory, ...payloads]);
}

function run() {
  if (!fs.existsSync(SOURCE)) {
    throw new Error(`找不到源图标：${SOURCE}`);
  }

  const loaded = nativeImage.createFromPath(SOURCE);

  if (loaded.isEmpty()) {
    throw new Error('源图标读取失败或为空');
  }

  const source = cropToSquare(loaded);

  const images = SIZES.map((size) => ({
    size,
    buffer: source.resize({ width: size, height: size, quality: 'best' }).toPNG()
  }));

  fs.writeFileSync(OUTPUT, buildIco(images));
  fs.writeFileSync(OUTPUT_256, source.resize({ width: 256, height: 256, quality: 'best' }).toPNG());
  console.log(`已生成图标：${OUTPUT}（${SIZES.join(', ')}）`);
  console.log(`已生成 256×256：${OUTPUT_256}`);
}

app.whenReady().then(() => {
  try {
    run();
    process.exitCode = 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    app.quit();
  }
});
