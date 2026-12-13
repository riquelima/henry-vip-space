'use strict';

// Gera as prévias públicas das mídias VIP:
//  - preview: 15 s nítidos (carrossel da home)
//  - blur:   20 s já DESFOCADOS no arquivo (grade inferior) — remover o CSS
//    não revela nada, o vídeo em si está desfocado.
//
// Uso: node scripts/make-previews.js [--limit N] [--ids a,b]

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);
require('../src/config');
const { all, run } = require('../src/db');
const storage = require('../src/storage');
const sync = require('../src/supabase-sync');

const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return def;
  const next = args[i + 1];
  return next === undefined || next.startsWith('--') ? true : next;
};
const LIMIT = Number(flag('limit', 0)) || 0;
const IDS = String(flag('ids', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-prev-'));

async function toFile(key, out) {
  const opened = await storage.openObject(key);
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(out);
    opened.stream.pipe(ws);
    ws.on('finish', resolve);
    ws.on('error', reject);
    opened.stream.on('error', reject);
  });
}

async function ffmpeg(input, output, filter, seek, dur) {
  await execFileAsync(
    'ffmpeg',
    ['-y', '-ss', String(seek), '-t', String(dur), '-i', input, '-vf', filter, '-an',
     '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-movflags', '+faststart', output],
    { maxBuffer: 1024 * 1024 * 8, timeout: 30 * 60_000 },
  );
}

(async () => {
  let rows = all("SELECT * FROM media WHERE type = 'video' AND status = 'ready' AND file_path IS NOT NULL ORDER BY created_at DESC");
  if (IDS.length) rows = rows.filter((r) => IDS.includes(r.id));
  if (LIMIT > 0) rows = rows.slice(0, LIMIT);
  let ok = 0;
  let skip = 0;
  let fail = 0;
  for (const [i, m] of rows.entries()) {
    if (m.preview_path && m.blur_path) { skip += 1; continue; }
    const label = `[${i + 1}/${rows.length}] ${m.id.slice(0, 20)}`;
    const src = path.join(TMP, `${m.id}.mp4`);
    const prev = path.join(TMP, `${m.id}-prev.mp4`);
    const blur = path.join(TMP, `${m.id}-blur.mp4`);
    try {
      await toFile(storage.mediaKey(m), src);
      const duration = Number(m.duration) || 60;
      await ffmpeg(src, prev, "scale='min(540,iw)':-2", 0.5, 15);
      await ffmpeg(src, blur, "scale='min(360,iw)':-2,gblur=sigma=20", Math.min(Math.max(1, duration * 0.35), Math.max(1, duration - 21)), 20);
      await storage.saveFile(`previews/${m.id}.mp4`, prev, 'video/mp4');
      await storage.saveFile(`previews/${m.id}-blur.mp4`, blur, 'video/mp4');
      run(
        'UPDATE media SET preview_path = ?, blur_path = ? WHERE id = ?',
        `previews/${m.id}.mp4`,
        `previews/${m.id}-blur.mp4`,
        m.id,
      );
      sync.syncMedia(m.id).catch(() => {});
      console.log(label, 'ok');
      ok += 1;
    } catch (error) {
      fail += 1;
      console.log(label, 'falhou:', String(error.message || error).slice(0, 140));
    } finally {
      for (const f of [src, prev, blur]) { try { fs.unlinkSync(f); } catch {} }
    }
  }
  try { fs.rmdirSync(TMP); } catch {}
  console.log(`[previas] fim · ok=${ok} já existiam=${skip} falhas=${fail}`);
  process.exit(fail && !ok ? 1 : 0);
})();
