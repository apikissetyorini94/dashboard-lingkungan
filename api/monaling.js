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
const FORM_CACHE = new Map();
const FORM_TTL_MS = 1000 * 60 * 20; // 20 menit untuk form export
const ASSET_CACHE = new Map(); // cache logo, TTD, diagram, CSS bersama agar tidak diambil berulang
const LOGO_CACHE = { pln: "", smt: "" };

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
      tegangan: "",
      rangingMeter: null,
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
  const teganganRaw = matchLabel(/TEGANGAN\s*\/\s*SALURAN\s*:\s*([^\n:]+?)(?=\s+(?:KONDISI\s+LINGKUNGAN|KONDISI\s+UDARA|$))/i);
  const tegMatch = teganganRaw.match(/(500|275|150|70)\s*kV/i);
  const tegangan = tegMatch ? `${tegMatch[1]} kV` : "";

  // Parse HASIL RANGING METER (jarak aman vertikal ROW dalam meter) langsung dari sel tabel form Monaling
  const rmCellMatch = String(html || "").match(
    /HASIL\s+RANGING\s+METER\s*<\/td>\s*<td[^>]*>\s*:?\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/i
  );
  const rmRaw = rmCellMatch
    ? stripTags(rmCellMatch[1])
    : matchLabel(/HASIL\s+RANGING\s+METER\s*:\s*([0-9.,]+)/i);
  const rmParsed = parseNum(rmRaw);
  const rangingMeter = rmParsed !== null && rmParsed > 0 ? Number(rmParsed.toFixed(3)) : null;

  // Parse tabel 21 titik jarak ROW (+20 m s.d. -20 m) sesuai grafik Monaling
  const distVals = [];
  const mlVals = [];
  const mmVals = [];
  const trMatches = String(html || "").match(/<tr[\s\S]*?<\/tr>/gi) || [];
  for (const tr of trMatches) {
    const tds = tr.match(/<td[\s\S]*?<\/td>/gi);
    if (!tds || tds.length !== 3) continue;
    const distRaw = stripTags(tds[0]);
    if (!/^[+\-]?\d+$/.test(distRaw)) continue;
    const distNum = parseInt(distRaw, 10);
    const ml = parseNum(stripTags(tds[1]));
    const mm = parseNum(stripTags(tds[2]));
    if (ml !== null || mm !== null) {
      distVals.push(distNum);
      mlVals.push(ml !== null ? ml : 0);
      mmVals.push(mm !== null ? mm : 0);
    }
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
    tegangan,
    rangingMeter,
    profile: distVals.length ? { dist: distVals, ml: mlVals, mm: mmVals } : null,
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

function resolveAssetUrl(src, baseUrl) {
  const s = String(src || "").trim();
  if (!s || s.startsWith("data:") || s.startsWith("javascript:")) return "";
  if (/^https?:\/\//i.test(s)) return s;
  return `${baseUrl}/${s.replace(/^\/+/, "")}`;
}

async function fetchTextAsset(url, cookieHeader, maxBytes = 400000) {
  if (!url) return "";
  if (ASSET_CACHE.has(url)) return ASSET_CACHE.get(url);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch(url, {
      method: "GET",
      headers: { Cookie: cookieHeader, Accept: "text/css,text/plain,*/*;q=0.8" },
      redirect: "follow",
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return "";
    const txt = await res.text();
    if (!txt || txt.length > maxBytes) return "";
    if (ASSET_CACHE.size > 80) ASSET_CACHE.clear();
    ASSET_CACHE.set(url, txt);
    return txt;
  } catch (_) {
    return "";
  }
}

async function fetchImageAsDataUrl(url, cookieHeader, maxBytes = 900000, cacheable = false) {
  if (!url) return "";
  if (cacheable && ASSET_CACHE.has(url)) return ASSET_CACHE.get(url);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Cookie: cookieHeader,
        Accept: "image/*,*/*;q=0.8",
      },
      redirect: "follow",
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return "";
    const ct = (res.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
    if (!ct.startsWith("image/")) return "";
    const ab = await res.arrayBuffer();
    if (!ab || ab.byteLength === 0 || ab.byteLength > maxBytes) return "";
    const dataUrl = `data:${ct};base64,${Buffer.from(ab).toString("base64")}`;
    if (cacheable) {
      if (ASSET_CACHE.size > 80) ASSET_CACHE.clear();
      ASSET_CACHE.set(url, dataUrl);
    }
    return dataUrl;
  } catch (_) {
    return "";
  }
}

async function tryFetchNativePdf(html, baseUrl, cookieHeader, id) {
  // Cari link/button PDF langsung di dalam halaman view_pengukuran (jika aplikasi Monaling menyediakan endpoint PDF)
  const candidates = new Set();
  const reUrl = /(?:href|action|data-url)\s*=\s*["']([^"']*(?:pdf|cetak|download|export)[^"']*)["']|window\.open\(\s*["']([^"']*(?:pdf|cetak|download|export)[^"']*)["']/gi;
  let m;
  while ((m = reUrl.exec(String(html || ""))) !== null) {
    const raw = m[1] || m[2] || "";
    const abs = resolveAssetUrl(raw, baseUrl);
    if (abs && !/\.css|\.js/i.test(abs)) candidates.add(abs);
  }

  for (const url of candidates) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      const res = await fetch(url, {
        method: "GET",
        headers: { Cookie: cookieHeader, Accept: "application/pdf,*/*;q=0.8" },
        redirect: "follow",
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const ab = await res.arrayBuffer();
      if (!ab || ab.byteLength < 500 || ab.byteLength > 2500000) continue;
      const buf = Buffer.from(ab);
      // Cek magic bytes %PDF-
      if (buf.subarray(0, 5).toString("ascii") === "%PDF-") {
        return buf.toString("base64");
      }
    } catch (_) {
      // lanjut ke kandidat berikutnya
    }
  }
  return "";
}

function extractChartContainerHtml(fullHtml) {
  const s = String(fullHtml || "");
  const startRe = /<div\b[^>]*\bid\s*=\s*["']chartContainer["'][^>]*>/i;
  const sm = startRe.exec(s);
  if (!sm) return "";
  // Cari akhir blok #chartContainer dengan menghitung kedalaman <div> ... </div>
  let pos = sm.index;
  let depth = 0;
  const tagRe = /<\/?div\b[^>]*>/gi;
  tagRe.lastIndex = pos;
  let tm;
  while ((tm = tagRe.exec(s)) !== null) {
    if (tm[0].startsWith("</")) {
      depth--;
      if (depth === 0) {
        return s.slice(sm.index, tm.index + tm[0].length);
      }
    } else if (!tm[0].endsWith("/>")) {
      depth++;
    }
  }
  return s.slice(sm.index);
}

async function buildSelfContainedFormHtml(rawHtml, baseUrl, cookieHeader) {
  const full = String(rawHtml || "");

  // 1. Ambil HANYA blok form resmi #chartContainer (buang navbar "Administrator", sidebar, modal)
  let cardHtml = extractChartContainerHtml(full);
  if (!cardHtml) {
    // Cadangan jika struktur berubah
    cardHtml = full.replace(/<script\b[\s\S]*?<\/script>/gi, "");
  } else {
    cardHtml = cardHtml.replace(/<script\b[\s\S]*?<\/script>/gi, "");
  }

  // 2. Ambil semua <style> inline dari halaman + stylesheet Bootstrap/admin utama (cache bersama)
  const inlineStyles = (full.match(/<style\b[\s\S]*?<\/style>/gi) || []).join("\n");
  const linkTags = [];
  const linkRe = /<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*>/gi;
  let lm;
  while ((lm = linkRe.exec(full)) !== null) {
    const hrefM = lm[0].match(/href\s*=\s*["']([^"']+)["']/i);
    if (hrefM) {
      const u = resolveAssetUrl(hrefM[1], baseUrl);
      if (u && /bootstrap|style\.css/i.test(u) && u.startsWith(baseUrl)) {
        linkTags.push(u);
      }
    }
  }
  const uniqueCssUrls = [...new Set(linkTags)];
  const cssParts = [];
  await Promise.all(
    uniqueCssUrls.slice(0, 4).map(async (u) => {
      const txt = await fetchTextAsset(u, cookieHeader, 450000);
      if (txt) cssParts.push(txt);
    })
  );

  // 3. Inline SEMUA gambar yang ada DI DALAM #chartContainer (logo PLN, logo SMT, diagram, foto lapangan, dan TTD!)
  const imgMatches = [];
  const imgRe = /<img\b[^>]*\bsrc\s*=\s*(["'])([^"']+)\1[^>]*>/gi;
  let im;
  while ((im = imgRe.exec(cardHtml)) !== null) {
    const rawSrc = im[2];
    if (!rawSrc || rawSrc.startsWith("data:")) continue;
    const abs = resolveAssetUrl(rawSrc, baseUrl);
    if (abs) imgMatches.push({ rawSrc, abs });
  }
  const uniqueImgs = [...new Map(imgMatches.map((x) => [x.abs, x])).values()];
  const imgDataMap = new Map();
  await Promise.all(
    uniqueImgs.map(async ({ abs }) => {
      const isShared = /logo|smt|icon|diagram|konfigurasi|ttd|sign|paraf|stempel|pegawai/i.test(abs);
      const dataUrl = await fetchImageAsDataUrl(abs, cookieHeader, 2800000, isShared);
      if (dataUrl) imgDataMap.set(abs, dataUrl);
    })
  );

  cardHtml = cardHtml.replace(/<img\b([^>]*?)\bsrc\s*=\s*(["'])([^"']+)\2([^>]*)>/gi, (fullTag, pre, q, src, post) => {
    if (src.startsWith("data:")) return fullTag;
    const abs = resolveAssetUrl(src, baseUrl);
    const inlined = imgDataMap.get(abs);
    if (inlined) return `<img${pre}src="${inlined}"${post}>`;
    return `<img${pre}src="${abs || src}" crossorigin="anonymous"${post}>`;
  });

  // 4. Bungkus dalam dokumen HTML bersih khusus render PDF (sembunyikan .card-header "Daftar Pengukuran" & tombol merah)
  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<style>${cssParts.join("\n")}</style>
${inlineStyles}
<style>
  html, body { background: #ffffff !important; margin: 0 !important; padding: 8px !important; width: 1140px !important; }
  #chartContainer { border: none !important; box-shadow: none !important; margin: 0 !important; padding: 4px !important; background: #ffffff !important; width: 100% !important; }
  #chartContainer > .card-header, .noprint, #btnDownload, button { display: none !important; }
  #tablePengukuran { width: 100% !important; border-collapse: collapse !important; }
  #tablePengukuran td { border: 1px solid #94a3b8 !important; text-align: center !important; vertical-align: middle !important; padding: 3px 5px !important; font-size: 9pt !important; }
  #tableMaster td { font-size: 9pt !important; padding: 2px 4px !important; vertical-align: top !important; }
  h2 { font-size: 18pt !important; margin: 8px 0 !important; }
  h5 { font-size: 10pt !important; margin: 4px 0 !important; }
  img { max-width: 100% !important; }
</style>
</head>
<body>
${cardHtml}
</body>
</html>`;
}

function parseFullFormHtml(html, baseUrl) {
  const clean = stripTags(html);

  const matchField = (re) => {
    const m = clean.match(re);
    return m ? m[1].replace(/\s+/g, " ").trim() : "";
  };

  const docTanggal = matchField(/Tanggal\s*:\s*([0-9]{1,2}\s+[A-Za-z]+\s+[0-9]{4})/i);
  const tanggal = matchField(/\bTANGGAL\s*:\s*([^\n:]+?)(?=\s+WAKTU\b|$)/i);
  const waktu = matchField(/\bWAKTU\s*:\s*([^\n:]+?)(?=\s+ALAMAT\b|$)/i);
  const alamat = matchField(/\bALAMAT\s*:\s*([^\n:]+?)(?=\s+KAB\s*\/\s*KOTA\b|$)/i);
  const kabKota = matchField(/KAB\s*\/\s*KOTA\s*:\s*([^\n:]+?)(?=\s+Kecamatan\b|$)/i);
  const kecamatan = matchField(/Kecamatan\s*:\s*([^\n:]+?)(?=\s+Kelurahan\b|$)/i);
  const kelurahan = matchField(/Kelurahan\s*\/\s*Desa\s*:\s*([^\n:]+?)(?=\s+DATA\s+PENGUKURAN\b|$)/i);
  const teganganSaluran = matchField(/TEGANGAN\s*\/\s*SALURAN\s*:\s*([^\n:]+?)(?=\s+KONDISI\s+LINGKUNGAN\b|$)/i);
  const kondisiLingkungan = matchField(/KONDISI\s+LINGKUNGAN\s*:\s*([^\n:]+?)(?=\s+KONDISI\s+UDARA\b|$)/i);
  const kondisiUdara = matchField(/KONDISI\s+UDARA\s*:\s*([^\n:]+?)(?=\s+KONFIGURASI\s+JARINGAN\b|$)/i);
  const konfigurasiJaringan = matchField(/KONFIGURASI\s+JARINGAN\s*:\s*([^\n:]+?)(?=\s+Hasil\s+Ukur\s+Maks\b|$)/i);
  const maxMMRaw = matchField(/Hasil\s+Ukur\s+Maks\s+MM\s*:\s*([0-9.,]+)/i);
  const maxMLRaw = matchField(/Hasil\s+Ukur\s+Maks\s+ML\s*:\s*([0-9.,]+)/i);
  const rangingMeter = matchField(/HASIL\s+RANGING\s+METER\s*:\s*([^\n:]*?)(?=\s+(?:Konfigurasi|Titik|TW|$))/i);

  // Ekstrak seluruh 21 baris pengukuran (+20 m s.d. -20 m)
  const points = [];
  const trMatches = String(html || "").match(/<tr[\s\S]*?<\/tr>/gi) || [];
  for (const tr of trMatches) {
    const tds = tr.match(/<td[\s\S]*?<\/td>/gi);
    if (!tds || tds.length !== 3) continue;
    const jarak = stripTags(tds[0]);
    if (!/^[+\-]?\d+$/.test(jarak)) continue;
    points.push({
      jarak,
      ml: stripTags(tds[1]) || "–",
      mm: stripTags(tds[2]) || "–",
    });
  }

  // Deteksi URL gambar foto lapangan & logo resmi dari tag <img>
  const imgUrls = [];
  const imgRe = /<img\b[^>]*\bsrc\s*=\s*(["'])([^"']+)\1[^>]*>/gi;
  let im;
  while ((im = imgRe.exec(String(html || ""))) !== null) {
    const abs = resolveAssetUrl(im[2], baseUrl);
    if (abs) imgUrls.push(abs);
  }

  const plnLogoUrl = imgUrls.find((u) => /logo.*pln|pln.*logo|logo_pln/i.test(u) && !/avatar|profile/i.test(u)) || "";
  const smtLogoUrl = imgUrls.find((u) => /smt|terintegrasi|iso|sistem/i.test(u)) || "";
  const photoUrl =
    imgUrls.find((u) => /upload|pengukuran|foto|photo|dokumentasi|evidence|storage|gambar/i.test(u) && !/logo|icon|avatar|profile|konfigurasi|skema|diagram/i.test(u)) ||
    imgUrls.find((u) => /\.(jpe?g|png|webp)(\?|$)/i.test(u) && !/logo|icon|avatar|profile|konfigurasi|skema|diagram|pln|smt/i.test(u)) ||
    "";

  return {
    docTanggal,
    tanggal,
    waktu,
    alamat,
    kabKota,
    kecamatan,
    kelurahan,
    teganganSaluran,
    kondisiLingkungan,
    kondisiUdara,
    konfigurasiJaringan,
    maxMM: maxMMRaw,
    maxML: maxMLRaw,
    rangingMeter,
    points,
    plnLogoUrl,
    smtLogoUrl,
    photoUrl,
  };
}

async function fetchExportForm(baseUrl, cookieHeader, id) {
  const cached = FORM_CACHE.get(id);
  if (cached && Date.now() - cached.ts < FORM_TTL_MS) {
    return { ok: true, ...cached.data };
  }
  const res = await fetch(`${baseUrl}/pengukuran/view_pengukuran/${encodeURIComponent(id)}`, {
    method: "GET",
    headers: {
      Cookie: cookieHeader,
      Accept: "text/html,application/xhtml+xml,*/*",
    },
  });
  if (!res.ok) return { ok: false };
  const raw = await res.text();
  if (!raw || raw.length < 100) return { ok: false };

  // 1. Cek apakah Monaling memiliki file PDF asli siap unduh (mengandung TTD & format asli)
  const nativePdfBase64 = await tryFetchNativePdf(raw, baseUrl, cookieHeader, id);
  if (nativePdfBase64) {
    const data = { mode: "native_pdf", pdfBase64: nativePdfBase64 };
    if (FORM_CACHE.size > 40) FORM_CACHE.clear();
    FORM_CACHE.set(id, { ts: Date.now(), data });
    return { ok: true, ...data };
  }

  // 2. Jika halaman Monaling berupa HTML (berisi format lengkap + foto + tanda tangan),
  //    inline seluruh CSS & gambar (termasuk foto & TTD) agar browser merender PDF 100% identik
  const exactHtml = await buildSelfContainedFormHtml(raw, baseUrl, cookieHeader);
  const parsed = parseFullFormHtml(raw, baseUrl);
  const data = {
    mode: "exact_html",
    html: exactHtml,
    fallback: {
      docTanggal: parsed.docTanggal,
      tanggal: parsed.tanggal,
      waktu: parsed.waktu,
      alamat: parsed.alamat,
      kabKota: parsed.kabKota,
      kecamatan: parsed.kecamatan,
      kelurahan: parsed.kelurahan,
      teganganSaluran: parsed.teganganSaluran,
      kondisiLingkungan: parsed.kondisiLingkungan,
      kondisiUdara: parsed.kondisiUdara,
      konfigurasiJaringan: parsed.konfigurasiJaringan,
      maxMM: parsed.maxMM,
      maxML: parsed.maxML,
      rangingMeter: parsed.rangingMeter,
      points: parsed.points,
    },
  };

  if (FORM_CACHE.size > 40) FORM_CACHE.clear();
  FORM_CACHE.set(id, { ts: Date.now(), data });
  return { ok: true, ...data };
}

async function fetchExportBatch(baseUrl, cookieHeader, ids, deadlineMs, concurrency = 4) {
  const forms = {};
  let idx = 0;
  async function worker() {
    while (idx < ids.length && Date.now() < deadlineMs) {
      const currentId = ids[idx++];
      try {
        forms[currentId] = await fetchExportForm(baseUrl, cookieHeader, currentId);
      } catch (_) {
        forms[currentId] = { ok: false };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, () => worker()));
  return forms;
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

    // Mode batch export PDF asli / form lengkap + TTD Monaling: GET /api/monaling?exportIds=hash1,hash2
    const exportIdsParam = req.query && req.query.exportIds ? String(req.query.exportIds).trim() : "";
    if (exportIdsParam) {
      const ids = exportIdsParam
        .split(",")
        .map((s) => s.trim())
        .filter((s) => /^[a-zA-Z0-9_-]+$/.test(s))
        .slice(0, 2);

      const forms = await fetchExportBatch(BASE_URL, cookieHeader, ids, startMs + 8200, 2);
      res.setHeader("Cache-Control", "no-store, max-age=0");
      return res.status(200).json({
        source: "monaling",
        forms,
      });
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
        r.tegangan = d.tegangan || "";
        r.rangingMeter = d.rangingMeter != null ? d.rangingMeter : null;
        r.profile = d.profile || null;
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
