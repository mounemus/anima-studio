#!/usr/bin/env node
/**
 * Pont de photogrammétrie de DigiArt (atelier « Acquisition 3D »).
 *
 * Une page web ne peut pas lancer un calcul de photogrammétrie : ce pont reçoit les photos de l'atelier, lance
 * COLMAP (https://colmap.github.io, libre) sur ce PC et rend le maillage. Aucune dépendance : Node seul.
 * Il n'écoute que sur 127.0.0.1 et n'accepte que les pages de DigiArt (site public, localhost).
 *
 *   node pont.mjs [--sim] [--port=8188] [--colmap=C:\chemin\colmap.exe] [--dossier=D:\travail] [--origin=https://…]
 *
 *   GET  /etat                      → { pont: 'photo', moteur, cuda, sim, photos, phase, etape, pct, note, poses, secondes }
 *   POST /nouveau                   → vide le dossier de travail
 *   POST /photo?n=12   (octets)     → enregistre une photo JPEG ou PNG
 *   POST /lancer?qualite=medium     → lance le calcul (low, medium, high)
 *   POST /arreter                   → l'arrête
 *   GET  /maillage                  → le maillage .ply (sommets colorés), quand phase = 'fini'
 *
 * `poses` : la position de chaque photo placée, telle que COLMAP l'écrit (qw qx qy qz tx ty tz, monde → caméra) ;
 * l'atelier en tire le point visé, la verticale et la distance de prise de vue.
 * COLMAP est cherché dans --colmap, puis COLMAP_EXE, puis le dossier `colmap` à côté de ce fichier, puis le PATH.
 * `--sim` : pas de COLMAP, un objet d'essai est fabriqué (pour essayer l'atelier sans rien installer).
 */
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ICI = path.dirname(fileURLToPath(import.meta.url))
const arg = (name, def) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : def }
const SIM = process.argv.includes('--sim')
const PORT = Number(arg('port', 8188))
const ORIGINS = ['https://anima-studio-black.vercel.app', ...process.argv.filter((a) => a.startsWith('--origin=')).map((a) => a.slice(9).replace(/\/$/, ''))]
// Toujours un sous-dossier à ce nom : c'est lui, et lui seul, que /nouveau efface.
const WORK = path.join(path.resolve(arg('dossier', os.tmpdir())), 'digiart-photogrammetrie')
const IMAGES = path.join(WORK, 'images')
const MAX_PHOTO = 40 * 1024 * 1024, MAX_PHOTOS = 400, MIN_PHOTOS = 5

// ───────── COLMAP ─────────

function findColmap() {
  const given = arg('colmap', process.env.COLMAP_EXE)
  if (given) return fs.existsSync(given) ? given : null
  const walk = (dir, depth) => {
    let list = []
    try { list = fs.readdirSync(dir, { withFileTypes: true }) } catch { return null }
    const hit = list.find((e) => e.isFile() && /^colmap(\.exe)?$/i.test(e.name))
    if (hit) return path.join(dir, hit.name)
    if (depth > 0) for (const e of list) if (e.isDirectory()) { const f = walk(path.join(dir, e.name), depth - 1); if (f) return f }
    return null
  }
  const local = walk(path.join(ICI, 'colmap'), 3)
  if (local) return local
  for (const d of (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter)) for (const n of ['colmap.exe', 'colmap']) { const f = path.join(d, n); if (d && fs.existsSync(f)) return f }
  return null
}
/** Comme le `COLMAP.bat` de l'archive Windows : `bin` dans le PATH (l'exécutable et ses bibliothèques), `plugins` pour Qt. */
function colmapEnv(exe) {
  const dir = path.dirname(exe), root = path.basename(dir).toLowerCase() === 'bin' ? path.dirname(dir) : dir
  const env = { ...process.env }, key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  env[key] = [path.join(root, 'bin'), path.join(root, 'lib'), env[key] ?? ''].join(path.delimiter)
  const plugins = [path.join(root, 'plugins'), path.join(root, 'lib', 'plugins')].find((p) => fs.existsSync(p))
  if (plugins) env.QT_PLUGIN_PATH = plugins
  return env
}
const COLMAP = SIM ? null : findColmap()
let moteur = SIM ? 'simulé' : '', cuda = SIM
if (COLMAP) {
  const r = spawnSync(COLMAP, ['help'], { env: colmapEnv(COLMAP), encoding: 'utf8', timeout: 30_000 })
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
  moteur = `COLMAP ${/COLMAP\s+(\d[\w.]*)/.exec(out)?.[1] ?? '(version inconnue)'}`
  cuda = /with CUDA/i.test(out)
  if (r.error || !/COLMAP/.test(out)) { console.log(`COLMAP ne se lance pas (${r.error?.message ?? `code ${r.status}`}) : ${COLMAP}`); moteur = '' }
}

