import { json, gtoken, fsGet, fsQuery, fsCreate } from '../_lib.js';
import { notifyStaff } from '../_push.js';
const LAYANAN = ['Cuci AC', 'Isi / Tambah Freon', 'Perbaikan / Servis Besar', 'Bongkar Pasang AC', 'Belum tahu, minta dicek'];
const JENIS = ['Split', 'Window', 'Cassette', 'Standing', 'Floor Standing', 'Central / Ducted'];
const JAM = ['Pagi (08.00–11.00)', 'Siang (11.00–15.00)', 'Sore (15.00–17.00)'];
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const wibToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

async function kapasitas(g) {
  const c = await fsGet(g, 'settings/company');
  const t = await fsQuery(g, 'technicians', null, null, 'EQUAL', 500);
  return t.filter((x) => x.aktif !== false).length * (Number(c?.kapasitasSlot) || 2);
}
async function terpakai(g, tgl) {
  const [os, bs] = await Promise.all([fsQuery(g, 'orders', 'tanggal', tgl), fsQuery(g, 'bookings', 'tanggal', tgl)]);
  const h = {};
  for (const d of os) if (d.status !== 'Selesai' && d.jam) h[d.jam] = (h[d.jam] || 0) + 1;
  for (const d of bs) if (d.jam && !d.orderId && !['batal', 'jadi', 'jadi pesanan', 'selesai'].includes(String(d.status))) h[d.jam] = (h[d.jam] || 0) + 1;
  return h;
}

export async function onRequestPost({ request, env, waitUntil }) {
  let b; try { b = await request.json(); } catch { return json({ ok: false, error: 'Data tidak valid.' }, 400); }
  let g; try { g = await gtoken(env); } catch { return json({ ok: false, error: 'Server belum dikonfigurasi.' }, 500); }

  if (b.action === 'slots') {
    const tgl = clean(b.tanggal, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) return json({ ok: false, error: 'Tanggal tidak valid.' }, 400);
    const [cap, used] = await Promise.all([kapasitas(g), terpakai(g, tgl)]);
    return json({ ok: true, slots: JAM.map((jam) => ({ jam, kapasitas: cap, terisi: used[jam] || 0, tersedia: cap === 0 ? 99 : Math.max(0, cap - (used[jam] || 0)) })) });
  }
  if (clean(b.website, 50)) return json({ ok: true, no: 'REQ-000000-XXXX' });   // jebakan bot

  const nama = clean(b.nama, 80), waRaw = clean(b.wa, 20).replace(/[\s.-]/g, ''), alamat = clean(b.alamat, 300);
  if (nama.length < 2) return json({ ok: false, error: 'Nama lengkap wajib diisi.' }, 400);
  if (!/^(\+?62|0)8\d{7,12}$/.test(waRaw)) return json({ ok: false, error: 'Nomor WhatsApp tidak valid.' }, 400);
  if (alamat.length < 8) return json({ ok: false, error: 'Alamat lengkap wajib diisi.' }, 400);
  const layanan = (Array.isArray(b.layanan) ? b.layanan : []).map((x) => clean(x, 60)).filter((x) => LAYANAN.includes(x));
  if (!layanan.length) return json({ ok: false, error: 'Pilih minimal satu layanan.' }, 400);

  const wa = '0' + waRaw.replace(/^\+?62/, '').replace(/^0/, '');
  const jumlahUnit = Math.min(20, Math.max(1, Math.round(Number(b.jumlahUnit)) || 1));
  const jenisAC = JENIS.includes(clean(b.jenisAC, 30)) ? clean(b.jenisAC, 30) : '';
  const jam = JAM.includes(clean(b.jam, 30)) ? clean(b.jam, 30) : '';
  let tanggal = clean(b.tanggal, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) tanggal = '';
  if (tanggal && tanggal < wibToday()) return json({ ok: false, error: 'Tanggal sudah lewat. Pilih tanggal lain.' }, 400);
  if (tanggal && jam) {
    const cap = await kapasitas(g);
    if (cap > 0 && ((await terpakai(g, tanggal))[jam] || 0) >= cap)
      return json({ ok: false, error: `Jam ${jam} pada tanggal itu sudah penuh. Pilih jam lain atau kosongkan pilihan jam.` }, 409);
  }
  let lat = '', lng = '';
  const la = Number(b.lat), ln = Number(b.lng);
  if (b.lat !== '' && b.lng !== '' && Number.isFinite(la) && Number.isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180) { lat = la.toFixed(6); lng = ln.toFixed(6); }

  const now = Date.now();
  const lastHour = await fsQuery(g, 'bookings', 'createdAt', now - 3600e3, 'GREATER_THAN_OR_EQUAL', 100);
  const dup = lastHour.find((r) => r.wa === wa && now - (r.createdAt || 0) < 180e3);
  if (dup) return json({ ok: true, no: dup.no });
  if (lastHour.length >= 40) return json({ ok: false, error: 'Terlalu banyak pendaftaran. Silakan hubungi admin via WhatsApp.' }, 429);

  const ymd = new Date(now + 7 * 3600e3).toISOString().slice(2, 10).replace(/-/g, '');
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(4))).map((x) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join('');
  const no = `REQ-${ymd}-${rand}`, id = 'bk' + now.toString(36) + rand.toLowerCase();
  try {
    await fsCreate(g, 'bookings', id, { no, status: 'baru', createdAt: now, nama, wa, alamat, patokan: clean(b.patokan, 120), lat, lng,
      layanan, jumlahUnit, jenisAC, tanggal, jam, keluhan: clean(b.keluhan, 500), sumber: clean(b.sumber, 30) || 'Link' });
  } catch { return json({ ok: false, error: 'Gagal menyimpan pendaftaran. Coba lagi.' }, 500); }
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
    const tgl = tanggal ? new Date(tanggal + 'T00:00:00Z').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : 'jadwal fleksibel';
    waitUntil(notifyStaff(g, env, { title: `Pendaftaran baru: ${nama}`,
      body: `${layanan.join(', ')} · ${jumlahUnit} unit · ${tgl}${jam ? ' ' + jam.split(' ')[0] : ''}`, tag: id, url: './index.html?p=bookings' }).catch(() => {}));
  }
  return json({ ok: true, no });
}
