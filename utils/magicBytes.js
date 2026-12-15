/**
 * Определяет реальный формат изображения по сигнатуре байтов.
 * Пустой или слишком короткий буфер не бросает исключение.
 * @param {Buffer} buffer
 * @returns {'jpeg' | 'png' | 'webp' | null}
 */
function detectImageFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png';
  }

  // WebP: байты 0..3 = "RIFF" и байты 8..11 = "WEBP".
  // Одной проверки RIFF недостаточно: тот же контейнер у WAV и AVI.
  const riffTag = buffer.subarray(0, 4).toString('ascii');
  const webpTag = buffer.subarray(8, 12).toString('ascii');
  if (riffTag === 'RIFF' && webpTag === 'WEBP') {
    return 'webp';
  }

  return null;
}

module.exports = { detectImageFormat };
