import { json, gtoken, fsGet, fsQuery, fsSet, staffOf } from '../_lib.js';
const wib = (ms = Date.now()) => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);
const rnd = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n))).map((x) => 'abcdefghijklmnopqrstuvwxyz0123456789'[x % 36]).join('');
const addMonths = (s, n) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, d)).toISOString().slice(0, 10); };
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

export async function onRequestPost({ request, env }) {
  let g; try { g = await gtoken(env); } catch { return json({ ok: false, error: 'Server belum dikonfigurasi.' }, 500); }
  const secret = env.CRON_SECRET || '';
  const allowed = (secret && request.headers.get('x-cron-secret') === secret) || !!(await staffOf(request, env, g));
  if (!allowed) return json({ ok: false, error: 'Tidak diizinkan.' }, 401);

  const today = wib();
  const rows = await fsQuery(g, 'contracts', null, null, 'EQUAL', 1000);
  let dibuat = 0, dilewati = 0;
  for (const c of rows) {
    if (c.status !== 'aktif' || !c.nextDue) continue;
    let due = c.nextDue, guard = 0;
    const riwayat = [...(c.riwayat || [])];
    while (due <= today && guard < 24) {
      guard++;
      const oid = 'amc' + c.id + due.replace(/-/g, '');
      if (!(await fsGet(g, 'orders/' + oid))) {
        await fsSet(g, 'orders/' + oid, {
          no: `AMC-${due.slice(2).replace(/-/g, '')}-${rnd(4).toUpperCase()}`, custId: c.custId, units: c.units || [], techId: c.techId || '',
          tanggal: due, jam: c.jam || '', items: c.items || [], status: 'Terjadwal', bayar: 'Belum Lunas', dp: 0, pembayaran: [],
          catTeknisi: '', catAdmin: `Pesanan otomatis dari kontrak ${c.no || ''}`.trim(), photos: [], sig: {}, createdAt: Date.now(),
          trackKey: rnd(20), kontrakId: c.id, tempo: addDays(due, 7) });
        dibuat++;
      } else dilewati++;
      riwayat.push({ tgl: due, orderId: oid });
      due = addMonths(due, Number(c.intervalBulan) || 3);
    }
    if (due !== c.nextDue) await fsSet(g, 'contracts/' + c.id, { ...c, nextDue: due, riwayat: riwayat.slice(-60) });
  }
  return json({ ok: true, hari: today, dibuat, dilewati });
}
