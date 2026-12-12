import { json, googleToken, whoami, fsUrl, idt } from '../_lib.js';

const EMAIL_DOMAIN = '@staf.mustikaabdiputra.com';
const ROLES = ['admin', 'kasir', 'teknisi'];
const SYSTEM = 'Kamu adalah asisten operasional PT. MUSTIKA ABDI PUTRA, usaha jasa service AC (cuci AC, isi freon, perbaikan, bongkar pasang) di Cirebon. Jawab dalam Bahasa Indonesia yang singkat, sopan, dan praktis. Jangan mengarang harga, garansi, atau data yang tidak diberikan. Untuk saran diagnosa, utamakan keselamatan (listrik dan freon bertekanan) dan sebutkan kapan harus memanggil teknisi berpengalaman.';
const PROMPT = {
  ringkas: (t) => `Ubah catatan teknisi berikut menjadi laporan servis yang rapi untuk pelanggan, maksimal 8 poin singkat:\n\n${t}`,
  wa: (t) => `Tulis draf pesan WhatsApp singkat, sopan, dan siap kirim berdasarkan keterangan berikut. Jangan menjanjikan harga atau garansi yang tidak disebutkan:\n\n${t}`,
  diagnosa: (t) => `Dari keluhan berikut, beri (1) kemungkinan penyebab urut dari yang paling mungkin, (2) cek awal yang aman dilakukan pelanggan, dan (3) kapan harus memanggil teknisi:\n\n${t}`,
  tanya: (t, k) => `Pertanyaan pemilik usaha:\n${t}\n\nRingkasan data usaha (agregat, tanpa data pribadi pelanggan):\n${k || '(tidak ada)'}\n\nJawab berdasarkan data tersebut. Jika data tidak cukup, katakan dengan jujur.`,
};

export async function onRequestPost({ request, env, params }) {
  const name = params.name;
  if (!['admin-users', 'ai'].includes(name)) return json({ ok: false, error: 'Fungsi belum tersedia.' }, 404);
  let g;
  try { g = await googleToken(env); } catch (e) { return json({ ok: false, error: 'Server belum dikonfigurasi: ' + ((e && e.message) || e) }, 500); }
  const diag = {};
  const me = await whoami(request, env, g, diag);
  if (!me) return json({ ok: false, error: 'Harus login.' + (diag.why ? ' (' + diag.why + ')' : '') }, 401);
  if (!me.profile || !me.profile.aktif) return json({ ok: false, error: 'Akun tidak aktif.' }, 403);
  if (!me.profile.mfa) return json({ ok: false, error: 'Verifikasi 2 langkah diperlukan.' }, 403);
  let b; try { b = await request.json(); } catch { return json({ ok: false, error: 'Data tidak valid.' }, 400); }
  return name === 'ai' ? ai(b, env) : adminUsers(b, me, g);
}

// Asisten AI GRATIS: hanya Cloudflare Workers AI lewat binding `AI` (tanpa API key, tanpa kartu kredit; kuota gratis harian).
// Tidak ada API berbayar atau berkunci pihak ketiga.
async function ai(b, env) {
  const build = PROMPT[String(b.tugas)];
  if (!build) return json({ ok: false, error: 'Tugas tidak dikenal.' }, 400);
  const teks = String(b.teks || '').slice(0, 6000), konteks = String(b.konteks || '').slice(0, 3000);
  if (!teks.trim() && b.tugas !== 'tanya') return json({ ok: false, error: 'Teks masih kosong.' }, 400);
  const prompt = build(teks, konteks);
  try {
    let text = '';
    if (env.AI) {
      const r = await env.AI.run('@cf/meta/llama-3.1-8b-instruct',
        { messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }], max_tokens: 1024 });
      text = String(r?.response || '').trim();
    } else {
      return json({ ok: false, error: 'Asisten AI belum aktif: pasang binding Workers AI bernama AI (gratis) di Cloudflare Pages.' }, 500);
    }
    return json({ ok: true, text: text || '(tidak ada jawaban)' });
  } catch (e) {
    return json({ ok: false, error: 'Asisten AI gagal atau kuota gratis harian habis, coba lagi nanti.' }, 502);
  }
}

async function adminUsers(b, me, g) {
  if (me.profile.role !== 'admin') return json({ ok: false, error: 'Hanya admin.' }, 403);
  const H = { Authorization: 'Bearer ' + g.token, 'Content-Type': 'application/json' };
  const id = String(b.id || '');
  if (b.action === 'create') {
    const username = String(b.username || '').trim().toLowerCase();
    const nama = String(b.nama || '').trim().slice(0, 80);
    const password = String(b.password || '');
    const role = String(b.role || '');
    const techId = String(b.techId || '').trim().slice(0, 40);
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) return json({ ok: false, error: 'Username 3–30 karakter: huruf kecil, angka, titik, strip, atau garis bawah.' }, 400);
    if (nama.length < 2) return json({ ok: false, error: 'Nama wajib diisi.' }, 400);
    if (password.length < 8) return json({ ok: false, error: 'Password minimal 8 karakter.' }, 400);
    if (!ROLES.includes(role)) return json({ ok: false, error: 'Peran tidak dikenal.' }, 400);
    if (role === 'teknisi' && !techId) return json({ ok: false, error: 'Hubungkan akun teknisi ke data teknisi.' }, 400);
    const r = await idt(g, 'accounts', { email: username + EMAIL_DOMAIN, password, displayName: nama });
    const j = await r.json();
    if (!r.ok) return json({ ok: false, error: /EXISTS/.test(j.error?.message || '') ? 'Username sudah dipakai.' : (j.error?.message || 'Gagal membuat akun') }, 400);
    const S = (v) => ({ stringValue: v });
    await fetch(fsUrl(g.pid, 'profiles/' + j.localId), { method: 'PATCH', headers: H,
      body: JSON.stringify({ fields: { nama: S(nama), username: S(username), role: S(role), tech_id: S(role === 'teknisi' ? techId : ''), aktif: { booleanValue: true } } }) });
    return json({ ok: true, id: j.localId });
  }
  if (!id) return json({ ok: false, error: 'ID akun kosong.' }, 400);
  if (b.action === 'reset') {
    const p = String(b.password || '');
    if (p.length < 8) return json({ ok: false, error: 'Password minimal 8 karakter.' }, 400);
    const r = await idt(g, 'accounts:update', { localId: id, password: p });
    return r.ok ? json({ ok: true }) : json({ ok: false, error: 'Gagal mengganti password.' }, 400);
  }
  if (b.action === 'delete') {
    if (id === me.uid) return json({ ok: false, error: 'Tidak bisa menghapus akun sendiri.' }, 400);
    await idt(g, 'accounts:delete', { localId: id });
    await fetch(fsUrl(g.pid, 'profiles/' + id), { method: 'DELETE', headers: H });
    return json({ ok: true });
  }
  return json({ ok: false, error: 'Aksi tidak dikenal.' }, 400);
}
