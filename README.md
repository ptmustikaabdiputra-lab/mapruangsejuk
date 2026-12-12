# PT. MUSTIKA ABDI PUTRA · Aplikasi Service AC

Gratis: GitHub + Cloudflare Workers + Firebase (paket gratis). Tanpa API berbayar, tanpa GitHub Actions, tanpa terminal.

## Pasang dalam 3 langkah

### 1. Firebase (database)
1. console.firebase.google.com → buat proyek (tetap paket **Spark**/gratis).
2. **Authentication** → Get started → aktifkan **Email/Password**.
3. **Firestore Database** → Create database → mode production → region `asia-southeast2` (Jakarta).
4. Firestore → tab **Rules** → hapus isinya, tempel seluruh isi file `firestore.rules` → **Publish**.
5. Project settings (ikon roda gigi) → Your apps → ikon `</>` Web → daftarkan → salin 6 nilai ke file `config.js` (langkah 2).
6. Project settings → **Service accounts** → **Generate new private key** → simpan file JSON (dipakai di langkah 3, jangan diunggah ke GitHub).
7. Admin pertama: Authentication → Users → Add user: `admin@staf.mustikaabdiputra.com` + password. Salin **User UID**. Lalu Firestore → Start collection `profiles` → Document ID = UID tadi, field (string kecuali aktif): `nama`=Owner, `username`=admin, `role`=admin, `tech_id`=(kosong), `aktif`=true (boolean). Staf lain dibuat dari menu **Pengguna & Akses** di aplikasi.

### 2. GitHub
Buat repository **Private**, unggah semua isi folder ini (folder `public`, `functions`, `tools`, `worker.js`, `wrangler.jsonc`, `firestore.rules`). Buka `public/config.js` di GitHub → ikon pensil → isi 6 nilai Firebase dari langkah 1 (dan `QRIS_STATIC` bila mau QRIS, lihat bawah) → Commit.

### 3. Cloudflare Workers
dash.cloudflare.com → Workers & Pages → Create application → From Git repository → Continue with GitHub → pilih repository.
Nama Worker harus sama dengan `name` di `wrangler.jsonc` (bawaan: `map-ruangsejuk`). Build command: kosongkan · Deploy command: `npx wrangler deploy` (bawaan) → Create and deploy.
Lalu Worker → Settings → Variables and Secrets → tambah satu **Secret**: `FIREBASE_SA` = isi seluruh file JSON dari langkah 1.6 → deploy ulang (commit kecil atau Retry build). Selesai: buka alamat `xxx.workers.dev` (Settings → Domains & Routes), login sebagai admin.

Setiap kali Anda mengubah file di GitHub, Cloudflare otomatis memperbarui situs.

Struktur: halaman web ada di `public/`; `worker.js` meneruskan `/api/*` ke folder `functions/`. Binding AI gratis sudah ada di `wrangler.jsonc`.

## Login admin
Login pertama sebagai admin menampilkan QR; pindai dengan Google/Microsoft Authenticator, lalu masukkan 6 digit. Login berikutnya meminta 6 digit tiap masuk. HP hilang: Firebase Console → Firestore → koleksi `mfa` → hapus dokumen UID admin, login ulang.

## Opsional
- **Asisten AI (gratis)**: sudah aktif lewat binding `AI` di `wrangler.jsonc` (Cloudflare Workers AI). Tanpa API key.
- **QRIS**: pindai gambar QRIS statis toko dengan aplikasi pemindai QR, salin teksnya (diawali `000201`) ke `QRIS_STATIC` di `public/config.js`. Kasir menekan **Konfirmasi diterima** (Dokumen → Bayar & Lacak) setelah dana masuk.
- **Notifikasi HP**: di komputer berNode.js jalankan `node tools/vapid.mjs`; kunci PUBLIK ke `VAPID_PUBLIC_KEY` di `public/config.js`; kunci PRIVAT sebagai Secret `VAPID_PRIVATE_KEY` di Cloudflare (+ `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT` = `mailto:email-anda`).
- **Pesanan langganan** dibuat otomatis setiap hari saat admin/kasir pertama kali login.
- **Cloudflare Access** (opsional) untuk membatasi halaman staf; beri Bypass untuk `/daftar*`, `/lacak*`, `/riwayat*`, `/manifest.webmanifest`, `/icons/*`, `/api/daftar`, `/api/lacak`, `/api/riwayat`, `/api/bayar`.

## Catatan
Belum diuji dengan proyek Firebase/Cloudflare nyata. Teknisi bisa membaca semua pelanggan (batasan Firestore); dokumen maksimal 1 MB (foto sudah dikompres aplikasi). Data lama di Supabase tidak ikut pindah.
