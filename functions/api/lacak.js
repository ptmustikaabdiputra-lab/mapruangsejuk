import { json, gtoken, fsGet, fsQuery } from '../_lib.js';
const num = (v) => Number(v) || 0;
const sum = (a) => a.reduce((s, x) => s + num(x), 0);
const orderTotal = (o) => sum((o.items || []).map((i) => num(i.qty) * num(i.harga)));
const legacyPaid = (o) => {
  if (o.pembayaran?.length) return sum(o.pembayaran.map((p) => p.jumlah));
  const t = orderTotal(o);
  return o.bayar === 'Lunas' ? t : o.bayar === 'DP' ? Math.min(num(o.dp), t) : 0;
};
export async function onRequestGet({ request, env }) {
  const k = new URL(request.url).searchParams.get('k') || '';
  if (k.length < 12) return json({ ok: false, error: 'Tautan lacak tidak lengkap.' }, 400);
  const g = await gtoken(env);
  const [o] = await fsQuery(g, 'orders', 'trackKey', k, 'EQUAL', 1);
  if (!o) return json({ ok: false, error: 'Tautan tidak ditemukan atau sudah tidak berlaku.' }, 404);
  const [cu, te, c, pays] = await Promise.all([
    o.custId ? fsGet(g, 'customers/' + o.custId) : null,
    o.techId ? fsGet(g, 'technicians/' + o.techId) : null,
    fsGet(g, 'settings/company'),
    fsQuery(g, 'payments', 'orderId', o.id),
  ]);
  const total = orderTotal(o), dibayar = Math.min(legacyPaid(o), total), co = c || {};
  const pending = pays.filter((p) => p.status === 'pending' && (!p.expiryAt || new Date(p.expiryAt).getTime() > Date.now()))
    .map((p) => ({ id: p.id, kind: p.kind, amount: p.amount, qrisText: p.qrisText, expiryAt: p.expiryAt }));
  return json({ ok: true,
    order: { no: o.no, status: o.status, tanggal: o.tanggal, jam: o.jam || '', onwayAt: o.onway?.at || null,
      etaAt: o.onway?.etaAt || null, checkinAt: o.checkin?.at || null, selesai: o.status === 'Selesai' },
    pelanggan: cu?.nama || '', teknisi: te?.nama || '', unit: (o.units || []).length,
    tagihan: { total, dibayar, sisa: Math.max(0, total - dibayar), bayar: o.bayar || '' }, pending,
    perusahaan: { nama: co.nama || 'PT. MUSTIKA ABDI PUTRA', telp: co.telp || '', alamat: co.alamat || '' } });
}