// ───────── le calcul ─────────

let job = { phase: 'attente', etape: '', pct: 0, note: '', poses: [], t0: 0, t1: 0, child: null, timer: null, total: 0, mesh: '', stopped: false, passes: 2, log: null }
const photos = () => { try { return fs.readdirSync(IMAGES).filter((f) => /\.(jpg|png)$/.test(f)) } catch { return [] } }
const step = (pct, etape) => { if (pct > job.pct) { job.pct = pct; if (etape) job.etape = etape } }
const end = (phase, note, etape = '') => { clearInterval(job.timer); job.log?.end(); job.log = null; job.child = null; job.phase = phase; job.t1 = Date.now(); job.etape = etape; if (note) job.note = note; if (phase === 'fini') job.pct = 100; console.log(`${phase === 'fini' ? 'Terminé' : phase === 'erreur' ? 'Échec' : 'Arrêté'} en ${Math.round((job.t1 - job.t0) / 1000)} s${note ? ` : ${note}` : ''}`) }
const count = (dir, re) => { try { return fs.readdirSync(dir).filter((f) => re.test(f)).length } catch { return 0 } }
const dirs = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) } catch { return [] } }

/** Lignes de pose de `images.txt` : IMAGE_ID QW QX QY QZ TX TY TZ CAMERA_ID NAME (une ligne de points suit chacune). */
function parsePoses(txt) {
  const out = []
  for (const line of txt.split(/\r?\n/)) {
    if (line.startsWith('#')) continue
    const t = line.trim().split(/\s+/)
    if (t.length < 10 || !/^\d+$/.test(t[0]) || !/\.(jpe?g|png)$/i.test(t[t.length - 1])) continue
    const v = t.slice(1, 8).map(Number)
    if (v.every(Number.isFinite)) out.push(v)
  }
  return out
}

/** Où en est COLMAP, lu dans ce qu'il a déjà écrit sur le disque (ses messages changent d'une version à l'autre). */
function watch() {
  if (dirs(path.join(WORK, 'sparse')).length) step(36, 'Photos placées, calcul de la profondeur')
  let maps = 0
  for (const d of dirs(path.join(WORK, 'dense'))) {
    const dm = path.join(WORK, 'dense', d, 'stereo', 'depth_maps')
    maps += count(dm, /photometric\.bin$/) + count(dm, /geometric\.bin$/)
    if (fs.existsSync(path.join(WORK, 'dense', d, 'fused.ply'))) step(90, 'Fabrication du maillage')
  }
  if (maps) step(Math.min(86, 40 + 46 * maps / (job.passes * job.total)), 'Profondeur de chaque photo')
}
function hear(line) {
  const l = line.replace(/\x1b\[[0-9;]*m/g, '').trim()
  if (!l) return
  job.note = l.replace(/^[IWEF]\d+ [\d:.]+\s+\d+ [\w.]+:\d+\] /, '').slice(-200)   // sans l'en-tête de journal (date, fil, fichier)
  job.log?.write(`${l}\n`)
  if (/feature extraction/i.test(l)) step(4, 'Recherche des points remarquables')
  else if (/matching/i.test(l)) step(14, 'Rapprochement des photos')
  const reg = /Registering image #\d+\s*\((?:num_reg_frames=)?(\d+)\)/i.exec(l)
  if (reg) step(Math.min(34, 20 + 14 * Number(reg[1]) / job.total), 'Placement des photos dans l’espace')
  else if (/fusi(ng|on)/i.test(l)) step(87, 'Fusion des profondeurs')
}

