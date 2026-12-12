// Penghubung Cloudflare Worker: meneruskan /api/* ke fungsi yang sama seperti versi Pages,
// dan menyajikan halaman statis dari folder public/ lewat binding ASSETS.
import * as amc from './functions/api/amc.js';
import * as bayar from './functions/api/bayar.js';
import * as daftar from './functions/api/daftar.js';
import * as lacak from './functions/api/lacak.js';
import * as mfa from './functions/api/mfa.js';
import * as riwayat from './functions/api/riwayat.js';
import * as dinamis from './functions/api/[name].js';   // admin-users dan ai

const ROUTES = { amc, bayar, daftar, lacak, mfa, riwayat };
const json = (o, status = 200, extra = {}) =>
  new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...extra } });
const cap = (m) => m.charAt(0) + m.slice(1).toLowerCase();

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const name = url.pathname.slice(5).replace(/\/+$/, '');
    let mod = ROUTES[name], params = {};
    if (!mod && /^[A-Za-z0-9_-]+$/.test(name)) { mod = dinamis; params = { name }; }
    if (!mod) return json({ ok: false, error: 'Tidak ditemukan.' }, 404);

    const m = request.method.toUpperCase();
    const handler = mod['onRequest' + cap(m)] || mod.onRequest;
    if (!handler) return json({ ok: false, error: 'Metode tidak didukung.' }, 405);

    try {
      return await handler({
        request, env, params, data: {},
        waitUntil: (p) => ctx.waitUntil(p),
        next: () => env.ASSETS.fetch(request),
      });
    } catch (e) {
      return json({ ok: false, error: 'Kesalahan server.' }, 500);
    }
  },
};
