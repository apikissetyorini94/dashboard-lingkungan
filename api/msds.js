// Vercel Serverless Function — tarik data Dokumentasi MSDS & Simbol B3
// langsung dari Google Drive Folder: https://drive.google.com/drive/folders/1uuq1nrO53UdSIElmG9iV6FWcIQ8-tdcs
// serta mendukung pembuatan folder 2027 & upload dokumentasi MSDS 2027 via Google Apps Script.
//
// GET  /api/msds -> memindai folder tahun (2024, 2025, 2026, 2027, ...) + membaca Sheet Responses tiap tahun
// POST /api/msds -> meneruskan inisialisasi folder 2027 / upload foto & PDF MSDS 2027 ke MSDS_APPS_SCRIPT_URL

const DEFAULT_ROOT_FOLDER_ID = "1uuq1nrO53UdSIElmG9iV6FWcIQ8-tdcs";
const B3_INV_SHEET_ID = "1seHZEpx60ha51EpbTd8VI1XCAMjhg90yHC4LWfS2G2Y";
const B3_INV_GIDS = { inv: "1763485009", penyimpanan: "784345591", penggunaan: "305948670" };
const SF6_SHEET_ID = "17LeOkQ-0G2BCLw92e5y6y4tpiELoHS55AC23Xb5ENx0";
const SF6_TABS = [
  { ultg: "ULTG Keramasan", sheet: "Keramasan", gid: "0" },
  { ultg: "ULTG Borang", sheet: "Borang", gid: "913240738" },
  { ultg: "ULTG Boom Baru", sheet: "Boombaru", gid: "750034443" },
  { ultg: "ULTG Betung", sheet: "Betung", gid: "1479470438" },
  { ultg: "ULTG Bangka", sheet: "Bangka", gid: "184040148" },
  { ultg: "ULTG Belitung", sheet: "Belitung", gid: "1874881744" },
];

// Master daftar 21 Gardu Induk (4 ULTG) PLN UPT Palembang sesuai rekap resmi MSDS
const MASTER_GI = [
  { ultg: "ULTG Keramasan", gi: "GI Keramasan" },
  { ultg: "ULTG Keramasan", gi: "GI Bungaran" },
  { ultg: "ULTG Keramasan", gi: "GI New Jakabaring" },
  { ultg: "ULTG Keramasan", gi: "GI Sungai Kedukan" },
  { ultg: "ULTG Keramasan", gi: "GI Mariana" },
  { ultg: "ULTG Keramasan", gi: "GI Kayu Agung" },
  { ultg: "ULTG Boom Baru", gi: "GI Boom Baru" },
  { ultg: "ULTG Boom Baru", gi: "GI Sungai Juaro" },
  { ultg: "ULTG Boom Baru", gi: "GI Seduduk Putih" },
  { ultg: "ULTG Boom Baru", gi: "GI Talang Ratu" },
  { ultg: "ULTG Boom Baru", gi: "GI Bukit Siguntang" },
  { ultg: "ULTG Boom Baru", gi: "GIS Kota Timur" },
  { ultg: "ULTG Borang", gi: "GI Borang" },
  { ultg: "ULTG Borang", gi: "GI Talang Kelapa" },
  { ultg: "ULTG Borang", gi: "GI Kenten" },
  { ultg: "ULTG Borang", gi: "GI Gandus" },
  { ultg: "ULTG Borang", gi: "GI Tanjung Api Api" },
  { ultg: "ULTG Borang", gi: "GIS Kota Barat" },
  { ultg: "ULTG Betung", gi: "GI/TET Betung" },
  { ultg: "ULTG Betung", gi: "GI Sungai Lilin" },
  { ultg: "ULTG Betung", gi: "GI Sekayu" },
];

const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; PLN-UPT-Palembang-Dashboard/1.0)",
  Accept: "text/html,text/csv,application/json;q=0.9,*/*;q=0.8",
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
    let kind = "file";
    let id = "";
    const fm = url.match(/drive\.google\.com\/drive\/folders\/([A-Za-z0-9_-]+)/);
    const sm = url.match(/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
    const frm = url.match(/docs\.google\.com\/forms\/d\/([A-Za-z0-9_-]+)/);
    const flm = url.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/);
    if (fm) {
      kind = "folder";
      id = fm[1];
    } else if (sm) {
      kind = "sheet";
      id = sm[1];
    } else if (frm) {
      kind = "form";
      id = frm[1];
    } else if (flm) {
      kind = "file";
      id = flm[1];
    }
    entries.push({ title, url, kind, id });
  }
  return entries;
}

