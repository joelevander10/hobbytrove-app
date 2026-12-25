# hobbytrove-app

Kalkulator harga dan cek file STL untuk jasa cetak 3D Hobbytrove, disetel untuk Bambu Lab X2D. App web ini bisa dipasang di layar utama HP dan jalan tanpa internet.

- `index.html`, `app.js`: tampilan dan hitungan harga
- `geo.js`: analisis STL (volume, support, dinding tipis, mesh bolong)
- `sw.js`: penyimpanan offline. Naikkan versi `V` setiap kali file lain diubah, supaya HP mengambil versi baru.

Riwayat dan pengaturan harga tersimpan di perangkat masing-masing, tidak di repo ini.

Coba di komputer: `python3 -m http.server`, lalu buka `http://localhost:8000`.
