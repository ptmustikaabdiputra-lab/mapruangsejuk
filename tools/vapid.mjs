// Jalankan sekali di komputer Anda:  node tools/vapid.mjs
import { generateKeyPairSync } from 'node:crypto';
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const j = privateKey.export({ format: 'jwk' }), u = (s) => s;
const pub = Buffer.concat([Buffer.from([4]), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')]).toString('base64url');
console.log('VAPID_PUBLIC_KEY  =', pub, '\nVAPID_PRIVATE_KEY =', j.d);
