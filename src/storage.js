'use strict';

// Camada de armazenamento de mídia:
// - R2 (Cloudflare, S3-compatível) quando R2_* estão no .env — bucket privado,
//   egresso grátis. O servidor continua sendo o porteiro (token + VIP).
// - Fallback: disco local em storage/ (comportamento atual, pré-R2 e legado).
//
// Env (R2):
//   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
//   R2_BUCKET (default: henry-vip-videos)
//   R2_ENDPOINT (opcional; default https://<account>.r2.cloudflarestorage.com)
//
// Chaves no bucket: media/<arquivo> e posters/<arquivo>.
// Linhas antigas no banco têm só o basename em file_path/poster_path —
// mediaKey()/posterKey() normalizam os dois formatos.

const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

function r2Config() {
  return {
    accountId: process.env.R2_ACCOUNT_ID || '',
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
    bucket: process.env.R2_BUCKET || 'henry-vip-videos',
    endpoint:
      process.env.R2_ENDPOINT ||
      (process.env.R2_ACCOUNT_ID
        ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
        : ''),
  };
}

function isR2Configured() {
  const cfg = r2Config();
  return Boolean(cfg.accountId && cfg.accessKeyId && cfg.secretAccessKey && cfg.endpoint);
}

let client = null;
function getClient() {
  if (client) return client;
  const cfg = r2Config();
  // require preguiçoso: só carrega o SDK quando o R2 está configurado.
  const { S3Client } = require('@aws-sdk/client-s3');
  client = new S3Client({
    region: 'auto',
    endpoint: cfg.endpoint,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  });
  return client;
}

function mediaKey(media) {
  if (!media) return null;
  const fp = String(media.file_path || '');
  return fp.includes('/') ? fp : `media/${fp}`;
}

function posterKey(media) {
  if (!media || !media.poster_path) return null;
  const pp = String(media.poster_path);
  return pp.includes('/') ? pp : `posters/${pp}`;
}

function localPathForKey(key, kind) {
  if (!key) return null;
  const resolved = key.includes('/')
    ? path.resolve(config.storageDir, key)
    : path.resolve(kind === 'poster' ? config.posterDir : config.mediaDir, key);
  const base = key.includes('/') ? config.storageDir : kind === 'poster' ? config.posterDir : config.mediaDir;
  if (!resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

// Salva um arquivo local (já processado: convertido/capa) no destino final.
// R2: PutObject + apaga o temporário. Local: move para storage/<key>.
async function saveFile(key, localPath, contentType) {
  if (isR2Configured()) {
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    const cfg = r2Config();
    const stat = fs.statSync(localPath);
    await getClient().send(
      new PutObjectCommand({
        Bucket: cfg.bucket,
        Key: key,
        Body: fs.createReadStream(localPath),
        ContentLength: stat.size,
        ContentType: contentType || 'application/octet-stream',
      }),
    );
    try { fs.unlinkSync(localPath); } catch {}
    return;
  }
  const target = path.resolve(config.storageDir, key);
  if (!target.startsWith(config.storageDir + path.sep)) {
    throw new Error('Caminho de storage inválido.');
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try {
    fs.renameSync(localPath, target);
  } catch {
    fs.copyFileSync(localPath, target);
    try { fs.unlinkSync(localPath); } catch {}
  }
}

async function deleteFile(key) {
  if (!key) return;
  if (isR2Configured()) {
    const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
    const cfg = r2Config();
    await getClient()
      .send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key }))
      .catch((error) => console.warn('[r2] delete falhou:', error.message));
    return;
  }
  const kind = key.startsWith('posters/') || key.includes('poster') ? 'poster' : 'media';
  const target = localPathForKey(key, kind);
  if (target) {
    try { fs.unlinkSync(target); } catch {}
  }
}

async function deleteForMedia(media) {
  await deleteFile(mediaKey(media));
  const pk = posterKey(media);
  if (pk) await deleteFile(pk);
}

// URL assinada (S3 presign) para o navegador buscar direto do R2: a saída do
// vídeo deixa de passar pela function da Vercel (egresso do R2 é grátis).
// O portão VIP continua aqui: só gera a URL depois da checagem de acesso.
async function presignGet(key, expiresIn = 3600) {
  if (!isR2Configured() || !key) return null;
  const { GetObjectCommand } = require('@aws-sdk/client-s3');
  const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
  const cfg = r2Config();
  return getSignedUrl(
    getClient(),
    new GetObjectCommand({ Bucket: cfg.bucket, Key: key }),
    { expiresIn },
  );
}

// Abre o objeto no R2 com Range (se houver). Retorna {stream, contentType,
// contentLength, contentRange, statusCode} ou null se não for R2.
async function openObject(key, rangeHeader) {
  if (!isR2Configured()) return null;
  if (!key) return null;
  const { GetObjectCommand } = require('@aws-sdk/client-s3');
  const cfg = r2Config();
  const out = await getClient().send(
    new GetObjectCommand({
      Bucket: cfg.bucket,
      Key: key,
      ...(rangeHeader ? { Range: rangeHeader } : {}),
    }),
  );
  const body = out.Body;
  const stream =
    body && typeof body.transformToNodeByteStream === 'function'
      ? body.transformToNodeByteStream()
      : body;
  return {
    stream,
    contentType: out.ContentType || null,
    contentLength: out.ContentLength ?? null,
    contentRange: out.ContentRange || null,
    statusCode: out.ContentRange ? 206 : 200,
  };
}

module.exports = {
  r2Config,
  isR2Configured,
  mediaKey,
  posterKey,
  localPathForKey,
  saveFile,
  deleteFile,
  deleteForMedia,
  openObject,
  presignGet,
};
