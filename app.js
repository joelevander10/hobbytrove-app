{
const $ = i => document.getElementById(i), esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const num = (v, d = 0) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : d; };
const nf = (v, d = 0) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: d }).format(v), rp = v => 'Rp' + nf(Math.round(v));
const jam = m => { m = Math.max(1, Math.round(m)); const h = Math.floor(m / 60); return h ? h + '\u00a0j\u00a0' + (m % 60) + '\u00a0m' : m + '\u00a0m'; };
const gram = g => nf(g, g < 10 ? 1 : 0) + '\u00a0g';
const MATS = { PLA: 1.24, PETG: 1.27, ABS: 1.04, ASA: 1.07, TPU: 1.21 };
const FLOW = { PLA: 1, PETG: .8, ABS: .9, ASA: .9, TPU: .3 }; // kecepatan relatif terhadap PLA, kira-kira
// Bambu Lab X2D, 0.4 mm: volume cetak resmi (mm) untuk nozzle utama saja dan untuk dua nozzle
const X2D = { 1: [256, 256, 260], 2: [235.5, 256, 256] };
const COLORS = { Merah: '#c5342c', Putih: '#eeeae6', Hitam: '#4a4648', Abu: '#9a9a9c', Biru: '#2f6fc4', Hijau: '#3c9a56', Kuning: '#efc02c', Oranye: '#ec7a24' };
const DEF = { rate: { PLA: 1000, PETG: 1000, ABS: 1000, ASA: 1000, TPU: 1000, Support: 1000 }, hour: 0, min: 0, round: 1000, bed: 220, flow: 7, layerSec: 5, waste: 5 };
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1], mul = (a, b) => I3.map((_, i) => { const r = Math.floor(i / 3) * 3, c = i % 3; return a[r] * b[c] + a[r + 1] * b[c + 3] + a[r + 2] * b[c + 6]; });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
let S = structuredClone(DEF), st = { items: [], sel: null, o: { name: '', extra: '', ship: '', disc: '' } };
const geo = new Map(); let jobs = [], db = null, dl = null, dbState = 'wait';
const cur = () => st.items.find(i => i.id === st.sel);

/* ---------- worker ---------- */
let wk = null, seq = 0; const wait = new Map(), local = new Map();
function direct(op, a) {
  if (op === 'load') { const p = a.pos || GEO.parseSTL(a.buf), m = GEO.mesh(p); local.set(a.key, { p, m }); return { pos: p, m }; }
  if (op === 'drop') return local.delete(a.key);
  const k = local.get(a.key); return op === 'pose' ? GEO.pose(k.p, a.M, k.m.inverted, 150) : GEO.best(k.p, k.m, a.scale, a.bed);
}
try { wk = new Worker('geo.js'); wk.onmessage = e => { const w = wait.get(e.data.id); wait.delete(e.data.id); if (w) e.data.err ? w.no(new Error(e.data.err)) : w.ok(e.data.r); }; wk.onerror = e => { e.preventDefault?.(); wk = null; for (const w of wait.values()) try { w.ok(direct(w.op, w.a)); } catch (x) { w.no(x); } wait.clear(); }; } catch { wk = null; }
const run = (op, a) => new Promise((ok, no) => { if (!wk) return setTimeout(() => { try { ok(direct(op, a)); } catch (x) { no(x); } }, 20); const id = ++seq; wait.set(id, { ok, no, op, a }); wk.postMessage({ id, op, a }); });

