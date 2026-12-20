---
title: MyCloud
sdk: docker
app_port: 7860
---

# MyCloud

Galeri pribadi satu pengguna dengan Netlify Functions atau FastAPI, HTML, CSS, JavaScript dan Hugging Face Storage Bucket privat. File asli disimpan tanpa konversi. Aplikasi menerima byte yang dikirim pemilih file perangkat. Bila iOS menawarkan pilihan format, pilih format asli agar perangkat tidak mengonversi HEIC atau MOV sebelum mengirimnya.

## Deploy utama di Netlify Free

Versi Netlify menggunakan dua Functions Node.js, satu Edge Function untuk streaming, dan bucket privat yang sama. Tidak perlu menjalankan Uvicorn, Docker, Neon, atau server tambahan. Versi FastAPI tetap tersedia untuk penggunaan lokal dan Docker. Pilih satu deployment untuk menulis ke prefiks bucket yang sama.

1. Sambungkan repositori lengkap ke Netlify. Di **Project configuration → Build & deploy**, kosongkan **Base directory** dan **Package directory** yang sebelumnya menunjuk ke `static`. File `netlify.toml` harus terbaca dari root. Gunakan build command `npm run build`, publish directory `dist`, dan functions directory `netlify/functions`. Hindari mengunggah folder static atau dist saja karena API perlu ikut dibangun.
2. Siapkan bucket sesuai panduan di bawah. Di **Environment variables**, isi S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY, S3_SECRET_KEY, S3_BUCKET, S3_PREFIX, STORAGE_LIMIT_GB, APP_USERNAME, APP_PASSWORD, SESSION_SECRET. Gunakan nilai mentah tanpa tanda kutip. Pastikan variabel tersedia pada runtime **Functions** dalam konteks Production. Simpan kunci, kata sandi, dan rahasia sesi sebagai secret. PORT tidak diperlukan di Netlify. Jangan tandai angka limit, region atau prefiks publik sebagai secret. Tetap aktifkan pemindaian rahasia.
3. Deploy ulang. Pastikan **Functions** menampilkan `login` dan `cloud`, serta **Edge Functions** menampilkan `media`. Kredensial bucket dan login harus tersedia pada cakupan Functions. Tanpa login, `/api/session` mengembalikan JSON dengan signedIn false dan `/api/gallery` mengembalikan 401. Jika 404, cek direktori build dan daftar fungsi. Jika 503, cek variabel runtime. Buka halaman awal untuk masuk, lalu periksa Penyimpanan dan uji unggah satu file kecil sebelum mengirim koleksi.
4. Untuk menguji tanpa kredensial, gunakan Node.js 22 atau lebih baru dari direktori proyek.

```sh
npm ci
npm run build
npm test
```

Untuk menguji rute lengkap di komputer dengan Netlify CLI, gunakan `npx netlify dev` setelah build. Gunakan alamat localhost karena cookie memerlukan konteks aman. Direktori dist hanya memuat HTML dan aset publik. Tampilan galeri di /gallery tidak mengandung media atau data pengguna sebelum autentikasi.

### Kuota dan batas Netlify