async function listDriveFolder(folderId) {
  const url = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
  const r = await fetch(url, { headers: FETCH_HEADERS, redirect: "follow" });
  if (!r.ok) return [];
  const html = await r.text();
  return parseEmbeddedDriveHtml(html);
}

function normUltg(raw) {
  const s = String(raw || "").replace(/^\d+\.\s*/, "").replace(/\s+/g, " ").trim();
  if (/keramasan/i.test(s)) return "ULTG Keramasan";
  if (/boom\s*baru|boombaru/i.test(s)) return "ULTG Boom Baru";
  if (/borang/i.test(s)) return "ULTG Borang";
  if (/betung/i.test(s)) return "ULTG Betung";
  return s || "UPT Palembang";
}

function normGiKey(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/gi\/tet|gitet|gispat|gis|gi\b/g, "")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function matchMasterGi(rawGi, rawUltg) {
  const key = normGiKey(rawGi);
  if (key) {
    const exact = MASTER_GI.find((m) => normGiKey(m.gi) === key);
    if (exact) return { ultg: exact.ultg, gi: exact.gi };
    const partial = MASTER_GI.find((m) => {
      const mk = normGiKey(m.gi);
      return mk.includes(key) || key.includes(mk);
    });
    if (partial) return { ultg: partial.ultg, gi: partial.gi };
  }
  return {
    ultg: normUltg(rawUltg),
    gi: String(rawGi || "").replace(/\s+/g, " ").trim() || "–",
  };
}

function extractUrls(raw) {
  const s = String(raw || "");
  const ms = s.match(/https?:\/\/[^\s,"']+/g);
  return ms ? Array.from(new Set(ms)) : [];
}

function parseTimestampIso(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  // Format Google Forms: M/D/YYYY H:mm:ss
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const mo = String(parseInt(m[1], 10)).padStart(2, "0");
    const d = String(parseInt(m[2], 10)).padStart(2, "0");
    const y = m[3];
    const hh = String(parseInt(m[4] || "0", 10)).padStart(2, "0");
    const mm = String(parseInt(m[5] || "0", 10)).padStart(2, "0");
    return `${y}-${mo}-${d} ${hh}:${mm}`;
  }
  return s;
}

function parseResponsesCsv(csvText, year) {
  const rows = parseCsv(csvText);
  if (rows.length < 2) return [];
  const header = rows[0].map((c) => String(c || "").trim().toUpperCase());

  const cTs = header.findIndex((h) => h.includes("TIMESTAMP") || h.includes("TANGGAL"));
  const cUltg = header.findIndex((h) => h === "ULTG");
  const cGi = header.findIndex((h) => h.includes("GARDU") || h === "NAMA GI" || h === "GI");
  const cFoto = header.findIndex((h) => h.includes("DOKUMENTASI") || h.includes("FOTO") || h.includes("MSDS"));
  const cKet = header.findIndex((h) => h.includes("KETERANGAN") || h.includes("CATATAN"));

  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r.length) continue;
    const rawTs = cTs >= 0 ? String(r[cTs] || "").trim() : "";
    const rawUltg = cUltg >= 0 ? String(r[cUltg] || "").trim() : "";
    const rawGi = cGi >= 0 ? String(r[cGi] || "").trim() : "";
    const rawFoto = cFoto >= 0 ? String(r[cFoto] || "").trim() : "";
    const rawKet = cKet >= 0 ? String(r[cKet] || "").trim() : "";

    if (!rawGi && !rawFoto) continue;
    const urls = extractUrls(rawFoto);
    const matched = matchMasterGi(rawGi, rawUltg);

    out.push({
      year: String(year),
      timestamp: rawTs,
      tanggalIso: parseTimestampIso(rawTs),
      ultg: matched.ultg,
      gi: matched.gi,
      giRaw: rawGi,
      urls,
      fileCount: urls.length,
      keterangan: rawKet,
    });
  }
  return out;
}

