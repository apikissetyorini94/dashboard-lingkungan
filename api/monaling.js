// Vercel Serverless Function — integrasi otomatis portal Monaling PLN UPT Palembang.
// Kredensial TIDAK pernah dikirim ke browser; dibaca dari Environment Variables Vercel.
//
// Endpoint resmi Monaling:
//   1. POST https://admin.monaling.com/LoginAdmin/auth
//   2. POST https://admin.monaling.com/Pengukuran/getAllPengukuran  (status=APPROVED&segmen=)
//   3. GET  https://admin.monaling.com/pengukuran/view_pengukuran/<id>
//
// Environment Variables di Vercel (Settings > Environment Variables):
//   MONALING_USERNAME  = admin_uptpalembang
//   MONALING_PASSWORD  = (password akun Monaling Anda)
//   MONALING_BASE_URL  = (opsional, default: https://admin.monaling.com)

const DETAIL_CACHE = new Map();
const DETAIL_TTL_MS = 1000 * 60 * 60; // 1 jam di memori instance hangat
const HTML_CACHE = new Map();
const HTML_TTL_MS = 1000 * 60 * 30; // 30 menit untuk file form export

function parseNum(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v == null) return null;
  const raw = String(v).trim().replace(/[^\d,.\-]/g, "");
  if (!raw) return null;
  // Format Indonesia atau desimal titik (contoh: 1.225 atau 1,98)
  const normalized = raw.includes(",") && !raw.includes(".")
    ? raw.replace(",", ".")
    : raw.replace(/,/g, "");
  const n = parseFloat(normalized);
  return Number.isFinite(n) ? n : null;
}

function stripTags(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractCookies(res) {
  if (typeof res.headers.getSetCookie === "function") {
    return res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0].trim())
      .filter(Boolean)
      .join("; ");
  }
  const raw = res.headers.get("set-cookie") || "";
  return raw
    .split(/,(?=\s*[^;=]+=[^;]+)/)
    .map((c) => c.split(";")[0].trim())
    .filter(Boolean)
    .join("; ");
}

