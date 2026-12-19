Saya ingin membuat aplikasi personal cloud storage berbasis web
untuk melakukan backup seluruh foto dan video dari iPhone saya,
dengan konsep seperti Google Photos versi sederhana.

Nama proyek: MyCloud

TUJUAN
- Menyimpan foto dan video pribadi dengan kualitas asli.
- Mengakses galeri dari HP maupun laptop.
- Menggunakan infrastruktur gratis dan ringan.
- Menggunakan Hugging Face Private Storage Bucket dengan
  kapasitas free tier 100 GB.
- Aplikasi hanya digunakan oleh saya sendiri.

TECH STACK
- Frontend: HTML, CSS, Vanilla JavaScript.
- Backend: Python FastAPI.
- Storage: Hugging Face S3-compatible Storage Bucket.
- S3 Client: boto3.
- Deployment: Docker, kompatibel dengan Hugging Face Spaces
  dan Railway.
- Hindari framework berat dan database tambahan jika belum diperlukan.
- Frontend di-serve langsung melalui FastAPI agar sederhana.

KONFIGURASI
Buatkan file .env dan .env.example dengan konfigurasi:

S3_ENDPOINT=https://USERNAME.s3.hf.co
S3_REGION=us-east-1
S3_ACCESS_KEY=
S3_SECRET_KEY=
S3_BUCKET=
S3_PREFIX=media/
STORAGE_LIMIT_GB=100
APP_USERNAME=
APP_PASSWORD=
SESSION_SECRET=
PORT=7860

Saya akan mengisi sendiri semua kredensial.

Gunakan konfigurasi boto3 yang sesuai dengan dokumentasi
resmi Hugging Face S3 Compatibility:
https://huggingface.co/docs/hub/storage-buckets-s3

Perhatikan konfigurasi:
- Signature Version s3v4
- Path-style addressing
- request_checksum_calculation = when_required
- response_checksum_validation = when_required
- ListObjectsV2
- Multipart upload untuk file besar

FITUR UTAMA

1. Authentication
- Login menggunakan username dan password dari environment.
- Session cookie HttpOnly dan aman.
- Logout.
- Semua endpoint media harus dilindungi autentikasi.
- Jangan pernah mengekspos kredensial S3 ke frontend.

2. Gallery
- Tampilan grid seperti Google Photos atau Apple Photos.
- Kelompokkan media berdasarkan tanggal pengambilan jika tersedia.
- Filter semua media, foto, dan video.
- Urutkan terbaru dan terlama.
- Pencarian berdasarkan nama file.
- Lazy loading dan pagination.
- Thumbnail ringan agar tidak mengunduh file asli ketika
  membuka galeri.

3. Upload
- Multiple file upload.
- Drag and drop.
- Upload langsung dari galeri iPhone.
- Progress bar per file dan keseluruhan.
- Upload queue dengan maksimal 2 upload bersamaan.
- Retry jika upload gagal.
- Resume upload untuk file besar jika memungkinkan.
- Deteksi duplikat berdasarkan SHA-256.
- Pertahankan kualitas asli dan metadata EXIF.
- Dukungan JPG, JPEG, PNG, WEBP, HEIC, HEIF, MOV, MP4
  dan format media umum lainnya.
- Jangan mengompres atau mengubah file asli.

4. Media Preview
- Fullscreen image viewer.
- Video player dengan dukungan HTTP Range Requests.
- Navigasi next dan previous.
- Swipe pada perangkat mobile.
- Zoom foto.
- Informasi nama, ukuran, resolusi dan tanggal file.
- Buat thumbnail JPEG untuk HEIC.
- Berikan fallback download jika browser tidak mendukung
  codec video tertentu.

5. File Management
- Download file dengan kualitas asli.
- Multiple selection.
- Hapus file dengan konfirmasi.
- Jangan menghapus file otomatis dari perangkat pengguna.
- Verifikasi keberhasilan upload sebelum menandai file
  sebagai berhasil di-backup.

