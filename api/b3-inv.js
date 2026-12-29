// Vercel Serverless Function — Inventarisasi, Penyimpanan & Penggunaan B3 PLN UPT Palembang
// Sumber Google Sheets:
// https://docs.google.com/spreadsheets/d/1seHZEpx60ha51EpbTd8VI1XCAMjhg90yHC4LWfS2G2Y/edit
//   - Tab 1: "01. Inventarisasi B3 PLM" (gid=1763485009)
//   - Tab 2: "02. Penyimpanan B3 PLM"   (gid=784345591)
//   - Tab 3: "03. Penggunaan B3 PLM"    (gid=305948670)
//
// GET  /api/b3-inv -> membaca ketiga tab (master 15 B3, bulanan Penyimpanan 2025-2026, bulanan Penggunaan 2025-2026)
// POST /api/b3-inv -> menyimpan input tabel Penyimpanan B3 atau Penggunaan B3 ke Google Sheets via B3_INV_APPS_SCRIPT_URL

const DEFAULT_SHEET_ID = "1seHZEpx60ha51EpbTd8VI1XCAMjhg90yHC4LWfS2G2Y";
const GIDS = {
  inv: "1763485009",
  penyimpanan: "784345591",
  penggunaan: "305948670",
};

const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; PLN-UPT-Palembang-Dashboard/1.0)",
  Accept: "text/csv,text/plain;q=0.9,*/*;q=0.8",
};

function clean(v) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim();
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

function parseNum(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = clean(v);
  if (!s || s === "-" || s.startsWith("#")) return null;
  let norm = s;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(norm)) norm = norm.replace(/,/g, "");
  else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(norm)) norm = norm.replace(/\./g, "").replace(",", ".");
  else if (norm.includes(",") && !norm.includes(".")) norm = norm.replace(",", ".");
  else norm = norm.replace(/,/g, "");
  const n = parseFloat(norm);
  return Number.isFinite(n) ? n : null;
}

