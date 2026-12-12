import { json, gtoken, fsGet, fsQuery, fsSet, staffOf, cfgVal } from '../_lib.js';
const wib = (ms = Date.now()) => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);
const rnd = (n, al = 'abcdefghijklmnopqrstuvwxyz0123456789') => Array.from(crypto.getRandomValues(new Uint8Array(n))).map((x) => al[x % al.length]).join('');
const num = (v) => Number(v) || 0;
const sum = (a) => a.reduce((s, x) => s + num(x), 0);
const orderTotal = (o) => sum((o.items || []).map((i) => num(i.qty) * num(i.harga)));
const legacyPaid = (o) => {
  if (o.pembayaran?.length) return sum(o.pembayaran.map((p) => p.jumlah));
  const t = orderTotal(o);
  return o.bayar === 'Lunas' ? t : o.bayar === 'DP' ? Math.min(num(o.dp), t) : 0;
};
const sisaOf = (o) => Math.max(0, orderTotal(o) - legacyPaid(o));
// ---- QRIS statis -> dinamis (nominal terisi otomatis). Gratis: tanpa Midtrans/payment gateway. ----
function crc16(str) {
  let c = 0xFFFF;
  for (let k = 0; k < str.length; k++) { c ^= str.charCodeAt(k) << 8; for (let i = 0; i < 8; i++) c = (c & 0x8000) ? ((c << 1) ^ 0x1021) : (c << 1); c &= 0xFFFF; }
  return c.toString(16).toUpperCase().padStart(4, '0');
}
function dynamicQris(staticStr, amount) {
  const src = String(staticStr || '').trim();
  const tags = [];
  for (let i = 0; i < src.length;) {
    const t = src.slice(i, i + 2), n = parseInt(src.slice(i + 2, i + 4), 10);
    if (!/^\d{2}$/.test(t) || !(n >= 0) || i + 4 + n > src.length) throw new Error('Format QRIS toko tidak valid.');
    tags.push([t, src.slice(i + 4, i + 4 + n)]); i += 4 + n;
  }
  if (!tags.length || tags[0][0] !== '00') throw new Error('Format QRIS toko tidak valid.');
  const out = tags.filter(([t]) => t !== '54' && t !== '63').map(([t, v]) => (t === '01' ? [t, '12'] : [t, v]));
  const amt = String(Math.round(amount));
  const at = out.findIndex(([t]) => t > '54');
  out.splice(at < 0 ? out.length : at, 0, ['54', amt]);
  const body = out.map(([t, v]) => t + String(v.length).padStart(2, '0') + v).join('') + '6304';
  return body + crc16(body);
}

// Tandai pembayaran diterima (dipanggil kasir/admin setelah cek mutasi/notifikasi e-wallet).
async function settle(g, pid, oleh) {
  const p = await fsGet(g, 'payments/' + pid);
  if (!p) return 'tidak-ditemukan';
  if (p.status !== 'pending') return p.status;
  const od = await fsGet(g, 'orders/' + p.orderId);
  if (!od) return 'pesanan-tidak-ditemukan';
  const pay = [...(od.pembayaran || [])];
  if (!pay.length && legacyPaid(od) > 0) pay.push({ id: 'sa' + rnd(8), tanggal: wib(), jumlah: legacyPaid(od), metode: 'Saldo awal', oleh: '-' });
  pay.push({ id: 'qr' + rnd(10), tanggal: wib(), jumlah: num(p.amount), metode: 'QRIS', oleh: oleh || 'Kasir', jenis: p.kind, ref: pid });
  const t = orderTotal(od), pd = sum(pay.map((x) => x.jumlah));
  od.pembayaran = pay;
  od.bayar = t > 0 && pd >= t ? 'Lunas' : pd > 0 ? 'DP' : 'Belum Lunas';
  await fsSet(g, 'payments/' + pid, { ...p, status: 'paid', paidAt: Date.now(), konfirmasiOleh: oleh || 'Kasir' });
  try { await fsSet(g, 'orders/' + p.orderId, od); }
  catch (e) { await fsSet(g, 'payments/' + pid, { ...p, status: 'pending' }); throw e; }
  return 'paid';
}