/* ---------- hitungan ---------- */
const median = a => { a = [...a].sort((x, y) => x - y); const h = a.length >> 1; return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2; };
function koreksi() {
  const good = jobs.filter(j => j.hasil === 'berhasil'), g = good.filter(j => j.asliGram > 0 && j.estGram > 0).map(j => j.asliGram / j.estGram), t = good.filter(j => j.asliMenit > 0 && j.estMenit > 0).map(j => j.asliMenit / j.estMenit);
  const c = v => Math.min(3, Math.max(.33, v)); return { g: g.length >= 3 ? c(median(g)) : 1, t: t.length >= 3 ? c(median(t)) : 1, ng: g.length, nt: t.length };
}
function est(it) {
  if (!it.pose) return null; const m = it.m, s = it.scale, A = m.area * s * s; let V = m.volume * s ** 3;
  if (m.shells > 1 && !m.open && it.pose.colVol < V * .97 && it.pose.colVol > 0) V = it.pose.colVol;
  const shell = Math.min(1, A * (it.walls * .42 + .1) / V * .93), solid = V * (shell + (1 - shell) * it.infill / 100), sup = it.sup ? it.pose.support * .15 : 0;
  const gr = v => v / 1000 * MATS[it.mat] * (1 + S.waste / 100) * it.qty, rawG = gr(solid + sup), supG = it.nozzle === 2 ? gr(sup) : 0;
  const rawT = 6 + it.qty * ((solid + sup) / (S.flow * FLOW[it.mat] * Math.min(1.3, it.layer / .2)) + it.pose.size[2] / it.layer * S.layerSec) / 60;
  const k = koreksi(), g = it.rg > 0 ? it.rg : rawG * k.g, t = it.rh > 0 ? it.rh * 60 : rawT * k.t;
  return { rawG, rawT, g, t, V, A, price: (it.rg > 0 ? g * S.rate[it.mat] : (g - supG * k.g) * S.rate[it.mat] + supG * k.g * S.rate.Support) + t / 60 * S.hour };
}
function total() {
  const es = st.items.map(i => ({ i, e: est(i) })).filter(x => x.e), sub = es.reduce((a, x) => a + x.e.price, 0), jasa = Math.max(sub, es.length ? S.min : 0) + num(st.o.extra), disc = jasa * Math.min(100, Math.max(0, num(st.o.disc))) / 100;
  const r = Math.max(1, S.round), cetak = Math.ceil((jasa - disc) / r - 1e-9) * r; return { es, sub, minAdd: Math.max(0, (es.length ? S.min : 0) - sub), disc, total: cetak + num(st.o.ship), rnd: cetak - (jasa - disc) };
}
const fits = ([w, d, h], L) => h <= L[2] + .01 && w <= L[0] + .01 && d <= L[1] + .01;
function spin([w, d, h], L) { // sudut putar di plat supaya muat, misalnya diagonal
  if (h > L[2] + .01) return 0; let b = 0, bm = 0; for (let a = 1; a <= 90; a++) { const t = a * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), m = Math.min(L[0] - w * c - d * s, L[1] - w * s - d * c); if (m > bm) { bm = m; b = a; } } return b;
}
function checks(it) {
  const m = it.m, p = it.pose, s = it.scale, L = [], add = (lv, t, d, act = '') => L.push({ lv, t, d, act }), max = Math.max(...p.size), bed = S.bed, dim = p.size.map(v => nf(v, 1)).join(' × ') + ' mm';
  const Z = X2D[it.nozzle] || X2D[1], [w, d, h] = p.size, zt = Z.map(v => nf(v, 1)).join(' × ') + ' mm' + (it.nozzle === 2 ? ' untuk dua nozzle' : '');
  if (!fits(p.size, Z)) {
    const a = spin(p.size, Z), up = !a && [[w, h, d], [h, d, w]].some(q => fits(q, Z) || spin(q, Z)), one = it.nozzle === 2 && fits(p.size, X2D[1]);
    if (a) add('warn', 'Muat kalau diputar', `${dim}. Batas X2D ${zt}. Putar ${a}° di plat supaya masuk.`, `<button data-rot="${a}">Putar ${a}°</button>`);
    else if (one) add('warn', 'Muat dengan satu nozzle saja', `${dim}. Batas X2D ${zt}. Ganti ke satu nozzle, atau kecilkan modelnya.`, '<button data-one>Pakai satu nozzle</button>');
    else { const k = Math.floor(Math.min(Z[0] / w, Z[1] / d, Z[2] / h) * .999 * s * 1000) / 1000, pcs = p.size.reduce((n, v, i) => n * Math.ceil(v / Z[i] - 1e-6), 1);
      add('bad', 'Terlalu besar', `${dim}. Batas X2D ${zt}. ${up ? 'Bisa muat kalau direbahkan: coba Putar depan atau Putar samping.' : `Potong jadi minimal ${pcs} bagian, atau kecilkan ke ${nf(k * 100, 1)}%.`}`, up ? '' : `<button data-scale="${k}">Kecilkan agar muat</button>`); }
  }
  else if (max > bed + .01) add('warn', 'Muat, tapi mepet', `${dim}. Masih masuk X2D (${zt}), tapi lewat batas aman ${nf(bed)} mm yang kamu pakai.`);
  else if (max < 5) add('warn', 'Ukuran sangat kecil', `Hanya ${dim}. Mungkin file dibuat dalam inci, cm, atau meter.`, [['Inci', 25.4], ['Cm', 10], ['Meter', 1000]].map(([n, k]) => `<button data-scale="${s * k}">${n}</button>`).join(''));
  else add('ok', 'Ukuran muat', `${dim}. Batas X2D ${zt}.`);
  if (it.nozzle === 2) add('info', 'Dua nozzle', 'Nozzle kiri untuk part, nozzle kanan untuk support. Prime tower belum masuk estimasi, jadi cek berat akhirnya di Bambu Studio.');
  if (m.open) add('bad', 'Permukaan bolong', `${nf(m.open)} tepi terbuka, jadi bagian dalam dan luar tidak jelas. Berat dan harga bisa salah. Perbaiki dengan Fix model di Bambu Studio.`); else add('ok', 'Permukaan tertutup', 'Tidak ada lubang di mesh.');
  if (m.multi) add('warn', 'Tepi bertumpuk', `${nf(m.multi)} tepi dipakai lebih dari dua permukaan. Biasanya masih bisa di-slice, tapi lihat preview layer dulu.`);
  if (m.flip) add('warn', 'Arah permukaan tidak konsisten', `${nf(m.flip)} tepi punya arah berlawanan. Perbaiki model sebelum cetak.`); else if (m.inverted) add('warn', 'Arah permukaan terbalik', 'Bagian luar terbaca sebagai dalam. Biasanya slicer membetulkan sendiri, tapi cek preview.');
  const th = m.thin.map(v => v * s), thin = th.filter(v => v < .8).length / (th.length || 1);
  if (!th.length) add('info', 'Dinding tidak terukur', 'Bentuknya terlalu rumit untuk diukur otomatis.'); else if (thin > .03) add(thin > .25 ? 'bad' : 'warn', 'Ada dinding tipis', `Sekitar ${nf(thin * 100)}% permukaan tebalnya di bawah 0,8 mm. Bagian itu bisa hilang atau gampang patah.`); else add('ok', 'Tebal dinding aman', 'Hampir semua bagian yang diukur minimal 0,8 mm.');
  const sr = p.support / Math.max(1, m.volume * s ** 3), so = p.over;
  if (so < 15) add('ok', 'Tanpa support', 'Tidak ada bagian menggantung yang berarti.'); else if (!it.sup) add('bad', 'Butuh support', `Ada ${nf(so / 100, 1)} cm² yang menggantung (oranye di model), tapi support dimatikan.`); else add(sr > .6 ? 'warn' : 'info', sr > .6 ? 'Support banyak' : 'Perlu support', `Ada ${nf(so / 100, 1)} cm² yang menggantung (diwarnai di model).${sr > .6 ? ' Coba posisi lain supaya lebih hemat.' : ''}`, geo.has(it.id) && sr > .6 ? '<button data-best>Cari posisi terbaik</button>' : '');
  const ratio = p.size[2] / Math.sqrt(p.contact || .01); if (p.contact < 20 || ratio > 7) add('warn', 'Alas kecil', `Hanya ${nf(p.contact / 100, 1)} cm² yang menempel ke plat dengan tinggi ${nf(p.size[2])} mm. Pakai brim atau ubah posisi.`); else add('ok', 'Alas cukup', `${nf(p.contact / 100, 1)} cm² menempel ke plat.`);
  if (m.shells > 1) add('info', `${nf(m.shells)} bagian terpisah`, 'Pastikan memang sengaja, bukan serpihan sisa desain.');
  const o = { bad: 0, warn: 1, info: 2, ok: 3 }; return L.sort((a, b) => o[a.lv] - o[b.lv]);
}

