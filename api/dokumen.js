// Vercel Serverless Function — tarik repositori Dokumen Lingkungan & susun
// Matriks Kewajiban RKL-RPL / UKL-UPL / DPLH / DELH dari folder Google Drive resmi:
// https://drive.google.com/drive/folders/1BEoSD69IwG05aNI_16WQysmiCubynq1I
//
// Endpoint dipanggil dashboard sebagai: GET /api/dokumen

const ROOT_FOLDER_ID = "1BEoSD69IwG05aNI_16WQysmiCubynq1I";
const FALLBACK_SHEET_ID = "1Ing6kNWEhZNpviKE1PkJxEp22Y72as9B4MHD3O5Rg68";

const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; PLN-UPT-Palembang-Dashboard/1.0)",
  Accept: "text/html,text/csv,*/*;q=0.8",
};

function decodeHtml(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function parseEmbeddedDriveHtml(html) {
  const entries = [];
  const re = /<a\s+href="([^"]+)"[^>]*>[\s\S]*?<div\s+class="flip-entry-title">([^<]+)<\/div>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const url = decodeHtml(m[1]);
    const title = decodeHtml(m[2]);
    if (/^~\$/.test(title)) continue; // Abaikan file lock sementara Word
    let kind = "file";
    let id = "";
    const fm = url.match(/drive\.google\.com\/drive\/folders\/([A-Za-z0-9_-]+)/);
    const sm = url.match(/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
    const dm = url.match(/docs\.google\.com\/document\/d\/([A-Za-z0-9_-]+)/);
    const flm = url.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/);
    if (fm) {
      kind = "folder";
      id = fm[1];
    } else if (sm) {
      kind = "sheet";
      id = sm[1];
    } else if (dm) {
      kind = "doc";
      id = dm[1];
    } else if (flm) {
      kind = "file";
      id = flm[1];
    }
    const isPdf = /\.pdf$/i.test(title);
    const isReport = /(lap|bab\s*ii|pelaksanaan|evaluasi|smt|sem\s*2|rkl\s*-\s*rpl|ukl\s*-\s*upl|dplh|delh)/i.test(title);
    entries.push({ title, url, kind, id, isPdf, isReport });
  }
  return entries;
}

