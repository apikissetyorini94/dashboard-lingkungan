// Vercel Serverless Function — tarik data Dokumentasi MSDS & Simbol B3
// langsung dari Google Drive Folder: https://drive.google.com/drive/folders/1uuq1nrO53UdSIElmG9iV6FWcIQ8-tdcs
// serta mendukung pembuatan folder 2027 & upload dokumentasi MSDS 2027 via Google Apps Script.
//
// GET  /api/msds -> memindai folder tahun (2024, 2025, 2026, 2027, ...) + membaca Sheet Responses tiap tahun
// POST /api/msds -> meneruskan inisialisasi folder 2027 / upload foto & PDF MSDS 2027 ke MSDS_APPS_SCRIPT_URL

const DEFAULT_ROOT_FOLDER_ID = "1uuq1nrO53UdSIElmG9iV6FWcIQ8-tdcs";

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

export default async function handler(req, res) {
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