/* ---------- viewer ---------- */
let V = null;
function initV() {
  if (V || typeof THREE === 'undefined') return; try {
    const cv = $('cv'), r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true }), sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(32, 1, 1, 8000); cam.up.set(0, 0, 1);
    sc.add(new THREE.HemisphereLight(0xffffff, 0x4a3536, 1.7)); const L = new THREE.DirectionalLight(0xffffff, 2.2); L.position.set(-200, -300, 500); sc.add(L);
    V = { r, sc, cam, plate: null, mesh: null, a: -.95, b: .5, z: 1, raf: 0, size: [100, 100, 100] };
    let d = null; cv.onpointerdown = e => { d = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); }; cv.onpointermove = e => { if (!d) return; V.a -= (e.clientX - d[0]) * .009; V.b = Math.min(1.5, Math.max(-.25, V.b + (e.clientY - d[1]) * .007)); d = [e.clientX, e.clientY]; draw(); }; cv.onpointerup = cv.onpointercancel = () => d = null;
    const sizeObs = new ResizeObserver(draw); sizeObs.observe(cv);
  } catch { V = null; }
}
function draw() { if (V && !V.raf) V.raf = requestAnimationFrame(() => { V.raf = 0; const c = $('cv'), w = c.clientWidth, h = c.clientHeight; if (!w) return; V.r.setPixelRatio(Math.min(2, devicePixelRatio)); V.r.setSize(w, h, false); V.cam.aspect = w / h; V.cam.updateProjectionMatrix(); const s = V.size, R = Math.max(55, Math.hypot(...s) / 2 * 1.25), dist = R / Math.sin(16 * Math.PI / 180) / Math.min(1, w / h) / V.z, t = s[2] * .45; V.cam.position.set(Math.cos(V.a) * Math.cos(V.b) * dist, Math.sin(V.a) * Math.cos(V.b) * dist, t + Math.sin(V.b) * dist); V.cam.lookAt(0, 0, t); V.r.render(V.sc, V.cam); }); }
function plate(big) {
  if (V.plate) { V.sc.remove(V.plate); V.plate.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); } const g = new THREE.Group(), b = 256, m = new THREE.Mesh(new THREE.BoxGeometry(b + 8, b + 8, 3), new THREE.MeshLambertMaterial({ color: big ? 0x7a2420 : 0x4a3839 })); m.position.z = -1.6; g.add(m);
  const G = new THREE.GridHelper(b, 16, big ? 0xffb0a8 : 0x8b7173, big ? 0xc05a52 : 0x6a5354); G.rotation.x = Math.PI / 2; g.add(G); if (big) { const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(b, b, 260)), new THREE.LineBasicMaterial({ color: 0xffb0a8 })); e.position.z = 130; g.add(e); } if (S.bed < b) { const q = S.bed / 2, l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[-q, -q], [q, -q], [q, q], [-q, q]].map(([x, y]) => new THREE.Vector3(x, y, .3))), new THREE.LineBasicMaterial({ color: 0xffb300 })); g.add(l); } V.sc.add(V.plate = g);
}
function show3d() {
  initV(); const it = cur(), g = it && geo.get(it.id); $('tools').hidden = $('zoom').hidden = !g; $('msg').hidden = !!g && !!V;
  $('msg').innerHTML = !it ? '<p><b>Belum ada file</b><br>Tambah file STL untuk mulai menghitung.</p>' : g ? '<p>Tampilan 3D tidak jalan di browser ini. Hitungan tetap bisa dipakai.</p>' : `<p><b>${esc(it.name)}</b><br>Hitungannya masih tersimpan. Tambah file ini lagi untuk melihat bentuk 3D dan mengubah skalanya.</p>`;
  $('dims').textContent = it?.pose ? it.pose.size.map(v => nf(v, 1)).join(' × ') + ' mm' : ''; if (!V) return;
  if (V.mesh) { V.sc.remove(V.mesh); V.mesh.geometry.dispose(); V.mesh.material.dispose(); V.mesh = null; } plate(it?.pose && !fits(it.pose.size, X2D[it.nozzle] || X2D[1])); V.size = it?.pose?.size || [100, 100, 60];
  if (g && it.pose) {
    const M = it.R.map(v => v * it.scale), n = g.length, P = new Float32Array(n), mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity], s = it.m.inverted ? -1 : 1;
    for (let i = 0; i < n; i += 3) for (let a = 0; a < 3; a++) { const v = P[i + a] = M[a * 3] * g[i] + M[a * 3 + 1] * g[i + 1] + M[a * 3 + 2] * g[i + 2]; if (v < mn[a]) mn[a] = v; if (v > mx[a]) mx[a] = v; }
    const off = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, mn[2]]; for (let i = 0; i < n; i++) P[i] -= off[i % 3];
    const C = new Float32Array(n), base = new THREE.Color(COLORS[it.color]), hot = new THREE.Color(['Oranye', 'Kuning'].includes(it.color) ? '#1aa7e0' : '#ff9d00');
    for (let t = 0; t < n; t += 9) { const ux = P[t + 3] - P[t], uy = P[t + 4] - P[t + 1], uz = P[t + 5] - P[t + 2], vx = P[t + 6] - P[t], vy = P[t + 7] - P[t + 1], vz = P[t + 8] - P[t + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, c = z * s / (Math.hypot(x, y, z) || 1) < -.82 && Math.min(P[t + 2], P[t + 5], P[t + 8]) > .3 ? hot : base; for (let j = 0; j < 9; j += 3) { C[t + j] = c.r; C[t + j + 1] = c.g; C[t + j + 2] = c.b; } }
    const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.BufferAttribute(P, 3)); G.setAttribute('color', new THREE.BufferAttribute(C, 3)); G.computeVertexNormals(); V.sc.add(V.mesh = new THREE.Mesh(G, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .62, side: THREE.DoubleSide })));
  } draw();
}