- [Netlify Functions](https://docs.netlify.com/build/functions/configuration/) memiliki memori default 1 GB, batas waktu sinkron 60 detik dan payload buffered 6 MB dengan overhead Base64 untuk file biner. Aplikasi memakai ukuran default. Angka 4 GB dan 2 vCPU tidak diperlukan.
- [Paket Free berbasis kredit](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/credit-based-pricing-plans/) menyediakan 300 kredit per bulan. Deploy production, permintaan, komputasi, dan lalu lintas memakai kredit. Pantau Usage & billing. Kuota bucket 100 GB terpisah dari kredit Netlify. Jika kredit habis, akses bisa dijeda. Paket legacy dapat berbeda.
- Browser menghitung SHA-256 penuh secara bertahap, membaca tanggal EXIF bila terdeteksi dan membuat JPEG dari gambar atau frame video. Untuk codec yang tidak dapat dibaca browser, thumbnail berisi label format dan tanggal menggunakan waktu modifikasi. Pilih ulang berkas yang sama untuk melanjutkan setelah reload. Pertahankan tab aktif di iPhone.
- Server memeriksa tanda format file, ukuran, dan hash potongan. Setiap dua potongan 3 MiB digabung menjadi bagian multipart 6 MiB. Bagian terakhir boleh lebih kecil. Batas 10.000 bagian berarti maksimal sekitar 58,6 GiB per file, tergantung ruang bucket. Server membaca kembali data asli dalam rentang hingga 18 MiB dan mencocokkan SHA-256 per bagian sebelum menyimpan metadata. Verifikasi menambah transfer dan pemakaian fungsi. Waktu nyata bergantung koneksi gateway.
- Progres dan potongan sementara di pending/ disimpan di bucket sehingga bisa dilanjutkan lintas instans selama kurang dari enam hari. Sesudahnya, unggah ulang memulai pekerjaan baru. Data sementara unggahan yang ditinggalkan dapat tetap memakan kuota. Periksa sebelum menghapusnya secara manual. Batas kapasitas aplikasi adalah perkiraan saat mulai unggah. Upload serentak dan data sementara bisa melampauinya.
- Netlify Edge Function `media` memeriksa cookie sebelum melayani pratinjau dan unduhan. Jika [gateway Hugging Face](https://huggingface.co/docs/hub/storage-buckets-s3) mengirim tautan CDN sementara untuk pratinjau, jangan bagikan URL itu. Jika tidak, Edge Function meneruskan aliran data langsung, termasuk permintaan HTTP Range untuk navigasi video. Unduhan mempertahankan nama file asli. Transfer melalui Netlify memakai kuota bandwidth. Kompatibilitas MOV tetap tergantung pada codec dan browser. Setelah deploy, uji video lebih dari 20 MB, geser ke tengah, lalu bandingkan SHA-256 unduhan dengan file asli.
- Cookie HttpOnly Secure SameSite Strict ditandatangani dan berlaku 24 jam. Logout menghapus cookie pada perangkat. Ganti SESSION_SECRET dan deploy ulang untuk membatalkan semua sesi apabila cookie bocor. Netlify membatasi login hingga enam permintaan per menit per IP dan domain.
- Indeks galeri bersumber dari metadata per file. Cache di memori berlaku 30 detik dan metadata/gallery-cache.json mempercepat inisialisasi instans berikutnya. Gunakan Periksa koneksi untuk memuat ulang daftar. Impor awal koleksi besar dapat membutuhkan beberapa kali Coba lagi.

## Riwayat dan pembatasan login

Setelah masuk, buka **Penyimpanan → Riwayat login**. Filter aktivitas berdasarkan hasil atau tekan **Segarkan**. Daftar menampilkan 100 aktivitas terbaru sejak fitur diaktifkan, dengan waktu lokal, IP dan perkiraan perangkat serta browser. Informasi perangkat berasal dari browser dan bisa keliru. Aplikasi tidak mencatat kata sandi, nama pengguna yang dicoba, token, atau isi cookie.

- Setiap tiga kegagalan dari IP yang sama memicu jeda berturut-turut selama 1 menit, 20 menit, 1 jam, 6 jam, lalu maksimal 24 jam. Login berhasil atau 24 jam tanpa kegagalan baru mereset hitungan IP tersebut. Percobaan selama jeda dirangkum menjadi satu catatan dan tidak memperpanjang jeda.
- Perangkat dengan IP publik yang sama berbagi batas. IP berbeda punya hitungan terpisah. Batas ini tidak menghentikan semua percobaan dari banyak alamat sekaligus. Sesi yang sudah aktif tetap bisa melihat log. Maksimal 2.048 IP dipantau sekaligus.
- Netlify menggunakan IP dari konteks Functions. Permintaan yang ditolak oleh pembatas Netlify sebelum mencapai aplikasi tidak masuk riwayat. Status dan riwayat disimpan di bucket privat dalam `metadata/security/login.json`. Jika status tidak bisa dibaca atau perubahan tidak bisa disimpan, login baru ditolak sementara. Sediakan akses baca dan tulis sebelum deploy.
- FastAPI satu worker menyimpan riwayat dan batas di memori hingga restart. Jika memakai reverse proxy, pastikan IP klien diteruskan hanya oleh proxy tepercaya.

## Backup Otomatis dari iPhone (Netlify)

### Persiapan sekali oleh pemilik situs

1. Di Finder, buka folder `shortcuts` dan klik dua kali **Siapkan Pintasan.command**. File ini menggunakan `plutil` dan `shortcuts sign --mode anyone` dari macOS. Apple menerima salinan templat untuk validasi. Templat tidak menyertakan token, foto, atau kata sandi.
2. Pastikan `shortcuts/Backup MyCloud.shortcut` sudah dihasilkan. Sertakan seluruh folder `shortcuts/`, termasuk `signed.sha256` dan `origin.txt`, di repositori yang di-deploy ke Netlify. Build menampilkan tautan instalasi hanya untuk arsip bertanda tangan pada domain yang sesuai. Jika file belum ada, unggahan web dan konfigurasi manual masih tersedia.
3. Domain bawaan adalah `https://mycloud-sayid.netlify.app`. Jika domain berubah, buat ulang templat dengan `python3 tools/shortcut.py --origin https://domain-anda.example --sign`, lalu deploy ulang arsip dan origin secara bersamaan.

### Di iPhone

1. Buka MyCloud di Safari, masuk, lalu pilih **Backup → Pasang Pintasan**. Ketuk file di Unduhan Safari dan pilih **Tambah Pintasan**. Jika sudah ada versi lama, pilih **Ganti** dan pertahankan nama **Backup MyCloud**. Jika status di situs sudah **Terhubung**, lanjut ke langkah 3.
2. Kembali ke Safari lalu pilih **Hubungkan iPhone**. Bila Safari tidak berpindah otomatis, tekan **Buka Pintasan untuk menyelesaikan**. [Skema URL Apple](https://support.apple.com/guide/shortcuts/apd624386f42/ios) mengirim kode satu kali ke Pintasan lokal. Kode berlaku lima menit. Izinkan penyimpanan file akses di folder Shortcuts. File ini dapat tersinkron lewat iCloud Drive. Jangan membagikannya.
3. Di halaman **Backup**, tekan **Tes Pintasan**. Ikuti petunjuk hingga **4/4**. Tes membaca satu foto di iPhone tanpa mengunggahnya atau memajukan antrean. Lalu tekan **Jalankan backup** dan periksa galeri. Untuk menghentikan akses, pilih **Putuskan akses**.
4. Di Pintasan pilih **Otomasi → + → Pengisi Daya → Tersambung → Jalankan Segera → Backup MyCloud**. Uji dengan mencolokkan pengisi daya. iOS dapat menghentikan pekerjaan lama saat terkunci.
5. Beri akses penuh ke Foto jika ingin memeriksa seluruh koleksi. Pintasan meminta 21 foto terlama pada sesi pertama, memproses hingga 20 foto dan memakai satu foto tambahan untuk mengetahui apakah antrean masih berlanjut. Batas pencarian bertambah mengikuti posisi terakhir. Tekan **Lanjutkan backup** untuk sesi berikutnya atau tunggu pemicu charger.
6. Server menyimpan posisi per perangkat di bucket dan memeriksa SHA-256 sebelum transfer. Foto identik yang sudah tersimpan dilewati. Upload gagal tidak memajukan posisi. Foto di atas 18 MiB dicatat sebagai dilewati. Gunakan web untuk file itu, video, dan komponen Live Photo.
7. Posisi mengikuti urutan galeri. Jika jumlah foto yang terlihat lebih kecil dari posisi terakhir, Pintasan berhenti. Periksa izin Foto. Jika koleksi atau urutannya berubah, gunakan **Periksa ulang** untuk memindai dari awal. Cadangan yang ada tidak dihapus. Menghubungkan ulang perangkat juga memulai pemindaian baru dan mengganti akses perangkat lama.

### Jika Pintasan berhenti

Catat angka terakhir atau kode galat, lalu segarkan halaman **Backup** untuk melihat aktivitas terakhir yang diterima server. Jangan bagikan token atau file akses.

- **1/4 atau A1–A2** — Periksa file akses di iCloud Drive → Shortcuts. Jika hilang atau tidak terbaca, pilih **Hubungkan ulang**.
- **2/4 atau A3** — Periksa koneksi iPhone ke MyCloud dan izin akses jaringan. Jika akses sudah dicabut, hubungkan ulang.
- **3/4 atau A4** — Periksa izin Foto dan pastikan foto terlama dapat dibuka di iPhone.
- **B1–B4** — Lihat pesan di halaman **Backup** untuk mengetahui apakah proses berhenti saat membuat antrean, memeriksa duplikat, mengirim data, atau mencatat foto besar.
- **B2 dengan HTTP 409** — Jika nomor foto tidak valid, pasang Pintasan terbaru dan pilih **Ganti**. Jika kode sesi berbeda, tunggu hingga otomasi berhenti sebelum menjalankan backup manual. Jika nomor foto tidak berurutan, jalankan kembali sekali. Server melanjutkan dari posisi terakhir yang dikonfirmasi.
- **B5** — Server belum mengonfirmasi seluruh sesi. Segarkan halaman **Backup** dan jalankan kembali untuk melanjutkan dari foto pertama yang belum diproses.
- **B6** — Perbarui Pintasan dan pilih **Ganti**. Versi lama bisa gagal membagi data foto besar meski foto dapat dibuka. **B6a** berarti proses Base64 tidak menghasilkan data. **B6b** berarti data sudah terbaca tetapi gagal dibagi untuk dikirim. Keduanya menghentikan sesi tanpa melewati foto tersebut.
- **B7** — Server belum mengonfirmasi foto yang baru dikirim. Periksa aktivitas di MyCloud sebelum menjalankan kembali. Versi ini memakai daftar nomor foto dari server. Deploy server dan Pintasan bersama, lalu pilih **Ganti** di iPhone.

Setelah server mengonfirmasi sesi, notifikasi menampilkan jumlah foto baru yang tersimpan, duplikat, dan foto yang dilewati dalam sesi itu. Jika hanya muncul “Sesi selesai”, unduh ulang Pintasan dan pilih **Ganti**. Pastikan otomasi menjalankan **Backup MyCloud** jika ada beberapa salinan.

### Alternatif manual

Buka **Pengaturan manual dan panduan lanjutan** di halaman Backup untuk membuat Pintasan sendiri. **Tes server** memeriksa token serta baca/tulis objek uji di bucket. Gunakan **Tes Pintasan** dengan templat terbaru untuk memeriksa iPhone.

- Salin URL dan nilai lengkap header Authorization ke [Get Contents of URL](https://support.apple.com/en-tm/guide/shortcuts/apd58d46713f/ios). Gunakan POST Form dengan file asli pada kolom file. Jangan memasukkan kredensial S3 atau SESSION_SECRET ke Pintasan. Upload langsung dibatasi 4 MiB per file. Mode potongan dengan Base64 dibatasi 18 MiB dan tetap tunduk pada batas waktu fungsi.
- [Pilih koleksi](https://support.apple.com/en-lamr/guide/shortcuts/apdbdab3433f/ios) dan [atur otomatisasi](https://support.apple.com/guide/shortcuts/add-automations-apdfbdbd7123/ios) di iPhone. Tidak ada akses otomatis ke galeri dari website. Periksa hasil secara berkala. Pintasan manual tanpa pengecekan awal memakai bandwidth walaupun duplikat tidak disimpan lagi.
- Token hanya berlaku untuk POST /api/backup dan /api/backup/test. Satu token aktif per prefiks. Ganti atau cabut melalui website. Perubahan kata sandi, username, atau SESSION_SECRET juga mengubah token. Jangan membagikan Pintasan yang memuat token.
- Bucket menyimpan pengaturan dan status di metadata/shortcuts/. Potongan sementara di pending/shortcuts/ dibersihkan setelah berhasil. Jika proses terputus, jalankan kembali dengan token dan file yang sama. Potongan terbengkalai tetap memakai kuota. Untuk video besar gunakan unggahan web.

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

## Alternatif FastAPI di macOS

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

## Pengujian FastAPI tanpa akun

```sh
python -m pip install -r requirements-test.txt
python -m unittest discover -s tests -v
node --check static/app.js
```

Tes menggunakan klien S3 palsu di memori. Node hanya diperlukan untuk memeriksa sintaks JavaScript.

## Cara kerja dan batasan versi FastAPI

- Dua file dapat dikirim bersamaan melalui potongan 4 MiB. Jika terputus, klik **Coba lagi** di antrean pada halaman yang sama. File sementara yang tidak aktif selama satu jam dibersihkan berkala. Setelah reload atau restart, pilih file kembali. Pastikan disk sementara cukup untuk dua file terbesar dan percobaan gagal.
- Satu pekerja memproses thumbnail dan transfer S3. boto3 menggunakan SigV4, path-style dan checksum when_required. Mulai 32 MiB, transfer memakai multipart dengan bagian 16 MiB dan tanpa thread paralel untuk menekan RAM. Ukuran ini lebih kecil dari rekomendasi performa gateway. Target RAM 512 MB perlu diuji pada perangkat deployment, terutama untuk HEIC resolusi tinggi. Foto dibatasi 52 megapiksel. Video perlu dapat dibaca FFmpeg untuk membuat thumbnail.
- Server membaca ulang objek asli secara streaming dan mencocokkan SHA-256 dengan file sementara. Ini membutuhkan transfer tambahan sebesar file asli. Setelah itu server menyimpan dan memeriksa ukuran JPEG dan JSON. Persentase antrean mengukur pengiriman ke server. Tunggu hasil akhir sebelum menutup halaman.
- File disimpan dalam photos/YYYY/MM/ atau videos/YYYY/MM/ memakai SHA-256 dan ekstensi. Nama asli, resolusi dan tanggal berada di metadata/<sha256>.json, pratinjau di thumbnails/<sha256>.jpg. Tanggal menggunakan EXIF atau waktu pembuatan video, lalu waktu modifikasi file atau waktu unggah dalam UTC. Perbedaan zona waktu dapat menggeser tanggal.
- Galeri memuat 48 item per halaman. Saat awal, server membaca daftar objek dan JSON metadata. Proses ini dapat lambat pada koleksi besar. Daftar diperiksa ulang setelah lima menit saat diakses dan JSON lama digunakan kembali. Gunakan prefiks khusus tanpa perubahan eksternal. File yang disalin langsung tanpa JSON tidak muncul di galeri.
- S3 tidak menyediakan transaksi lintas objek. Gangguan antara penulisan asli dan metadata dapat meninggalkan objek yang belum terindeks. Coba unggah ulang file yang sama agar aplikasi dapat memverifikasi kembali objek itu. Periksa bucket sebelum membersihkan objek secara manual. Hapus dari galeri bersifat permanen dan hanya berlaku pada penyimpanan cloud.
- Login dibatasi enam kegagalan per menit untuk aplikasi satu pengguna. Sesi berlaku 24 jam. Permintaan perubahan memerlukan header khusus dan cookie SameSite Strict. Jangan mengaktifkan CORS lintas domain. Bila browser tidak mendukung codec, gunakan unduhan asli.