function buildYearSummary(year, meta, records) {
  const giMap = new Map();
  for (const m of MASTER_GI) {
    giMap.set(m.gi, {
      ultg: m.ultg,
      gi: m.gi,
      status: "Belum Upload",
      uploads: 0,
      fileCount: 0,
      lastTimestamp: "",
      urls: [],
      keterangan: "",
    });
  }

  for (const rec of records) {
    if (!giMap.has(rec.gi)) {
      giMap.set(rec.gi, {
        ultg: rec.ultg,
        gi: rec.gi,
        status: "Belum Upload",
        uploads: 0,
        fileCount: 0,
        lastTimestamp: "",
        urls: [],
        keterangan: "",
      });
    }
    const item = giMap.get(rec.gi);
    item.status = "Sudah Upload";
    item.uploads += 1;
    item.fileCount += rec.fileCount || rec.urls.length;
    item.urls = Array.from(new Set([...item.urls, ...rec.urls]));
    if (!item.lastTimestamp || (rec.tanggalIso && rec.tanggalIso >= item.lastTimestamp)) {
      item.lastTimestamp = rec.tanggalIso || rec.timestamp;
    }
    if (rec.keterangan) item.keterangan = rec.keterangan;
  }

  const giStatus = Array.from(giMap.values());
  const uploadedCount = giStatus.filter((x) => x.status === "Sudah Upload").length;
  const missingList = giStatus.filter((x) => x.status !== "Sudah Upload");
  const totalFiles = records.reduce((s, r) => s + (r.fileCount || r.urls.length), 0);

  return {
    year: String(year),
    folderId: meta.folderId || "",
    folderUrl: meta.folderUrl || "",
    filesFolderUrl: meta.filesFolderUrl || "",
    sheetUrl: meta.sheetUrl || "",
    formUrl: meta.formUrl || "",
    exists: meta.exists !== false,
    totalMasterGi: MASTER_GI.length,
    uploadedGi: uploadedCount,
    missingGi: missingList.length,
    pct: MASTER_GI.length ? Math.round((uploadedCount / MASTER_GI.length) * 100) : 0,
    totalSubmissions: records.length,
    totalFiles,
    giStatus,
    records: [...records].sort((a, b) => (b.tanggalIso || "").localeCompare(a.tanggalIso || "")),
  };
}

async function fetchYearDataFromDrive(yearEntry) {
  const children = await listDriveFolder(yearEntry.id);
  const sheetEntry =
    children.find((c) => c.kind === "sheet" && /response/i.test(c.title)) ||
    children.find((c) => c.kind === "sheet");
  const formEntry = children.find((c) => c.kind === "form");
  const filesFolderEntry =
    children.find((c) => c.kind === "folder" && new RegExp(yearEntry.title, "i").test(c.title)) ||
    children.find((c) => c.kind === "folder" && /file\s*response/i.test(c.title)) ||
    children.find((c) => c.kind === "folder");

  let records = [];
  if (sheetEntry && sheetEntry.id) {
    try {
      const csvUrl = `https://docs.google.com/spreadsheets/d/${sheetEntry.id}/export?format=csv`;
      const cr = await fetch(csvUrl, { headers: FETCH_HEADERS, redirect: "follow" });
      if (cr.ok) {
        const csvText = await cr.text();
        if (!/^\s*<!doctype\s+html/i.test(csvText)) {
          records = parseResponsesCsv(csvText, yearEntry.title);
        }
      }
    } catch (_) {
      // ignore individual sheet error
    }
  }

  return buildYearSummary(
    yearEntry.title,
    {
      folderId: yearEntry.id,
      folderUrl: yearEntry.url,
      filesFolderUrl: filesFolderEntry ? filesFolderEntry.url : yearEntry.url,
      sheetUrl: sheetEntry ? sheetEntry.url : "",
      formUrl: formEntry ? formEntry.url : "",
      exists: true,
    },
    records
  );
}