async function listDriveFolder(folderId) {
  try {
    const url = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
    const r = await fetch(url, { headers: FETCH_HEADERS, redirect: "follow" });
    if (!r.ok) return [];
    const html = await r.text();
    return parseEmbeddedDriveHtml(html);
  } catch (_) {
    return [];
  }
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ",") {
        row.push(field);
        field = "";
      } else if (c === "\r") {
        if (text[i + 1] === "\n") i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else if (c === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += c;
      }
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

async function fetchSheetRows(sheetId) {
  try {
    const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/export?format=csv&gid=0`;
    const r = await fetch(url, { headers: FETCH_HEADERS, redirect: "follow" });
    if (!r.ok) return [];
    const text = await r.text();
    if (!text || /^<!doctype/i.test(text.trim())) return [];
    const grid = parseCsv(text);
    const headerIdx = grid.findIndex((row) =>
      row.some((c) => /nomor\s*dokumen|judul\s*dokumen/i.test(String(c || "")))
    );
    if (headerIdx < 0) return [];
    const out = [];
    let seq = 0;
    for (let i = headerIdx + 1; i < grid.length; i++) {
      const r0 = grid[i];
      const noRaw = String(r0[0] || "").trim();
      const nomor = String(r0[1] || "").trim();
      const judul = String(r0[2] || "").trim();
      const statusProyek = String(r0[3] || "").trim();
      const statusPelaporan = String(r0[4] || "").trim();
      if (!nomor && !judul) continue;
      seq++;
      const codeNum = parseInt(noRaw, 10) || seq;
      const code = String(codeNum).padStart(2, "0");
      out.push({ code, nomor, judul, statusProyek, statusPelaporan });
    }
    return out;
  } catch (_) {
    return [];
  }
}

// Katalog terverifikasi langsung dari 16 folder & dokumen resmi pada Google Drive
// 1BEoSD69IwG05aNI_16WQysmiCubynq1I
const DOC_CATALOG = {
  "01": {
    shortName: "SUTT 70 kV Keramasan – Boom Baru",
    judul: "UKL-UPL SUTT 70 kV Keramasan – Bukit Siguntang – Talang Ratu – Seduduk Putih – Boom Baru",
    jenis: "UKL-UPL",
    noDokumen: "No. 06 Tahun 2016",
    tahun: "2016",
    wilayah: "Sumatera Selatan",
    lokasi: "Kota Palembang (GI Keramasan, Bukit Siguntang, Talang Ratu, Seduduk Putih, Boom Baru)",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "DLH Kota Palembang & DLHP Prov. Sumsel",
    kewajiban: [
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Induksi Medan Magnet & Medan Listrik",
        sumber: "Penyaluran tenaga listrik SUTT 70 kV & GI terkait",
        tolokUkur: "SNI 04-6950-2003 / WHO: ML ≤ 5 kV/m, MM ≤ 0,1 mT",
        kelola: "Jaga ruang bebas (ROW) sesuai SNI, periksa pentanahan (grounding) tower & pasang rambu bahaya tegangan tinggi",
        pantau: "Pengukuran medan magnet & listrik berkala dengan EMF Meter pada titik permukiman & GI",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Keresahan & Sosial",
        dampak: "Keresahan & Persepsi Masyarakat",
        sumber: "Operasional & pemeliharaan jaringan SUTT 70 kV di area perkotaan",
        tolokUkur: "Tidak ada keluhan/konflik sosial masyarakat sekitar ROW",
        kelola: "Sosialisasi keamanan SUTT, pencatatan & tindak lanjut keluhan warga secara musyawarah",
        pantau: "Wawancara/kuesioner masyarakat sekitar jalur & rekap log pengaduan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "K3 & Keselamatan ROW",
        dampak: "Keselamatan Kerja & Keamanan Jalur",
        sumber: "Pemeliharaan rutin tower, isolator, dan pemangkasan pohon ROW",
        tolokUkur: "Zero accident & jarak bebas konduktor terpenuhi",
        kelola: "Terapkan SOP pemeliharaan, APD lengkap, anti panjat tower, serta inspeksi ROW rutin",
        pantau: "Catatan inspeksi ROW, laporan K3 pemeliharaan, dan verifikasi rambu K3",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "02": {
    shortName: "SUTT 70 kV Seduduk Putih – Keramasan",
    judul: "UKL-UPL SUTT 70 kV Seduduk Putih – Sungai Juaro – Sungai Kedukan – Bungaran – Keramasan",
    jenis: "UKL-UPL",
    noDokumen: "No. 08 Tahun 2007",
    tahun: "2007",
    wilayah: "Sumatera Selatan",
    lokasi: "Kota Palembang (GI Seduduk Putih, Sungai Juaro, Sungai Kedukan, Bungaran, Keramasan)",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "DLH Kota Palembang & DLHP Prov. Sumsel",
    kewajiban: [
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Timbulnya Medan Magnet & Medan Listrik",
        sumber: "Operasional jaringan SUTT 70 kV & 5 Gardu Induk terkait",
        tolokUkur: "SNI 04-6950-2003 / WHO: ML ≤ 5 kV/m, MM ≤ 0,1 mT",
        kelola: "Operasi sesuai SOP, pemeliharaan tahanan pentanahan kaki tower, dan penjagaan jarak bebas vertikal/horizontal",
        pantau: "Pengukuran kuat medan listrik & magnet secara periodik pada area GI & span permukiman",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Keresahan & Sosial",
        dampak: "Persepsi & Keamanan Masyarakat Sekitar Jalur",
        sumber: "Keberadaan tower dan kawat penghantar melintasi permukiman padat",
        tolokUkur: "Nihil keluhan warga & terjaganya komunikasi dengan kelurahan setempat",
        kelola: "Penyuluhan batas aman ROW, pemasangan papan peringatan bahaya, serta koordinasi aparat kelurahan",
        pantau: "Pemantauan sosial melalui wawancara warga & pencatatan aduan masyarakat",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "03": {
    shortName: "DPLH SUTT 150 kV Sumsel – Lampung",
    judul: "DPLH SUTT 150 kV Tersebar Provinsi Sumatera Selatan & Lampung (11 Segmen UPT Palembang)",
    jenis: "DPLH",
    noDokumen: "Nomor B-5183/Dep.I/LH/2011",
    tahun: "2011",
    wilayah: "Sumatera Selatan",
    lokasi: "Palembang, Banyuasin, OKI, OKU, Prabumulih, Muara Enim, Lahat, Pagar Alam (11 segmen SUTT 150 kV)",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "KLHK, DLHP Prov. Sumsel & DLH Kab/Kota terkait",
    kewajiban: [
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Induksi Medan Listrik & Medan Elektromagnet",
        sumber: "Penyaluran SUTT 150 kV (Bukit Asam–Baturaja, Gn. Megang–Prabumulih, Simpang Tiga–Keramasan–Talang Kelapa–Betung–Kaji, Keramasan–Mariana, Lahat–Pagar Alam, Borang)",
        tolokUkur: "WHO/IRPA 1990 & SNI: ML ≤ 5 kV/m, MM ≤ 0,1 mT",
        kelola: "Pemeliharaan SUTT & GI periodik; jaga ruang bebas bebas bangunan/pohon sesuai Permen PE 01.P/47/MPE/1992 jo Kepmen 975.K/MPE/1999",
        pantau: "Pemeriksaan dengan Electromagnetic Field Radiation Tester pada segmen padat penduduk saat pemeliharaan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Keresahan & Sosial",
        dampak: "Persepsi Masyarakat Terhadap SUTT 150 kV",
        sumber: "Pengoperasian dan pemeliharaan jaringan transmisi SUTT 150 kV",
        tolokUkur: "Tidak ada/berkurangnya jumlah keluhan tertulis masyarakat permukiman terdekat",
        kelola: "Membina komunikasi aktif dengan masyarakat sekitar, menerima & menyelesaikan pengaduan secara musyawarah",
        pantau: "Pengumpulan informasi jumlah & jenis keluhan masyarakat menggunakan format pengaduan resmi",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "04": {
    shortName: "Kabel Air 70 kV Sungai Juaro – Sungai Kedukan",
    judul: "UKL-UPL & Izin Lingkungan Kabel Air 70 kV Sungai Juaro – Sungai Kedukan (Lintasan Sungai Musi)",
    jenis: "UKL-UPL",
    noDokumen: "0313/KPTS/DPMPTSP.V/2018",
    tahun: "2018",
    wilayah: "Sumatera Selatan",
    lokasi: "Kota Palembang (Lintasan Sungai Musi: GI Sungai Juaro – GI Sungai Kedukan)",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "DLHP Prov. Sumsel, DLH Kota Palembang & KSOP/Hubla Palembang",
    kewajiban: [
      {
        kategori: "Pelayaran & Kawasan Hutan",
        dampak: "Keselamatan Alur Pelayaran Sungai Musi",
        sumber: "Keberadaan & pemeliharaan kabel bawah air 70 kV melintasi Sungai Musi",
        tolokUkur: "Kepatuhan Izin Hubla Palembang & nihil insiden jangkar/gangguan pelayaran",
        kelola: "Memasang & merawat rambu peringatan lintasan kabel bawah air (dilarang lego jangkar) serta koordinasi KSOP Palembang",
        pantau: "Inspeksi visual rambu tanda bahaya di kedua tepi sungai & pencatatan insiden pelayaran",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Kualitas Air & Limbah",
        dampak: "Kualitas Air Sungai & Induksi EM Lintasan Kabel Air",
        sumber: "Operasi & pemeliharaan terminasi kabel air Sungai Juaro – Sungai Kedukan",
        tolokUkur: "Baku mutu air sungai terjaga & ML ≤ 5 kV/m, MM ≤ 0,1 mT di titik landing",
        kelola: "Jaga proteksi mekanis kabel air, cegah ceceran oli/limbah saat pemeliharaan, serta lakukan inspeksi terminasi",
        pantau: "Pengukuran medan EM pada titik landing & pemantauan kondisi perairan sekitar lintasan kabel",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "05": {
    shortName: "DELH Operasional P3B Sumatera (UPT Palembang)",
    judul: "DELH Kegiatan Operasional Penyaluran & Pusat Pengatur Beban Sumatera — Lingkup UPT Palembang",
    jenis: "DELH",
    noDokumen: "SK.6/PKTL/PDLUK/PLA.4/2/2018 & IL SK.292/Menlhk/Setjen/PLA.4/6/2018",
    tahun: "2018",
    wilayah: "Sumatera Selatan",
    lokasi: "Kantor UPT Palembang, Gudang & Lab Proteksi Seduduk Putih, Gudang Boom Baru & Talang Kelapa, TPS LB3 (133,83 m²), ULTG & GI/SUTT 70–150 kV",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "KLHK RI & DLHP Prov. Sumatera Selatan",
    kewajiban: [
      {
        kategori: "Pengelolaan Limbah B3",
        dampak: "Pengelolaan & Penyimpanan Limbah B3 Operasional",
        sumber: "Pemeliharaan GI, trafo, laboratorium proteksi, gudang & kantor ULTG/UPT",
        tolokUkur: "Diktum Kelima SK DELH: Memiliki Izin/Rintek TPS LB3 & kepatuhan PP 22/2021 (100% dikelola pihak ke-3 berizin)",
        kelola: "Simpan LB3 (oli bekas, baterai, TL, majun, kemasan B3) di TPS LB3 berizin, lengkapi simbol/label & neraca, serahkan ke pengangkut/pengolah berizin",
        pantau: "Pencatatan logsheet/neraca LB3 bulanan, manifest elektronik (Festronik), dan checklist teknis TPS LB3",
        periode: "Kontinu / 6 Bulan",
      },
      {
        kategori: "Kualitas Air & Limbah",
        dampak: "Kualitas Air Limbah Domestik & Lingkungan Kantor/GI",
        sumber: "Aktivitas perkantoran UPT/ULTG, ruang operator GI & laboratorium",
        tolokUkur: "Memenuhi baku mutu air limbah domestik (PermenLHK 68/2016) & standar udara/kebisingan",
        kelola: "Operasikan IPAL/septic tank & drainase dengan baik, lakukan uji laboratorium berkala, dan terapkan 3R sampah domestik",
        pantau: "Pengujian kualitas air limbah domestik (pH, BOD, COD, TSS, Minyak Lemak, Amoniak, Coliform) melalui lab terakreditasi",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "K3 & Keselamatan ROW",
        dampak: "Sistem Tanggap Darurat & Continuous Improvement",
        sumber: "Operasional penyaluran, gudang B3/SF6 & potensi insiden lingkungan",
        tolokUkur: "Diktum Kedua SK DELH: Sistem tanggap darurat tersedia, teruji periodik & zero pencemaran",
        kelola: "Miliki, laksanakan & evaluasi periodik SOP Tanggap Darurat (spill kit, APAR, simulasi), serta tingkatkan teknologi pengelolaan lingkungan",
        pantau: "Evaluasi simulasi tanggap darurat, inspeksi kesiapan sarana K3L, dan pelaporan semester ke KLHK & DLHP Sumsel",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "06": {
    shortName: "SUTT 150 kV Mariana – Kayu Agung – Gumawang",
    judul: "UKL-UPL SUTT 150 kV Mariana – Kayu Agung – Gumawang dan Gardu Induk Terkait",
    jenis: "UKL-UPL",
    noDokumen: "660/564/BAN.LH/I/2012 & SK Gub. 333/KPTS/BAN.LH/2013",
    tahun: "2012",
    wilayah: "Sumatera Selatan",
    lokasi: "Kab. Banyuasin (GI Mariana), Kab. OKI (GI Kayu Agung), Kab. OKU Timur (GI Gumawang) — 408 Tower / 278 km",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "DLHP Prov. Sumsel, DLH Kab. Banyuasin, OKI, OKU Timur & Dinas ESDM",
    kewajiban: [
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Timbulnya Medan Magnet & Medan Listrik",
        sumber: "Pengoperasian GI Mariana, GI Kayu Agung, GI Gumawang & jalur SUTT 150 kV",
        tolokUkur: "Standar WHO/SNI: Medan Magnet < 0,1 mT & Medan Listrik < 5 kV/m",
        kelola: "Pemberian barrier, pemasangan tanda bahaya di GI & tower, pemasangan kabel grounding sesuai iklim petir, dan koordinasi jalur pesawat Dishub",
        pantau: "Pengukuran lapangan medan magnet & listrik, pemeriksaan tanda bahaya & lampu aviasi di GI & tower permukiman",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Keresahan & Sosial",
        dampak: "Keresahan Masyarakat Sekitar Jalur SUTT",
        sumber: "Pengoperasian GI dan penyaluran energi listrik (termasuk efek korona)",
        tolokUkur: "Keresahan masyarakat diminimalisir & nihil konflik sosial",
        kelola: "Memberikan informasi transparan mengenai operasi GI & korona, serta memasang rambu bahaya di area ruang bebas",
        pantau: "Wawancara/observasi persepsi masyarakat di desa lintasan jalur SUTT 150 kV",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Keresahan & Sosial",
        dampak: "Kesempatan Kerja & Peningkatan Pendapatan",
        sumber: "Pemeliharaan dan pengawasan jaringan transmisi SUTT (±1 petugas/10 tower)",
        tolokUkur: "Terserapnya tenaga kerja lokal pengawas jalur dengan upah minimal sesuai UMR",
        kelola: "Utamakan tenaga kerja lokal, buat kontrak kerja jelas, berikan pembekalan K3 & bayar upah minimal sesuai UMR tepat waktu",
        pantau: "Verifikasi jumlah tenaga kerja lokal yang terlibat pemeliharaan ROW & wawancara tenaga kerja",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "07": {
    shortName: "SUTT 150 kV Betung – Sekayu",
    judul: "UKL-UPL Jalur SUTT 150 kV Betung – Sekayu dan Gardu Induk Terkait",
    jenis: "UKL-UPL",
    noDokumen: "660/1082/BAN.LH/I/2011 (13 Okt 2011)",
    tahun: "2011",
    wilayah: "Sumatera Selatan",
    lokasi: "Kab. Banyuasin (GI Betung) & Kab. Musi Banyuasin (GI Sekayu) — 118 Tower / ±38 km, 12 Desa",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "DLHP Prov. Sumsel, DLH Kab. Banyuasin, DLH Kab. MUBA, Dinas ESDM & Disnakertrans",
    kewajiban: [
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Medan Magnet, Medan Listrik & Ruang Bebas Vertikal",
        sumber: "Operasional penyaluran tenaga listrik SUTT 150 kV Betung – Sekayu",
        tolokUkur: "SNI 04-6950-2003: ML ≤ 5 kV/m, MM ≤ 0,1 mT; operasi sesuai SOP",
        kelola: "Operasi sesuai SOP, perbaikan tahanan pentanahan kaki tower, pemasangan jaring pengaman di crossing jalan raya & anti panjat di permukiman",
        pantau: "Pengukuran EMF Meter & grounding kaki tower di GI Betung, T.54, T.69, dan GI Sekayu setiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Keresahan & Sosial",
        dampak: "Persepsi Negatif & Kesehatan Masyarakat",
        sumber: "Keberadaan SUTT 150 kV & keterbatasan tinggi tanaman/bangunan di ROW",
        tolokUkur: "Tidak ada persepsi negatif dan keresahan masyarakat terhadap operasional SUTT",
        kelola: "Pasang papan peringatan bahaya di setiap tower, penyuluhan warga agar menanam tanaman tidak melanggar ROW & publikasikan hasil ukur EM",
        pantau: "Wawancara kuesioner warga sepanjang jalur & pengumpulan data kesehatan dari Puskesmas setempat",
        periode: "1 Tahun Sekali",
      },
    ],
  },
  "08": {
    shortName: "SUTET 275 kV Betung – Sungai Lilin – New Aur Duri",
    judul: "Addendum ANDAL & RKL-RPL SUTET 275 kV Betung – Sungai Lilin – New Aur Duri & SUTT 150 kV Sei Gelam – Aur Duri",
    jenis: "AMDAL / RKL-RPL",
    noDokumen: "SKKL 0.11.10.06 Th. 2015 & IL 02.26.06 Th. 2015 (3 Jun 2015)",
    tahun: "2015",
    wilayah: "Lintas Provinsi (Sumsel–Jambi)",
    lokasi: "GI 275 kV Betung (Banyuasin), GITET Sungai Lilin (MUBA), GI New Aur Duri (Muaro Jambi) — 297 Tower SUTET + 46 Tower SUTT",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "KLHK RI, DLHP Prov. Sumsel, DLH Prov. Jambi, DLH Kab. Banyuasin, MUBA, Muaro Jambi, ESDM & BPN",
    kewajiban: [
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Timbulnya Medan Magnet & Medan Listrik SUTET 275 kV",
        sumber: "Pengoperasian SUTET 275 kV Betung – Sungai Lilin – New Aur Duri & SUTT 150 kV",
        tolokUkur: "SNI 04-6950-2003 / WHO: ML ≤ 5 kV/m (umum) & MM ≤ 0,1 mT; ROW sesuai SNI 04-6918-2002",
        kelola: "Jaga batas ROW dari bangunan, grounding & proteksi optimal, pemagaran pondasi tower, rambu larangan masuk, dan penanaman tanaman perdu",
        pantau: "Pengukuran medan magnet & medan listrik menggunakan Electromagnetic Field Meter setiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Udara & Kebisingan",
        dampak: "Peningkatan Kebisingan Operasional Gardu Induk",
        sumber: "Pengoperasian Gardu Induk 275/150 kV (Betung, Sungai Lilin, New Aur Duri)",
        tolokUkur: "KepmenLH No. 48 Tahun 1996 tentang Baku Tingkat Kebisingan",
        kelola: "Pemagaran area sumber bising di GI dan pengoperasian peralatan sesuai SOP/SNI",
        pantau: "Pengukuran tingkat kebisingan di sekitar tapak GI Betung, GITET Sungai Lilin & GI New Aur Duri",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Pengelolaan Limbah B3",
        dampak: "Perubahan Kualitas Tanah & Penanganan Oli Bekas",
        sumber: "Pemeliharaan peralatan GI dan jalur transmisi",
        tolokUkur: "PP 150/2000 & nihil pencemaran tanah akibat ceceran oli/limbah cair",
        kelola: "Tidak membuang limbah langsung ke tanah, salurkan air drain ke sistem penampungan, kumpulkan oli bekas dalam drum tertutup rapat di TPS LB3",
        pantau: "Inspeksi berkala area penyimpanan oli bekas/TPS LB3 dan pemantauan kondisi tanah sekitar GI",
        periode: "Kontinu / 6 Bulan",
      },
      {
        kategori: "K3 & Keselamatan ROW",
        dampak: "Gangguan Keselamatan & Kesehatan Kerja (K3)",
        sumber: "Kegiatan pemeliharaan jaringan SUTET 275 kV dan Gardu Induk",
        tolokUkur: "Zero accident (nihil kecelakaan kerja) & kepatuhan UU No. 1 Tahun 1970",
        kelola: "Penerapan penuh UU 1/1970, penggunaan APD, BPJS Ketenagakerjaan & papan nomor emergency response di dekat permukiman",
        pantau: "Audit K3 pemeliharaan dan pencatatan laporan insiden kerja setiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Keresahan & Sosial",
        dampak: "Keresahan Masyarakat, Nilai Jual Tanah & Kesempatan Kerja",
        sumber: "Pengoperasian SUTET/GI serta rekrutmen tenaga pemeliharaan jalur",
        tolokUkur: "Tidak ada komplain warga; serapan tenaga kerja lokal sesuai UMR",
        kelola: "Sosialisasi EM terbuka, kerja sama aparat desa & BPN, prioritas rekrutmen lokal dengan kontrak & upah standar UMR",
        pantau: "Wawancara terstruktur & tabulasi keluhan warga sekitar GI Betung, Sungai Lilin & jalur transmisi",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "09": {
    shortName: "SKTT 150 kV Gandus – GIS Kota Barat – Kota Timur – Kenten",
    judul: "UKL-UPL SKTT 150 kV Kenten – GIS Kota Timur – GIS Kota Barat – Gandus Terinterkoneksi GI Terkait",
    jenis: "UKL-UPL",
    noDokumen: "Rekom. 660/870/DLHP/B.I/2017 & SK Gub. 603/KPTS/DLHP/2017",
    tahun: "2017",
    wilayah: "Sumatera Selatan",
    lokasi: "Kota Palembang & Kab. Banyuasin (GI Kenten, GIS Kota Timur, GIS Kota Barat, GI Gandus — 59 Joint Pit / ±30,8 km)",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "DLHP Prov. Sumsel, DLH Kota Palembang & DLH Kab. Banyuasin",
    kewajiban: [
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Timbulnya Medan Magnet & Medan Listrik GIS/SKTT",
        sumber: "Pengoperasian sistem GIS 150 kV dan kabel bawah tanah SKTT 150 kV",
        tolokUkur: "SNI 04-6950-2003: Medan Magnet ≤ 0,1 mT & Medan Listrik ≤ 5 kV/m",
        kelola: "Pengoperasian sesuai SOP, penggunaan APD petugas di GIS, dan pemasangan rambu larangan masuk bagi non-petugas",
        pantau: "Pengukuran medan magnet & listrik di GIS Kota Timur, GIS Kota Barat, GI Kenten & jalur SKTT setiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Pengelolaan Limbah B3",
        dampak: "Timbulan Limbah B3 Pemeliharaan GIS & SKTT",
        sumber: "Maintenance berkala GIS & SKTT (oli bekas, kain majun, lampu TL bekas)",
        tolokUkur: "Seluruh LB3 terkemas kedap di TPS LB3 & dikelola Pihak Ketiga berizin",
        kelola: "Menyediakan TPS LB3 di area GI/GIS, pewadahan kedap & berlabel, serta kerja sama pengangkutan/pengolahan dengan Pihak III berizin",
        pantau: "Pencatatan neraca & logsheet TPS LB3 serta verifikasi manifest setiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Keresahan & Sosial",
        dampak: "Keresahan Masyarakat & Kesempatan Kerja Operasional",
        sumber: "Pengoperasian jalur SKTT ±30,8 km & rekrutmen petugas operasional GIS",
        tolokUkur: "Nihil keresahan masyarakat & prioritas tenaga kerja lokal sesuai kualifikasi",
        kelola: "Penjelasan transparan mengenai keamanan SKTT/EM kepada warga, koordinasi aparat setempat & penyaringan kerja objektif berupah UMR",
        pantau: "Wawancara/kuesioner tenaga kerja GIS & masyarakat di sekitar jalur SKTT",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "10": {
    shortName: "SUTT 150 kV Double Phi Connection Kenten",
    judul: "UKL-UPL SUTT 150 kV Double Phi Connection Kenten dan Gardu Induk Terkait",
    jenis: "UKL-UPL",
    noDokumen: "SK Bupati Banyuasin No. 993/KPTS/BLH/2013",
    tahun: "2013",
    wilayah: "Sumatera Selatan",
    lokasi: "Kab. Banyuasin — Kel. Talang Keramat, Kec. Talang Kelapa (GI Kenten & 3 Tower / 251 m)",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "DLH Kab. Banyuasin, DLHP Prov. Sumsel & Dishub (jalur penerbangan)",
    kewajiban: [
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Medan Listrik, Medan Magnet & Kualitas Udara",
        sumber: "Operasional SUTT 150 kV Double Phi Connection & GI Kenten",
        tolokUkur: "WHO/SNI 04-6950-2003: ML ≤ 5 kV/m, MM ≤ 0,1 mT; jarak bebas SNI 04-6918-2002",
        kelola: "Pentanahan atap logam rumah, pemasangan halangan panjat, jaring pengaman, bola kuning aviasi, barrier & lampu kabel antar tower",
        pantau: "Pengukuran EMF Meter pada ketinggian 1,5 m di sekitar GI Kenten & Jl. Swadaya RT 22 serta pemantauan udara",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Kualitas Air & Limbah",
        dampak: "Penurunan Kualitas Air & Pengelolaan Limbah Padat",
        sumber: "Pengoperasian peralatan GI Kenten & aktivitas pekerja",
        tolokUkur: "Nihil pencemaran air limbah ke sungai & limbah padat terkelola (SNI 19-3242-1994)",
        kelola: "Penataan saluran drainase & settling pond air larian, penyimpanan material tertutup, larangan buang limbah ke sungai & pengangkutan ke TPA",
        pantau: "Pemantauan outlet limbah GI Kenten dan inspeksi kebersihan saluran drainase setiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "K3 & Keselamatan ROW",
        dampak: "Bahaya Kesehatan Pekerja & Keresahan Masyarakat",
        sumber: "Pemeliharaan GI/SUTT & kekhawatiran warga (termasuk jalur penerbangan)",
        tolokUkur: "Pekerja sehat (medical check-up rutin), koordinasi Dishub terjaga & nihil keluhan",
        kelola: "Pemeriksaan kesehatan berkala petugas pemeliharaan, rambu bahaya, sosialisasi korona & koordinasi Dishub terkait jalur pesawat",
        pantau: "Pemantauan kesehatan pekerja/masyarakat (1 tahun sekali) & survei persepsi warga sekitar RT 03/RT 22",
        periode: "1 Tahun Sekali",
      },
    ],
  },
  "11": {
    shortName: "SUTT & Kabel Laut (USC) 150 kV Sumsel – Bangka",
    judul: "ANDAL & RKL-RPL SUTT 150 kV dan USC/Kabel Laut 150 kV Interkoneksi Sumsel – Bangka (GI Tanjung Api-Api – GI Muntok)",
    jenis: "AMDAL / RKL-RPL",
    noDokumen: "SKKL SK.624/Menlhk/Setjen/PLA.4/11/2017 & IL SK.625/Menlhk/Setjen/PLA.4/11/2017",
    tahun: "2017",
    wilayah: "Lintas Provinsi (Sumsel–Babel)",
    lokasi: "Kab. Banyuasin (GI Tj. Api-Api – LP Tj. Carat, 60 Tower) – Kabel Laut 36,04 km – Kab. Bangka Barat (LP Muntok – GI Muntok, 32 Tower)",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "KLHK RI, DLHP Prov. Sumsel, DLH Prov. Babel, DLH Kab. Banyuasin & Bangka Barat, Dishub, KSOP/UPP & ESDM",
    kewajiban: [
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Timbulnya Medan Magnet & Medan Listrik SUTT & USC",
        sumber: "Pengoperasian SUTT 150 kV & Kabel Laut (USC) 150 kV Sumsel–Bangka",
        tolokUkur: "SNI 04-6950-2003 / WHO: ML ≤ 5 kV/m, MM ≤ 0,1 mT; ROW Permen ESDM 18/2015",
        kelola: "Shielding/tapis & arde rumah beratap seng, grounding setiap tower, arrester petir, pemagaran dekat permukiman & penanaman pohon perdu",
        pantau: "Pengukuran EMF Meter & AC Electric Field Meter di T.7, LP Muntok, T.51 & LP Tanjung Carat tiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Pelayaran & Kawasan Hutan",
        dampak: "Gangguan Alur Pelayaran Selat Bangka",
        sumber: "Pemeliharaan kabel laut (USC) 150 kV sepanjang ±36,04 km (19 turning point)",
        tolokUkur: "Nihil gangguan/kecelakaan pelayaran & kepatuhan Maklumat Pelayaran",
        kelola: "Terbitkan Maklumat Pelayaran 48 & 24 jam sebelum pekerjaan, plot rute di radar EMS, komunikasi radio VHF ship-to-ship & rambu bola/lampu kapal",
        pantau: "Pengamatan lalu lintas kapal di jalur bebas pelayaran & pencatatan laporan gangguan laut tiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Pengelolaan Limbah B3",
        dampak: "Timbulan Limbah B3 Pemeliharaan USC & Switch Station",
        sumber: "Operasi & pemeliharaan kabel laut, switch station & GI terkait",
        tolokUkur: "Amar Keempat IL SK.625: Wajib memiliki Izin TPS LB3 & kepatuhan PP 101/2014 (PP 22/2021)",
        kelola: "Operasikan sesuai SOP, kelola LB3 pada TPS LB3 berizin, terapkan 3R limbah & serahkan LB3 ke pihak ketiga berizin KLHK",
        pantau: "Observasi & perhitungan timbulan LB3 lapangan serta pencatatan neraca/manifest setiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Keresahan & Sosial",
        dampak: "Keresahan Masyarakat & Kesempatan Kerja Lokal",
        sumber: "Operasional SUTT/USC & pemeliharaan di 9 desa terdampak (Banyuasin II & Muntok)",
        tolokUkur: "Keluhan tertangani cepat, program CSR/CD berjalan & serapan tenaga lokal UMR",
        kelola: "Bentuk tim respon cepat keluhan warga, papan nomor darurat, laksanakan CSR/CD & utamakan tenaga kerja lokal berkontrak + K3",
        pantau: "Wawancara/angket masyarakat di 7 desa Kec. Banyuasin II & 2 kelurahan Kec. Muntok setiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "12": {
    shortName: "SUTT 150 kV Air Anyir – Pangkalpinang – Sungailiat",
    judul: "AMDAL / UKL-UPL SUTT 150 kV GI Air Anyir – GI Pangkalpinang – GI Sungailiat",
    jenis: "AMDAL / RKL-RPL",
    noDokumen: "SK Gub. Kep. Babel No. 188.44/302/BAPEDALDA/2005 (28 Des 2005)",
    tahun: "2005",
    wilayah: "Kep. Bangka Belitung",
    lokasi: "Kota Pangkalpinang & Kab. Bangka (GI Air Anyir, GI Pangkalpinang, GI Sungailiat — 72 Tower / 44 km)",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "Gubernur Kep. Babel, DLH Prov. Babel, DLH Kota Pangkalpinang & DLH Kab. Bangka",
    kewajiban: [
      {
        kategori: "K3 & Keselamatan ROW",
        dampak: "Penurunan Nilai Sumber Daya Lahan & Ruang Bebas (ROW)",
        sumber: "Penyaluran SUTT 150 kV (lebar ROW 2x12 m) melintasi kebun & permukiman",
        tolokUkur: "ROW aman tanpa bangunan/pohon tinggi & nihil penolakan warga atas pola tanam",
        kelola: "Inspeksi rutin jalur ROW, imbauan penanaman komoditi bertajuk rendah atau budidaya ikan air tawar & program pemberdayaan masyarakat/CSR",
        pantau: "Observasi lapangan pemanfaatan lahan bawah SUTT & wawancara warga dengan analisis persentase tiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Keresahan & Sosial",
        dampak: "Persepsi Masyarakat & Keamanan Keselamatan Operasi",
        sumber: "Kekhawatiran fisik tower/konduktor & operasi switchyard/trafo GI",
        tolokUkur: "Zero accident (nihil kecelakaan kerja/masyarakat) & menurunnya kekhawatiran warga",
        kelola: "Patroli rutin tapak & baut tower, pemangkasan pohon, perbaikan grounding & isolator, APD lengkap, rambu K3 GI & sosialisasi bahaya listrik",
        pantau: "Observasi lapangan, wawancara persepsi warga & pencatatan kinerja keselamatan kerja tiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Pengelolaan Limbah B3",
        dampak: "Penanganan Limbah Domestik, Padat & Limbah B3 GI",
        sumber: "Aktivitas operator GI & pemeliharaan catu daya/trafo (elektrolit baterai, TL, majun)",
        tolokUkur: "Limbah cair domestik terolah di kolam pengendapan & LB3 tertampung aman",
        kelola: "Salurkan limbah cair domestik ke kolam pengendapan, pisahkan sampah domestik ke TPA, dan kumpulkan LB3 (baterai, lampu TL, majun) pada wadah khusus",
        pantau: "Inspeksi pengelolaan limbah di GI Air Anyir, GI Pangkalpinang & GI Sungailiat tiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "13": {
    shortName: "SUTT 70 kV PLTU Suge – GI Dukong",
    judul: "UKL-UPL SUTT 70 kV PLTU Suge – GI Dukong (Pulau Belitung)",
    jenis: "UKL-UPL",
    noDokumen: "Rekom. Bapedalda No. 545/194/REKOM/Bapedalda/2008 & 660.1/12/UKL-UPL/2008",
    tahun: "2008",
    wilayah: "Kep. Bangka Belitung",
    lokasi: "Kab. Belitung — Kec. Badau & Tanjungpandan (GI Suge, GI Dukong — 83 Tower / 20,24 km)",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "DLH Kab. Belitung & DLH Prov. Kep. Bangka Belitung",
    kewajiban: [
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Keamanan & Ketertiban Masyarakat (Medan Listrik & Magnet)",
        sumber: "Penyaluran tenaga listrik SUTT 70 kV PLTU Suge – GI Dukong (ROW 2x7 m)",
        tolokUkur: "Rekomendasi WHO: Medan Listrik ≤ 5 kV/m & Medan Magnet ≤ 0,1 mT; nihil gejolak warga",
        kelola: "Jaga jarak andongan kawat terhadap objek di bawahnya, pemampasan pohon ROW, penanaman pohon rendah, dan penyuluhan masyarakat",
        pantau: "Pengukuran medan listrik & magnet (ME3851A) di GI Dukong, GI Suge & tower lintasan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Udara & Kebisingan",
        dampak: "Kualitas Udara Ambien & Tingkat Kebisingan GI",
        sumber: "Operasional Gardu Induk Dukong & GI Suge serta aktivitas pendukung",
        tolokUkur: "PP 22/2021 Lamp. VII (SO₂, CO, NO₂, O₃, PM10, PM2.5, TSP) & KepmenLH 48/1996 (≤ 70 dBA)",
        kelola: "Pemeliharaan preventif peralatan GI untuk mencegah kebisingan berlebih dan jaga penghijauan area GI",
        pantau: "Pengujian laboratorium terakreditasi untuk udara ambien & kebisingan di GI Dukong dan GI Suge tiap semester",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Kualitas Air & Limbah",
        dampak: "Kualitas Air Limbah Domestik & Air Tanah GI",
        sumber: "Aktivitas ruang operator/kantor GI Dukong & GI Suge serta penanganan LB3",
        tolokUkur: "Air limbah sesuai PermenLHK 68/2016 (TSS≤30, BOD≤30, COD≤100) & air bersih Permenkes 2/2023",
        kelola: "Alirkan limbah cair domestik ke kolam pengendapan sebelum ke badan air; wadah terpisah bagi sampah domestik & LB3 (baterai, TL, majun)",
        pantau: "Uji laboratorium kualitas air limbah domestik & air tanah (14 parameter) di GI Dukong & GI Suge tiap semester",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "14": {
    shortName: "SUTT 150 kV PKP – Kelapa – Muntok & PKP – Koba – Toboali",
    judul: "UKL-UPL & Izin Lingkungan SUTT 150 kV Pangkalpinang – Kelapa – Muntok & Pangkalpinang – Koba – Toboali dan GI Terkait",
    jenis: "UKL-UPL",
    noDokumen: "SK DPMPTSP Babel No. 503/10/LH/PMPTSP/2017 & Rekom. 503/09/DPMPTSP/2017",
    tahun: "2017",
    wilayah: "Kep. Bangka Belitung",
    lokasi: "Kota Pangkalpinang, Kab. Bangka Barat, Kab. Bangka Tengah & Kab. Bangka Selatan",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "KLHK, DLH Prov. Babel, DLH Kota Pangkalpinang, Kab. Bangka Barat, Bangka Tengah & Bangka Selatan",
    kewajiban: [
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Medan Magnet, Medan Listrik & Keselamatan ROW",
        sumber: "Operasional jaringan SUTT 150 kV koridor Barat (PKP–Kelapa–Muntok) & Selatan (PKP–Koba–Toboali)",
        tolokUkur: "Memenuhi standar baku mutu SNI/WHO (ML ≤ 5 kV/m, MM ≤ 0,1 mT) & ruang bebas aman",
        kelola: "Inspeksi dan pemeliharaan jalur ROW rutin, perbaikan pentanahan tower, rambu bahaya & sosialisasi keamanan jaringan",
        pantau: "Pengukuran medan EM berkala dan pendokumentasian seluruh kegiatan pengelolaan lingkungan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Pengelolaan Limbah B3",
        dampak: "Kewajiban Izin PPLH TPS LB3 & Limbah Cair",
        sumber: "Operasional & pemeliharaan Gardu Induk terkait di Pulau Bangka",
        tolokUkur: "Diktum Keempat IL 503/10/2017: Memiliki Izin TPS LB3 & pemenuhan baku mutu limbah cair",
        kelola: "Lengkapi izin/rintek penyimpanan sementara LB3, kelola limbah cair domestik sesuai baku mutu & kerja sama pihak ketiga berizin",
        pantau: "Audit pemenuhan izin PPLH, pencatatan neraca LB3 & pelaporan wajib setiap 6 bulan ke DLH Prov/Kab/Kota",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "15": {
    shortName: "SUTT 70 kV Dukong – Manggar",
    judul: "UKL-UPL SUTT 70 kV Dukong – Manggar dan Gardu Induk Terkait (Pulau Belitung)",
    jenis: "UKL-UPL",
    noDokumen: "UKL-UPL Jan 2018 (Pembaruan Rekom. 660/319/BLHD/2011)",
    tahun: "2018",
    wilayah: "Kep. Bangka Belitung",
    lokasi: "Kab. Belitung (GI Dukong, Kec. Tanjungpandan & Badau) & Kab. Belitung Timur (GI Manggar, Kec. Simpang Renggiang, Gantung, Manggar) — 387 Tower / 69,91 km",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "DLH Prov. Kep. Babel, DLH Kab. Belitung & DLH Kab. Belitung Timur",
    kewajiban: [
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Timbulnya Medan Magnet & Medan Listrik",
        sumber: "Penyaluran tenaga listrik SUTT 70 kV Dukong – Manggar (387 Tower)",
        tolokUkur: "Ambang batas aman: Medan Listrik ≤ 5 kV/m & Medan Magnet ≤ 0,1 mT",
        kelola: "Pentanahan (grounding) tiap tower, pemasangan lampu kabel antar tower, hindari jemuran/antena/talang logam di bawah SUTT",
        pantau: "Pengukuran langsung EM & wawancara warga di 3 titik pantau: GI Dukong, Desa Badau & Manggar setiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Keresahan & Sosial",
        dampak: "Keresahan Masyarakat & Kesempatan Kerja/Pendapatan",
        sumber: "Penyaluran tenaga listrik & pemeliharaan GI/SUTT (±60 tenaga kerja operasi)",
        tolokUkur: "Nihil keresahan warga; prioritas tenaga lokal sesuai UMR, K3 & jaminan kesehatan",
        kelola: "Sosialisasi EM & kompensasi ROW (Permen ESDM 38/2013 & 18/2015), koordinasi RT/RW/Kades, pengumuman lowongan terbuka & upah UMR",
        pantau: "Wawancara/kuesioner acak terhadap masyarakat & pengawas lapangan sepanjang jalur tiap 6 bulan",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Pengelolaan Limbah B3",
        dampak: "Pengelolaan Limbah B3 GI & Izin PPLH TPS LB3",
        sumber: "Pengoperasian GI Dukong & GI Manggar (lampu TL bekas, baterai bekas)",
        tolokUkur: "Bab IV UKL-UPL: Memiliki Izin TPS LB3 & 100% dikelola pihak ke-3 berizin",
        kelola: "Menyediakan TPS LB3 sesuai PermenLH 14/2013 & PP 101/2014 (PP 22/2021) serta menyerahkan LB3 ke pihak ketiga berizin",
        pantau: "Pencatatan neraca penyimpanan LB3 & pelaporan kepatuhan setiap 6 bulan ke DLH Prov/Kab",
        periode: "6 Bulan Sekali",
      },
    ],
  },
  "16": {
    shortName: "Kabel Laut Muntok – Landing Point & IPPKH",
    judul: "ANDAL, RKL-RPL & IPPKH Kawasan Hutan — Segmen Muntok – Landing Point (Interkoneksi 150 kV Sumsel – Bangka)",
    jenis: "AMDAL / RKL-RPL",
    noDokumen: "SKKL SK.624/2017, IL SK.625/2017 & IPPKH SK.833/Menlhk/Setjen/PLA.0/10/2019",
    tahun: "2019",
    wilayah: "Kep. Bangka Belitung",
    lokasi: "Kab. Bangka Barat — Kec. Muntok (Landing Point Muntok – GI Muntok & Kawasan Hutan Lindung)",
    statusOperasi: "Operasi",
    periodeLapor: "6 Bulan Sekali",
    instansi: "KLHK RI (Ditjen PKTL, Gakkum, BPKH), DLH Prov. Babel & DLH Kab. Bangka Barat",
    kewajiban: [
      {
        kategori: "Pelayaran & Kawasan Hutan",
        dampak: "Pemenuhan Kewajiban IPPKH Kawasan Hutan Lindung",
        sumber: "Tapak tower, ruang bebas SUTT 150 kV & Switch Station di kawasan hutan lindung (SK.833/2019)",
        tolokUkur: "Kepatuhan batas areal IPPKH, rehabilitasi DAS/reboisasi & nihil perambahan di luar izin",
        kelola: "Jaga batas tata areal IPPKH, laksanakan penanaman rehabilitasi DAS/hutan sesuai diktum SK.833/2019, cegah kebakaran hutan & lindungi flora-fauna",
        pantau: "Monitoring pemeliharaan tanaman rehabilitasi, patroli patok batas IPPKH & pelaporan berkala ke KLHK/BPKH",
        periode: "6 Bulan Sekali",
      },
      {
        kategori: "Medan Magnet & Listrik",
        dampak: "Kewajiban RKL-RPL Operasional Segmen Muntok – LP",
        sumber: "Operasional Switch Station Landing Point Muntok, SUTT 150 kV & transisi kabel laut",
        tolokUkur: "ML ≤ 5 kV/m, MM ≤ 0,1 mT; zero insiden lingkungan & pelaporan wajib tiap 6 bulan",
        kelola: "Laksanakan seluruh RKL-RPL (pengendalian EM, grounding, 3R limbah, TPS LB3, CSR/CD, SOP operasi & tanggap darurat)",
        pantau: "Pengukuran medan EM di LP Muntok & jalur tower, evaluasi ketaatan & pelaporan terintegrasi ke KLHK & DLH Babel",
        periode: "6 Bulan Sekali",
      },
    ],
  },
};

function inferJenisFromName(name) {
  const s = String(name || "");
  if (/\bDELH\b/i.test(s)) return "DELH";
  if (/\bDPLH\b/i.test(s)) return "DPLH";
  if (/AMDAL|ANDAL|RKL|SUTET|USC|Kabel\s*Laut|Mentok|Air\s*Anyir/i.test(s)) return "AMDAL / RKL-RPL";
  return "UKL-UPL";
}

function pickPrimaryPdf(files) {
  const pdfs = files.filter((f) => f.kind === "file" && f.isPdf);
  if (!pdfs.length) {
    const firstFile = files.find((f) => f.kind !== "folder");
    return firstFile || null;
  }
  const preferred =
    pdfs.find((f) => /bab\s*ii|pelaksanaan|rkl\s*-\s*rpl|lap\s*ukl|dplh|sk\s*delh|izin\s*lingkungan|ukl[\s-]*upl/i.test(f.title)) ||
    pdfs[0];
  return preferred;
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const rootId = (req.query && req.query.folderId) || ROOT_FOLDER_ID;
    const rootEntries = await listDriveFolder(rootId);

    const sheetEntry = rootEntries.find((e) => e.kind === "sheet");
    const sheetId = sheetEntry ? sheetEntry.id : FALLBACK_SHEET_ID;
    const docFolders = rootEntries
      .filter((e) => e.kind === "folder")
      .sort((a, b) => a.title.localeCompare(b.title, "id", { numeric: true }));

    // Scan seluruh subfolder dokumen & sheet inventarisasi secara paralel
    const [sheetRows, ...subLists] = await Promise.all([
      fetchSheetRows(sheetId),
      ...docFolders.map((f) => listDriveFolder(f.id)),
    ]);

    const sheetByCode = new Map();
    for (const sr of sheetRows) sheetByCode.set(sr.code, sr);

    const documents = [];
    const matriksKewajiban = [];
    let totalFiles = 0;

    docFolders.forEach((folder, idx) => {
      const m = folder.title.match(/^(\d{1,2})\.\s*(.+)$/);
      const code = m ? String(parseInt(m[1], 10)).padStart(2, "0") : String(idx + 1).padStart(2, "0");
      const rawTitle = m ? m[2].trim() : folder.title.trim();
      const cat = DOC_CATALOG[code] || null;
      const sr = sheetByCode.get(code) || null;
      const files = subLists[idx] || [];
      const docFiles = files.filter((x) => x.kind !== "folder");
      totalFiles += docFiles.length;

      const primary = pickPrimaryPdf(files);
      const jenis = cat ? cat.jenis : inferJenisFromName(rawTitle);
      const noDokumen = (sr && sr.nomor) || (cat && cat.noDokumen) || "Lihat Dokumen Drive";
      const judul = (cat && cat.judul) || (sr && sr.judul) || rawTitle;
      const shortName = (cat && cat.shortName) || rawTitle;
      const wilayah = (cat && cat.wilayah) || "Wilayah Kerja UPT Palembang";
      const lokasi = (cat && cat.lokasi) || rawTitle;
      const statusProyek = (sr && sr.statusProyek) || (cat && cat.statusOperasi) || "Operasi";
      const statusPelaporan = (sr && sr.statusPelaporan) || "Rutin / Semester";
      const periodeLapor = (cat && cat.periodeLapor) || "6 Bulan Sekali";
      const instansi = (cat && cat.instansi) || "DLH Provinsi / Kab-Kota terkait";

      const items = (cat && cat.kewajiban) || [
        {
          kategori: "Medan Magnet & Listrik",
          dampak: "Pengelolaan & Pemantauan Lingkungan Tahap Operasi",
          sumber: `Operasional ${shortName}`,
          tolokUkur: "Memenuhi baku mutu lingkungan & ketentuan dokumen persetujuan",
          kelola: "Laksanakan pengelolaan dampak sesuai dokumen lingkungan pada Google Drive",
          pantau: "Pemantauan berkala dan pelaporan pelaksanaan RKL-RPL/UKL-UPL tiap semester",
          periode: periodeLapor,
        },
      ];

      documents.push({
        code,
        folderId: folder.id,
        folderName: folder.title,
        folderUrl: folder.url,
        shortName,
        judul,
        jenis,
        noDokumen,
        tahun: (cat && cat.tahun) || (noDokumen.match(/(19|20)\d{2}/) || [""])[0],
        wilayah,
        lokasi,
        statusProyek,
        statusPelaporan,
        periodeLapor,
        instansi,
        kewajibanCount: items.length,
        fileCount: docFiles.length,
        primaryFile: primary
          ? { id: primary.id, title: primary.title, url: primary.url, isPdf: primary.isPdf }
          : null,
        files: files.map((x) => ({
          id: x.id,
          title: x.title,
          url: x.url,
          kind: x.kind,
          isPdf: x.isPdf,
        })),
      });

      items.forEach((kw, ki) => {
        matriksKewajiban.push({
          id: `${code}-${ki + 1}`,
          docCode: code,
          docShort: shortName,
          docJudul: judul,
          jenisDok: jenis,
          noDokumen,
          wilayah,
          lokasi,
          kategori: kw.kategori,
          dampak: kw.dampak,
          sumberDampak: kw.sumber,
          tolokUkur: kw.tolokUkur,
          upayaKelola: kw.kelola,
          upayaPantau: kw.pantau,
          periode: kw.periode || periodeLapor,
          instansi,
          statusPelaporan,
          folderUrl: folder.url,
          primaryFileId: primary && primary.isPdf ? primary.id : "",
          primaryFileTitle: primary ? primary.title : "",
          primaryFileUrl: primary ? primary.url : folder.url,
        });
      });
    });

    // Agregasi ringkasan untuk KPI & grafik
    const countMap = (arr, fn) => {
      const m = {};
      arr.forEach((x) => {
        const k = fn(x) || "Lainnya";
        m[k] = (m[k] || 0) + 1;
      });
      return Object.entries(m)
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count);
    };

    const summary = {
      totalDokumen: documents.length,
      totalFiles,
      totalKewajiban: matriksKewajiban.length,
      byJenis: countMap(documents, (d) => d.jenis),
      byWilayah: countMap(documents, (d) => d.wilayah),
      byKategori: countMap(matriksKewajiban, (m) => m.kategori),
    };

    const nocache = req.query && (req.query.nocache === "1" || req.query.nocache === "true");
    res.setHeader(
      "Cache-Control",
      nocache ? "no-store, max-age=0" : "s-maxage=600, stale-while-revalidate=1800"
    );

    return res.status(200).json({
      source: "google_drive",
      updatedAt: new Date().toISOString(),
      folderId: rootId,
      folderUrl: `https://drive.google.com/drive/folders/${rootId}`,
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit`,
      summary,
      documents,
      matriksKewajiban,
    });
  } catch (err) {
    return res.status(500).json({
      error: "Gagal menarik data Dokumen Lingkungan dari Google Drive.",
      detail: err?.message || String(err),
    });
  }
}
