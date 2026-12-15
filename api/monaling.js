// Vercel Serverless Function — proxy aman ke portal Monaling PLN UPT Palembang.
// Kredensial Monaling TIDAK pernah dikirim ke browser; dibaca dari Environment Variables Vercel.
//
// Endpoint ini dipanggil oleh dashboard sebagai:  GET /api/monaling
//
// Set Environment Variables di Vercel (Settings > Environment Variables):
//   MONALING_USERNAME    = username akun Monaling (contoh: admin_uptpalembang)
//   MONALING_PASSWORD    = password akun Monaling
//   MONALING_MEDAN_PATH  = path halaman/API data Medan Magnet & Listrik di Monaling
//                          (contoh: /admin/medan_magnet atau endpoint JSON DataTables-nya)
//   MONALING_BASE_URL    = (opsional, default: https://admin.monaling.com)

function parseNum(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v == null) return null;
  const cleaned = String(v)
    .replace(/[^\d,.\-]/g, "")
    .replace(/\.(?=\d{3}(?:\D|$))/g, "")
    .replace(",", ".");
  const n = parseFloat(cleaned);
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

function pickField(obj, patterns) {
  const entries = Object.entries(obj || {});
  for (const pat of patterns) {
    const found = entries.find(([k]) => pat.test(k.toLowerCase()));
    if (found && found[1] != null && String(found[1]).trim() !== "") {
      return found[1];
    }
  }
  return "";
}

function normalizeRecord(raw) {
  const segmen = stripTags(
    pickField(raw, [/segmen/, /ruas/, /penghantar/, /bay/, /jalur/, /sutt|sutet/, /ultg/, /kategori/])
  );
  const lokasi = stripTags(
    pickField(raw, [/lokasi/, /gardu/, /aset/, /gi\b/, /unit/, /tempat/, /nama/])
  );
  const titik = stripTags(
    pickField(raw, [/titik/, /posisi/, /jarak/, /tower/, /span/, /point/, /keterangan/])
  );
  const mlRaw = pickField(raw, [/medan.?listrik/, /listrik/, /\bml\b/, /kv/, /electric/]);
  const mmRaw = pickField(raw, [/medan.?magnet/, /magnet/, /\bmm\b/, /tesla/, /\but\b|µt|μt/, /magnetic/]);
  const tanggal = stripTags(
    pickField(raw, [/tanggal/, /tgl/, /date/, /waktu/, /periode/, /bulan/, /tahun/])
  );
  const status = stripTags(
    pickField(raw, [/status/, /approval/, /verifikasi/, /state/])
  ).toUpperCase();

  const ml = parseNum(mlRaw);
  const mm = parseNum(mmRaw);

  return {
    segmen: segmen || lokasi || "Segmen Umum",
    lokasi: lokasi || segmen || "–",
    titik: titik || "–",
    ml: ml ?? 0,
    mm: mm ?? 0,
    tanggal: tanggal || "–",
    status: status || "APPROVED",
    _hasMetric: ml !== null || mm !== null,
  };
}

function isApprovedRow(r) {
  const st = String(r.status || "").trim().toUpperCase();
  if (!st) return true;
  if (/REJECT|TOLAK|WAITING|PENDING|DRAFT|BELUM/.test(st)) return false;
  return /APPROV|SETUJU|VALID|TERVERIFIKASI|AKTIF/.test(st);
}

