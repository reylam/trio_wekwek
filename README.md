# PATRA

Pantauan Transparan Ruang Publik. Aplikasi web untuk membantu Satpol PP dan Dinas UMKM menata PKL di trotoar lewat CCTV publik, dengan jejak penindakan yang bisa dilihat masyarakat.

Demo: https://portal-patra.vercel.app/

## Cara kerjanya

CCTV publik dipantau model YOLO yang jalan di browser (dan di worker CPU untuk pemantauan terus-menerus). Kalau ada PKL menetap di area yang dipantau, Satpol PP membuat laporan dan mengunggah bukti penindakan. Dinas UMKM memvalidasi laporan itu dan mengarahkan pedagang ke lokasi binaan yang masih punya kapasitas. Masyarakat hanya melihat data agregat dan peta, tanpa foto mentah.

Ada tiga portal: publik, Satpol PP, dan Dinas UMKM. Akun petugas dibatasi ke kota masing-masing, dan akun Satpol PP dibatasi ke kecamatan timnya.

## Isi repo

- `FE-Patra`: frontend (React, Vite, Tailwind, Leaflet, ONNX Runtime Web)
- `BE-Patra`: backend (Express, Prisma, Supabase). Ada juga verifikasi kedua dengan Gemini untuk menyaring false positive.
- `AI-Patra`: dataset, pelatihan, dan ekspor model, serta katalog CCTV publik
- `HF-Worker`: worker pemantau 24 jam untuk Hugging Face Spaces
- `CCTV-Harvester`: skrip pengumpul frame dan pelabelan otomatis untuk dataset
- `docs`: dokumen perancangan. Kontrak data (skema DB, API, format JSON CCTV) ada di `.agent/rules/data_contract.md`.

## Menjalankan di lokal

Butuh Node.js 22 dan project Supabase (PostgreSQL dan Storage).

```powershell
npm run install:all

copy BE-Patra\.env.example BE-Patra\.env
copy FE-Patra\.env.example FE-Patra\.env
# isi kedua file .env

cd BE-Patra
npm run prisma:migrate
npm run prisma:seed
cd ..

npm run dev:be   # http://localhost:3001
npm run dev:fe   # http://localhost:5173
```

Seed aman dijalankan berulang. Di halaman login ada tombol akses demo per kota, aktif selama `ENABLE_DEMO_LOGIN="true"` di backend.

Perintah lain dari root: `npm run typecheck`, `npm run test`, `npm run build`.

## Environment

Contoh lengkap ada di `BE-Patra/.env.example` dan `FE-Patra/.env.example`. Yang paling sering perlu diisi:

- BE: `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, `ALLOWED_ORIGINS`, `GEMINI_API_KEY`
- FE: `VITE_API_BASE_URL`. Set `VITE_USE_BACKEND="false"` kalau mau menjalankan FE saja dengan data simulasi.

File `.env` jangan di-commit.

## Data

Seed saat ini berisi 28 wilayah, 1.098 kamera CCTV publik (tanpa kamera tol), dan 49 lokasi binaan. Beberapa catatan:

- Katalog kamera dibangun dari portal pemda lewat `AI-Patra/cctv_catalog/indonesia_sources.py`. Kamera Kalimantan ada di `kalimantan_public_cameras.json` di folder yang sama. Hanya kamera di ruas jalan yang dimasukkan.
- Lokasi binaan di Kalimantan dicek ke berita atau sumber resmi, koordinatnya dicek ke OpenStreetMap. Kapasitasnya hanya angka sungguhan untuk Baiman (Banjarmasin) dan Tabalong. Sisanya perkiraan untuk demo.
- Zona terlarang (sekitar 970) dibuat otomatis di sekitar titik CCTV oleh skrip, hasilnya di `BE-Patra/src/config/cctvZones.generated.ts`. Ini data demo, bukan zona resmi.

## Deploy

Dua project Vercel dari repo yang sama (root `BE-Patra` dan `FE-Patra`), plus worker di Hugging Face Spaces. Langkahnya ada di `docs/vercel-deploy.md` dan `HF-Worker/README.md`.

## Dokumen lain

`docs/requirement.md` (kebutuhan produk), `docs/document.md` (arsitektur), `docs/system_flow_redesign.md` (alur tim kecamatan, kapasitas, dan relokasi), `docs/task.md` (roadmap), dan `docs/pages/` (mockup halaman).