function mergeCookieHeader(oldCookie, newCookie) {
  const jar = new Map();
  for (const part of `${oldCookie}; ${newCookie}`.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq > 0) jar.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
  }
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function loginMonaling(baseUrl, username, password) {
  const loginBody = new URLSearchParams({ username, password });
  const loginRes = await fetch(`${baseUrl}/LoginAdmin/auth`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json, text/javascript, */*; q=0.01",
      "X-Requested-With": "XMLHttpRequest",
    },
    body: loginBody.toString(),
  });

  if (!loginRes.ok) {
    throw Object.assign(new Error(`Login Monaling gagal (HTTP ${loginRes.status}).`), { statusCode: 502 });
  }

  const cookieHeader = extractCookies(loginRes);
  const text = await loginRes.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (_) {}

  if (json && json.status === false) {
    throw Object.assign(
      new Error(stripTags(json.error || "Username atau password Monaling ditolak.")),
      { statusCode: 401 }
    );
  }

  if (!cookieHeader) {
    throw Object.assign(new Error("Cookie sesi Monaling tidak diterima setelah login."), { statusCode: 502 });
  }

  return cookieHeader;
}

function parsePengukuranRows(contentHtml, baseUrl) {
  const trMatches = String(contentHtml || "").match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const rows = [];

  for (const tr of trMatches) {
    const tds = tr.match(/<td[\s\S]*?<\/td>/gi);
    if (!tds || tds.length < 6) continue;

    const cells = tds.map((c) => stripTags(c));
    const segmen = cells[0] || "Segmen Umum";
    const spanA = cells[1] || "";
    const spanB = cells[2] || "";
    const jarak = cells[3] || "";
    const pengambilan = cells[4] || "";
    const status = (cells[5] || "APPROVED").replace(/[^A-Z_ ]/gi, "").trim().toUpperCase();
    const createdBy = cells[6] || "";
    const createdDate = cells[7] || "";
    const approvedBy = cells[8] || "";
    const approvedDate = cells[9] || "";

    if (status && !status.includes("APPROVED")) continue;

    const idMatch = tr.match(/view_pengukuran\/([a-zA-Z0-9_-]+)/i);
    const id = idMatch ? idMatch[1] : "";
    const dateStr = createdDate || approvedDate || "";
    const yearMatch = dateStr.match(/\b(20\d{2})\b/);
    const tahun = yearMatch ? yearMatch[1] : "";
    const spanLabel = spanA && spanB ? `${spanA} – ${spanB}` : spanA || spanB || "–";

    rows.push({
      id,
      segmen,
      lokasi: spanLabel,
      titik: jarak ? `Span ${spanLabel} (${jarak})` : `Span ${spanLabel}`,
      spanA,
      spanB,
      jarak,
      pengambilan,
      status: "APPROVED",
      createdBy,
      tanggal: dateStr ? dateStr.slice(0, 10) : "–",
      createdDate,
      approvedDate,
      tahun,
      detailUrl: id ? `${baseUrl}/pengukuran/view_pengukuran/${id}` : "",
      ml: null,
      mm: null,
      avgML: null,
      avgMM: null,
      kabKota: "",
      kondisiLingkungan: "",
      loaded: false,
    });
  }

  return rows;
}

function parseDetailHtml(html) {
  const clean = stripTags(html);

  const matchLabel = (re) => {
    const m = clean.match(re);
    return m ? m[1].trim() : "";
  };

  let maxML = parseNum(matchLabel(/Hasil\s+Ukur\s+Maks\s+ML\s*:\s*([0-9.,]+)/i));
  let maxMM = parseNum(matchLabel(/Hasil\s+Ukur\s+Maks\s+MM\s*:\s*([0-9.,]+)/i));
  const kabKota = matchLabel(/KAB\s*\/\s*KOTA\s*:\s*([^\n:]+?)(?=\s+(?:Kecamatan|Kelurahan|DATA\s+PENGUKURAN|$))/i);
  const kecamatan = matchLabel(/Kecamatan\s*:\s*([^\n:]+?)(?=\s+(?:Kelurahan|DATA\s+PENGUKURAN|$))/i);
  const kondisiLingkungan = matchLabel(/KONDISI\s+LINGKUNGAN\s*:\s*([^\n:]+?)(?=\s+(?:KONDISI\s+UDARA|KONFIGURASI|$))/i);

  // Parse tabel 21 titik (+20 m s.d. -20 m) untuk rata-rata dan cadangan maksimum
  const mlVals = [];
  const mmVals = [];
  const trMatches = String(html || "").match(/<tr[\s\S]*?<\/tr>/gi) || [];
  for (const tr of trMatches) {
    const tds = tr.match(/<td[\s\S]*?<\/td>/gi);
    if (!tds || tds.length !== 3) continue;
    const dist = stripTags(tds[0]);
    if (!/^[+\-]?\d+$/.test(dist)) continue;
    const ml = parseNum(stripTags(tds[1]));
    const mm = parseNum(stripTags(tds[2]));
    if (ml !== null) mlVals.push(ml);
    if (mm !== null) mmVals.push(mm);
  }

  if (maxML === null && mlVals.length) maxML = Math.max(...mlVals);
  if (maxMM === null && mmVals.length) maxMM = Math.max(...mmVals);

  const avgML = mlVals.length ? Number((mlVals.reduce((a, b) => a + b, 0) / mlVals.length).toFixed(3)) : maxML;
  const avgMM = mmVals.length ? Number((mmVals.reduce((a, b) => a + b, 0) / mmVals.length).toFixed(3)) : maxMM;

  return {
    ml: maxML ?? 0,
    mm: maxMM ?? 0,
    avgML: avgML ?? 0,
    avgMM: avgMM ?? 0,
    kabKota: [kabKota, kecamatan].filter(Boolean).join(" · "),
    kondisiLingkungan,
    loaded: maxML !== null || maxMM !== null || mlVals.length > 0,
  };
}

async function fetchDetail(baseUrl, cookieHeader, id) {
  const cached = DETAIL_CACHE.get(id);
  if (cached && Date.now() - cached.ts < DETAIL_TTL_MS) {
    return cached.data;
  }

  const res = await fetch(`${baseUrl}/pengukuran/view_pengukuran/${encodeURIComponent(id)}`, {
    method: "GET",
    headers: {
      Cookie: cookieHeader,
      Accept: "text/html,application/xhtml+xml,*/*",
    },
  });

  if (!res.ok) {
    return { ml: null, mm: null, avgML: null, avgMM: null, kabKota: "", kondisiLingkungan: "", loaded: false };
  }

  const html = await res.text();
  const parsed = parseDetailHtml(html);
  if (parsed.loaded) {
    DETAIL_CACHE.set(id, { ts: Date.now(), data: parsed });
  }
  return parsed;
}

