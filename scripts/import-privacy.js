'use strict';

// Importa a timeline do Privacy (coletada pelo navegador logado do dono) para o
// Henry VIP: baixa a mídia, converte para 720p H.264/AAC, extrai a capa, sobe
// para o storage (R2 quando configurado) e cadastra no banco.
//
// Uso:
//   node scripts/import-privacy.js --limit 2
//   node scripts/import-privacy.js --limit 0        (todas)
//   node scripts/import-privacy.js --offset 10 --limit 5
//
// Flags: --limit N (0 = tudo), --offset N, --min-sec S, --max-sec S, --dry

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);
const config = require('../src/config');
const { get, run } = require('../src/db');
const storage = require('../src/storage');
const sync = require('../src/supabase-sync');

const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return def;
  const next = args[i + 1];
  return next === undefined || next.startsWith('--') ? true : next;
};
const LIMIT = Number(flag('limit', 2)) || 0;
const OFFSET = Number(flag('offset', 0)) || 0;
const MIN_SEC = Number(flag('min-sec', 0)) || 0;
const MAX_SEC = Number(flag('max-sec', 1e9)) || 1e9;
const DRY = Boolean(flag('dry', false));
const IDS = String(flag('ids', '') || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
// --shard 0/3 divide a fila entre workers paralelos (cada um pega 1 a cada 3).
const SHARD = String(flag('shard', '') || '');

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-privacy-'));

function clean(text, max) {
  return String(text || '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function collectMedia() {
  const dir = path.join(config.dataDir, 'import');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^privacy-\d+\.json$/.test(f)).sort() : [];
  const posts = new Map();
  for (const file of files) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    } catch {
      continue;
    }
    for (const item of data.items || []) {
      const key = item.postId || `${item.publishedDate}|${clean(item.description, 30)}`;
      if (!posts.has(key)) posts.set(key, item);
    }
  }
  const media = new Map();
  for (const post of posts.values()) {
    for (const m of post.medias || []) {
      if (!m.mediaId || media.has(m.mediaId)) continue;
      media.set(m.mediaId, { ...m, description: post.description, publishedDate: post.publishedDate });
    }
  }
  return [...media.values()];
}

async function download(url, out) {
  await execFileAsync(
    'curl',
    ['-sSL', '-m', '900', '-A', UA, '-e', 'https://privacy.com.br/', '-o', out, url],
    { maxBuffer: 1024 * 1024 * 4 },
  );
  const stat = fs.existsSync(out) ? fs.statSync(out) : null;
  if (!stat || !stat.size) throw new Error('download vazio');
  return stat.size;
}

async function to720p(input, output) {
  const base = ['-y', '-i', input, '-vf', "scale='min(720,iw)':-2"];
  const opts = { maxBuffer: 1024 * 1024 * 16, timeout: 60 * 60_000 };
  // No Mac usa o encoder de hardware (VideoToolbox): muito mais rápido.
  if (process.platform === 'darwin') {
    try {
      await execFileAsync(
        'ffmpeg',
        [...base, '-c:v', 'h264_videotoolbox', '-b:v', '1800k', '-maxrate', '2200k', '-bufsize', '4400k',
         '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', output],
        opts,
      );
      return fs.statSync(output).size;
    } catch {
      // cai para o encoder de software abaixo
    }
  }
  await execFileAsync(
    'ffmpeg',
    [...base, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', output],
    opts,
  );
  return fs.statSync(output).size;
}

async function poster(videoPath, out) {
  for (const seek of [2, 0.5, 0]) {
    try {
      await execFileAsync('ffmpeg', ['-y', '-ss', String(seek), '-i', videoPath, '-frames:v', '1', '-vf', 'scale=720:-2', '-q:v', '4', out]);
      if (fs.existsSync(out) && fs.statSync(out).size > 0) return true;
    } catch {}
  }
  return false;
}

async function probeDuration(file) {
  try {
    const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file]);
    return Number(JSON.parse(stdout || '{}').format?.duration || 0);
  } catch {
    return 0;
  }
}

(async () => {
  let all = collectMedia()
    .filter((m) => m.type === 'video' && m.url && /\.mp4(\?|$)/.test(m.url))
    .filter((m) => !IDS.length || IDS.includes(m.mediaId))
    .filter((m) => (m.time || 0) >= MIN_SEC && (m.time || 0) <= MAX_SEC)
    .sort((a, b) => (a.time || 0) - (b.time || 0));
  if (SHARD) {
    const [shardIndex, shardTotal] = SHARD.split('/').map(Number);
    if (shardTotal > 0) all = all.filter((_, index) => index % shardTotal === shardIndex);
  }
  const todo = (LIMIT > 0 ? all.slice(OFFSET, OFFSET + LIMIT) : all.slice(OFFSET));
  console.log(`[import] ${all.length} vídeos MP4 elegíveis · processando ${todo.length}${DRY ? ' (dry)' : ''}`);
  let ok = 0;
  let skip = 0;
  let fail = 0;
  for (const [i, m] of todo.entries()) {
    const id = `med_${m.mediaId}`;
    if (get('SELECT id FROM media WHERE id = ?', id)) {
      skip += 1;
      continue;
    }
    const label = `[${i + 1}/${todo.length}] ${m.mediaId.slice(0, 8)} ${Math.round(m.time || 0)}s`;
    if (DRY) {
      console.log(label, 'dry');
      continue;
    }
    const local = path.join(TMP, `${m.mediaId}.mp4`);
    const local720 = path.join(TMP, `${m.mediaId}-720.mp4`);
    const localPoster = path.join(TMP, `${m.mediaId}.jpg`);
    try {
      const originalBytes = await download(m.url, local);
      const bytes = await to720p(local, local720);
      const duration = (await probeDuration(local720)) || m.time || 0;
      const hasPoster = await poster(local720, localPoster);
      await storage.saveFile(`media/${id}.mp4`, local720, 'video/mp4');
      if (hasPoster) await storage.saveFile(`posters/${id}.jpg`, localPoster, 'image/jpeg');
      const title = clean(m.description, 80) || 'Privacy';
      run(
        `INSERT INTO media (id, type, title, description, file_path, poster_path, mime, size, duration, visibility, status, sort, created_at)
         VALUES (?, 'video', ?, ?, ?, ?, 'video/mp4', ?, ?, 'vip', 'ready', 0, ?)`,
        id,
        title,
        m.description || null,
        `media/${id}.mp4`,
        hasPoster ? `posters/${id}.jpg` : null,
        bytes,
        duration,
        new Date().toISOString(),
      );
      sync.syncMedia(id).catch(() => {});
      console.log(label, `ok · ${Math.round(originalBytes / 1e6)}MB → ${Math.round(bytes / 1e6)}MB`);
      ok += 1;
    } catch (error) {
      fail += 1;
      console.log(label, 'falhou:', String(error.message || error).slice(0, 160));
    } finally {
      for (const f of [local, local720, localPoster]) {
        try { fs.unlinkSync(f); } catch {}
      }
    }
  }
  try { fs.rmdirSync(TMP); } catch {}
  console.log(`[import] fim · ok=${ok} já existiam=${skip} falhas=${fail}`);
  process.exit(fail && !ok ? 1 : 0);
})();