/* ---------- render ---------- */
const val = (i, v) => { const e = $(i); if (document.activeElement !== e) e.value = v ?? ''; };
function render(three) {
  const it = cur(), e = it && est(it), k = koreksi();
  $('r-price').textContent = e ? rp(e.price) : '–'; $('r-g').textContent = e ? gram(e.g) : '–'; $('r-t').textContent = e ? jam(e.t) : '–';
  $('files').innerHTML = st.items.map(i => `<button data-sel="${i.id}" aria-pressed="${i.id === st.sel}"><b>${esc(i.name)}</b>${i.qty > 1 ? ' ×' + i.qty : ''}</button>`).join('') + '<button class="main" id="add">+ Tambah STL</button>';
  $('note').textContent = busy || err || (it?.sample ? 'Ini model contoh. Tambah file STL kamu untuk menggantinya.' : e ? (it.rg > 0 || it.rh > 0 ? 'Memakai angka dari Bambu Studio.' : 'Berat dan waktu masih estimasi kasar. ' + (k.g !== 1 || k.t !== 1 ? `Sudah dikoreksi dari riwayat: berat ×${nf(k.g, 2)}, waktu ×${nf(k.t, 2)}.` : 'Angka pasti ada di Bambu Studio.')) : '');
  $('opt').hidden = !it; if (it) { val('i-mat', it.mat); val('i-color', it.color); val('i-qty', it.qty); val('i-scale', +(it.scale * 100).toFixed(1)); val('i-infill', it.infill); val('i-walls', it.walls); val('i-layer', it.layer); val('i-sup', !it.sup ? 0 : it.nozzle === 2 ? 2 : 1); val('i-rg', it.rg || ''); val('i-rh', it.rh || ''); $('i-scale').disabled = !geo.has(it.id); if (it.rg || it.rh) $('d-real').open = true; }
  const L = it?.pose ? checks(it) : [], w = L.some(c => c.lv === 'bad') ? 'bad' : L.some(c => c.lv === 'warn') ? 'warn' : 'ok', vd = $('verdict');
  vd.hidden = !L.length; vd.className = 'verdict ' + w; vd.textContent = { bad: 'Jangan dicetak dulu, ada yang harus diperbaiki', warn: 'Bisa dicetak, tapi cek catatannya dulu', ok: 'Siap dicetak' }[w];
  $('checks').innerHTML = L.map(c => `<li class="${c.lv}"><b>${{ ok: 'Aman', warn: 'Cek', bad: 'Masalah', info: 'Info' }[c.lv]}</b><div><strong>${c.t}</strong><div class="dim">${c.d}</div></div>${c.act && (geo.has(it.id)) ? `<div class="row">${c.act}</div>` : ''}</li>`).join('') || '<li class="info"><b>Info</b><div>Hasil cek muncul setelah file dibuka.</div></li>';
  for (const f of ['name', 'extra', 'ship', 'disc']) val('o-' + f, st.o[f]);
  const T = total(), line = (a, b) => `<div><span>${a}</span><span>${b}</span></div>`;
  $('sum').innerHTML = T.es.map(x => line(`${esc(x.i.name)} <span class="dim">${x.i.mat}, ${x.i.qty} pcs, ${gram(x.e.g)}</span>`, rp(x.e.price))).join('') + (T.minAdd > 0 ? line('Tambahan minimum order', rp(T.minAdd)) : '') + (num(st.o.extra) ? line('Desain / finishing', rp(num(st.o.extra))) : '') + (T.disc ? line('Diskon', '−' + rp(T.disc)) : '') + (T.rnd > .5 ? line('Pembulatan', rp(T.rnd)) : '') + (num(st.o.ship) ? line('Ongkir', rp(num(st.o.ship))) : '') + `<div class="big"><span>Total</span><span>${rp(T.total)}</span></div>`;
  const has = T.es.length > 0; $('wa').hidden = $('copy').hidden = $('save').hidden = !has; if (has) $('wa').href = 'https://wa.me/?text=' + encodeURIComponent(quote());
  if (three) show3d(); persist();
}
function quote() {
  const T = total(), n = st.o.name.trim(), min = T.es.reduce((a, x) => a + x.e.t, 0), est1 = T.es.some(x => !(x.i.rg > 0)), row = [];
  T.es.forEach((x, i) => row.push(`${i + 1}. ${x.i.name.replace(/\.stl$/i, '')}\n   ${x.i.mat} ${x.i.color.toLowerCase()}, ${x.i.qty} pcs, ${est1 ? '± ' : ''}${gram(x.e.g)}: ${rp(x.e.price)}`));
  if (T.minAdd > 0) row.push('Tambahan minimum order: ' + rp(T.minAdd)); if (num(st.o.extra)) row.push('Desain/finishing: ' + rp(num(st.o.extra))); if (T.disc) row.push('Diskon: -' + rp(T.disc)); if (num(st.o.ship)) row.push('Ongkir: ' + rp(num(st.o.ship)));
  return `Halo${n ? ' ' + n : ''}, ini penawaran cetak 3D dari Hobbytrove:\n\n${row.join('\n')}\n\n*Total: ${rp(T.total)}*\nPerkiraan waktu cetak: ± ${jam(min)}${est1 ? '\n\nHarga masih estimasi, harga final dikonfirmasi setelah file di-slice.' : ''}`;
}