function launch(qualite) {
  for (const f of ['database.db', 'database.db-shm', 'database.db-wal', 'sparse', 'dense', 'poses']) fs.rmSync(path.join(WORK, f), { recursive: true, force: true })
  job = { ...job, phase: 'calcul', etape: 'Démarrage', pct: 1, note: '', poses: [], t0: Date.now(), t1: 0, total: photos().length, mesh: '', stopped: false, passes: qualite === 'high' ? 2 : 1, log: null }   // vu avec COLMAP 4.2.1 : « low » et « medium » n'écrivent qu'une carte de profondeur par photo ; « high » en écrirait deux (non vérifié)
  console.log(`Calcul lancé : ${job.total} photos, qualité ${qualite}`)
  if (SIM) return simulate()
  job.log = fs.createWriteStream(path.join(WORK, 'colmap.log'))   // tout ce que COLMAP dit, pour comprendre un échec
  const child = spawn(COLMAP, ['automatic_reconstructor', '--workspace_path', WORK, '--image_path', IMAGES, '--quality', qualite, '--data_type', 'individual', '--single_camera', '1', '--mesher', 'poisson', '--use_gpu', '1', '--log_target', 'stderr', '--log_color', '0'], { env: colmapEnv(COLMAP), windowsHide: true })
  job.child = child
  for (const s of [child.stdout, child.stderr]) { let buf = ''; s.setEncoding('utf8'); s.on('data', (d) => { buf += d; const ls = buf.split(/\r?\n/); buf = ls.pop() ?? ''; ls.forEach(hear) }) }
  job.timer = setInterval(watch, 1000)
  child.on('error', (e) => end('erreur', `COLMAP ne s'est pas lancé : ${e.message}`))
  child.on('exit', (code) => {
    if (job.child !== child) return
    if (job.stopped) return end('attente', 'Calcul arrêté.')
    // le plus gros maillage, s'il y a plusieurs reconstructions séparées
    let best = '', size = 0, model = ''
    for (const d of dirs(path.join(WORK, 'dense'))) { const f = path.join(WORK, 'dense', d, 'meshed-poisson.ply'); try { const s = fs.statSync(f).size; if (s > size) { size = s; best = f; model = d } } catch { /* pas de maillage ici */ } }
    if (!best || size < 1000) {
      const why = !dirs(path.join(WORK, 'sparse')).length ? 'les photos n’ont pas pu être reliées entre elles (trop peu de recouvrement, objet lisse ou brillant, photos floues)'
        : !cuda ? 'cette version de COLMAP est sans CUDA : pas de calcul de profondeur (prendre l’archive « windows-cuda »)'
        : 'la profondeur ou le maillage n’ont pas abouti (mémoire de la carte graphique ? essayer la qualité « Rapide »)'
      return end('erreur', `Pas de maillage (code ${code}) : ${why}. Dernier message : ${job.note}`)
    }
    job.mesh = best
    const out = path.join(WORK, 'poses'); fs.mkdirSync(out, { recursive: true })
    spawnSync(COLMAP, ['model_converter', '--input_path', path.join(WORK, 'sparse', model), '--output_path', out, '--output_type', 'TXT'], { env: colmapEnv(COLMAP), timeout: 120_000 })
    try { job.poses = parsePoses(fs.readFileSync(path.join(out, 'images.txt'), 'utf8')) } catch { job.poses = [] }
    end('fini', `${job.poses.length || '?'} photos placées sur ${job.total}`)
  })
}

// ───────── moteur simulé ─────────

/** Un objet d'essai dans un repère quelconque (verticale = z, échelle et origine arbitraires), comme COLMAP en rend :
 *  une boule bosselée, rouge en haut et bleue en bas, posée sur une table grise, et 36 photos qui tournent autour. */