async function fetch2027FromAppsScript(appsScriptUrl) {
  try {
    const sep = appsScriptUrl.includes("?") ? "&" : "?";
    const r = await fetch(`${appsScriptUrl}${sep}action=status`, {
      headers: FETCH_HEADERS,
      redirect: "follow",
    });
    if (!r.ok) return null;
    const text = await r.text();
    const json = JSON.parse(text);
    if (!json || !json.ok) return null;

    const records = (json.rows || []).map((row) => {
      const urls = extractUrls(row.urlsRaw);
      const matched = matchMasterGi(row.gi, row.ultg);
      return {
        year: "2027",
        timestamp: row.timestamp || "",
        tanggalIso: parseTimestampIso(row.timestamp || ""),
        ultg: matched.ultg,
        gi: matched.gi,
        giRaw: row.gi || "",
        urls,
        fileCount: urls.length,
        keterangan: row.keterangan || "",
      };
    });

    return buildYearSummary(
      "2027",
      {
        folderId: json.folder2027Id || "",
        folderUrl: json.folder2027Url || "",
        filesFolderUrl: json.filesFolderUrl || "",
        sheetUrl: json.sheetUrl || "",
        formUrl: "",
        exists: true,
      },
      records
    );
  } catch (_) {
    return null;
  }
}

function cleanB3(v) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim();
}

function parseNumB3(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = cleanB3(v);
  if (!s || s === "-" || s.startsWith("#")) return null;
  let norm = s;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(norm)) norm = norm.replace(/,/g, "");
  else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(norm)) norm = norm.replace(/\./g, "").replace(",", ".");
  else if (norm.includes(",") && !norm.includes(".")) norm = norm.replace(",", ".");
  else norm = norm.replace(/,/g, "");
  const n = parseFloat(norm);
  return Number.isFinite(n) ? n : null;
}