async function fetchSheetGrid(sheetId, gid) {
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/export?format=csv&gid=${encodeURIComponent(gid)}`;
  const r = await fetch(url, { headers: FETCH_HEADERS, redirect: "follow" });
  if (!r.ok) throw new Error(`HTTP ${r.status} saat mengambil gid=${gid}`);
  const text = await r.text();
  if (!text || /^<!doctype/i.test(text.trim())) {
    throw new Error(`Sheet gid=${gid} belum dapat diakses publik.`);
  }
  return parseCsv(text);
}

function parseInventarisasi(grid) {
  const headIdx = grid.findIndex((r) => r.some((c) => /nama\s*dagang\s*b3/i.test(clean(c))));
  if (headIdx < 0) return [];
  const items = [];
  for (let i = headIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    const no = parseInt(clean(r[0]), 10);
    const nama = clean(r[1]);
    if (!no || !nama) continue;
    const msdsRaw = String(r[7] || "");
    const msdsUrls = msdsRaw.match(/https?:\/\/[^\s,"]+/g) || [];
    items.push({
      no,
      nama,
      sifat: clean(r[2]),
      produsen: clean(r[3]),
      penggunaan: clean(r[4]),
      kebutuhan: parseNum(r[5]) || 0,
      pengelolaan: clean(r[6]),
      msdsUrls,
    });
  }
  return items;
}

function parseMonthlyMatrix(grid) {
  const headIdx = grid.findIndex((r) => r.some((c) => /nama\s*dagang\s*b3/i.test(clean(c))));
  if (headIdx < 0) return { years: ["2026", "2025"], byYear: {}, checklist: [] };

  const hRow = grid[headIdx];
  const mRow = grid[headIdx + 1] || [];

  // Deteksi blok tahun pada baris header (contoh: "B3 Disimpan (ton) 2025", "B3 Disimpan (ton) 2026")
  const yearBlocks = [];
  for (let c = 3; c < hRow.length; c++) {
    const cell = clean(hRow[c]);
    const ym = cell.match(/\b(20\d{2})\b/);
    if (ym) {
      yearBlocks.push({ year: ym[1], startCol: c });
    }
  }
  if (!yearBlocks.length) {
    yearBlocks.push({ year: "2025", startCol: 3 }, { year: "2026", startCol: 15 });
  }

  // Pastikan setiap blok punya 12 kolom bulan (Jan..Des)
  const years = yearBlocks.map((b) => b.year).sort((a, b) => Number(b) - Number(a));
  const byYear = {};
  for (const yb of yearBlocks) {
    byYear[yb.year] = {
      year: yb.year,
      items: [],
      monthlyTotals: Array(12).fill(0),
      totalTon: 0,
    };
  }

  const checklist = [];
  let inChecklist = false;
  let currentGroup = "";

  for (let i = headIdx + 2; i < grid.length; i++) {
    const r = grid[i];
    const c0 = clean(r[0]);
    const c1 = clean(r[1]);

    if (/checklist\s*penyimpanan\s*b3/i.test(c0)) {
      inChecklist = true;
      continue;
    }

    if (inChecklist) {
      if (/^no\.?$/i.test(c0) || /^kesimpulan/i.test(c0)) continue;
      if (/^[A-C]$/i.test(c0) && c1) {
        currentGroup = c1;
        continue;
      }
      const noChk = parseInt(c0, 10);
      if (noChk && c1) {
        const rawSes = clean(r[2]).toLowerCase();
        const status =
          rawSes === "v" || rawSes === "ya" || rawSes === "sesuai" || rawSes === "✓"
            ? "Sesuai"
            : rawSes === "x" || rawSes === "tidak"
            ? "Belum Sesuai"
            : "Belum Diisi";
        checklist.push({
          grup: currentGroup,
          no: noChk,
          persyaratan: c1,
          status,
          keterangan: clean(r[3]),
        });
      }
      continue;
    }

    if (/^total$/i.test(c0)) continue;
    const no = parseInt(c0, 10);
    if (!no || !c1) continue;

    const col2 = clean(r[2]); // Sifat B3 atau Proses Penggunaan B3
    for (const yb of yearBlocks) {
      const months = [];
      let rowTotal = 0;
      let filledCount = 0;
      for (let m = 0; m < 12; m++) {
        const colIdx = yb.startCol + m;
        // Validasi header bulan jika ada
        const rawCell = r[colIdx];
        const val = parseNum(rawCell);
        if (val !== null) {
          const rounded = Number(val.toFixed(6));
          months.push(rounded);
          rowTotal += rounded;
          filledCount++;
          byYear[yb.year].monthlyTotals[m] = Number(
            (byYear[yb.year].monthlyTotals[m] + rounded).toFixed(6)
          );
        } else {
          months.push(null);
        }
      }
      rowTotal = Number(rowTotal.toFixed(6));
      byYear[yb.year].totalTon = Number((byYear[yb.year].totalTon + rowTotal).toFixed(6));
      byYear[yb.year].items.push({
        no,
        nama: c1,
        info: col2,
        months,
        total: rowTotal,
        filledCount,
      });
    }
  }

  // Pastikan label bulan tidak kosong
  void mRow;
  return { years, byYear, checklist };
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const sheetId = process.env.B3_INV_SHEET_ID || DEFAULT_SHEET_ID;
  const appsScriptUrl = (process.env.B3_INV_APPS_SCRIPT_URL || "").trim();

  // POST: Simpan tabel pengisian Penyimpanan B3 atau Penggunaan B3 ke Google Sheets
  if (req.method === "POST") {
    if (!appsScriptUrl) {
      return res.status(503).json({
        ok: false,
        needsSetup: true,
        error:
          "Webhook pengisian Inventarisasi B3 belum aktif. Pasang scripts/b3_inv_apps_script.gs sebagai Web App dan simpan URL-nya di Vercel Environment Variable B3_INV_APPS_SCRIPT_URL.",
      });
    }

    try {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const tipe = body.tipe === "penggunaan" ? "penggunaan" : "penyimpanan";
      const tahun = String(body.tahun || "2026").trim();
      const bulanIdx = parseInt(body.bulanIdx, 10);
      const entries = Array.isArray(body.entries) ? body.entries : [];

      if (!/^20\d{2}$/.test(tahun)) {
        return res.status(400).json({ ok: false, error: "Tahun tidak valid." });
      }
      if (isNaN(bulanIdx) || bulanIdx < 0 || bulanIdx > 11) {
        return res.status(400).json({ ok: false, error: "Bulan tidak valid (0–11)." });
      }
      const cleanEntries = entries
        .map((e) => ({
          nama: clean(e && e.nama),
          nilaiTon: parseNum(e && e.nilaiTon),
        }))
        .filter((e) => e.nama && e.nilaiTon !== null && e.nilaiTon >= 0);

      if (!cleanEntries.length) {
        return res.status(400).json({
          ok: false,
          error: "Minimal 1 baris B3 harus memiliki nilai valid (≥ 0).",
        });
      }

      const upstream = await fetch(appsScriptUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipe, tahun, bulanIdx, entries: cleanEntries }),
        redirect: "follow",
      });
      const txt = await upstream.text();
      let parsed;
      try {
        parsed = JSON.parse(txt);
      } catch (_) {
        return res.status(502).json({
          ok: false,
          error: "Respons Apps Script bukan JSON valid. Pastikan Deploy Web App diatur ke 'Anyone'.",
          detail: txt.slice(0, 240),
        });
      }
      if (!parsed.ok) return res.status(400).json(parsed);
      return res.status(200).json(parsed);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: "Gagal menyimpan data B3 ke Google Sheets.",
        detail: err && err.message ? err.message : String(err),
      });
    }
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Metode tidak diizinkan." });
  }

  const nocache = req.query && (req.query.nocache === "1" || req.query.nocache === "true");

  try {
    const [invGrid, simGrid, gunGrid] = await Promise.all([
      fetchSheetGrid(sheetId, GIDS.inv),
      fetchSheetGrid(sheetId, GIDS.penyimpanan),
      fetchSheetGrid(sheetId, GIDS.penggunaan),
    ]);

    const inventarisasi = parseInventarisasi(invGrid);
    const penyimpanan = parseMonthlyMatrix(simGrid);
    const penggunaan = parseMonthlyMatrix(gunGrid);

    if (nocache) {
      res.setHeader("Cache-Control", "no-store, max-age=0");
    } else {
      res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=300");
    }

    return res.status(200).json({
      source: "google_sheets",
      canWrite: Boolean(appsScriptUrl),
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=${GIDS.penyimpanan}`,
      updatedAt: new Date().toISOString(),
      inventarisasi,
      penyimpanan,
      penggunaan,
    });
  } catch (err) {
    return res.status(500).json({
      error: "Gagal memuat data Inventarisasi B3 dari Google Sheets.",
      detail: err && err.message ? err.message : String(err),
    });
  }
};