function simulate() {
  const S = 3.7, c = [5, -2, 1], R = 0.35 * S, o = [c[0], c[1], c[2] + R]
  const v = [], col = [], f = []
  const NU = 64, NV = 32
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    const th = (i / NU) * 2 * Math.PI, ph = (j / NV) * Math.PI, r = R * (1 + 0.12 * Math.sin(3 * th) * Math.sin(2 * ph))
    v.push(o[0] + r * Math.sin(ph) * Math.cos(th), o[1] + r * Math.sin(ph) * Math.sin(th), o[2] + r * Math.cos(ph))
    col.push(Math.round(235 * (1 - j / NV) + 20), 60 + ((i >> 3) & 1) * 60, Math.round(235 * (j / NV) + 20))
    if (j < NV && i < NU) { const a = j * (NU + 1) + i, b = a + NU + 1; f.push(a, b, a + 1, a + 1, b, b + 1) }
  }
  const base = v.length / 3, NT = 40, half = 1.2 * S
  for (let j = 0; j <= NT; j++) for (let i = 0; i <= NT; i++) {
    v.push(c[0] - half + (2 * half * i) / NT, c[1] - half + (2 * half * j) / NT, c[2] - 0.02 * S)
    const g = ((i >> 2) + (j >> 2)) & 1 ? 150 : 120; col.push(g, g, g)
    if (j < NT && i < NT) { const a = base + j * (NT + 1) + i, b = a + NT + 1; f.push(a, a + 1, b, a + 1, b + 1, b) }
  }
  const nv = v.length / 3, nf = f.length / 3
  const head = Buffer.from(`ply\nformat binary_little_endian 1.0\nelement vertex ${nv}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face ${nf}\nproperty list uchar int vertex_indices\nend_header\n`)
  const body = Buffer.alloc(nv * 15 + nf * 13)
  for (let i = 0; i < nv; i++) { for (let d = 0; d < 3; d++) { body.writeFloatLE(v[i * 3 + d], i * 15 + d * 4); body[i * 15 + 12 + d] = col[i * 3 + d] } }
  for (let i = 0, p = nv * 15; i < nf; i++, p += 13) { body[p] = 3; for (let d = 0; d < 3; d++) body.writeInt32LE(f[i * 3 + d], p + 1 + d * 4) }
  // 36 photos sur deux hauteurs, visant le centre de la boule ; R a pour lignes la droite, le bas et l'axe de visée
  const norm = (a) => { const l = Math.hypot(...a); return a.map((x) => x / l) }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const poses = []
  for (let k = 0; k < 36; k++) {
    const a = (k / 18) * 2 * Math.PI, h = k < 18 ? 0.3 : 0.9, C = [o[0] + 1.5 * S * Math.cos(a), o[1] + 1.5 * S * Math.sin(a), o[2] + h * S]
    const fw = norm([o[0] - C[0], o[1] - C[1], o[2] - C[2]]), right = norm(cross(fw, [0, 0, 1])), down = cross(fw, right), m = [right, down, fw]
    const t = m.map((r) => -(r[0] * C[0] + r[1] * C[1] + r[2] * C[2])), tr = m[0][0] + m[1][1] + m[2][2]
    let q
    if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [s / 4, (m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s] }
    else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2; q = [(m[2][1] - m[1][2]) / s, s / 4, (m[0][1] + m[1][0]) / s, (m[0][2] + m[2][0]) / s] }
    else if (m[1][1] > m[2][2]) { const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2; q = [(m[0][2] - m[2][0]) / s, (m[0][1] + m[1][0]) / s, s / 4, (m[1][2] + m[2][1]) / s] }
    else { const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2; q = [(m[1][0] - m[0][1]) / s, (m[0][2] + m[2][0]) / s, (m[1][2] + m[2][1]) / s, s / 4] }
    poses.push([...q, ...t])
  }
  const stages = [[8, 'Recherche des points remarquables'], [18, 'Rapprochement des photos'], [34, 'Placement des photos dans l’espace'], [60, 'Profondeur de chaque photo'], [88, 'Fusion des profondeurs'], [95, 'Fabrication du maillage']]
  let i = 0
  job.timer = setInterval(() => {
    if (i < stages.length) { step(...stages[i++]); return }
    job.mesh = path.join(WORK, 'essai.ply'); fs.writeFileSync(job.mesh, Buffer.concat([head, body]))
    job.poses = poses; end('fini', `objet d'essai (moteur simulé), ${poses.length} photos placées`)
  }, 600)
}

// ───────── serveur ─────────