async function orderByKey(g, key) { return key.length >= 12 ? (await fsQuery(g, 'orders', 'trackKey', key, 'EQUAL', 1))[0] : null; }

async function create(request, env, g, b) {
  const staff = await staffOf(request, env, g);
  let o;
  if (staff) { o = await fsGet(g, 'orders/' + String(b.orderId || '')); if (o) o.id = String(b.orderId); }
  else { o = await orderByKey(g, String(b.trackKey || '')); if (!o && String(b.trackKey || '').length < 12) return json({ ok: false, error: 'Tautan pembayaran tidak valid.' }, 401); if (o && b.orderId && b.orderId !== o.id) o = null; }
  if (!o) return json({ ok: false, error: 'Pesanan tidak ditemukan.' }, 404);
  const sisa = sisaOf(o);
  if (sisa <= 0) return json({ ok: false, error: 'Tagihan sudah lunas.' }, 400);
  const kind = b.kind === 'Pelunasan' ? 'Pelunasan' : 'DP';
  const amount = kind === 'Pelunasan' ? sisa : Math.round(num(b.amount));
  if (amount < 1000 || amount > sisa) return json({ ok: false, error: `Nominal harus antara Rp1.000 dan Rp${sisa.toLocaleString('id-ID')}.` }, 400);
  const qrisStatic = await cfgVal(request, env, 'QRIS_STATIC');
  if (!qrisStatic) return json({ ok: false, error: 'QRIS toko belum diisi di config.js (QRIS_STATIC).' }, 500);
  const pid = 'py' + rnd(12);
  let qrisText;
  try { qrisText = dynamicQris(qrisStatic, amount); } catch (e) { return json({ ok: false, error: e.message }, 500); }
  const expiryAt = new Date(Date.now() + 24 * 3600e3).toISOString();
  const pay = { id: pid, orderId: o.id, orderNo: o.no, kind, amount, status: 'pending', qrisText, expiryAt, createdAt: Date.now(), dari: staff ? 'staf' : 'pelanggan' };
  await fsSet(g, 'payments/' + pid, pay);
  return json({ ok: true, paymentId: pid, qrisText, amount, kind, expiryAt });
}

async function status(request, env, g, b) {
  const pid = String(b.paymentId || '');
  const p = await fsGet(g, 'payments/' + pid);
  if (!p) return json({ ok: false, error: 'Pembayaran tidak ditemukan.' }, 404);
  if (!(await staffOf(request, env, g))) {
    const o = await orderByKey(g, String(b.trackKey || ''));
    if (!o || o.id !== p.orderId) return json({ ok: false, error: 'Tidak diizinkan.' }, 401);
  }
  return json({ ok: true, status: p.status, amount: p.amount, kind: p.kind });
}

// Konfirmasi / batalkan: hanya admin & kasir (login + verifikasi 2 langkah).
async function decide(request, env, g, b, aksi) {
  const staff = await staffOf(request, env, g);
  if (!staff) return json({ ok: false, error: 'Hanya admin atau kasir.' }, 403);
  const pid = String(b.paymentId || '');
  if (aksi === 'confirm') return json({ ok: true, result: await settle(g, pid, staff.profile.nama || staff.profile.username || 'Kasir') });
  const p = await fsGet(g, 'payments/' + pid);
  if (!p) return json({ ok: false, error: 'Pembayaran tidak ditemukan.' }, 404);
  if (p.status === 'pending') await fsSet(g, 'payments/' + pid, { ...p, status: 'dibatalkan' });
  return json({ ok: true, result: 'dibatalkan' });
}

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ ok: true, layanan: 'bayar' });
  let b; try { b = await request.json(); } catch { return json({ ok: false, error: 'Data tidak valid.' }, 400); }
  let g; try { g = await gtoken(env); } catch { return json({ ok: false, error: 'Server belum dikonfigurasi.' }, 500); }
  try {
    if (b.action === 'create') return await create(request, env, g, b);
    if (b.action === 'status') return await status(request, env, g, b);
    if (b.action === 'confirm' || b.action === 'cancel') return await decide(request, env, g, b, b.action);
  } catch (e) { return json({ ok: false, error: 'Terjadi kesalahan server: ' + e.message }, 500); }
  return json({ ok: false, error: 'Aksi tidak dikenal.' }, 400);
}