async function fetchDetailsBatch(baseUrl, cookieHeader, ids, deadlineMs, concurrency = 20) {
  const results = {};
  let idx = 0;

  async function worker() {
    while (idx < ids.length && Date.now() < deadlineMs) {
      const currentId = ids[idx++];
      try {
        results[currentId] = await fetchDetail(baseUrl, cookieHeader, currentId);
      } catch (_) {
        results[currentId] = { ml: null, mm: null, avgML: null, avgMM: null, kabKota: "", kondisiLingkungan: "", loaded: false };
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, ids.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function sanitizeExportFormHtml(rawHtml, baseUrl) {
  let html = String(rawHtml || "");
  // Hapus script & meta refresh agar file lokal tidak redirect ke halaman login Monaling
  html = html.replace(/<script\b[\s\S]*?<\/script>/gi, "");
  html = html.replace(/<meta[^>]*http-equiv=["']?refresh["']?[^>]*>/gi, "");

  // Ubah path relatif src/href menjadi URL absolut admin.monaling.com agar foto & logo tetap tampil
  html = html.replace(
    /\b(src|href)\s*=\s*(["'])(?!https?:|data:|#|mailto:|javascript:)([^"']+)\2/gi,
    (_, attr, quote, path) => {
      const cleanPath = path.replace(/^\/+/, "");
      return `${attr}=${quote}${baseUrl}/${cleanPath}${quote}`;
    }
  );

  const printHelper = `
<base href="${baseUrl}/">
<style>
  .pcoded-navbar, .pcoded-header, .navbar, .topbar, .main-header, .sidebar, .btn-back, .no-print { display: none !important; }
  .pcoded-main-container, .pcoded-content, .pcoded-inner-content, .main-body, .page-wrapper { margin: 0 !important; padding: 6px !important; width: 100% !important; max-width: 100% !important; }
  body { background: #fff !important; }
  @media print { @page { size: A4 landscape; margin: 8mm; } }
</style>`;

  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, `${printHelper}\n</head>`);
  } else {
    html = `<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8">${printHelper}</head><body>${html}</body></html>`;
  }
  return html;
}

async function fetchExportHtml(baseUrl, cookieHeader, id) {
  const cached = HTML_CACHE.get(id);
  if (cached && Date.now() - cached.ts < HTML_TTL_MS) {
    return { ok: true, html: cached.html };
  }
  const res = await fetch(`${baseUrl}/pengukuran/view_pengukuran/${encodeURIComponent(id)}`, {
    method: "GET",
    headers: {
      Cookie: cookieHeader,
      Accept: "text/html,application/xhtml+xml,*/*",
    },
  });
  if (!res.ok) return { ok: false, html: "" };
  const raw = await res.text();
  if (!raw || raw.length < 100) return { ok: false, html: "" };
  const cleaned = sanitizeExportFormHtml(raw, baseUrl);
  if (HTML_CACHE.size > 120) HTML_CACHE.clear();
  HTML_CACHE.set(id, { ts: Date.now(), html: cleaned });
  return { ok: true, html: cleaned };
}

async function fetchExportBatch(baseUrl, cookieHeader, ids, deadlineMs, concurrency = 10) {
  const files = {};
  let idx = 0;
  async function worker() {
    while (idx < ids.length && Date.now() < deadlineMs) {
      const currentId = ids[idx++];
      try {
        files[currentId] = await fetchExportHtml(baseUrl, cookieHeader, currentId);
      } catch (_) {
        files[currentId] = { ok: false, html: "" };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, () => worker()));
  return files;
}

export default async function handler(req, res) {
  const startMs = Date.now();
  const BASE_URL = (process.env.MONALING_BASE_URL || "https://admin.monaling.com").replace(/\/+$/, "");
  const USERNAME = process.env.MONALING_USERNAME;
  const PASSWORD = process.env.MONALING_PASSWORD;

  if (!USERNAME || !PASSWORD) {
    return res.status(500).json({
      error: "Konfigurasi Monaling belum lengkap.",
      detail:
        "Tambahkan Environment Variable MONALING_USERNAME dan MONALING_PASSWORD di Vercel " +
        "(Settings > Environment Variables), lalu Redeploy.",
    });
  }

  try {
    const cookieHeader = await loginMonaling(BASE_URL, USERNAME, PASSWORD);

    // Mode batch export file form hasil pengukuran: GET /api/monaling?exportIds=hash1,hash2,...
    const exportIdsParam = req.query && req.query.exportIds ? String(req.query.exportIds).trim() : "";
    if (exportIdsParam) {
      const ids = exportIdsParam
        .split(",")
        .map((s) => s.trim())
        .filter((s) => /^[a-zA-Z0-9_-]+$/.test(s))
        .slice(0, 15);

      const files = await fetchExportBatch(BASE_URL, cookieHeader, ids, startMs + 8000, 10);
      res.setHeader("Cache-Control", "no-store, max-age=0");
      return res.status(200).json({ source: "monaling", files });
    }

    // Mode batch detail: GET /api/monaling?ids=hash1,hash2,...
    const idsParam = req.query && req.query.ids ? String(req.query.ids).trim() : "";
    if (idsParam) {
      const ids = idsParam
        .split(",")
        .map((s) => s.trim())
        .filter((s) => /^[a-zA-Z0-9_-]+$/.test(s))
        .slice(0, 40);

      const details = await fetchDetailsBatch(BASE_URL, cookieHeader, ids, startMs + 7500, 18);
      res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=3600");
      return res.status(200).json({ source: "monaling", details });
    }

    // Mode utama: ambil semua data APPROVED dari getAllPengukuran
    const body = new URLSearchParams({ status: "APPROVED", segmen: "" });
    const listRes = await fetch(`${BASE_URL}/Pengukuran/getAllPengukuran`, {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: body.toString(),
    });

    if (!listRes.ok) {
      return res.status(listRes.status).json({
        error: `Gagal mengambil daftar pengukuran Monaling (HTTP ${listRes.status}).`,
        detail: "Endpoint /Pengukuran/getAllPengukuran menolak permintaan.",
      });
    }

    const updatedCookie = mergeCookieHeader(cookieHeader, extractCookies(listRes));
    const listJson = await listRes.json();
    if (!listJson || listJson.status === false || !listJson.content) {
      return res.status(502).json({
        error: "Respons getAllPengukuran Monaling tidak berisi data.",
        detail: "Pastikan akun memiliki akses ke menu Pengukuran MM & ML.",
      });
    }

    const allRows = parsePengukuranRows(listJson.content, BASE_URL);
    const availableYears = [...new Set(allRows.map((r) => r.tahun).filter(Boolean))].sort().reverse();
    const reqYear = req.query && req.query.tahun ? String(req.query.tahun).trim() : "2026";
    const filteredRows =
      reqYear === "all" || !availableYears.includes(reqYear)
        ? allRows
        : allRows.filter((r) => r.tahun === reqYear);

    // Tarik detail ML & MM secara paralel dalam batas waktu aman Vercel (7,5 detik)
    const idsToFetch = filteredRows.map((r) => r.id).filter(Boolean);
    const detailsMap = await fetchDetailsBatch(BASE_URL, updatedCookie, idsToFetch, startMs + 7500, 22);

    const pendingIds = [];
    for (const r of filteredRows) {
      const d = r.id ? detailsMap[r.id] : null;
      if (d && d.loaded) {
        r.ml = d.ml;
        r.mm = d.mm;
        r.avgML = d.avgML;
        r.avgMM = d.avgMM;
        r.kabKota = d.kabKota;
        r.kondisiLingkungan = d.kondisiLingkungan;
        if (d.kabKota) r.lokasi = `${r.lokasi} · ${d.kabKota}`;
        r.loaded = true;
      } else if (r.id) {
        pendingIds.push(r.id);
      }
    }

    res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=3600");
    return res.status(200).json({
      source: "monaling",
      approvedOnly: true,
      tahun: reqYear === "all" || !availableYears.includes(reqYear) ? "all" : reqYear,
      availableYears,
      updatedAt: new Date().toISOString(),
      count: filteredRows.length,
      loadedDetails: filteredRows.length - pendingIds.length,
      pendingIds,
      rows: filteredRows,
    });
  } catch (e) {
    return res.status(e.statusCode || 502).json({
      error: "Gagal menghubungi portal Monaling.",
      detail: e.message,
    });
  }
}
