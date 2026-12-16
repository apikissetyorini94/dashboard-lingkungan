// Vercel Serverless Function — tarik data Rekap Sertifikasi & Rekap Non Sertifikasi
// khusus pegawai PLN UPT Palembang & ULTG di bawah UPT Palembang
// langsung dari Google Sheets via CSV export agar tidak terpotong Filter View.
//
// Endpoint dipanggil dashboard sebagai: GET /api/sertifikasi

const DEFAULT_SHEET_ID = "1h5VNqfGO-kuRIc7UPWqRmqqWr4twb4wMvt23tvq51-c";
const DEFAULT_GID_SERT = "614937486";     // Sheet: Rekap Sertifikasi
const DEFAULT_GID_NONSERT = "1225867531"; // Sheet: Rekap Non sertifikasi

const ULTG_PALEMBANG_RE = /ultg\s*(boom\s*baru|boombaru|borang|keramasan|betung)/i;

const MONTH_NAME_MAP = {
  januari: 1, jan: 1, january: 1,
  februari: 2, feb: 2, february: 2, pebruari: 2,
  maret: 3, mar: 3, march: 3,
  april: 4, apr: 4,
  mei: 5, may: 5,
  juni: 6, jun: 6, june: 6,
  juli: 7, jul: 7, july: 7,
  agustus: 8, agu: 8, ags: 8, august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, okt: 10, october: 10, oct: 10,
  november: 11, nov: 11, nopember: 11, nop: 11,
  desember: 12, des: 12, december: 12, dec: 12,
};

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
      if (c === '"') {
        inQuotes = true;
      } else if (c === ",") {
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
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function clean(v) {
  const s = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  if (s === "#N/A" || s === "#VALUE!" || s === "#REF!") return "";
  return s;
}

function toTitleCaseName(str) {
  const s = clean(str);
  if (!s) return "";
  return s
    .toLowerCase()
    .split(" ")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function isUptPalembang(unitKerja, subUnitKerja) {
  const u = clean(unitKerja);
  const su = clean(subUnitKerja);
  if (/upt\s*palembang/i.test(u)) return true;
  if (/upt\s*palembang/i.test(su)) return true;
  if (ULTG_PALEMBANG_RE.test(u) || ULTG_PALEMBANG_RE.test(su)) return true;
  return false;
}

function normalizeSubUnit(unitKerja, subUnitKerja) {
  const su = clean(subUnitKerja);
  if (su) {
    if (/^upt\s*palembang$/i.test(su)) return "UPT Palembang";
    if (/boom\s*baru/i.test(su)) return "ULTG Boom Baru";
    if (/borang/i.test(su)) return "ULTG Borang";
    if (/keramasan/i.test(su)) return "ULTG Keramasan";
    if (/betung/i.test(su)) return "ULTG Betung";
    return su;
  }
  return clean(unitKerja) || "UPT Palembang";
}

function parseFlexibleDate(raw) {
  const s = clean(raw);
  if (!s) return null;

  // Format: YYYY-MM-DD
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    const y = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const d = parseInt(m[3], 10);
    if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
    return null;
  }

  // Format: D/M/YYYY or DD/MM/YY or DD-MM-YYYY
  m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (m) {
    const d = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    let y = parseInt(m[3], 10);
    if (y < 100) y += 2000;
    // Buang tanggal artefak rumus Excel/Sheets seperti 30/12/1902 atau 30/12/3799
    if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
    return null;
  }

  // Format: "13 Oktober 2025", "2 October 2023", "05 Desember 2024"
  m = s.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (m) {
    const d = parseInt(m[1], 10);
    const mo = MONTH_NAME_MAP[m[2].toLowerCase()];
    const y = parseInt(m[3], 10);
    if (mo && y >= 2000 && y <= 2100 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }

  return null;
}

function classifySertStatus(berlakuIso, noSertifikat) {
  const no = clean(noSertifikat);
  if (!berlakuIso || /belum\s*terbit|dalam\s*proses|proses\s*penerbitan/i.test(no)) {
    return "Dalam Proses";
  }
  const d = new Date(`${berlakuIso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return "Dalam Proses";
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const in90 = new Date(todayUtc.getTime() + 90 * 24 * 60 * 60 * 1000);
  if (d < todayUtc) return "Kadaluarsa";
  if (d <= in90) return "Akan Berakhir";
  return "Aktif";
}

function shortSertKategori(judul) {
  const s = clean(judul);
  if (/pppa|pengendalian\s+pencemaran\s+air/i.test(s)) return "PPPA (Pencemaran Air)";
  if (/popal|operasional\s+pengolahan\s+air\s+limbah/i.test(s)) return "POPAL (Pengolahan Air Limbah)";
  if (/pppu|pengendalian\s+pencemaran\s+udara/i.test(s)) return "PPPU (Pencemaran Udara)";
  if (/manager\s+penyimpanan\s+limbah\s+b3/i.test(s)) return "Manager Penyimpanan LB3";
  if (/operator\s+penyimpanan\s+limbah\s+b3/i.test(s)) return "Operator Penyimpanan LB3";
  if (/auditor\s+energi/i.test(s)) return "Auditor Energi Bangunan";
  return s.replace(/^sertifikasi\s+/i, "").trim() || s;
}

function findHeaderRow(rows, mustInclude) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const joined = rows[i].map((c) => clean(c).toUpperCase()).join("|");
    if (mustInclude.every((kw) => joined.includes(kw))) {
      return i;
    }
  }
  return -1;
}

function colIndex(headerRow, ...candidates) {
  const norm = headerRow.map((h) => clean(h).toUpperCase());
  for (const cand of candidates) {
    const target = cand.toUpperCase();
    const exact = norm.findIndex((h) => h === target);
    if (exact >= 0) return exact;
  }
  for (const cand of candidates) {
    const target = cand.toUpperCase();
    const partial = norm.findIndex((h) => h.includes(target));
    if (partial >= 0) return partial;
  }
  return -1;
}

function parseRekapSertifikasi(csvText) {
  const rows = parseCsv(csvText);
  const hIdx = findHeaderRow(rows, ["NIP", "NAMA", "UNIT KERJA", "JUDUL DIKLAT"]);
  if (hIdx < 0) return [];
  const header = rows[hIdx];

  const cHabis = colIndex(header, "HABIS BERLAKU SERTIFIKAT", "HABIS BERLAKU");
  const cMasa = colIndex(header, "MASA BERLAKU SERTIFIKAT", "MASA BERLAKU");
  const cNip = colIndex(header, "NIP");
  const cNama = colIndex(header, "NAMA");
  const cJabatan = colIndex(header, "SEBUTAN JABATAN", "JABATAN");
  const cUnit = colIndex(header, "UNIT KERJA");
  const cSubUnit = colIndex(header, "SUB UNIT KERJA");
  const cJudul = colIndex(header, "JUDUL DIKLAT", "JUDUL");
  const cMulai = colIndex(header, "TGL MULAI", "TANGGAL MULAI");
  const cSelesai = colIndex(header, "TGL SELESAI", "TANGGAL SELESAI");
  const cPenyelenggara = colIndex(header, "PENYELENGGARA");
  const cNoSert = colIndex(header, "NO SERTIFIKAT");
  const cTglSert = colIndex(header, "TGL SERTIFIKAT", "TANGGAL SERTIFIKAT");
  const cKet = colIndex(header, "KETERANGAN");

  const dedupMap = new Map();

  for (let i = hIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r.length) continue;
    const unit = cUnit >= 0 ? clean(r[cUnit]) : "";
    const subUnitRaw = cSubUnit >= 0 ? clean(r[cSubUnit]) : "";
    if (!isUptPalembang(unit, subUnitRaw)) continue;

    const nama = toTitleCaseName(cNama >= 0 ? r[cNama] : "");
    const nip = cNip >= 0 ? clean(r[cNip]) : "";
    const judul = cJudul >= 0 ? clean(r[cJudul]) : "";
    if (!nama || !judul) continue;

    const berlakuIso = cHabis >= 0 ? parseFlexibleDate(r[cHabis]) : null;
    const tglMulaiRaw = cMulai >= 0 ? clean(r[cMulai]) : "";
    const tglSelesaiRaw = cSelesai >= 0 ? clean(r[cSelesai]) : "";
    const tglMulaiIso = parseFlexibleDate(tglMulaiRaw);
    const tglSelesaiIso = parseFlexibleDate(tglSelesaiRaw);
    const tglSertIso = cTglSert >= 0 ? parseFlexibleDate(r[cTglSert]) : null;
    const noSert = cNoSert >= 0 ? clean(r[cNoSert]) : "";
    const masaTahun = cMasa >= 0 ? (parseInt(clean(r[cMasa]), 10) || null) : null;
    const status = classifySertStatus(berlakuIso, noSert);
    const tahun = (tglMulaiIso || tglSertIso || "").slice(0, 4) || "";

    const item = {
      nama,
      nip,
      jabatan: cJabatan >= 0 ? clean(r[cJabatan]) : "",
      unitKerja: "UPT Palembang",
      subUnit: normalizeSubUnit(unit, subUnitRaw),
      judul,
      kategori: shortSertKategori(judul),
      tglMulai: tglMulaiIso || tglMulaiRaw,
      tglSelesai: tglSelesaiIso || tglSelesaiRaw,
      penyelenggara: (cPenyelenggara >= 0 ? clean(r[cPenyelenggara]) : "") || "BNSP",
      nomor: noSert || "Dalam proses penerbitan",
      tglSertifikat: tglSertIso || (cTglSert >= 0 ? clean(r[cTglSert]) : ""),
      berlaku: berlakuIso || "",
      masaTahun,
      tahun,
      status,
      keterangan: cKet >= 0 ? clean(r[cKet]) : "",
    };

    // Deduplikasi baris ganda identik (misal entri ganda Auditor Energi Bangunan di sheet sumber)
    const dedupKey = `${(nip || nama).toUpperCase()}|${judul.toUpperCase()}|${tglMulaiIso || tglMulaiRaw.toUpperCase()}`;
    const existing = dedupMap.get(dedupKey);
    if (!existing) {
      dedupMap.set(dedupKey, item);
    } else {
      // Pilih baris yang memiliki status lebih lengkap (Aktif > Dalam Proses) atau info nomor sertifikat lebih lengkap
      const score = (x) => (x.berlaku ? 4 : 0) + (x.status === "Aktif" ? 2 : 0) + (x.masaTahun ? 1 : 0);
      if (score(item) > score(existing)) {
        dedupMap.set(dedupKey, item);
      }
    }
  }

  return Array.from(dedupMap.values()).sort((a, b) => {
    const order = { Kadaluarsa: 0, "Akan Berakhir": 1, "Dalam Proses": 2, Aktif: 3 };
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    return a.nama.localeCompare(b.nama, "id");
  });
}

function parseRekapNonSertifikasi(csvText) {
  const rows = parseCsv(csvText);
  const hIdx = findHeaderRow(rows, ["NIP", "NAMA", "UNIT KERJA", "JUDUL DIKLAT"]);
  if (hIdx < 0) return [];
  const header = rows[hIdx];

  const cNip = colIndex(header, "NIP");
  const cNama = colIndex(header, "NAMA");
  const cJabatan = colIndex(header, "SEBUTAN JABATAN", "JABATAN");
  const cUnit = colIndex(header, "UNIT KERJA");
  const cSubUnit = colIndex(header, "SUB UNIT KERJA");
  const cKode = colIndex(header, "KODE DIKLAT");
  const cJudul = colIndex(header, "JUDUL DIKLAT", "JUDUL");
  const cMulai = colIndex(header, "TANGGAL MULAI", "TGL MULAI");
  const cSelesai = colIndex(header, "TANGGAL SELESAI", "TGL SELESAI");
  const cUdiklat = colIndex(header, "UDIKLAT PENYELENGGARA", "PENYELENGGARA");
  const cStatusDiklat = colIndex(header, "STATUS PELAKSANAAN DIKLAT", "STATUS");
  const cKelulusan = colIndex(header, "KELULUSAN");
  const cNoSert = colIndex(header, "NO SERTIFIKAT");
  const cTglSert = colIndex(header, "TANGGAL SERTIFIKAT", "TGL SERTIFIKAT");

  const items = [];
  const seen = new Set();

  for (let i = hIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r.length) continue;
    const unit = cUnit >= 0 ? clean(r[cUnit]) : "";
    const subUnitRaw = cSubUnit >= 0 ? clean(r[cSubUnit]) : "";
    if (!isUptPalembang(unit, subUnitRaw)) continue;

    const nama = toTitleCaseName(cNama >= 0 ? r[cNama] : "");
    const nip = cNip >= 0 ? clean(r[cNip]) : "";
    const judul = cJudul >= 0 ? clean(r[cJudul]) : "";
    if (!nama || !judul) continue;

    const tglMulaiRaw = cMulai >= 0 ? clean(r[cMulai]) : "";
    const tglSelesaiRaw = cSelesai >= 0 ? clean(r[cSelesai]) : "";
    const tglMulaiIso = parseFlexibleDate(tglMulaiRaw);
    const tglSelesaiIso = parseFlexibleDate(tglSelesaiRaw);
    const tglSertIso = cTglSert >= 0 ? parseFlexibleDate(r[cTglSert]) : null;
    const noSert = cNoSert >= 0 ? clean(r[cNoSert]) : "";
    const dalamProses = !noSert || /belum\s*terbit|dalam\s*proses|proses\s*penerbitan/i.test(noSert);
    const tahun = (tglMulaiIso || tglSelesaiIso || tglSertIso || "").slice(0, 4) || "";

    const key = `${(nip || nama).toUpperCase()}|${judul.toUpperCase()}|${tglMulaiIso || tglMulaiRaw.toUpperCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    items.push({
      nama,
      nip,
      jabatan: cJabatan >= 0 ? clean(r[cJabatan]) : "",
      unitKerja: "UPT Palembang",
      subUnit: normalizeSubUnit(unit, subUnitRaw),
      kodeDiklat: cKode >= 0 ? clean(r[cKode]) : "",
      judul,
      tglMulai: tglMulaiIso || tglMulaiRaw,
      tglSelesai: tglSelesaiIso || tglSelesaiRaw,
      penyelenggara: cUdiklat >= 0 ? clean(r[cUdiklat]) : "",
      statusPelaksanaan: (cStatusDiklat >= 0 ? clean(r[cStatusDiklat]) : "") || "Terealisasi",
      kelulusan: cKelulusan >= 0 ? clean(r[cKelulusan]) : "",
      nomor: noSert || "Dalam proses penerbitan",
      tglSertifikat: tglSertIso || (cTglSert >= 0 ? clean(r[cTglSert]) : ""),
      tahun,
      status: dalamProses ? "Dalam Proses" : "Terbit",
    });
  }

  return items.sort((a, b) => {
    const da = a.tglMulai || "";
    const db = b.tglMulai || "";
    if (db !== da) return db.localeCompare(da);
    return a.nama.localeCompare(b.nama, "id");
  });
}

export default async function handler(req, res) {
  const sheetId = process.env.SERTIFIKASI_SPREADSHEET_ID || DEFAULT_SHEET_ID;
  const gidSert = process.env.SERTIFIKASI_GID || DEFAULT_GID_SERT;
  const gidNonSert = process.env.NON_SERTIFIKASI_GID || DEFAULT_GID_NONSERT;

  const urlSert = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gidSert}`;
  const urlNonSert = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gidNonSert}`;
  const spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=${gidSert}`;

  try {
    const fetchOpts = {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; PLN-UPT-Palembang-Dashboard/1.0)",
        Accept: "text/csv,text/plain;q=0.9,*/*;q=0.8",
      },
      redirect: "follow",
    };

    const [resSert, resNonSert] = await Promise.all([
      fetch(urlSert, fetchOpts),
      fetch(urlNonSert, fetchOpts),
    ]);

    if (!resSert.ok) {
      return res.status(502).json({
        error: `Google Sheets Rekap Sertifikasi mengembalikan HTTP ${resSert.status}`,
        detail: "Pastikan akses berbagi spreadsheet diatur ke 'Siapa saja yang memiliki link dapat melihat'.",
      });
    }
    if (!resNonSert.ok) {
      return res.status(502).json({
        error: `Google Sheets Rekap Non Sertifikasi mengembalikan HTTP ${resNonSert.status}`,
        detail: "Pastikan akses berbagi spreadsheet diatur ke 'Siapa saja yang memiliki link dapat melihat'.",
      });
    }

    const [csvSert, csvNonSert] = await Promise.all([resSert.text(), resNonSert.text()]);
    if (/^\s*<!doctype\s+html/i.test(csvSert) || /^\s*<!doctype\s+html/i.test(csvNonSert)) {
      return res.status(502).json({
        error: "Spreadsheet memerlukan login Google",
        detail: "Ubah izin berbagi menjadi 'Anyone with the link — Viewer'.",
      });
    }

    const sertifikasi = parseRekapSertifikasi(csvSert);
    const nonSertifikasi = parseRekapNonSertifikasi(csvNonSert);

    const pegawaiSertSet = new Set(sertifikasi.map((x) => x.nip || x.nama.toUpperCase()));
    const pegawaiAllSet = new Set([
      ...sertifikasi.map((x) => x.nip || x.nama.toUpperCase()),
      ...nonSertifikasi.map((x) => x.nip || x.nama.toUpperCase()),
    ]);
    const subUnitSet = new Set([
      ...sertifikasi.map((x) => x.subUnit),
      ...nonSertifikasi.map((x) => x.subUnit),
    ]);

    const summary = {
      totalSertifikasi: sertifikasi.length,
      aktif: sertifikasi.filter((x) => x.status === "Aktif").length,
      akanBerakhir: sertifikasi.filter((x) => x.status === "Akan Berakhir").length,
      kadaluarsa: sertifikasi.filter((x) => x.status === "Kadaluarsa").length,
      dalamProses: sertifikasi.filter((x) => x.status === "Dalam Proses").length,
      totalNonSertifikasi: nonSertifikasi.length,
      nonSertTerbit: nonSertifikasi.filter((x) => x.status === "Terbit").length,
      nonSertProses: nonSertifikasi.filter((x) => x.status === "Dalam Proses").length,
      pegawaiTersertifikasi: pegawaiSertSet.size,
      totalPegawaiTerlatih: pegawaiAllSet.size,
      subUnits: Array.from(subUnitSet).sort((a, b) => (a === "UPT Palembang" ? -1 : b === "UPT Palembang" ? 1 : a.localeCompare(b, "id"))),
    };

    const nocache = req.query && (req.query.nocache === "1" || req.query.nocache === "true");
    res.setHeader(
      "Cache-Control",
      nocache ? "no-store, max-age=0" : "s-maxage=300, stale-while-revalidate=900"
    );
    return res.status(200).json({
      source: "google_sheets",
      spreadsheetUrl,
      sheetNames: ["Rekap Sertifikasi", "Rekap Non sertifikasi"],
      scope: "UPT Palembang & ULTG di bawah UPT Palembang",
      updatedAt: new Date().toISOString(),
      summary,
      sertifikasi,
      nonSertifikasi,
    });
  } catch (err) {
    return res.status(500).json({
      error: "Gagal menarik data Sertifikasi dari Google Sheets",
      detail: err?.message || String(err),
    });
  }
}
