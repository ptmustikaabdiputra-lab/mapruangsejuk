/* SATU-SATUNYA FILE YANG PERLU ANDA ISI (edit langsung di GitHub, lalu Commit).
   Nilai ini boleh publik; keamanan dijaga firestore.rules dan login. */
window.GBB_CONFIG = {
  // Firebase Console -> Project settings -> Your apps -> Web app (salin 6 nilai ini)
  FIREBASE: {
    apiKey: "AIzaSyBEPLj-sxJYHExIRS5qtA-6W3c3FpHl_so",
    authDomain: "map-ruangsejuk.firebaseapp.com",
    projectId: "map-ruangsejuk",
    storageBucket: "map-ruangsejuk.firebasestorage.app",
    messagingSenderId: "402687840660",
    appId: "1:402687840660:web:0de591510cae88e750ff81"
  },
  // Teks QRIS statis toko (hasil memindai gambar QRIS, diawali 000201). Kosongkan jika belum pakai QRIS.
  QRIS_STATIC: "",
  // OPSIONAL: kunci publik notifikasi HP (hasil: node tools/vapid.mjs). Boleh dikosongkan.
  VAPID_PUBLIC_KEY: "",
  API_BASE: "/api"
};
