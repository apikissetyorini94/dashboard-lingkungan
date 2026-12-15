// Vercel Serverless Function — tarik data Pengujian Air Limbah Domestik (UPT Palembang)
// langsung dari Google Sheets "Titik Penaatan - AL Domestik" tanpa terpotong Filter View sheet.
//
// Endpoint dipanggil dashboard sebagai: GET /api/air-uji

const DEFAULT_SHEET_ID = "1mkEyj_WaX37HWQ0V2Aj6U-lYiHS-pmkUmQ7uUFutxYE";
const DEFAULT_GID = "1919135371";

const MONTH_MAP = [
  { re: /^jan/i, idx: 1, short: "Jan", full: "Januari" },
  { re: /^feb/i, idx: 2, short: "Feb", full: "Februari" },
  { re: /^mar/i, idx: 3, short: "Mar", full: "Maret" },
  { re: /^apr/i, idx: 4, short: "Apr", full: "April" },
  { re: /^mei|^may/i, idx: 5, short: "Mei", full: "Mei" },
  { re: /^jun/i, idx: 6, short: "Jun", full: "Juni" },
  { re: /^jul/i, idx: 7, short: "Jul", full: "Juli" },
  { re: /^agu|^ags|^aug/i, idx: 8, short: "Ags", full: "Agustus" },
  { re: /^sep/i, idx: 9, short: "Sep", full: "September" },
  { re: /^okt|^oct/i, idx: 10, short: "Okt", full: "Oktober" },
  { re: /^nov/i, idx: 11, short: "Nov", full: "November" },
  { re: /^des|^dec/i, idx: 12, short: "Des", full: "Desember" },
];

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

function parseNum(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v == null) return null;
  const s = String(v).trim().replace(/^<\s*/, "");
  if (!s || s === "-" || s === "–") return null;
  const normalized = s.includes(",") && !s.includes(".")
    ? s.replace(",", ".")
    : s.replace(/,/g, "");
  const n = parseFloat(normalized);
  return Number.isFinite(n) ? n : null;
}

function parseBakuMutu(bmStr) {
  const s = String(bmStr || "").trim().replace(/,/g, ".");
  const range = s.match(/^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)$/);
  if (range) {
    return { type: "range", min: parseFloat(range[1]), max: parseFloat(range[2]), label: `${range[1]}–${range[2]}` };
  }
  const single = s.match(/^(\d+(?:\.\d+)?)$/);
  if (single) {
    return { type: "max", min: null, max: parseFloat(single[1]), label: `≤ ${single[1]}` };
  }
  return { type: "text", min: null, max: null, label: s || "–" };
}

function normMonth(raw) {
  const s = String(raw || "").trim();
  const hit = MONTH_MAP.find((m) => m.re.test(s));
  return hit || { idx: 99, short: s || "–", full: s || "–" };
}

function inferUltg(lokasi) {
  const s = String(lokasi || "");
  if (/kantor\s*upt|lab\s*proteksi/i.test(s)) return "Kantor UPT Palembang";
  if (/keramasan|jakabaring|bungaran|mariana|kedukan|kayu\s*agung/i.test(s)) return "ULTG Keramasan";
  if (/boom\s*baru|boombaru|seduduk|siguntang|talang\s*ratu|juaro|kota\s*(barat|timur)/i.test(s)) return "ULTG Boom Baru";
  if (/borang|tanjung\s*api|talang\s*kelapa|gandus|kenten|pdkb/i.test(s)) return "ULTG Borang";
  if (/betung|sungai\s*lilin|sekayu/i.test(s)) return "ULTG Betung";
  return "UPT Palembang";
}

function shortLokasi(lokasi) {
  const s = String(lokasi || "").trim();
  if (/kantor\s*upt\s*palembang/i.test(s)) return "Kantor UPT & Lab Proteksi";
  if (/gudang\s*boom\s*baru/i.test(s)) return "GI & Lab Minyak Boom Baru";
  if (/gudang\s*tps\s*limbah\s*b3\s*talang\s*kelapa/i.test(s)) return "TPS LB3 Talang Kelapa";
  if (/gudang\s*upt.*pdkb|gi\s*talang\s*kelapa/i.test(s)) return "GI Talang Kelapa / PDKB";
  return s;
}

function normalizeParam(p) {
  const s = String(p || "").trim();
  if (/^ph$/i.test(s)) return "pH";
  if (/^bod$/i.test(s)) return "BOD";
  if (/^cod$/i.test(s)) return "COD";
  if (/^tss$/i.test(s)) return "TSS";
  if (/amoniak|ammonia/i.test(s)) return "Amoniak";
  if (/minyak/i.test(s)) return "Minyak & Lemak";
  if (/total\s*coliform/i.test(s)) return "Total Coliform";
  if (/fecal\s*coliform/i.test(s)) return "Fecal Coliform";
  if (/klorin|chlor/i.test(s)) return "Residual Klorin";
  return s;
}

