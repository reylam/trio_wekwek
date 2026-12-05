# PATRA Dataset — Struktur, Konvensi Penamaan, & SOP Anotasi (v10)

## 1. Struktur Folder Aktif

```text
AI-Patra/dataset/
├── data.yaml            # Konfigurasi YOLO 1 kelas (0: Gerobak)
├── README.md            # Dokumen ini (SOP struktur, penamaan, dan pelabelan)
├── train/
│   ├── images/          # Gambar training (bersih)
│   └── labels/          # Label YOLO 5-kolom (.txt)
├── valid/
│   ├── images/          # Gambar validasi (unseen cameras, bebas leakage)
│   └── labels/
└── test/
    ├── images/          # Gambar uji final (TIDAK digunakan untuk tuning)
    └── labels/
```

Seluruh data bermasalah yang dipisahkan pada audit v10 disimpan di `AI-Patra/dataset_quarantine/`:
- `v10_cleanup/mislabeled/` — salah objek (becak, bentor, pickup, motor Viar, gerobak sampah, tirai/terpal, dll.)
- `v10_cleanup/poor_quality/` — stream korup, glare ekstrem, halangan ranting/blok privasi berat
- `v10_cleanup/inconsistent_labels/` — negatif (`GT=0`) yang ternyata berisi PKL atau positif inkonsisten
- `label_backup_v10/` — salinan label asli sebelum perbaikan box individual
- `staging_imports_20261203/` — folder impor staging yang sebelumnya menumpuk di root `dataset/`

## 2. Konvensi Penamaan File

- **Kamera ber-timestamp:** `<kota>__<id_kamera_slug>_<YYYYMMDD>_<HHMMSS>.<ext>`
  - Contoh: `jakarta__501720_jkt_dishub_jl-cipayung-raya-c01_cctv-02_20240118_172812.jpg`
  - Contoh: `semarang__smg_2798_jembatan_mberok_20261127_023531.jpg`
- **Frame non-timestamp:** `<kota>-<id_kamera_slug>.<ext>`
  - Contoh: `jakarta-idcctv28-raw.jpg`
- Format ini menjaga kompatibilitas penuh dengan `extract_camera_group()` (0% kebocoran kamera antar split) serta memudahkan inspeksi manual per kota.

## 3. Format Anotasi Standar

- Satu file `.txt` per gambar (`train|valid|test/labels/<stem>.txt`).
- Gambar **negatif (background)** wajib file `.txt` **kosong (0 byte)** dan **harus terverifikasi 100% bebas PKL**.
- Gambar **positif** memakai format **YOLO Detect 5-kolom** (`class_id cx cy w h` ternormalisasi `0..1`, 6 angka desimal, dipisah spasi, UTF-8 LF):
  - `class_id = 0` (`Gerobak`)

## 4. SOP Kriteria Pelabelan (`0: Gerobak`)

**DILABELI `0: Gerobak`:**
- Gerobak dorong / mangkal PKL (roda, rangka kayu/aluminium, etalase kaca, atau tenda/payung lapak PKL non-permanen di trotoar/bahu jalan).
- Seluruh gerobak PKL yang terlihat jelas dalam frame harus dilabeli konsisten (jangan hanya melabeli 1 dari 3 gerobak bersebelahan), bounding box pas membungkus badan + etalase + roda gerobak tanpa memakan aspal/pejalan kaki/pemotor berlebih.

**JANGAN DILABELI (Biarkan Negatif / Hard Negative):**
- **Kendaraan:** mobil, mobil box, pickup buah/barang, truk, angkot, motor, Viar roda tiga.
- **Angkutan non-PKL:** **becak**, **bentor (becak motor)**, **bajaj**, **andong/delman**.
- **Gerobak utilitas non-dagang:** gerobak sampah, gerobak pemulung berisi karung/rongsokan.
- **Objek jalanan & struktur permanen:** **water barrier oranye/kuning**, *traffic cone*, pos polisi/satpam, kios Pertamini, tenda posko kosong, etalase permanen ruko, papan nama/baliho, tirai/terpal tanpa gerobak.

## 5. Checklist Menambah Data Baru

1. Jalankan panen & pelabelan baru dari `CCTV-Harvester/` dengan resolusi **native 16:9** (jangan stretch 640×640).
2. Pastikan kamera yang sama tidak pernah masuk ke dua split berbeda (gunakan pengelompokan **lokasi fisik**, misalnya kode `501xxx` Jakarta).
3. Verifikasi visual 100% file negatif agar tidak menyusupkan PKL ke `GT=0`.
4. Jalankan `python AI-Patra/cleanup_dataset_v10.py --verify-only` sebelum training ulang.
