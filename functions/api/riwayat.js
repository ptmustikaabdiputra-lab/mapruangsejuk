import { json, gtoken, fsGet, fsQuery } from '../_lib.js';
const num = (v) => Number(v) || 0;
const wib = (v) => typeof v === 'number' ? new Date(v + 7 * 3600e3).toISOString().slice(0, 10) : String(v || new Date(Date.now() + 7 * 3600e3).toISOString()).slice(0, 10);
const addMonths = (s, n) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, d)).toISOString().slice(0, 10); };
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const singkat = (n) => { const p = String(n || '').trim().split(/\s+/); return p.length < 2 ? p[0] || '-' : `${p[0]} ${p[p.length - 1][0].toUpperCase()}.`; };
export async function onRequestGet({ request, env }) {
  const q = new URL(request.url).searchParams;
  const oid = q.get('o') || '', k = q.get('k') || '', u = Math.max(1, parseInt(q.get('u') || '1', 10) || 1);
  if (!oid || k.length < 8) return json({ ok: false, error: 'Tautan stiker tidak lengkap.' }, 400);
  const g = await gtoken(env);
  const o = await fsGet(g, 'orders/' + encodeURIComponent(oid));
  if (!o || o.stKey !== k) return json({ ok: false, error: 'Riwayat tidak ditemukan. Pastikan stiker ini dari PT. MUSTIKA ABDI PUTRA.' }, 404);
  const un = (o.units || [])[u - 1];
  if (!un) return json({ ok: false, error: 'Nomor unit tidak ditemukan pada pesanan ini.' }, 404);
  const [cu, te, c, ph, kon] = await Promise.all([
    o.custId ? fsGet(g, 'customers/' + o.custId) : null,
    o.techId ? fsGet(g, 'technicians/' + o.techId) : null,
    fsGet(g, 'settings/company'),
    fsQuery(g, 'photos', 'orderId', oid, 'EQUAL', 12),
    o.custId ? fsQuery(g, 'contracts', 'custId', o.custId) : [],
  ]);
  const gd = Math.max(0, ...(o.items || []).map((i) => num(i.garansi)));
  const garansi = gd > 0 ? addDays(wib(o.tanggal), gd) : null;
  const base = o.selesaiAt ? wib(o.selesaiAt) : wib(o.tanggal), today = wib();
  let berikutnya = addMonths(base, num(cu?.servisBulan) || 3);
  const aktif = kon.filter((x) => x.status === 'aktif' && x.nextDue && x.nextDue >= today).sort((a, b) => a.nextDue.localeCompare(b.nextDue));
  if (aktif.length) berikutnya = aktif[0].nextDue;
  const co = c || {};
  return json({ ok: true,
    perusahaan: { nama: co.nama || 'PT. MUSTIKA ABDI PUTRA', alamat: co.alamat || '', telp: co.telp || '' },
    pelanggan: singkat(cu?.nama), order: { no: o.no, tanggal: wib(o.tanggal), teknisi: te?.nama || '' },
    unit: { no: u, dari: (o.units || []).length, merek: un.merek || '', type: un.type || '', pk: un.pk || '', lokasi: un.lokasi || '',
      ukur: { fB: un.fB, aB: un.aB, sB: un.sB, fA: un.fA, aA: un.aA, sA: un.sA } },
    layanan: [...new Set((o.items || []).map((i) => i.nama).filter(Boolean))],
    photos: ph.filter((p) => /^data:image\//.test(p.data || '') && p.orderId === oid).map((p) => ({ cat: p.cat, data: p.data })),
    catatan: o.catTeknisi || '', garansi, berikutnya,
    jenisBerikutnya: (o.items || []).some((i) => /cuci/i.test(i.nama || '')) ? 'Cuci AC' : 'Servis AC' });
}