function defaultUnitForParam(param, rawUnit) {
  const u = String(rawUnit || "").trim();
  if (u && u !== "-") return u.replace(/mg\/l\b/i, "mg/L");
  if (param === "pH") return "pH";
  if (/coliform/i.test(param)) return "MPN/100mL";
  return "mg/L";
}

export default async function handler(req, res) {
  const sheetId = process.env.AIR_UJI_SPREADSHEET_ID || DEFAULT_SHEET_ID;
  const gid = process.env.AIR_UJI_GID || DEFAULT_GID;
  const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`;

  try {
    const upstream = await fetch(exportUrl, {
      redirect: "follow",
      headers: { Accept: "text/csv,text/plain,*/*" },
    });

    if (!upstream.ok) {
      return res.status(upstream.status).json({
        error: `Google Sheets menolak permintaan (HTTP ${upstream.status}).`,
        detail: "Pastikan spreadsheet dapat diakses (Anyone with the link - Viewer).",
      });
    }

    const csvText = await upstream.text();
    const matrix = parseCsv(csvText);

    // Cari baris header utama
    const headerIdx = matrix.findIndex((r) =>
      r.some((c) => /nama\s+unit\s+pelaksana/i.test(c)) &&
      r.some((c) => /parameter/i.test(c))
    );

    if (headerIdx < 0) {
      return res.status(502).json({
        error: "Header sheet 'Titik Penaatan - AL Domestik' tidak ditemukan.",
        detail: "Periksa apakah nama kolom di Google Sheets berubah.",
      });
    }

    const headers = matrix[headerIdx].map((h) => String(h || "").trim().toLowerCase());
    const colIdx = (re) => headers.findIndex((h) => re.test(h));

    const iUnit = colIdx(/nama\s+unit\s+pelaksana/);
    const iKegiatan = colIdx(/nama\s+kegiatan/);
    const iPengelolaan = colIdx(/jenis\s+pengelolaan/);
    const iTitik = colIdx(/nama\s+titik\s+penaatan/);
    const iPeriode = colIdx(/kewajiban\s+periode/);
    const iWaktu = colIdx(/waktu\s+pemantauan/);
    const iParam = colIdx(/^parameter$/);
    const iBM = colIdx(/baku\s+mutu/);
    const iSatuan = colIdx(/^satuan$/);
    const iHasil = colIdx(/hasil\s+uji/);
    const iDebit = colIdx(/debit\s+harian/);
    const iShu = colIdx(/link\s+shu/);
    const iBeban = colIdx(/beban\s+pencemar/);
    const iKet = colIdx(/keterangan/);

    const rows = [];
    for (let r = headerIdx + 1; r < matrix.length; r++) {
      const cols = matrix[r];
      if (!cols || cols.length < 10) continue;

      const unit = String(cols[iUnit] || "").trim();
      if (!/palembang/i.test(unit)) continue;

      const kegiatan = String(cols[iKegiatan] || cols[iTitik] || "").trim();
      const paramRaw = String(cols[iParam] || "").trim();
      if (!kegiatan || !paramRaw) continue;

      const param = normalizeParam(paramRaw);
      const bmRaw = String(cols[iBM] || "").trim();
      const bm = parseBakuMutu(bmRaw);
      const hasilRaw = String(cols[iHasil] || "").trim();
      const hasil = parseNum(hasilRaw);
      const m = normMonth(cols[iWaktu]);

      let status = "pending";
      if (hasil !== null) {
        if (bm.type === "range") {
          status = hasil >= bm.min && hasil <= bm.max ? "ok" : "exceed";
        } else if (bm.type === "max") {
          status = hasil <= bm.max ? "ok" : "exceed";
        } else {
          status = "ok";
        }
      }

      rows.push({
        unit,
        ultg: inferUltg(kegiatan),
        lokasi: shortLokasi(kegiatan),
        lokasiFull: kegiatan,
        pengelolaan: String(cols[iPengelolaan] || "").trim(),
        periode: String(cols[iPeriode] || "Bulanan").trim(),
        bulan: m.short,
        bulanFull: m.full,
        bulanIdx: m.idx,
        param,
        bmRaw,
        bmType: bm.type,
        bmMin: bm.min,
        bmMax: bm.max,
        bmLabel: bm.label,
        satuan: defaultUnitForParam(param, cols[iSatuan]),
        hasil,
        hasilRaw,
        debit: parseNum(cols[iDebit]),
        shu: String(cols[iShu] || "").trim(),
        beban: parseNum(cols[iBeban]),
        ket: String(cols[iKet] || "").trim(),
        status,
      });
    }

    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=900");
    return res.status(200).json({
      source: "google_sheets",
      sheetName: "Titik Penaatan - AL Domestik",
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=${gid}`,
      updatedAt: new Date().toISOString(),
      count: rows.length,
      filledCount: rows.filter((x) => x.status !== "pending").length,
      rows,
    });
  } catch (e) {
    return res.status(502).json({
      error: "Gagal mengambil data Pengujian Air dari Google Sheets.",
      detail: e.message,
    });
  }
}
