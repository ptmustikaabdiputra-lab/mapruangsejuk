// Pembantu Cloudflare Pages Functions: token Google (service account) + REST Firebase.
const enc = new TextEncoder();
export const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

export async function googleToken(env) {
  // Setiap kegagalan diberi alasan yang jelas agar mudah diperbaiki (pesan tidak memuat isi rahasia).
  if (!env.FIREBASE_SA) throw new Error('rahasia FIREBASE_SA belum terpasang di Worker ini (pasang di Settings > Variables and Secrets milik Worker, bukan di Build variables) atau belum di-deploy');
  let sa; try { sa = JSON.parse(env.FIREBASE_SA); } catch (_) { throw new Error('isi FIREBASE_SA bukan JSON utuh (tempel seluruh isi file .json, dari { sampai })'); }
  if (!sa || !sa.private_key || !sa.client_email) throw new Error('isi FIREBASE_SA bukan file service account (tidak ada private_key / client_email)');
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const body = b64u(enc.encode(JSON.stringify({ iss: sa.client_email, sub: sa.client_email,
    aud: 'https://oauth2.googleapis.com/token', scope: 'https://www.googleapis.com/auth/cloud-platform', iat: now, exp: now + 3600 })));
  let sig;
  try {
    const pem = sa.private_key.replace(/-----[^-]+-----|\s/g, '');
    const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    sig = b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(head + '.' + body)));
  } catch (_) { throw new Error('private_key di FIREBASE_SA rusak; buat kunci baru di Firebase lalu tempel ulang'); }
  let j;
  try {
    const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=' + head + '.' + body + '.' + sig });
    j = await r.json();
  } catch (_) { throw new Error('tidak bisa menghubungi server Google'); }
  if (!j.access_token) throw new Error('Google menolak kunci: ' + (j.error_description || j.error || 'tidak diketahui') + ' (kunci mungkin sudah dihapus/dinonaktifkan di Google Cloud)');
  return { token: j.access_token, pid: sa.project_id };
}

// Baca nilai dari config.js (satu file pengaturan publik), agar tidak perlu variabel Cloudflare tambahan.
// Variabel Cloudflare dengan nama sama tetap diutamakan bila ada.
let cfgCache = null;
export async function cfgVal(request, env, key) {
  if (env[key]) return env[key];
  if (!cfgCache || cfgCache.exp < Date.now()) {
    let text = '';
    try { text = await (await env.ASSETS.fetch(new URL('/config.js', request.url))).text(); } catch (_) {}
    cfgCache = { text, exp: Date.now() + 5 * 60 * 1000 };
  }
  const m = cfgCache.text.match(new RegExp('\\b' + key + '\\s*:\\s*"([^"]*)"'));
  return m ? m[1] : '';
}