function parseHtmlTables(html) {
  const tables = html.match(/<table[\s\S]*?<\/table>/gi) || [];
  let bestRows = [];

  for (const tbl of tables) {
    const trMatches = tbl.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    if (trMatches.length < 2) continue;

    let headers = [];
    const rows = [];
    for (const tr of trMatches) {
      const ths = tr.match(/<th[\s\S]*?<\/th>/gi);
      const tds = tr.match(/<td[\s\S]*?<\/td>/gi);
      if (ths && ths.length && !headers.length) {
        headers = ths.map((c) => stripTags(c));
        continue;
      }
      if (tds && tds.length) {
        const vals = tds.map((c) => stripTags(c));
        const obj = {};
        vals.forEach((v, idx) => {
          const key = headers[idx] || `col_${idx}`;
          obj[key] = v;
        });
        const norm = normalizeRecord(obj);
        if (norm._hasMetric) rows.push(norm);
      }
    }
    if (rows.length > bestRows.length) bestRows = rows;
  }

  return bestRows.map(({ _hasMetric, ...rest }) => rest);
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

export default async function handler(req, res) {
  const BASE_URL = (process.env.MONALING_BASE_URL || "https://admin.monaling.com").replace(/\/+$/, "");
  const USERNAME = process.env.MONALING_USERNAME;
  const PASSWORD = process.env.MONALING_PASSWORD;
  const MEDAN_PATH = process.env.MONALING_MEDAN_PATH;

  if (!USERNAME || !PASSWORD || !MEDAN_PATH) {
    return res.status(500).json({
      error: "Konfigurasi Monaling belum lengkap.",
      detail:
        "Environment variable MONALING_USERNAME, MONALING_PASSWORD, dan MONALING_MEDAN_PATH " +
        "belum di-set di Vercel (Settings > Environment Variables).",
    });
  }

  try {
    // 1. Login ke Monaling (CodeIgniter endpoint: POST /LoginAdmin/auth)
    const loginBody = new URLSearchParams({
      username: USERNAME,
      password: PASSWORD,
    });

    const loginRes = await fetch(`${BASE_URL}/LoginAdmin/auth`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: loginBody.toString(),
    });

    if (!loginRes.ok) {
      return res.status(502).json({
        error: `Login Monaling gagal (HTTP ${loginRes.status}).`,
        detail: "Periksa koneksi ke admin.monaling.com atau status server Monaling.",
      });
    }

    const cookieHeader = extractCookies(loginRes);
    const loginText = await loginRes.text();
    let loginJson = null;
    try {
      loginJson = JSON.parse(loginText);
    } catch (_) {}

    if (loginJson && loginJson.status === false) {
      return res.status(401).json({
        error: "Autentikasi Monaling ditolak.",
        detail: stripTags(loginJson.error || "Username atau password tidak sesuai."),
      });
    }

    if (!cookieHeader) {
      return res.status(502).json({
        error: "Cookie sesi Monaling tidak ditemukan setelah login.",
        detail: "Pastikan endpoint /LoginAdmin/auth mengembalikan cookie sesi.",
      });
    }

    // 2. Ambil data Medan Magnet & Listrik menggunakan sesi yang sudah login
    const dataUrl = /^https?:\/\//i.test(MEDAN_PATH)
      ? MEDAN_PATH
      : `${BASE_URL}/${MEDAN_PATH.replace(/^\/+/, "")}`;

    const dataRes = await fetch(dataUrl, {
      method: "GET",
      headers: {
        Cookie: cookieHeader,
        Accept: "application/json, text/html, */*",
        "X-Requested-With": "XMLHttpRequest",
      },
    });

    if (!dataRes.ok) {
      return res.status(dataRes.status).json({
        error: `Monaling menolak pengambilan data (HTTP ${dataRes.status}).`,
        detail: `Periksa nilai MONALING_MEDAN_PATH (${MEDAN_PATH}).`,
      });
    }

    const contentType = (dataRes.headers.get("content-type") || "").toLowerCase();
    const payload = await dataRes.text();
    let rows = [];

    if (contentType.includes("application/json") || payload.trim().startsWith("{") || payload.trim().startsWith("[")) {
      const parsed = JSON.parse(payload);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.data)
          ? parsed.data
          : Array.isArray(parsed.aaData)
            ? parsed.aaData
            : Array.isArray(parsed.rows)
              ? parsed.rows
              : [];

      rows = list
        .map((item) => normalizeRecord(item))
        .filter((r) => r._hasMetric && isApprovedRow(r))
        .map(({ _hasMetric, ...rest }) => rest);
    } else {
      rows = parseHtmlTables(payload).filter((r) => isApprovedRow(r));
    }

    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    return res.status(200).json({
      source: "monaling",
      approvedOnly: true,
      updatedAt: new Date().toISOString(),
      count: rows.length,
      rows,
    });
  } catch (e) {
    return res.status(502).json({
      error: "Gagal menghubungi portal Monaling.",
      detail: e.message,
    });
  }
}