async function fetchB3InvGrid(sheetId, gid) {
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/export?format=csv&gid=${encodeURIComponent(gid)}`;
  const r = await fetch(url, { headers: FETCH_HEADERS, redirect: "follow" });
  if (!r.ok) throw new Error(`HTTP ${r.status} saat mengambil gid=${gid}`);
  const text = await r.text();
  if (!text || /^<!doctype/i.test(text.trim())) {
    throw new Error(`Sheet gid=${gid} belum dapat diakses publik.`);
  }
  return parseCsv(text);
}

function parseB3Inventarisasi(grid) {
  const headIdx = grid.findIndex((r) => r.some((c) => /nama\s*dagang\s*b3/i.test(cleanB3(c))));
  if (headIdx < 0) return [];
  const items = [];
  for (let i = headIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    const no = parseInt(cleanB3(r[0]), 10);
    const nama = cleanB3(r[1]);
    if (!no || !nama) continue;
    const msdsRaw = String(r[7] || "");
    const msdsUrls = msdsRaw.match(/https?:\/\/[^\s,"]+/g) || [];
    items.push({
      no,
      nama,
      sifat: cleanB3(r[2]),
      produsen: cleanB3(r[3]),
      penggunaan: cleanB3(r[4]),
      kebutuhan: parseNumB3(r[5]) || 0,
      pengelolaan: cleanB3(r[6]),
      msdsUrls,
    });
  }
  return items;
}

function parseB3MonthlyMatrix(grid) {
  const headIdx = grid.findIndex((r) => r.some((c) => /nama\s*dagang\s*b3/i.test(cleanB3(c))));
  if (headIdx < 0) return { years: ["2026", "2025"], byYear: {}, checklist: [] };

  const hRow = grid[headIdx];
  const yearBlocks = [];
  for (let c = 3; c < hRow.length; c++) {
    const ym = cleanB3(hRow[c]).match(/\b(20\d{2})\b/);
    if (ym) yearBlocks.push({ year: ym[1], startCol: c });
  }
  if (!yearBlocks.length) {
    yearBlocks.push({ year: "2025", startCol: 3 }, { year: "2026", startCol: 15 });
  }

  const years = yearBlocks.map((b) => b.year).sort((a, b) => Number(b) - Number(a));
  const byYear = {};
  for (const yb of yearBlocks) {
    byYear[yb.year] = { year: yb.year, items: [], monthlyTotals: Array(12).fill(0), totalTon: 0 };
  }

  const checklist = [];
  let inChecklist = false;
  let currentGroup = "";

  for (let i = headIdx + 2; i < grid.length; i++) {
    const r = grid[i];
    const c0 = cleanB3(r[0]);
    const c1 = cleanB3(r[1]);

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
        const rawSes = cleanB3(r[2]).toLowerCase();
        const status =
          rawSes === "v" || rawSes === "ya" || rawSes === "sesuai" || rawSes === "✓"
            ? "Sesuai"
            : rawSes === "x" || rawSes === "tidak"
            ? "Belum Sesuai"
            : "Belum Diisi";
        checklist.push({ grup: currentGroup, no: noChk, persyaratan: c1, status, keterangan: cleanB3(r[3]) });
      }
      continue;
    }

    if (/^total$/i.test(c0)) continue;
    const no = parseInt(c0, 10);
    if (!no || !c1) continue;

    const col2 = cleanB3(r[2]);
    for (const yb of yearBlocks) {
      const months = [];
      let rowTotal = 0;
      let filledCount = 0;
      for (let m = 0; m < 12; m++) {
        const val = parseNumB3(r[yb.startCol + m]);
        if (val !== null) {
          const rounded = Number(val.toFixed(6));
          months.push(rounded);
          rowTotal += rounded;
          filledCount++;
          byYear[yb.year].monthlyTotals[m] = Number((byYear[yb.year].monthlyTotals[m] + rounded).toFixed(6));
        } else {
          months.push(null);
        }
      }
      rowTotal = Number(rowTotal.toFixed(6));
      byYear[yb.year].totalTon = Number((byYear[yb.year].totalTon + rowTotal).toFixed(6));
      byYear[yb.year].items.push({ no, nama: c1, info: col2, months, total: rowTotal, filledCount });
    }
  }
  return { years, byYear, checklist };
}

async function handleB3Inv(req, res) {
  const sheetId = process.env.B3_INV_SHEET_ID || B3_INV_SHEET_ID;
  const appsScriptUrl = (process.env.B3_INV_APPS_SCRIPT_URL || "").trim();

  if (req.method === "POST") {
    if (!appsScriptUrl) {
      return res.status(503).json({
        ok: false,
        needsSetup: true,
        error: "Webhook pengisian Inventarisasi B3 belum aktif. Tambahkan Vercel Environment Variable B3_INV_APPS_SCRIPT_URL lalu Redeploy.",
      });
    }
    try {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const tipe = body.tipe === "penggunaan" ? "penggunaan" : "penyimpanan";
      const tahun = String(body.tahun || "2026").trim();
      const bulanIdx = parseInt(body.bulanIdx, 10);
      const entries = Array.isArray(body.entries) ? body.entries : [];

      if (!/^20\d{2}$/.test(tahun)) return res.status(400).json({ ok: false, error: "Tahun tidak valid." });
      if (isNaN(bulanIdx) || bulanIdx < 0 || bulanIdx > 11) return res.status(400).json({ ok: false, error: "Bulan tidak valid (0–11)." });
      const cleanEntries = entries
        .map((e) => ({ nama: cleanB3(e && e.nama), nilaiTon: parseNumB3(e && e.nilaiTon) }))
        .filter((e) => e.nama && e.nilaiTon !== null && e.nilaiTon >= 0);
      if (!cleanEntries.length) {
        return res.status(400).json({ ok: false, error: "Minimal 1 baris B3 harus memiliki nilai valid (≥ 0)." });
      }

      const upstream = await fetch(appsScriptUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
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
        detail: err?.message || String(err),
      });
    }
  }

  const nocache = req.query && (req.query.nocache === "1" || req.query.nocache === "true");
  try {
    const [invGrid, simGrid, gunGrid] = await Promise.all([
      fetchB3InvGrid(sheetId, B3_INV_GIDS.inv),
      fetchB3InvGrid(sheetId, B3_INV_GIDS.penyimpanan),
      fetchB3InvGrid(sheetId, B3_INV_GIDS.penggunaan),
    ]);

    res.setHeader("Cache-Control", nocache ? "no-store, max-age=0" : "s-maxage=120, stale-while-revalidate=300");
    return res.status(200).json({
      source: "google_sheets",
      canWrite: Boolean(appsScriptUrl),
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=${B3_INV_GIDS.penyimpanan}`,
      updatedAt: new Date().toISOString(),
      inventarisasi: parseB3Inventarisasi(invGrid),
      penyimpanan: parseB3MonthlyMatrix(simGrid),
      penggunaan: parseB3MonthlyMatrix(gunGrid),
    });
  } catch (err) {
    return res.status(500).json({
      error: "Gagal memuat data Inventarisasi B3 dari Google Sheets.",
      detail: err?.message || String(err),
    });
  }
}