6. Storage Dashboard
- Total penyimpanan terpakai.
- Sisa kapasitas berdasarkan limit konfigurasi 100 GB.
- Persentase penggunaan dengan progress bar.
- Jumlah foto dan video.
- Total ukuran foto dan video secara terpisah.
- Tampilkan status koneksi S3.
- Jelaskan bahwa perhitungan hanya mencakup data bucket
  yang dapat dibaca aplikasi.

STRUKTUR OBJECT STORAGE

media/
  photos/
    2026/
      12/
        file.jpg
  videos/
    2026/
      12/
        file.mp4
  thumbnails/
  metadata/

Gunakan penamaan object yang aman dan unik untuk menghindari
file tertimpa. Pertahankan nama asli melalui metadata terpisah.
Jangan bergantung pada custom S3 metadata karena keterbatasan
Hugging Face S3 Gateway.

DESAIN UI
- Modern, minimalis, premium, clean.
- Terinspirasi Apple Photos dan Google Photos.
- Dark mode sebagai default.
- Background hitam keabu-abuan.
- Aksen warna biru.
- Gunakan SVG icons, hindari emoji.
- Responsive dan mobile-first.
- Bottom navigation pada mobile.
- Sidebar pada desktop.
- Floating upload button.
- Animasi halus dan ringan.
- Skeleton loading, empty state dan toast notification.
- Hindari terlalu banyak card dan dekorasi.
- Fokus utama pada tampilan foto dan video.
- Mendukung PWA agar bisa Add to Home Screen di iPhone.
- Jangan cache media privat melalui service worker.

PERFORMANCE
- Optimalkan agar dapat berjalan pada RAM 512 MB.
- Jangan memuat seluruh file besar ke RAM.
- Gunakan streaming dan temporary file jika diperlukan.
- Jangan melakukan listing seluruh bucket setiap request.
- Gunakan caching metadata dan pagination.
- Buat thumbnail sekali dan gunakan kembali.
- Pastikan file asli tetap aman ketika container restart.
- Jangan menjadikan filesystem lokal sebagai penyimpanan permanen.

SECURITY
- Semua bucket bersifat private.
- Kredensial hanya di backend.
- Validasi file upload.
- Proteksi path traversal, XSS dan CSRF.
- Rate limit login.
- Tambahkan .env ke .gitignore dan .dockerignore.
- Jangan mencetak secret ke log.
- Jangan membuat endpoint publik untuk mengakses media pribadi.

DELIVERABLES

Buat langsung seluruh source code yang dibutuhkan, minimal:

mycloud/
├── main.py
├── config.py
├── storage.py
├── requirements.txt
├── Dockerfile
├── .env
├── .env.example
├── .gitignore
├── .dockerignore
├── README.md
├── tests/
└── static/
    ├── index.html
    ├── login.html
    ├── style.css
    ├── app.js
    ├── manifest.json
    └── icons/

INSTRUKSI PENGERJAAN
- Langsung implementasikan source code lengkap.
- Jangan hanya memberikan contoh atau pseudocode.
- Periksa dokumentasi resmi Hugging Face sebelum implementasi S3.
- Buat kode modular, sederhana dan mudah dikembangkan.
- Gunakan bahasa Indonesia untuk antarmuka.
- Pastikan seluruh tombol dan fitur utama berfungsi.
- Lakukan pengujian lokal menggunakan mock S3 apabila
  kredensial asli belum tersedia.
- Jangan mengklaim koneksi storage berhasil sebelum diuji.
- Sertakan cara menjalankan di macOS dan deployment Docker.
- Jelaskan cara mendapatkan S3 credentials Hugging Face.
- Jika ada keterbatasan teknis, jelaskan secara jujur dan
  implementasikan solusi alternatif yang paling ringan.

Prioritaskan aplikasi yang benar-benar berfungsi, keamanan
data pribadi, efisiensi resource, dan kemudahan penggunaan.

Mulai kerjakan langsung sampai aplikasi siap dijalankan.