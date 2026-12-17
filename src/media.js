'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const mime = require('mime-types');
const config = require('./config');
const storage = require('./storage');
const { get } = require('./db');
const { isVip } = require('./auth');

const execFileAsync = promisify(execFile);

// ------------------------------------------------------------------ tokens
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', config.mediaSecret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verify(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', config.mediaSecret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || typeof payload.e !== 'number' || payload.e < Math.floor(Date.now() / 1000)) return null;
  return payload;
}

function makeToken(mediaId, userId, scope, seconds = 3600) {
  return sign({
    m: mediaId,
    u: userId || 'anon',
    s: scope,
    e: Math.floor(Date.now() / 1000) + seconds,
    n: crypto.randomBytes(6).toString('hex'),
  });
}

function canAccess(user, media) {
  if (!media) return false;
  if (media.visibility === 'public') return true;
  return isVip(user);
}

function posterUrl(media, userId) {
  // 7 dias: a capa não expira no meio de uma sessão longa (o vídeo continua 1h).
  const token = makeToken(media.id, userId, 'poster', 7 * 86400);
  return `/api/media/${media.id}/poster?t=${encodeURIComponent(token)}`;
}

function fileUrl(media, userId) {
  const token = makeToken(media.id, userId, 'file', 3600);
  return `/api/media/${media.id}/file?t=${encodeURIComponent(token)}`;
}

// Prévias públicas curtas (a desfocada já é desfocada no arquivo).
function previewUrl(media, userId) {
  const token = makeToken(media.id, userId, 'preview', 3600);
  return `/api/media/${media.id}/file?kind=preview&t=${encodeURIComponent(token)}`;
}

function blurUrl(media, userId) {
  const token = makeToken(media.id, userId, 'blur', 3600);
  return `/api/media/${media.id}/file?kind=blur&t=${encodeURIComponent(token)}`;
}

// --------------------------------------------------------------- file serve
function sendMediaFile(req, res, filePath, mimeType) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return res.status(404).json({ error: 'Arquivo não encontrado.' });
  }

  const type = mimeType || mime.lookup(filePath) || 'application/octet-stream';
  res.setHeader('Content-Type', type);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${stat.size}`);
      return res.end();
    }
    let start = match[1] === '' ? null : Number(match[1]);
    let end = match[2] === '' ? null : Number(match[2]);
    if (start === null && end === null) {
      res.status(416).setHeader('Content-Range', `bytes */${stat.size}`);
      return res.end();
    }
    if (start === null) {
      start = Math.max(0, stat.size - end);
      end = stat.size - 1;
    } else {
      end = end === null ? stat.size - 1 : Math.min(end, stat.size - 1);
    }
    if (start > end || start >= stat.size) {
      res.status(416).setHeader('Content-Range', `bytes */${stat.size}`);
      return res.end();
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Content-Length', end - start + 1);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => res.destroy());
    return stream.pipe(res);
  }

  res.setHeader('Content-Length', stat.size);
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => res.destroy());
  return stream.pipe(res);
}

function resolveMediaFile(media) {
  const file = path.resolve(config.mediaDir, media.file_path);
  if (!file.startsWith(config.mediaDir + path.sep)) return null;
  return file;
}

function resolvePosterFile(media) {
  if (!media.poster_path) return null;
  const file = path.resolve(config.posterDir, media.poster_path);
  if (!file.startsWith(config.posterDir + path.sep)) return null;
  return file;
}

// Serve o arquivo/poster do storage configurado (R2 ou disco local),
// mantendo os mesmos headers de proteção do sendMediaFile.
async function sendStoredMedia(req, res, media, kind) {
  const usePoster = kind === 'poster' && media.type !== 'photo';
  const key =
    kind === 'preview'
      ? media.preview_path
      : kind === 'blur'
        ? media.blur_path
        : usePoster
          ? storage.posterKey(media)
          : storage.mediaKey(media);
  const mimeType =
    kind === 'preview' || kind === 'blur' ? 'video/mp4' : usePoster ? 'image/jpeg' : media.mime;

  if (storage.isR2Configured() && kind !== 'poster') {
    // Vídeo/prévia vai direto pro navegador por URL assinada: a Vercel deixa
    // de pagar Fast Origin Transfer por cada byte. A capa segue no servidor.
    const signed = await storage
      .presignGet(key, kind === 'file' ? 6 * 3600 : 24 * 3600)
      .catch(() => null);
    if (signed) {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      return res.redirect(302, signed);
    }
  }

  if (storage.isR2Configured()) {
    let opened;
    try {
      opened = await storage.openObject(key, req.headers.range);
    } catch (error) {
      if (error && (error.name === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404)) {
        return res.status(404).json({ error: 'Arquivo não encontrado.' });
      }
      console.error('[r2] falha ao ler objeto:', error?.message || error);
      return res.status(502).json({ error: 'Falha ao carregar o conteúdo.' });
    }
    if (!opened) return res.status(404).json({ error: 'Arquivo não encontrado.' });
    res.setHeader('Content-Type', opened.contentType || mimeType || mime.lookup(key) || 'application/octet-stream');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (opened.contentRange) res.setHeader('Content-Range', opened.contentRange);
    if (opened.contentLength != null) res.setHeader('Content-Length', opened.contentLength);
    res.status(opened.statusCode || 200);
    if (req.method === 'HEAD') return res.end();
    opened.stream.on('error', () => res.destroy());
    return opened.stream.pipe(res);
  }

  const localPath = storage.localPathForKey(key, usePoster ? 'poster' : 'media');
  if (!localPath) return res.status(404).json({ error: 'Arquivo não encontrado.' });
  return sendMediaFile(req, res, localPath, mimeType);
}

// ------------------------------------------------------------------ ffmpeg
async function probe(filePath) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name',
      '-of', 'json', filePath,
    ]);
    const data = JSON.parse(stdout || '{}');
    const duration = Number(data.format?.duration || 0);
    const streams = data.streams || [];
    const hasVideo = streams.some((s) => s.codec_type === 'video');
    const hasAudio = streams.some((s) => s.codec_type === 'audio');
    return { duration, hasVideo, hasAudio, streams };
  } catch {
    return { duration: 0, hasVideo: false, hasAudio: false, streams: [] };
  }
}

async function extractPoster(videoPath, outPath, at = 2) {
  for (const seek of [at, 0.5, 0]) {
    try {
      await execFileAsync('ffmpeg', [
        '-y', '-ss', String(seek), '-i', videoPath, '-frames:v', '1',
        '-vf', 'scale=720:-2', '-q:v', '4', outPath,
      ]);
      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) return true;
    } catch {
      // try next seek position
    }
  }
  return false;
}

async function transcodeToMp4(input, output) {
  await execFileAsync(
    'ffmpeg',
    [
      '-y', '-i', input,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart',
      output,
    ],
    { maxBuffer: 1024 * 1024 * 16, timeout: 45 * 60_000 },
  );
}

module.exports = {
  makeToken,
  verify,
  canAccess,
  posterUrl,
  fileUrl,
  previewUrl,
  blurUrl,
  sendMediaFile,
  sendStoredMedia,
  resolveMediaFile,
  resolvePosterFile,
  probe,
  extractPoster,
  transcodeToMp4,
};