// Verifikasi ID token milik pemanggil, kembalikan {uid, profile} atau null.
export async function whoami(request, env, g, diag = {}) {
  const idToken = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!idToken) { diag.why = 'token login tidak terkirim dari browser'; return null; }
  const apiKey = await cfgVal(request, env, 'apiKey');
  if (!apiKey) { diag.why = 'apiKey kosong di /config.js yang disajikan server (isi public/config.js di GitHub dengan 6 nilai Firebase, lalu tunggu deploy)'; return null; }
  let j, st = 0;
  try {
    const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + apiKey,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
    st = r.status; j = await r.json();
  } catch (_) { diag.why = 'tidak bisa menghubungi server Google'; return null; }
  const uid = j.users && j.users[0] && j.users[0].localId;
  if (!uid) { diag.why = 'Google menolak token login (HTTP ' + st + (j.error && j.error.message ? ': ' + j.error.message : '') + ')'; return null; }
  const d = await fetch(fsUrl(g.pid, 'profiles/' + uid), { headers: { Authorization: 'Bearer ' + g.token } });
  if (!d.ok) { diag.why = 'profil tidak terbaca dari Firestore (HTTP ' + d.status + '); cek koleksi profiles dan ID dokumen = User UID'; return { uid, profile: null }; }
  const f = (await d.json()).fields || {};
  const role = f.role?.stringValue;
  let mfa = true;
  if (role === 'admin') {   // admin wajib lolos verifikasi 2 langkah pada sesi login yang sama
    const at = Number(JSON.parse(atob(idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))?.auth_time);
    const m = await fsGet(g, 'mfa/' + uid);
    mfa = !!m && Number(m.okAuthTime) === at;
  }
  return { uid, profile: { role, nama: f.nama?.stringValue || '', username: f.username?.stringValue || '', aktif: f.aktif?.booleanValue !== false, mfa } };
}
export const fsUrl = (pid, path) => `https://firestore.googleapis.com/v1/projects/${pid}/databases/(default)/documents/${path}`;
export const idt = (g, path, body) => fetch(`https://identitytoolkit.googleapis.com/v1/projects/${g.pid}/${path}`,
  { method: 'POST', headers: { Authorization: 'Bearer ' + g.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/* ---------- Firestore REST: konversi nilai + kueri sederhana (untuk halaman publik) ---------- */
export const fromV = (v) => {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromV);
  if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
  return null;
};
export const fromFields = (f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, fromV(v)]));
export const toV = (x) => {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'string') return { stringValue: x };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toV) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(x).map(([k, v]) => [k, toV(v)])) } };
};
let cached = null;
export async function gtoken(env) {
  if (!cached || cached.exp < Date.now()) { cached = { ...(await googleToken(env)), exp: Date.now() + 50 * 60 * 1000 }; }
  return cached;
}
const auth = (g) => ({ Authorization: 'Bearer ' + g.token, 'Content-Type': 'application/json' });
export async function fsGet(g, path) {
  const r = await fetch(fsUrl(g.pid, path), { headers: auth(g) });
  if (!r.ok) return null;
  return fromFields((await r.json()).fields || {});
}
// op: EQUAL | GREATER_THAN_OR_EQUAL; value sudah berupa nilai JS
export async function fsQuery(g, col, field, value, op = 'EQUAL', limit = 200) {
  const body = { structuredQuery: { from: [{ collectionId: col }], limit,
    ...(field ? { where: { fieldFilter: { field: { fieldPath: field }, op, value: toV(value) } } } : {}) } };
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${g.pid}/databases/(default)/documents:runQuery`,
    { method: 'POST', headers: auth(g), body: JSON.stringify(body) });
  if (!r.ok) throw new Error('Kueri gagal');
  return (await r.json()).filter(x => x.document).map(x => ({ id: x.document.name.split('/').pop(), ...fromFields(x.document.fields || {}) }));
}
export async function fsCreate(g, col, id, obj) {
  const r = await fetch(fsUrl(g.pid, col) + '?documentId=' + encodeURIComponent(id), { method: 'POST', headers: auth(g),
    body: JSON.stringify({ fields: toV(obj).mapValue.fields }) });
  if (!r.ok) throw new Error('Simpan gagal');
}

// Simpan (ganti seluruh) dokumen; membuat bila belum ada.
export async function fsSet(g, path, obj) {
  const { id: _drop, ...rest } = obj;
  const r = await fetch(fsUrl(g.pid, path), { method: 'PATCH', headers: { Authorization: 'Bearer ' + g.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: toV(rest).mapValue.fields }) });
  if (!r.ok) throw new Error('Simpan gagal');
}
// Pemanggil staf (admin/kasir) dari token login; null jika bukan.
export async function staffOf(request, env, g, roles = ['admin', 'kasir']) {
  const me = await whoami(request, env, g).catch(() => null);
  return me && me.profile && me.profile.aktif && me.profile.mfa && roles.includes(me.profile.role) ? me : null;
}

export async function fsDelete(g, path) {
  await fetch(fsUrl(g.pid, path), { method: 'DELETE', headers: { Authorization: 'Bearer ' + g.token } });
}