/* ---------- file ---------- */
let busy = '', err = '';
const fresh = (name, x = {}) => ({ id: uid(), name, R: I3, scale: 1, mat: 'PLA', color: 'Merah', qty: 1, infill: 15, walls: 2, layer: .2, sup: true, nozzle: 1, rg: 0, rh: 0, ...x });
async function load(it, a) { const r = await run('load', { key: it.id, ...a }), q = r.m.thin, n = Math.min(100, q.length); r.m.thin = Array.from({ length: n }, (_, i) => q[Math.floor((i + .5) / n * q.length)]); delete r.m.downs; it.m = r.m; geo.set(it.id, r.pos); }
async function pose(it) { const t = it.pt = uid(), p = await run('pose', { key: it.id, M: it.R.map(v => v * it.scale) }); if (it.pt === t) { it.pose = p; delete it.pt; render(it.id === st.sel); } }
async function addFiles(fs) {
  err = ''; for (const f of fs) {
    if (!/\.stl$/i.test(f.name)) { err = `${f.name} bukan STL. Export dulu ke STL dari Fusion 360 atau Bambu Studio.`; continue; } if (f.size > 150e6) { err = `${f.name} lebih dari 150 MB. Kurangi detail mesh saat export.`; continue; }
    busy = `Membaca ${f.name}…`; render(); try {
      const old = st.items.find(i => i.name === f.name && !geo.has(i.id)), it = old || fresh(f.name); await load(it, { buf: await f.arrayBuffer() });
      if (!old) { st.items = st.items.filter(i => !i.sample); st.items.push(it); } st.sel = it.id; if (V) V.z = 1; await pose(it);
    } catch (x) { err = `${f.name}: ${x.message}`; }
  } busy = ''; render(true);
}
async function sample() {
  if (typeof THREE === 'undefined') return render(true); const s = new THREE.Shape([[0, 0], [90, 0], [90, 7], [35, 7], [61, 92], [54, 95], [26, 9], [6, 9], [6, 20], [0, 20]].map(p => new THREE.Vector2(...p)));
  let g = new THREE.ExtrudeGeometry(s, { depth: 70, bevelEnabled: false }); if (g.index) g = g.toNonIndexed(); const it = fresh('contoh-dudukan-hp.stl', { sample: true, R: [1, 0, 0, 0, 0, -1, 0, 1, 0] });
  await load(it, { pos: new Float32Array(g.attributes.position.array) }); if (st.items.length) return; st.items = [it]; st.sel = it.id; await pose(it);
}