const okOrigin = (o) => ORIGINS.includes(o.replace(/\/$/, '')) || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(o)
const refused = new Set()
function body(req, max) {
  return new Promise((ok, ko) => {
    const parts = []; let n = 0
    req.on('data', (d) => { n += d.length; if (n > max) { ko(new Error('trop gros')); req.destroy() } else parts.push(d) })
    req.on('end', () => ok(Buffer.concat(parts))); req.on('error', ko)
  })
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin, url = new URL(req.url ?? '/', 'http://x')
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)) }
  // une page d'un autre site ne commande pas ce pont ; un nom d'hôte étranger non plus (adresse détournée vers 127.0.0.1)
  if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(req.headers.host ?? '')) return send(403, { error: 'hôte refusé' })
  if (origin ? !okOrigin(origin) : req.method !== 'GET') {
    if (origin && !refused.has(origin)) { refused.add(origin); console.log(`Refusé : page ${origin} (ajouter --origin=${origin} pour l'autoriser)`) }
    return send(403, { error: 'page refusée' })
  }
  if (origin) { res.setHeader('access-control-allow-origin', origin); res.setHeader('vary', 'origin') }
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-allow-private-network': 'true', 'access-control-max-age': '600' }); return res.end() }
  const at = `${req.method} ${url.pathname}`
  try {
    if (at === 'GET /etat') return send(200, { pont: 'photo', moteur, cuda, sim: SIM, photos: photos().length, phase: job.phase, etape: job.etape, pct: Math.round(job.pct), note: job.note, poses: job.phase === 'fini' ? job.poses : [], secondes: job.t0 ? Math.round(((job.t1 || Date.now()) - job.t0) / 1000) : 0 })
    if (at === 'GET /maillage') {
      if (job.phase !== 'fini' || !job.mesh) return send(404, { error: 'pas de maillage' })
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': fs.statSync(job.mesh).size, 'cache-control': 'no-store' })
      return fs.createReadStream(job.mesh).pipe(res)
    }
    if (at === 'POST /arreter') { if (job.phase === 'calcul') { job.stopped = true; if (job.child) job.child.kill(); else end('attente', 'Calcul arrêté.') } return send(200, { ok: true }) }
    if (job.phase === 'calcul') return send(409, { error: 'un calcul est en cours' })
    if (at === 'POST /nouveau') {
      fs.rmSync(WORK, { recursive: true, force: true }); fs.mkdirSync(IMAGES, { recursive: true })
      job = { ...job, phase: 'attente', etape: '', pct: 0, note: '', poses: [], t0: 0, t1: 0, mesh: '' }
      return send(200, { ok: true })
    }
    if (at === 'POST /photo') {
      const n = Number(url.searchParams.get('n'))
      if (!Number.isInteger(n) || n < 0 || n >= MAX_PHOTOS) return send(400, { error: `numéro de photo hors de 0 à ${MAX_PHOTOS - 1}` })
      const b = await body(req, MAX_PHOTO)
      const jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
      if (!jpg && !png) return send(400, { error: 'ni JPEG ni PNG' })
      fs.mkdirSync(IMAGES, { recursive: true })
      fs.writeFileSync(path.join(IMAGES, `photo-${String(n).padStart(4, '0')}.${jpg ? 'jpg' : 'png'}`), b)
      return send(200, { ok: true })
    }
    if (at === 'POST /lancer') {
      if (!moteur) return send(503, { error: 'COLMAP introuvable sur ce PC' })
      const q = url.searchParams.get('qualite') ?? 'medium'
      if (!['low', 'medium', 'high'].includes(q)) return send(400, { error: 'qualité inconnue' })
      if (photos().length < MIN_PHOTOS) return send(400, { error: `il faut au moins ${MIN_PHOTOS} photos (20 à 60 pour un bon résultat)` })
      launch(q)
      return send(200, { ok: true })
    }
    send(404, { error: 'inconnu' })
  } catch (e) { send(e?.message === 'trop gros' ? 413 : 500, { error: String(e?.message ?? e) }) }
})
server.on('error', (e) => { console.log(e.code === 'EADDRINUSE' ? `Le port ${PORT} est pris : le pont tourne déjà dans une autre fenêtre ?` : String(e)); process.exit(1) })
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Pont de photogrammétrie de DigiArt : http://127.0.0.1:${PORT}`)
  console.log(moteur ? `Moteur : ${moteur}${SIM ? '' : cuda ? ' avec CUDA' : ' SANS CUDA (pas de maillage : prendre l’archive « windows-cuda »)'}${COLMAP ? `\n         ${COLMAP}` : ''}`
    : `COLMAP introuvable. Télécharger « colmap-x64-windows-cuda.zip » sur https://github.com/colmap/colmap/releases\net le décompresser dans ${path.join(ICI, 'colmap')}, puis relancer. (--sim : moteur simulé, sans COLMAP.)`)
  console.log(`Dossier de travail : ${WORK}\nLaisser cette fenêtre ouverte. Ctrl+C pour arrêter.`)
})
process.on('SIGINT', () => { job.stopped = true; job.child?.kill(); process.exit(0) })