function extractYearFromText(txt) {
  const m = String(txt || "").match(/\b(20\d{2})\b/);
  return m ? m[1] : "";
}

function parseSf6TabGrid(grid, tabInfo) {
  const tabung = [];
  const bocor = [];
  const gudang = [];
  const pembelian = [];
  let sec = 0;

  for (let i = 0; i < grid.length; i++) {
    const r = grid[i];
    const c0 = cleanB3(r[0]);
    const c1 = cleanB3(r[1]);
    const lineJoined = r.map((x) => cleanB3(x)).join(" ");

    if (/^1\.\s*jumlah\s*tabung/i.test(c0)) { sec = 1; continue; }
    if (/^2\.\s*jumlah\s*alat.*bocor/i.test(c0)) { sec = 2; continue; }
    if (/^3\.\s*jumlah\s*alat.*gudang/i.test(c0)) { sec = 3; continue; }
    if (/^[45]\.\s*pembelian/i.test(c0)) { sec = 4; continue; }

    // Lewati baris header, catatan bintang, atau sub-header dimensi
    if (!sec) continue;
    if (/^\*/.test(c0) || /^no\.?$/i.test(c0) || /tinggi\s*\(m\)/i.test(lineJoined) || /data\s*tidak\s*wajib/i.test(lineJoined)) {
      continue;
    }

    if (sec === 1) {
      const lokasi = c1;
      const noSeri = cleanB3(r[2]);
      const noId = cleanB3(r[3]);
      const tekanan = parseNumB3(r[4]);
      const tinggi = parseNumB3(r[5]);
      const diameter = parseNumB3(r[6]);
      const luas = parseNumB3(r[7]);
      const volume = parseNumB3(r[8]);
      const berat = parseNumB3(r[9]);
      const ket = cleanB3(r[10]);
      if (!lokasi && !noSeri && !noId && tekanan === null && berat === null && !ket) continue;
      tabung.push({
        ultg: tabInfo.ultg,
        sheet: tabInfo.sheet,
        no: parseInt(c0, 10) || tabung.length + 1,
        lokasi: lokasi || "–",
        noSeri,
        noId,
        tekanan,
        tinggi,
        diameter,
        luas,
        volume,
        berat,
        keterangan: ket,
        tahun: extractYearFromText(lokasi + " " + ket),
      });
    } else if (sec === 2) {
      const lokasi = c1;
      const waktu = cleanB3(r[2]);
      const noSeri = cleanB3(r[3]);
      const jenisAlat = cleanB3(r[4]);
      const tekSebelum = parseNumB3(r[5]);
      const tekSesudah = parseNumB3(r[6]);
      let selisih = parseNumB3(r[7]);
      if (selisih === null && tekSebelum !== null && tekSesudah !== null) {
        selisih = Number((tekSesudah - tekSebelum).toFixed(3));
      }
      const tinggi = parseNumB3(r[8]);
      const diameter = parseNumB3(r[9]);
      const luas = parseNumB3(r[10]);
      const volume = parseNumB3(r[11]);
      const berat = parseNumB3(r[12]);
      const ket = cleanB3(r[13]);
      if (!lokasi && !waktu && !jenisAlat && tekSebelum === null && tekSesudah === null) continue;
      bocor.push({
        ultg: tabInfo.ultg,
        sheet: tabInfo.sheet,
        no: parseInt(c0, 10) || bocor.length + 1,
        lokasi: lokasi || "–",
        waktu,
        tahun: extractYearFromText(waktu),
        noSeri,
        jenisAlat: jenisAlat || "–",
        tekSebelum,
        tekSesudah,
        selisih,
        tinggi,
        diameter,
        luas,
        volume,
        berat,
        keterangan: ket,
      });
    } else if (sec === 3) {
      const lokasi = c1;
      const noSeri = cleanB3(r[2]);
      const jenisAlat = cleanB3(r[3]);
      const mengandung = cleanB3(r[4]);
      if (!lokasi && !noSeri && !jenisAlat && !mengandung) continue;
      gudang.push({
        ultg: tabInfo.ultg,
        sheet: tabInfo.sheet,
        no: parseInt(c0, 10) || gudang.length + 1,
        lokasi: lokasi || "–",
        noSeri,
        jenisAlat: jenisAlat || "–",
        mengandung: mengandung || "Ya",
      });
    } else if (sec === 4) {
      const jumlah = c1;
      const waktu = cleanB3(r[2]);
      if (!jumlah && !waktu) continue;
      pembelian.push({
        ultg: tabInfo.ultg,
        sheet: tabInfo.sheet,
        no: parseInt(c0, 10) || pembelian.length + 1,
        jumlah,
        waktu,
        tahun: extractYearFromText(waktu),
      });
    }
  }

  return { tabung, bocor, gudang, pembelian };
}