/* ---------- riwayat ---------- */
const job = (it, e) => ({ tanggal: new Date().toLocaleDateString('sv'), dibuat: Date.now(), pelanggan: st.o.name.trim(), file: it.name, material: it.mat, warna: it.color, qty: it.qty, layer: it.layer, infill: it.infill, dinding: it.walls, support: it.sup, mesin: 'Bambu Lab X2D', nozzle: it.nozzle || 1, skala: it.scale, dimensi: it.pose.size.map(v => +v.toFixed(2)), volumeMm3: +e.V.toFixed(1), luasMm2: +e.A.toFixed(1), supportMm3: +it.pose.support.toFixed(1), segitiga: it.m.tri, estGram: +e.rawG.toFixed(2), estMenit: +e.rawT.toFixed(1), harga: Math.round(e.price), masalah: checks(it).filter(c => c.lv === 'bad' || c.lv === 'warn').map(c => c.t) });
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
async function putJob(id, d, isNew) { if (db) return isNew ? db.doc('prints/' + id).set(d) : db.doc('prints/' + id).update(d); const o = jobs.find(j => j.id === id); o ? Object.assign(o, d) : jobs.unshift({ id, ...d }); if (!lsSet('ht-jobs', jobs)) throw new Error('penyimpanan browser tidak tersedia'); hist(); }
async function delJob(id) { if (db) return db.doc('prints/' + id).delete(); jobs = jobs.filter(j => j.id !== id); lsSet('ht-jobs', jobs); hist(); }
let dirty = false;
function hist() {
  const k = koreksi(), done = jobs.filter(j => j.hasil), fail = done.filter(j => j.hasil === 'gagal').length, kp = (a, b, c) => `<div><span class="dim">${a}</span><div class="big">${b}</div><span class="dim">${c}</span></div>`;
  $('kpi').innerHTML = kp('Cetakan tercatat', nf(jobs.length), `${nf(done.length)} sudah selesai`) + kp('Koreksi berat', k.ng >= 3 ? '×' + nf(k.g, 2) : '–', k.ng >= 3 ? `dari ${k.ng} cetakan` : `${k.ng} dari 3 data`) + kp('Koreksi waktu', k.nt >= 3 ? '×' + nf(k.t, 2) : '–', k.nt >= 3 ? `dari ${k.nt} cetakan` : `${k.nt} dari 3 data`) + kp('Gagal cetak', done.length ? nf(fail / done.length * 100) + '%' : '–', done.length ? `${fail} dari ${done.length}` : 'belum ada data');
  $('csv').hidden = !(dl && jobs.length); if ($('jobs').contains(document.activeElement)) { dirty = true; return render(); } dirty = false;
  $('jobs').innerHTML = jobs.map(j => `<div class="job" data-id="${esc(j.id)}"><div><b>${esc(j.file)}</b><div class="dim">${esc([j.tanggal, j.pelanggan, j.material, num(j.qty) + ' pcs'].filter(Boolean).join(', '))}</div><div class="dim">Estimasi ${gram(num(j.estGram))}, ${jam(num(j.estMenit))}, ${rp(num(j.harga))}</div></div>
  <div><div class="g3"><label>Berat asli (g)<input id="g-${esc(j.id)}" data-f="asliGram" type="number" inputmode="decimal" min="0" step="any" value="${j.asliGram > 0 ? num(j.asliGram) : ''}"></label><label>Waktu (jam)<input id="h-${esc(j.id)}" data-f="asliMenit" type="number" inputmode="decimal" min="0" step="any" value="${j.asliMenit > 0 ? +(num(j.asliMenit) / 60).toFixed(2) : ''}"></label><label>Hasil<select id="r-${esc(j.id)}" data-f="hasil"><option value="">Belum</option>${['berhasil', 'gagal'].map(h => `<option value="${h}"${j.hasil === h ? ' selected' : ''}>${h[0].toUpperCase() + h.slice(1)}</option>`).join('')}</select></label></div><button data-del style="margin-top:8px">Hapus</button></div></div>`).join('') || (dbState === 'wait' ? '' : '<p style="padding:28px 0">Belum ada riwayat. Hitung harga satu file, lalu tekan Simpan ke riwayat.</p>');
  $('h-msg').textContent = { wait: 'Memuat riwayat…', local: window.HT_APP ? 'Riwayat tersimpan di perangkat ini saja. Unduh CSV sesekali sebagai cadangan.' : 'Riwayat hanya tersimpan di browser ini.', slow: 'Riwayat belum bisa dimuat. Masih mencoba terus.', err: 'Riwayat tidak bisa dibuka. Muat ulang halaman untuk mencoba lagi.' }[dbState] || ''; render();
}
$('jobs').addEventListener('change', async e => { const f = e.target.dataset.f, id = e.target.closest('.job')?.dataset.id; if (!f) return; const v = f === 'hasil' ? e.target.value : f === 'asliMenit' ? num(e.target.value) * 60 : num(e.target.value); try { await putJob(id, { [f]: v }); $('h-msg').textContent = 'Tersimpan.'; } catch { $('h-msg').textContent = 'Gagal menyimpan. Coba isi lagi.'; } });
$('jobs').addEventListener('focusout', () => setTimeout(() => dirty && hist(), 50));
$('jobs').addEventListener('click', async e => { const b = e.target.closest('[data-del]'); if (!b) return; if (!b.dataset.yes) { b.dataset.yes = 1; b.textContent = 'Yakin hapus?'; setTimeout(() => { if (b.isConnected) { delete b.dataset.yes; b.textContent = 'Hapus'; } }, 4000); return; } const id = b.closest('.job').dataset.id; b.blur(); try { await delJob(id); } catch { $('h-msg').textContent = 'Gagal menghapus. Coba lagi.'; } });
$('csv').onclick = async () => { const c = ['tanggal', 'pelanggan', 'file', 'material', 'warna', 'qty', 'layer', 'infill', 'dinding', 'support', 'mesin', 'nozzle', 'skala', 'dimensi', 'volumeMm3', 'luasMm2', 'supportMm3', 'segitiga', 'estGram', 'estMenit', 'harga', 'asliGram', 'asliMenit', 'hasil', 'masalah'], q = v => { v = Array.isArray(v) ? v.join(' | ') : String(v ?? ''); if (/^[=+@-]/.test(v) && isNaN(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }; try { await dl.save({ filename: 'hobbytrove-riwayat-cetak.csv', data: '\ufeff' + [c.join(','), ...jobs.map(j => c.map(k => q(j[k])).join(','))].join('\n') }); } catch { $('h-msg').textContent = 'File tidak jadi diunduh.'; } };

/* ---------- pengaturan ---------- */
const SETS = [['Harga per gram', 'Awalnya semua Rp1.000 per gram, sama seperti invoice pertama kamu. Sesuaikan per material.', [...Object.keys(MATS), 'Support'].map(m => ['rate.' + m, (m === 'Support' ? 'Support nozzle kanan' : m) + ' (Rp/gram)'])], ['Biaya lain', 'Isi 0 kalau tidak dipakai.', [['hour', 'Biaya mesin (Rp/jam)'], ['min', 'Minimum order (Rp)'], ['round', 'Bulatkan ke atas per (Rp)']]], ['Bambu Lab X2D', 'Volume cetak resmi 256 × 256 × 260 mm, atau 235,5 × 256 × 256 mm dengan dua nozzle. Naikkan kecepatan kalau estimasi waktunya terlalu lama dibanding Bambu Studio.', [['bed', 'Batas aman ukuran (mm)'], ['flow', 'Kecepatan rata-rata PLA (mm³/detik)'], ['layerSec', 'Jeda per layer (detik)'], ['waste', 'Material terbuang (%)']]]];
const gs = p => p.split('.').reduce((o, k) => o[k], S), ss = (p, v) => { const a = p.split('.'); a.length > 1 ? S[a[0]][a[1]] = v : S[p] = v; };
$('sets').innerHTML = SETS.map(([t, d, f]) => `<section><h2>${t}</h2><p class="dim" style="margin-bottom:12px">${d}</p><div class="g2">${f.map(([p, l]) => `<label>${l}<input id="s-${p.replace('.', '-')}" data-p="${p}" type="number" inputmode="decimal" min="0" step="any"></label>`).join('')}</div></section>`).join('');
const fillS = () => document.querySelectorAll('[data-p]').forEach(e => { if (document.activeElement !== e) e.value = gs(e.dataset.p); }), merge = d => { if (!d) return; S = { ...structuredClone(DEF), ...d, rate: { ...DEF.rate, ...d.rate } }; for (const k in DEF) if (k !== 'rate') S[k] = num(S[k], DEF[k]); };
let sDirty = false; $('sets').addEventListener('input', e => { const p = e.target.dataset.p; if (!p) return; let v = Math.max(0, num(e.target.value)); if (['bed', 'flow', 'round'].includes(p) && !v) v = DEF[p]; ss(p, v); sDirty = true; $('s-msg').textContent = 'Belum disimpan.'; render(p === 'bed'); });
$('s-save').onclick = async () => { try { if (db) await db.doc('config/harga').set(structuredClone(S)); else if (!lsSet('ht-set', S)) throw 0; sDirty = false; $('s-msg').textContent = db ? 'Tersimpan.' : 'Tersimpan di perangkat ini.'; } catch { $('s-msg').textContent = 'Gagal menyimpan. Hanya pemilik yang bisa mengubah harga.'; } };
$('s-reset').onclick = () => { S = structuredClone(DEF); sDirty = true; fillS(); $('s-msg').textContent = 'Kembali ke awal, belum disimpan.'; render(true); };

/* ---------- interaksi ---------- */
$('i-mat').innerHTML = Object.keys(MATS).map(m => `<option>${m}`).join(''); $('i-color').innerHTML = Object.keys(COLORS).map(m => `<option>${m}`).join('');
$('file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; addFiles(f); };
$('files').onclick = e => { if (e.target.closest('#add')) return $('file').click(); const b = e.target.closest('[data-sel]'); if (b) { st.sel = b.dataset.sel; if (V) V.z = 1; render(true); } };
const stage = $('stage'); for (const t of ['dragover', 'drop', 'dragleave']) addEventListener(t, e => { e.preventDefault(); stage.classList.toggle('drop', t === 'dragover'); if (t === 'drop' && e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]); });
const OPT = { 'i-mat': (i, v) => i.mat = v, 'i-color': (i, v) => i.color = v, 'i-qty': (i, v) => i.qty = Math.max(1, Math.round(num(v, 1))), 'i-infill': (i, v) => i.infill = Math.min(100, Math.max(0, num(v))), 'i-walls': (i, v) => i.walls = +v, 'i-layer': (i, v) => i.layer = +v, 'i-sup': (i, v) => { i.sup = v !== '0'; i.nozzle = v === '2' ? 2 : 1; }, 'i-rg': (i, v) => i.rg = Math.max(0, num(v)), 'i-rh': (i, v) => i.rh = Math.max(0, num(v)) };
for (const k in OPT) $(k).addEventListener('input', e => { const it = cur(); if (!it) return; OPT[k](it, e.target.value); render(k === 'i-color' || k === 'i-sup'); });
for (const k of ['i-qty', 'i-infill', 'i-scale']) $(k).addEventListener('blur', () => render());
let sT; const scale = (it, v) => { if (!(v > 0) || !geo.has(it.id)) return; it.scale = v; it.rg = it.rh = 0; pose(it); };
$('i-scale').addEventListener('input', e => { clearTimeout(sT); const it = cur(); sT = setTimeout(() => scale(it, num(e.target.value) / 100), 350); });
const turn = Q => { const it = cur(); if (it && geo.has(it.id)) { it.R = mul(Q, it.R).map(v => Math.abs(v) < 1e-9 ? 0 : v); pose(it); } };
$('t-x').onclick = () => turn([1, 0, 0, 0, 0, -1, 0, 1, 0]); $('t-y').onclick = () => turn([0, 0, 1, 0, 1, 0, -1, 0, 0]); $('t-z').onclick = () => turn([0, -1, 0, 1, 0, 0, 0, 0, 1]);
async function findBest() { const it = cur(); if (!it || !geo.has(it.id)) return; busy = 'Mencari posisi terbaik…'; render(); try { it.R = await run('best', { key: it.id, scale: it.scale, bed: 256 }); busy = ''; await pose(it); } catch { busy = ''; err = 'Posisi terbaik tidak ketemu.'; render(); } }
$('t-best').onclick = findBest; $('zin').onclick = () => { if (V) { V.z = Math.min(5, V.z * 1.25); draw(); } }; $('zout').onclick = () => { if (V) { V.z = Math.max(.3, V.z / 1.25); draw(); } };
$('checks').onclick = e => { const b = e.target.closest('button'); if (!b) return; const D = b.dataset, it = cur(); if ('rot' in D) { const t = D.rot * Math.PI / 180, c = Math.cos(t), s = Math.sin(t); return turn([c, -s, 0, s, c, 0, 0, 0, 1]); } if ('one' in D) { it.nozzle = 1; return render(true); } 'best' in D ? findBest() : scale(cur(), +b.dataset.scale); };
$('del').onclick = () => { const it = cur(); if (!it) return; geo.delete(it.id); run('drop', { key: it.id }); st.items = st.items.filter(i => i !== it); st.sel = st.items.at(-1)?.id || null; render(true); };
for (const f of ['name', 'extra', 'ship', 'disc']) $('o-' + f).addEventListener('input', e => { st.o[f] = e.target.value; render(); });
$('copy').onclick = async () => { try { await navigator.clipboard.writeText(quote()); $('o-msg').textContent = 'Teks penawaran tersalin.'; } catch { $('o-msg').textContent = 'Tidak bisa menyalin otomatis. Pakai tombol WhatsApp.'; } };
$('save').onclick = async () => { const L = total().es.filter(x => !x.i.sample); if (!L.length) return $('o-msg').textContent = 'Model contoh tidak disimpan. Tambah file STL kamu dulu.'; if (dbState === 'wait') return $('o-msg').textContent = 'Riwayat masih dimuat. Coba lagi sebentar.'; const b = $('save'); b.disabled = true; try { for (const { i, e } of L) { const d = job(i, e), old = i.job && jobs.some(j => j.id === i.job); if (old) { delete d.dibuat; delete d.tanggal; } else i.job = uid(); await putJob(i.job, d, !old); } $('o-msg').textContent = `${L.length} part tersimpan di riwayat.`; } catch { $('o-msg').textContent = 'Gagal menyimpan. Hanya pemilik yang bisa menulis riwayat.'; } b.disabled = false; persist(); };
function route() { const h = ['riwayat', 'harga'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'hitung'; for (const v of ['hitung', 'riwayat', 'harga']) $('v-' + v).hidden = v !== h; document.querySelectorAll('nav a').forEach(a => a.hash === '#' + h ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')); draw(); }
addEventListener('hashchange', route);

/* ---------- app desktop & HP ---------- */
async function simpanFile({ filename, data }) { // dipakai versi HP, di luar Claude
  const f = new File([data], filename, { type: 'text/csv' }); if (navigator.canShare?.({ files: [f] }) && matchMedia('(pointer:coarse)').matches) return navigator.share({ files: [f] });
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function desk(d) {
  if (!d) return; if (d.window) { // berjalan sebagai app desktop
    const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'); x.fillStyle = '#8a2420'; x.beginPath(); x.roundRect(12, 12, 232, 232, 52); x.fill(); const w = 160, h = w * im.height / im.width; x.drawImage(im, (256 - w) / 2, (256 - h) / 2, w, h); d.app.dock.setIcon(c.toDataURL('image/png')).catch(() => {}); }; im.src = 'logo.png'; return;
  }
  const b = $('install'), show = s => { if (s === 'cancelled' || s === 'opened') return; const open = s === 'installed' && d.install.open; b.hidden = !(open || s === 'available'); b.textContent = open ? 'Buka app' : 'Pasang sebagai app'; b.onclick = () => d.install[open ? 'open' : 'request']().then(show, () => {}); };
  try { show(await d.install?.state()); } catch { b.hidden = true; }
}

/* ---------- simpan & mulai ---------- */
const state = () => ({ st: { ...st, items: st.items.filter(i => !i.sample && i.pose).map(({ pt, ...i }) => i) }, S: sDirty ? S : null });
let pT; function persist() { window.claude?.hot?.snapshot?.(state); clearTimeout(pT); pT = setTimeout(() => lsSet('ht-draft', { st: state().st }), 600); }
async function start(d) {
  const s = (d && d.st) ? d : lsGet('ht-draft'); if (s?.st) { st = { ...st, ...s.st, o: { ...st.o, ...s.st.o } }; if (!cur()) st.sel = st.items.at(-1)?.id || null; } if (d?.S) { merge(d.S); sDirty = true; }
  fillS(); route(); render(true); hist(); if (!st.items.length) sample().catch(() => render(true));
  const use = async n => { try { return await window.claude?.use?.(n) ?? null; } catch { return null; } };
  use('downloads').then(x => { dl = x || (window.HT_APP ? { save: simpanFile } : null); hist(); }); use('desktop').then(desk); db = await use('db');
  if (!db) { dbState = 'local'; jobs = lsGet('ht-jobs') || []; if (!sDirty) merge(lsGet('ht-set')); fillS(); return hist(); }
  const slow = setTimeout(() => { dbState = 'slow'; hist(); }, 10000);
  db.collection('prints').orderBy('dibuat', 'desc').limit(1000).onSnapshot(q => { jobs = q.docs.map(x => ({ ...x.data(), id: x.id })); if (!q.metadata.fromCache || jobs.length) { clearTimeout(slow); dbState = 'ok'; } hist(); }, () => { clearTimeout(slow); dbState = 'err'; hist(); });
  db.doc('config/harga').onSnapshot(x => { if (x.exists && !sDirty) { merge(x.data()); fillS(); render(true); } }, () => {});
}
const hot = window.claude?.hot; hot?.ready ? hot.ready(start) : start(hot?.data ?? {});
}
