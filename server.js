const express = require('express');
const fs = require('fs');
const fsp = require('fs/promises');
const multer = require('multer');
const path = require('path');
const { detectImageFormat } = require('./utils/magicBytes');
const { processImage, MediaError } = require('./services/mediaService');

const app = express();
const PORT = Number(process.env.PORT) || 4187;
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');

const publicDir = path.join(__dirname, 'public');
const uploadsDir = path.join(__dirname, 'uploads');
const manifestPath = path.join(uploadsDir, 'manifest.json');

fs.mkdirSync(uploadsDir, { recursive: true });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // максимум 5 МБ
    files: 1
  }
});

let manifestChain = Promise.resolve();

function withManifest(task) {
  const run = manifestChain.then(task, task);
  manifestChain = run.then(() => {}, () => {});
  return run;
}

async function readManifest() {
  try {
    const raw = await fsp.readFile(manifestPath, 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch (err) {
    if (err.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

async function writeManifest(items) {
  const tmpPath = `${manifestPath}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(items, null, 2));
  await fsp.rename(tmpPath, manifestPath);
}

app.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next();
  }
  const site = req.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') {
    return res.status(403).json({ error: 'Запрос отклонён' });
  }
  next();
});

app.use(express.static(publicDir));
app.use('/uploads', express.static(uploadsDir));

app.get('/api/images', async (req, res, next) => {
  try {
    const items = await withManifest(() => readManifest());
    res.json(items);
  } catch (err) {
    next(err);
  }
});

app.post('/api/images', upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: 'Файл не передан' });
    }

    if (detectImageFormat(req.file.buffer) === null) {
      return res.status(400).json({ error: 'Файл не является допустимым изображением' });
    }

    const record = await processImage(req.file.buffer, {
      watermarkText: req.body.watermark,
      quality: req.body.quality
    });

    await withManifest(async () => {
      const items = await readManifest();
      items.unshift(record);
      await writeManifest(items);
    });

    res.status(201).json(record);
  } catch (err) {
    next(err);
  }
});

app.delete('/api/images/:id', async (req, res, next) => {
  try {
    const id = req.params.id;
    if (!UUID_RE.test(id)) {
      return res.status(404).json({ error: 'Изображение не найдено' });
    }

    const removed = await withManifest(async () => {
      const items = await readManifest();
      const index = items.findIndex((item) => item.id === id);
      if (index === -1) {
        return false;
      }
      items.splice(index, 1);
      await writeManifest(items);
      return true;
    });

    if (!removed) {
      return res.status(404).json({ error: 'Изображение не найдено' });
    }

    await Promise.all([
      fsp.unlink(path.join(uploadsDir, `${id}-thumb.webp`)).catch((err) => {
        if (err.code !== 'ENOENT') throw err;
      }),
      fsp.unlink(path.join(uploadsDir, `${id}-full.webp`)).catch((err) => {
        if (err.code !== 'ENOENT') throw err;
      })
    ]);

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Middleware обработки ошибок (обязательно 4 аргумента).
// LIMIT_FILE_SIZE возникает внутри multer, а не в обработчике маршрута.
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Файл превышает лимит 5 МБ' });
    }
    return res.status(400).json({ error: 'Ошибка загрузки: ' + err.code });
  }
  if (err instanceof MediaError || err.status === 400) {
    return res.status(400).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: 'Внутренняя ошибка сервера' });
});

app.listen(PORT, HOST, () => {
  console.log(`Сервер запущен: http://${HOST}:${PORT}`);
});