async function handleSf6(req, res) {
  const sheetId = process.env.SF6_SHEET_ID || SF6_SHEET_ID;
  const appsScriptUrl = (process.env.SF6_APPS_SCRIPT_URL || "").trim();

  if (req.method === "POST") {
    if (!appsScriptUrl) {
      return res.status(503).json({
        ok: false,
        needsSetup: true,
        error: "Webhook pengisian SF6 belum aktif. Pasang scripts/sf6_apps_script.gs sebagai Web App dan simpan URL-nya pada Vercel Environment Variable SF6_APPS_SCRIPT_URL.",
      });
    }
    try {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const ultgSheet = cleanB3(body.sheet || body.ultg);
      const bagian = cleanB3(body.bagian || "bocor").toLowerCase();
      if (!ultgSheet) return res.status(400).json({ ok: false, error: "ULTG tujuan wajib dipilih." });

      const upstream = await fetch(appsScriptUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ ...body, sheet: ultgSheet, bagian }),
        redirect: "follow",
      });
      const txt = await upstream.text();
      let parsed;
      try {
        parsed = JSON.parse(txt);
      } catch (_) {
        return res.status(502).json({
          ok: false,
          error: "Respons Apps Script SF6 bukan JSON valid. Pastikan Deploy Web App diatur ke 'Anyone'.",
          detail: txt.slice(0, 240),
        });
      }
      if (!parsed.ok) return res.status(400).json(parsed);
      return res.status(200).json(parsed);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: "Gagal menyimpan data SF6 ke Google Sheets.",
        detail: err?.message || String(err),
      });
    }
  }

  const nocache = req.query && (req.query.nocache === "1" || req.query.nocache === "true");
  try {
    const grids = await Promise.all(SF6_TABS.map((t) => fetchB3InvGrid(sheetId, t.gid)));
    const allTabung = [];
    const allBocor = [];
    const allGudang = [];
    const allPembelian = [];
    const perUltg = [];

    SF6_TABS.forEach((tab, idx) => {
      const parsed = parseSf6TabGrid(grids[idx], tab);
      allTabung.push(...parsed.tabung);
      allBocor.push(...parsed.bocor);
      allGudang.push(...parsed.gudang);
      allPembelian.push(...parsed.pembelian);
      const totalBar = Number(
        parsed.bocor.reduce((s, x) => s + (x.selisih || 0), 0).toFixed(2)
      );
      perUltg.push({
        ultg: tab.ultg,
        sheet: tab.sheet,
        gid: tab.gid,
        tabungCount: parsed.tabung.length,
        bocorCount: parsed.bocor.length,
        bocor2026Count: parsed.bocor.filter((x) => x.tahun === "2026").length,
        gudangCount: parsed.gudang.length,
        pembelianCount: parsed.pembelian.length,
        totalSelisihBar: totalBar,
      });
    });

    const years = [
      ...new Set([
        "2026",
        ...allBocor.map((x) => x.tahun).filter(Boolean),
        ...allPembelian.map((x) => x.tahun).filter(Boolean),
      ]),
    ].sort((a, b) => Number(b) - Number(a));

    res.setHeader("Cache-Control", nocache ? "no-store, max-age=0" : "s-maxage=120, stale-while-revalidate=300");
    return res.status(200).json({
      source: "google_sheets",
      canWrite: Boolean(appsScriptUrl),
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=1874881744`,
      updatedAt: new Date().toISOString(),
      tabs: SF6_TABS,
      availableYears: years,
      perUltg,
      tabung: allTabung,
      bocor: allBocor,
      gudang: allGudang,
      pembelian: allPembelian,
    });
  } catch (err) {
    return res.status(500).json({
      error: "Gagal memuat data Penggunaan Gas SF6 dari Google Sheets.",
      detail: err?.message || String(err),
    });
  }
}

export default async function handler(req, res) {
  if (req.query && req.query.mode === "inv") {
    return handleB3Inv(req, res);
  }
  if (req.query && req.query.mode === "sf6") {
    return handleSf6(req, res);
  }
  const rootFolderId = process.env.MSDS_DRIVE_FOLDER_ID || DEFAULT_ROOT_FOLDER_ID;
  const rootFolderUrl = `https://drive.google.com/drive/folders/${rootFolderId}`;
  const appsScriptUrl = process.env.MSDS_APPS_SCRIPT_URL || "";

  // POST: Inisialisasi folder 2027 atau Upload Dokumentasi MSDS 2027
  if (req.method === "POST") {
    if (!appsScriptUrl) {
      return res.status(501).json({
        ok: false,
        needsSetup: true,
        error: "Apps Script Upload MSDS 2027 belum dikonfigurasi (MSDS_APPS_SCRIPT_URL kosong di Vercel).",
      });
    }

    try {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const action = String(body.action || "upload");

      if (action !== "init2027") {
        if (!body.ultg || !body.gi) {
          return res.status(400).json({ ok: false, error: "ULTG dan Gardu Induk wajib diisi." });
        }
        if (!Array.isArray(body.files) || !body.files.length) {
          return res.status(400).json({ ok: false, error: "Pilih minimal 1 foto/PDF dokumentasi MSDS untuk diunggah." });
        }
        if (body.files.length > 5) {
          return res.status(400).json({ ok: false, error: "Maksimal 5 file dalam sekali unggah." });
        }
      }

      const upstream = await fetch(appsScriptUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(body),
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

      if (!parsed.ok) {
        return res.status(400).json(parsed);
      }
      return res.status(200).json(parsed);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: "Gagal mengunggah dokumentasi MSDS 2027 ke Google Drive.",
        detail: err?.message || String(err),
      });
    }
  }

  // GET: Tarik data seluruh tahun dari Google Drive Folder MSDS
  try {
    const rootEntries = await listDriveFolder(rootFolderId);
    const yearFolders = rootEntries
      .filter((e) => e.kind === "folder" && /^20\d{2}$/.test(e.title.trim()))
      .sort((a, b) => b.title.localeCompare(a.title));

    const fetchedYears = await Promise.all(yearFolders.map((yf) => fetchYearDataFromDrive(yf)));
    const yearsMap = {};
    for (const y of fetchedYears) {
      yearsMap[y.year] = y;
    }

    // Jika Apps Script aktif, sinkronkan folder 2027 secara real-time (termasuk langsung setelah upload)
    if (appsScriptUrl) {
      const live2027 = await fetch2027FromAppsScript(appsScriptUrl);
      if (live2027) {
        yearsMap["2027"] = live2027;
      }
    }

    // Pastikan kunci "2027" selalu tersedia di UI (meski folder 2027 belum dibuat di Drive)
    const hasFolder2027 = Boolean(yearsMap["2027"] && yearsMap["2027"].exists);
    if (!yearsMap["2027"]) {
      yearsMap["2027"] = buildYearSummary(
        "2027",
        {
          folderId: "",
          folderUrl: rootFolderUrl,
          filesFolderUrl: rootFolderUrl,
          sheetUrl: "",
          formUrl: "",
          exists: false,
        },
        []
      );
    }

    const availableYears = Object.keys(yearsMap).sort((a, b) => b.localeCompare(a));

    const nocache = req.query && (req.query.nocache === "1" || req.query.nocache === "true");
    res.setHeader(
      "Cache-Control",
      nocache ? "no-store, max-age=0" : "s-maxage=120, stale-while-revalidate=600"
    );

    return res.status(200).json({
      source: "google_drive",
      rootFolderId,
      rootFolderUrl,
      canWrite: Boolean(appsScriptUrl),
      hasFolder2027,
      masterGi: MASTER_GI,
      availableYears,
      years: yearsMap,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(500).json({
      error: "Gagal membaca folder Google Drive Dokumentasi MSDS",
      detail: err?.message || String(err),
    });
  }
}
