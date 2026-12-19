---
title: MyCloud
sdk: docker
app_port: 7860
---

# MyCloud

Galeri pribadi satu pengguna dengan FastAPI, HTML, CSS, JavaScript dan Hugging Face Storage Bucket privat. File asli disimpan tanpa konversi. Aplikasi menerima byte yang dikirim pemilih file perangkat. Bila iOS menawarkan pilihan format, pilih format asli agar perangkat tidak mengonversi HEIC atau MOV sebelum mengirimnya.

## Menyiapkan bucket

1. Buat **Storage Bucket** di [Hugging Face](https://huggingface.co/buckets) dan pilih **Private**. Periksa kembali visibilitasnya di pengaturan bucket. Gateway mengabaikan ACL objek. Aplikasi tidak dapat menjamin privasi bucket publik.
2. Di [Access Tokens](https://huggingface.co/settings/tokens), buat token dengan izin baca dan tulis. Batasi ke bucket tujuan bila tersedia. Buka menu token dan pilih **Generate S3 credentials**. Simpan access key ID dan secret access key yang hanya ditampilkan sekali. Ikuti [panduan resmi S3](https://huggingface.co/docs/hub/storage-buckets-s3).
3. Isi `.env` yang sudah disediakan. Untuk instalasi dari repositori baru, gunakan `cp -n .env.example .env` lalu `chmod 600 .env`.

| Variabel | Nilai |
|---|---|
| S3_ENDPOINT | https://USERNAME.s3.hf.co dengan USERNAME diganti nama pengguna atau organisasi pemilik |
| S3_REGION | us-east-1 |
| S3_ACCESS_KEY, S3_SECRET_KEY | ID HFAK dan secret hasil langkah 2 |
| S3_BUCKET | Nama bucket tanpa namespace atau garis miring |
| S3_PREFIX | media/ atau prefiks khusus untuk aplikasi ini |
| STORAGE_LIMIT_GB | 100 secara default, satu GB dihitung sebagai satu miliar byte |
| APP_USERNAME, APP_PASSWORD | Nama pengguna dan kata sandi panjang yang unik |
| SESSION_SECRET | String acak minimal 32 karakter, buat dengan `openssl rand -hex 32` |
| PORT | 7860 atau port yang disuntikkan platform |

Jangan memasukkan rahasia ke repositori, Dockerfile, atau JavaScript. Gunakan nilai tanpa tanda kutip untuk Docker --env-file. Hindari spasi di awal atau akhir nilai.

[Kuota privat gratis](https://huggingface.co/docs/hub/storage-limits) berlaku di tingkat akun. Dasbor hanya menjumlahkan objek yang terbaca pada prefiks ini, termasuk thumbnail, JSON, dan objek tanpa indeks. Jumlah foto dan video hanya mencakup media yang terindeks. Sesuaikan limit jika akun dipakai untuk hal lain. Periksa biaya dan kuota aktual di akun sebelum mengunggah koleksi besar.

## Menjalankan di macOS

Gunakan Python 3.12, misalnya dari Homebrew. Paket imageio-ffmpeg menyertakan FFmpeg pada platform yang menyediakan wheel. Pillow dan pillow-heif digunakan untuk foto.

```sh
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python main.py
```

Buka [localhost](http://localhost:7860). Server mendengarkan semua antarmuka untuk container. Untuk penggunaan lokal saja, jalankan `uvicorn main:app --host 127.0.0.1 --port 7860 --no-access-log`. Gunakan HTTPS di luar localhost. Jangan masukkan kata sandi melalui HTTP jaringan lokal. Cookie Secure hanya boleh nonaktif pada HTTP localhost atau loopback.

## Docker dan deployment

```sh
docker build -t mycloud .
docker run --rm --env-file .env -p 127.0.0.1:7860:7860 mycloud
```

- **Hugging Face Spaces** — Buat [Docker Space](https://huggingface.co/docs/hub/spaces-sdks-docker) privat. Unggah Dockerfile, README.md, requirements.txt, modul Python dan static/. Atur konfigurasi runtime melalui Variables dan Secrets, termasuk kredensial serta SESSION_SECRET di Secrets. Gunakan port 7860. Buka URL aplikasi langsung di tab terpisah karena kebijakan keamanan memblokir iframe.
- **Railway** — Hubungkan repositori dengan Dockerfile pada root. Isi Variables, gunakan PORT yang diberikan platform dan aktifkan domain HTTPS. Periksa kuota disk sementara, RAM dan biaya jaringan platform.
- Jalankan **satu replika dan satu worker**. Sesi, pembatas login, indeks dan posisi unggahan berada dalam memori. Restart mengakhiri sesi dan unggahan yang belum selesai. File yang sudah diverifikasi dan metadata tetap berada di S3.
- Pada iPhone, buka URL HTTPS langsung di Safari, lalu pilih Bagikan → Tambahkan ke Layar Utama. Service worker tidak menyimpan respons. Aplikasi memerlukan koneksi. Unggahan dipilih secara manual dan dapat dijeda iOS ketika halaman berada di latar belakang.

## Pemeriksaan setelah konfigurasi

Masuk dan buka Penyimpanan → Periksa koneksi. Status menguji ListObjectsV2. Untuk memeriksa izin tulis, unggah satu foto uji, tunggu **Terverifikasi**, unduh file asli, lalu bandingkan dengan `shasum -a 256` pada kedua file. Unggah ulang untuk menguji duplikat. Periksa ulang setelah restart. Uji putar dan geser posisi sebuah video, lalu hapus hanya media uji. Jangan hapus salinan penting di perangkat sebelum memeriksa cadangan terpisah.

## Pengujian tanpa akun

```sh
python -m pip install -r requirements-test.txt
python -m unittest discover -s tests -v
node --check static/app.js
```

Tes menggunakan klien S3 palsu di memori. Node hanya diperlukan untuk memeriksa sintaks JavaScript.

## Cara kerja dan batasan

- Dua file dapat dikirim bersamaan melalui potongan 4 MiB. Jika terputus, klik **Coba lagi** di antrean pada halaman yang sama. File sementara yang tidak aktif selama satu jam dibersihkan berkala. Setelah reload atau restart, pilih file kembali. Pastikan disk sementara cukup untuk dua file terbesar dan percobaan gagal.
- Satu pekerja memproses thumbnail dan transfer S3. boto3 menggunakan SigV4, path-style dan checksum when_required. Mulai 32 MiB, transfer memakai multipart dengan bagian 16 MiB dan tanpa thread paralel untuk menekan RAM. Ukuran ini lebih kecil dari rekomendasi performa gateway. Target RAM 512 MB perlu diuji pada perangkat deployment, terutama untuk HEIC resolusi tinggi. Foto dibatasi 52 megapiksel. Video perlu dapat dibaca FFmpeg untuk membuat thumbnail.
- Server membaca ulang objek asli secara streaming dan mencocokkan SHA-256 dengan file sementara. Ini membutuhkan transfer tambahan sebesar file asli. Setelah itu server menyimpan dan memeriksa ukuran JPEG dan JSON. Persentase antrean mengukur pengiriman ke server. Tunggu hasil akhir sebelum menutup halaman.
- File disimpan dalam photos/YYYY/MM/ atau videos/YYYY/MM/ memakai SHA-256 dan ekstensi. Nama asli, resolusi dan tanggal berada di metadata/<sha256>.json, pratinjau di thumbnails/<sha256>.jpg. Tanggal menggunakan EXIF atau waktu pembuatan video, lalu waktu modifikasi file atau waktu unggah dalam UTC. Perbedaan zona waktu dapat menggeser tanggal.
- Galeri memuat 48 item per halaman. Saat awal, server membaca daftar objek dan JSON metadata. Proses ini dapat lambat pada koleksi besar. Daftar diperiksa ulang setelah lima menit saat diakses dan JSON lama digunakan kembali. Gunakan prefiks khusus tanpa perubahan eksternal. File yang disalin langsung tanpa JSON tidak muncul di galeri.
- S3 tidak menyediakan transaksi lintas objek. Gangguan antara penulisan asli dan metadata dapat meninggalkan objek yang belum terindeks. Coba unggah ulang file yang sama agar aplikasi dapat memverifikasi kembali objek itu. Periksa bucket sebelum membersihkan objek secara manual. Hapus dari galeri bersifat permanen dan hanya berlaku pada penyimpanan cloud.
- Login dibatasi enam kegagalan per menit untuk aplikasi satu pengguna. Sesi berlaku 24 jam. Permintaan perubahan memerlukan header khusus dan cookie SameSite Strict. Jangan mengaktifkan CORS lintas domain. Bila browser tidak mendukung codec, gunakan unduhan asli.
