const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');
const sharp = require('sharp');
const { detectImageFormat } = require('../utils/magicBytes');

const uploadsDir = path.join(__dirname, '..', 'uploads');

class MediaError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MediaError';
    this.status = 400;
  }
}

function escapeXml(str) {
  return String(str).replace(/[&<>'"]/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&apos;',
    '"': '&quot;'
  }[ch]));
}

function normalizeQuality(quality) {
  if (quality === undefined || quality === null || quality === '') {
    return 80;
  }
  const value = Number(quality);
  if (!Number.isInteger(value) || value < 30 || value > 95) {
    throw new MediaError('Качество WebP должно быть целым числом от 30 до 95');
  }
  return value;
}

function normalizeWatermark(text) {
  if (text === undefined || text === null) {
    return '';
  }
  return String(text).replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 30);
}

function createWatermarkSvg(text, imageWidth, imageHeight) {
  const safeText = escapeXml(text);
  const svgWidth = Math.min(imageWidth, 400);
  const svgHeight = Math.min(48, imageHeight);
  const fontSize = Math.min(18, Math.max(1, svgHeight - 8));
  const svg = `
    <svg width="${svgWidth}" height="${svgHeight}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${svgWidth}" height="${svgHeight}" rx="6" fill="rgba(0,0,0,0.45)" />
      <text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle"
            font-family="Arial, sans-serif" font-size="${fontSize}" fill="rgba(255,255,255,0.9)">
        ${safeText}
      </text>
    </svg>
  `;
  return Buffer.from(svg);
}

/**
 * Перекодирует изображение: автоповорот, превью, WebP и необязательный водяной знак.
 * Имена на диске — только randomUUID(), исходное имя файла не используется.
 * @param {Buffer} buffer
 * @param {{ watermarkText?: string, quality?: number|string }} options
 */
async function processImage(buffer, options = {}) {
  const format = detectImageFormat(buffer);
  if (!format) {
    throw new MediaError('Файл не является допустимым изображением');
  }

  const quality = normalizeQuality(options.quality);
  const watermarkText = normalizeWatermark(options.watermarkText);
  const id = crypto.randomUUID();

  let meta;
  try {
    meta = await sharp(buffer).rotate().metadata();
  } catch {
    throw new MediaError('Файл не является допустимым изображением или повреждён');
  }

  if (!meta.width || !meta.height) {
    throw new MediaError('Файл не является допустимым изображением или повреждён');
  }

  const thumbPath = path.join(uploadsDir, `${id}-thumb.webp`);
  const fullPath = path.join(uploadsDir, `${id}-full.webp`);

  try {
    await sharp(buffer)
      .rotate()
      .resize(300, 300, { fit: 'cover' })
      .webp({ quality: 75 })
      .toFile(thumbPath);

    const resized = await sharp(buffer)
      .rotate()
      .resize({ width: 1200, withoutEnlargement: true })
      .toBuffer({ resolveWithObject: true });

    let pipeline = sharp(resized.data);
    if (watermarkText) {
      const svgBuf = createWatermarkSvg(watermarkText, resized.info.width, resized.info.height);
      pipeline = pipeline.composite([{ input: svgBuf, gravity: 'southeast' }]);
    }

    const output = await pipeline.webp({ quality }).toFile(fullPath);
    const originalBytes = buffer.length;
    const outputBytes = output.size;
    const compressionPercent = originalBytes === 0
      ? 0
      : Math.round(((originalBytes - outputBytes) / originalBytes) * 100);

    return {
      id,
      format,
      originalBytes,
      outputBytes,
      compressionPercent,
      width: output.width,
      height: output.height,
      thumbUrl: `/uploads/${id}-thumb.webp`,
      fullUrl: `/uploads/${id}-full.webp`
    };
  } catch (err) {
    await Promise.all([
      fsp.unlink(thumbPath).catch(() => {}),
      fsp.unlink(fullPath).catch(() => {})
    ]);
    if (err instanceof MediaError) {
      throw err;
    }
    throw new MediaError('Файл не является допустимым изображением или повреждён');
  }
}

module.exports = { processImage, MediaError };
