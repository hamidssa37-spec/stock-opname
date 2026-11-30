# Stock Opname App

## Isi folder
- index.html, style.css, app.js: aplikasi web
- supabase.sql: skema database + Row Level Security
- sample_data.json: 124 baris data awal yang diekstrak dari SAMPLE SO.xlsx

## Setup Supabase
1. Buat project Supabase.
2. Buka SQL Editor, jalankan seluruh isi `supabase.sql`.
3. Buka Authentication > Users, buat akun Admin dan akun Anggota.
4. Buka Table Editor > profiles, cari UUID akun Admin lalu ubah `role` menjadi `admin`. Akun baru otomatis menjadi `member`.
   Alternatif SQL: `update public.profiles set role='admin' where id='UUID_ADMIN';`
5. Buka `app.js`, isi `SUPABASE_URL` dan `SUPABASE_ANON_KEY` dari Project Settings > API. Gunakan anon/publishable key saja, jangan service_role.
6. Jalankan web dari hosting HTTPS (Cloudflare Pages, Netlify, atau server web). Untuk tes lokal bisa gunakan VS Code Live Server.
7. Login sebagai Admin, buka Import Excel, lalu upload `SAMPLE SO.xlsx`. Atau import file sumber yang sama dari folder kerja.
8. Anggota login dengan akun yang sudah dibuat Admin dan mengisi Qty Count di Data Counting.

## Hak akses
- Anggota hanya dapat membaca master SKU dan mengirim/memperbarui hitungan miliknya.
- Qty System berada di tabel terpisah `stock_system_qty` dengan RLS Admin-only.
- Admin dapat membaca Qty System, seluruh hasil count, dan melakukan approve/recount.
- Status validasi perbandingan Qty System vs Qty Count dihitung pada tampilan Admin. Anggota tidak mendapat akses Qty System.

## Catatan penting sebelum produksi
- Buat backup database sebelum import besar.
- Akun dibuat melalui Supabase Authentication; jangan aktifkan public sign-up jika tidak ingin anggota mendaftar sendiri.
- Aplikasi ini versi awal: setiap anggota memiliki satu hitungan aktif per SKU. Untuk skenario beberapa putaran counting/riwayat recount, perlu ditambah tabel sesi opname dan histori count.
- Saat Admin menekan Input/View Count, ia membuat count atas akun Admin. Untuk penggunaan normal, Admin sebaiknya melakukan verifikasi dari menu Verification.

Keamanan role: akun member tidak diberi izin UPDATE pada profiles, sehingga tidak dapat mengubah role sendiri. Promosi Admin dilakukan melalui SQL Editor oleh pemilik project.
