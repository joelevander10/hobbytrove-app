// Analisis STL. Dipakai sebagai Web Worker dan bisa juga dipanggil langsung (GEO.*).
(function (root) {
  function parseSTL(buf) {
    const dv = new DataView(buf), len = buf.byteLength;
    if (len >= 84) {
      const n = dv.getUint32(80, true);
      if (n > 0 && 84 + n * 50 <= len && (84 + n * 50 === len || !looksAscii(buf))) {
        const p = new Float32Array(n * 9);
        for (let i = 0, o = 96, k = 0; i < n; i++, o += 50)
          for (let j = 0; j < 9; j++) p[k++] = dv.getFloat32(o + j * 4, true);
        return clean(p);
      }
    }
    if (looksAscii(buf)) {
      const t = new TextDecoder().decode(buf), re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g, a = [];
      let m; while ((m = re.exec(t))) a.push(+m[1], +m[2], +m[3]);
      a.length -= a.length % 9;
      if (a.length) return clean(new Float32Array(a));
    }
    throw new Error('File ini tidak terbaca sebagai STL. Coba export ulang dari software CAD.');
  }
  function looksAscii(buf) {
    const s = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(2000, buf.byteLength)));
    return /^\s*solid/i.test(s) && /facet|endsolid/i.test(s);
  }
  function clean(p) {
    for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) throw new Error('STL berisi koordinat rusak. Coba export ulang.');
    return p;
  }

  // Sifat mesh yang tidak bergantung posisi cetak
  function mesh(p) {
    const n = p.length / 9, mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i++) { const a = i % 3; if (p[i] < mn[a]) mn[a] = p[i]; if (p[i] > mx[a]) mx[a] = p[i]; }
    const span = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1, q = 131070 / span;
    const ids = new Map(), idx = new Uint32Array(n * 3);
    for (let i = 0; i < n * 3; i++) {
      const k = Math.floor((p[i * 3] - mn[0]) * q + .713) * 17179869184 + Math.floor((p[i * 3 + 1] - mn[1]) * q + .713) * 131072 + Math.floor((p[i * 3 + 2] - mn[2]) * q + .713);
      let id = ids.get(k); if (id === undefined) { id = ids.size; ids.set(k, id); } idx[i] = id;
    }
    const N = ids.size, par = new Uint32Array(N); for (let i = 0; i < N; i++) par[i] = i;
    const find = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    let vol = 0, area = 0, ne = 0;
    const E = new Float64Array(n * 3), nor = new Float32Array(n * 3), ar = new Float32Array(n), c = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
    for (let t = 0; t < n; t++) {
      const o = t * 9, ax = p[o] - c[0], ay = p[o + 1] - c[1], az = p[o + 2] - c[2], bx = p[o + 3] - c[0], by = p[o + 4] - c[1], bz = p[o + 5] - c[2], dx = p[o + 6] - c[0], dy = p[o + 7] - c[1], dz = p[o + 8] - c[2];
      vol += (ax * (by * dz - bz * dy) - ay * (bx * dz - bz * dx) + az * (bx * dy - by * dx)) / 6;
      const ux = bx - ax, uy = by - ay, uz = bz - az, vx = dx - ax, vy = dy - ay, vz = dz - az;
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z);
      ar[t] = l / 2; area += l / 2; if (l) { nor[t * 3] = x / l; nor[t * 3 + 1] = y / l; nor[t * 3 + 2] = z / l; }
      const i = idx[t * 3], j = idx[t * 3 + 1], k = idx[t * 3 + 2];
      if (i === j || j === k || i === k) continue;
      for (const [a, b] of [[i, j], [j, k], [k, i]]) { E[ne++] = a < b ? (a * N + b) * 2 : (b * N + a) * 2 + 1; }
      par[find(i)] = find(j); par[find(j)] = find(k);
    }
    const S = E.subarray(0, ne).sort(); let open = 0, multi = 0, flip = 0;
    for (let i = 0; i < ne;) {
      const k = Math.floor(S[i] / 2); let f = 0, m = 0;
      while (i < ne && Math.floor(S[i] / 2) === k) { S[i] % 2 ? m++ : f++; i++; }
      if (f + m === 1) open++; else if (f + m > 2) multi++; else if (f !== m) flip++;
    }
    const roots = new Set(); for (let t = 0; t < n; t++) { const i = idx[t * 3], j = idx[t * 3 + 1], k = idx[t * 3 + 2]; if (i !== j && j !== k && i !== k) roots.add(find(i)); }
    const s = vol < 0 ? -1 : 1;
    return { tri: n, volume: Math.abs(vol), area, open, multi, flip, inverted: vol < 0, shells: roots.size, thin: thickness(p, nor, ar, area, n, s, span), size: [0, 1, 2].map(a => mx[a] - mn[a]), downs: downs(nor, ar, n, s) };
  }

  // Tebal dinding: tembakkan sinar ke dalam dari titik acak di permukaan
  function thickness(p, nor, ar, area, n, s, span) {
    const K = Math.max(60, Math.min(500, Math.floor(6e7 / n))), out = [], eps = span * 1e-5;
    let r = 12345; const rnd = () => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
    let acc = 0, t = 0; const hits = [];
    for (let k = 0; k < K; k++) { const goal = (k + .5) / K * area; while (t < n - 1 && acc + ar[t] < goal) acc += ar[t++]; hits.push(t); }
    for (const t of hits) {
      const dx = -nor[t * 3] * s, dy = -nor[t * 3 + 1] * s, dz = -nor[t * 3 + 2] * s; if (!dx && !dy && !dz) continue;
      let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; } const w = 1 - u - v, o = t * 9;
      const ox = p[o] * w + p[o + 3] * u + p[o + 6] * v + dx * eps, oy = p[o + 1] * w + p[o + 4] * u + p[o + 7] * v + dy * eps, oz = p[o + 2] * w + p[o + 5] * u + p[o + 8] * v + dz * eps;
      let best = Infinity, bi = -1;
      for (let i = 0, q = 0; i < n; i++, q += 9) {
        const ax = p[q], ay = p[q + 1], az = p[q + 2], e1x = p[q + 3] - ax, e1y = p[q + 4] - ay, e1z = p[q + 5] - az, e2x = p[q + 6] - ax, e2y = p[q + 7] - ay, e2z = p[q + 8] - az;
        const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x, a = e1x * hx + e1y * hy + e1z * hz; if (a > -1e-12 && a < 1e-12) continue;
        const f = 1 / a, sx = ox - ax, sy = oy - ay, sz = oz - az, U = f * (sx * hx + sy * hy + sz * hz); if (U < 0 || U > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, V = f * (dx * qx + dy * qy + dz * qz); if (V < 0 || U + V > 1) continue;
        const T = f * (e2x * qx + e2y * qy + e2z * qz); if (T > 0 && T < best && i !== t) { best = T; bi = i; }
      }
      if (bi >= 0 && (dx * nor[bi * 3] + dy * nor[bi * 3 + 1] + dz * nor[bi * 3 + 2]) * s > .6) out.push(best + eps);
    }
    return out.sort((a, b) => a - b);
  }

  // Kandidat sisi bawah: arah normal dengan luas terbesar
  function downs(nor, ar, n, s) {
    const m = new Map();
    for (let t = 0; t < n; t++) { const k = Math.round(nor[t * 3] * 20) + ',' + Math.round(nor[t * 3 + 1] * 20) + ',' + Math.round(nor[t * 3 + 2] * 20), e = m.get(k) || [0, 0, 0, 0]; for (let a = 0; a < 3; a++) e[a] += nor[t * 3 + a] * ar[t] * s; e[3] += ar[t]; m.set(k, e); }
    return [...m.values()].sort((a, b) => b[3] - a[3]).slice(0, 10).map(e => { const l = Math.hypot(e[0], e[1], e[2]) || 1; return [e[0] / l, e[1] / l, e[2] / l]; });
  }

  // Sifat yang bergantung posisi. M: matriks 3x3 (baris) termasuk skala.
  const COS = Math.cos(35 * Math.PI / 180);
  function pose(p, M, inverted, res) {
    const n = p.length / 9, P = new Float32Array(p.length), mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity], s = inverted ? -1 : 1;
    for (let i = 0; i < p.length; i += 3) for (let a = 0; a < 3; a++) { const v = M[a * 3] * p[i] + M[a * 3 + 1] * p[i + 1] + M[a * 3 + 2] * p[i + 2]; P[i + a] = v; if (v < mn[a]) mn[a] = v; if (v > mx[a]) mx[a] = v; }
    const W = mx[0] - mn[0], D = mx[1] - mn[1], H = mx[2] - mn[2], cs = Math.max(W, D) / res || 1, nx = Math.ceil(W / cs) || 1, ny = Math.ceil(D / cs) || 1, cols = new Array(nx * ny);
    const jx = mn[0] + cs * .4937, jy = mn[1] + cs * .5071;
    for (let t = 0; t < n; t++) {
      const o = t * 9, ax = P[o], ay = P[o + 1], az = P[o + 2], bx = P[o + 3], by = P[o + 4], bz = P[o + 5], cx = P[o + 6], cy = P[o + 7], cz = P[o + 8];
      const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (Math.abs(d) < 1e-9) continue;
      const nxv = (by - ay) * (cz - az) - (bz - az) * (cy - ay), nyv = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), nz = d / Math.hypot(nxv, nyv, d) * s;
      const x0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - jx) / cs)), x1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - jx) / cs)), y0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - jy) / cs)), y1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - jy) / cs));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const X = jx + x * cs, Y = jy + y * cs, u = ((X - ax) * (cy - ay) - (Y - ay) * (cx - ax)) / d, v = ((bx - ax) * (Y - ay) - (by - ay) * (X - ax)) / d;
        if (u < 0 || v < 0 || u + v >= 1) continue;
        (cols[y * nx + x] || (cols[y * nx + x] = [])).push([az + u * (bz - az) + v * (cz - az) - mn[2], nz]);
      }
    }
    let sup = 0, contact = 0, vol = 0, over = 0; const A = cs * cs;
    for (const c of cols) {
      if (!c) continue; c.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let w = 0, top = 0, inz = 0;
      for (const [z, nz] of c) {
        if (nz < 0) { if (w === 0) { if (z < .25) contact += A; else if (nz < -COS && z - top > .3) { sup += (z - top) * A; over += A; } inz = z; } w++; }
        else { w--; if (w === 0) { vol += (z - inz) * A; top = z; } if (w < 0) w = 0; }
      }
    }
    return { size: [W, D, H], support: sup, contact, over, colVol: vol };
  }

  function rotDown(d) { // rotasi yang membawa arah d ke -Z
    const [x, y, z] = d, c = -z; if (c > .99999) return [1, 0, 0, 0, 1, 0, 0, 0, 1]; if (c < -.99999) return [1, 0, 0, 0, -1, 0, 0, 0, -1];
    const vx = -y, vy = x, k = 1 / (1 + c); // v = d x (0,0,-1)
    return [1 - k * vy * vy, k * vx * vy, vy, k * vx * vy, 1 - k * vx * vx, -vx, -vy, vx, 1 - k * (vx * vx + vy * vy)];
  }
  function best(p, m, scale, maxBed) {
    const cand = [[0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], ...m.downs]; let b = null;
    for (const d of cand) {
      const R = rotDown(d), r = pose(p, R.map(v => v * scale), m.inverted, 48), V = m.volume * scale ** 3;
      let s = r.support * .15 + V * .15 * r.size[2] / Math.max(...r.size); if (r.contact < Math.min(60, .04 * r.size[0] * r.size[1])) s += V * .5 + 500;
      if (Math.max(...r.size) > maxBed) s += V;
      if (!b || s < b.s * .98) b = { s, R };
    }
    return b.R;
  }
  root.GEO = { parseSTL, mesh, pose, best };
  if (typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope) {
    const keep = new Map();
    root.onmessage = e => {
      const { id, op, a } = e.data; try {
        let r;
        if (op === 'load') { const p = a.pos || parseSTL(a.buf), m = mesh(p); keep.set(a.key, { p, m }); r = { pos: p.slice(), m }; }
        else if (op === 'drop') { keep.delete(a.key); }
        else { const k = keep.get(a.key); r = op === 'pose' ? pose(k.p, a.M, k.m.inverted, 150) : best(k.p, k.m, a.scale, a.bed); }
        root.postMessage({ id, r }, r && r.pos ? [r.pos.buffer] : []);
      } catch (x) { root.postMessage({ id, err: x.message || String(x) }); }
    };
  }
})(typeof self !== 'undefined' ? self : globalThis);
