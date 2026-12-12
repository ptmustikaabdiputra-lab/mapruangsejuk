// Verifikasi 2 langkah (TOTP, RFC 6238) untuk admin. Rahasia disimpan di Firestore koleksi "mfa" (tertutup untuk klien).
import { json, gtoken, whoami, fsGet, fsSet } from '../_lib.js';
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32enc = (u) => { let bits = '', o = ''; for (const x of u) bits += x.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) o += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return o; };
const b32dec = (s) => { let bits = ''; for (const c of s) bits += B32.indexOf(c).toString(2).padStart(5, '0'); const o = []; for (let i = 0; i + 8 <= bits.length; i += 8) o.push(parseInt(bits.slice(i, i + 8), 2)); return new Uint8Array(o); };
async function hotp(secret, counter) {
  const key = await crypto.subtle.importKey('raw', b32dec(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new Uint8Array(8); new DataView(msg.buffer).setUint32(4, counter);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const o = h[19] & 15, n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, '0');
}
async function cocok(secret, code) {
  const t = Math.floor(Date.now() / 30000);
  for (const d of [-1, 0, 1]) if ((await hotp(secret, t + d)) === code) return true;
  return false;
}

export { hotp };
export async function onRequestPost({ request, env }) {
  let g; try { g = await gtoken(env); } catch (e) { return json({ ok: false, error: 'Server belum dikonfigurasi: ' + ((e && e.message) || e) }, 500); }
  const diag = {};
  const me = await whoami(request, env, g, diag);
  if (me && me.profile && !me.profile.aktif) diag.why = 'akun dinonaktifkan';
  if (!me || !me.profile || !me.profile.aktif) return json({ ok: false, error: 'Harus login.' + (diag.why ? ' (' + diag.why + ')' : '') }, 401);
  if (me.profile.role !== 'admin') return json({ ok: true, enrolled: true, verified: true });   // hanya admin yang wajib
  let b; try { b = await request.json(); } catch { return json({ ok: false, error: 'Data tidak valid.' }, 400); }
  const tok = request.headers.get('authorization').replace(/^Bearer\s+/i, '');
  const at = Number(JSON.parse(atob(tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).auth_time);
  const m = (await fsGet(g, 'mfa/' + me.uid)) || {};

  if (b.action === 'status') return json({ ok: true, enrolled: !!m.secret, verified: !!m.secret && Number(m.okAuthTime) === at });

  if (b.action === 'enroll') {
    if (m.secret) return json({ ok: false, error: 'Verifikasi 2 langkah sudah aktif. Hubungi pemilik untuk mengatur ulang.' }, 400);
    const secret = b32enc(crypto.getRandomValues(new Uint8Array(20)));
    await fsSet(g, 'mfa/' + me.uid, { pending: secret, fails: 0, lockUntil: 0 });
    const uri = `otpauth://totp/MAP:admin?secret=${secret}&issuer=${encodeURIComponent('PT. Mustika Abdi Putra')}&algorithm=SHA1&digits=6&period=30`;
    return json({ ok: true, secret, uri });
  }

  if (b.action === 'verify') {
    const code = String(b.code || '').replace(/\D/g, '');
    const target = m.secret || m.pending;
    if (!target || code.length !== 6) return json({ ok: false, error: 'Kode tidak valid.' }, 400);
    if (Number(m.lockUntil) > Date.now()) return json({ ok: false, error: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.' }, 429);
    if (!(await cocok(target, code))) {
      const fails = (Number(m.fails) || 0) + 1;
      await fsSet(g, 'mfa/' + me.uid, { ...m, fails: fails >= 5 ? 0 : fails, lockUntil: fails >= 5 ? Date.now() + 5 * 60000 : 0 });
      return json({ ok: false, error: 'Kode salah atau kedaluwarsa.' }, 400);
    }
    await fsSet(g, 'mfa/' + me.uid, { secret: target, okAuthTime: at, fails: 0, lockUntil: 0 });
    return json({ ok: true });
  }
  return json({ ok: false, error: 'Aksi tidak dikenal.' }, 400);
}
