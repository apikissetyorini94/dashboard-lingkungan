// Vercel Serverless Function — tarik & kirim data BBM Genset 2026 & Kendaraan 2026
// dari Google Sheets "Genset 2026" (gid=1047201986) dan "Kendaraan 2026" (gid=627069343).
//
// GET  /api/genset            -> membaca data live Genset 2026 + Kendaraan 2026
// POST /api/genset            -> mengirim input BBM ke Google Sheets via Google Apps Script Web App
//
// Environment Variable opsional di Vercel (Settings > Environment Variables):
//   GENSET_APPS_SCRIPT_URL = URL Web App dari Google Apps Script (scripts/genset_apps_script.gs)

const DEFAULT_SHEET_ID = "1jcqZuqs-My9Icg8XxxJnRe7xujN-19KfXBwpjqvcKS4";
const DEFAULT_GID_GENSET = "1047201986";
const DEFAULT_GID_KENDARAAN = "627069343";
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MEI", "JUN", "JUL", "AGS", "SEP", "OKT", "NOV", "DES"];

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

function parseLiter(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v == null) return null;
  let s = String(v).trim();
  if (!s || s === "-" || s === "–" || /^#/.test(s)) return null;

  // Tangani salah ketik dua titik seperti "195.604.00" (seharusnya 195.60)
  if (/^\d{1,4}\.\d{2,3}\.00$/.test(s)) {
    const parts = s.split(".");
    s = `${parts[0]}.${parts[1].slice(0, 2)}`;
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    s = s.replace(/,/g, "");
  } else if (s.includes(",") && !s.includes(".")) {
    s = s.replace(",", ".");
  } else {
    s = s.replace(/,/g, "");
  }

  const n = parseFloat(s);
  return Number.isFinite(n) ? Number(n.toFixed(2)) : null;
}

function normBbm(v) {
  const s = String(v || "").trim();
  if (!s || s === "-") return "–";
  if (/solar|dex|diesel/i.test(s)) return /dex/i.test(s) ? "Solar/Dexlite" : "Solar";
  if (/bensin|pertalite|pertamax/i.test(s)) return /pertalite|pertamax/i.test(s) ? "Pertalite/Pertamax" : "Bensin";
  return s;
}

function bbmCategory(v) {
  return /solar|dex|diesel/i.test(String(v || "")) ? "Solar" : "Bensin";
}

function normUltg(s) {
  const raw = String(s || "").trim();
  if (/boom\s*baru|boombaru/i.test(raw)) return "ULTG Boom Baru";
  if (/borang/i.test(raw)) return "ULTG Borang";
  if (/keramasan/i.test(raw)) return "ULTG Keramasan";
  if (/betung/i.test(raw)) return "ULTG Betung";
  if (/belitung/i.test(raw)) return "ULTG Belitung";
  if (/bangka/i.test(raw)) return "ULTG Bangka";
  return raw || "UPT Palembang";
}

function parseGensetSheet(csvText) {
  const matrix = parseCsv(csvText);
  const items = [];
  const monthly = Array(12).fill(0);

  for (let i = 0; i < matrix.length; i++) {
    const cols = matrix[i];
    if (!cols || cols.length < 15) continue;
    const no = parseInt(String(cols[0] || "").trim(), 10);
    const tahun = String(cols[1] || "").trim();
    const lokasi = String(cols[2] || "").trim();
    if (!no || !/^20\d{2}$/.test(tahun) || !lokasi || /^TOTAL$/i.test(lokasi)) continue;

    const months = [];
    for (let m = 0; m < 12; m++) {
      const v = parseLiter(cols[10 + m]);
      months.push(v);
      if (v !== null) monthly[m] = Number((monthly[m] + v).toFixed(2));
    }

    const total = Number(months.reduce((a, b) => a + (b || 0), 0).toFixed(2));
    const bbm = normBbm(cols[3]);

    items.push({
      sheetRow: i + 1,
      no,
      tahun,
      lokasi,
      bbm,
      bbmGroup: bbmCategory(bbm),
      merk: String(cols[4] || "").trim(),
      seri: String(cols[5] || "").trim(),
      kva: String(cols[6] || "").trim(),
      kw: String(cols[7] || "").trim(),
      jmlPln: String(cols[8] || "").trim(),
      months,
      total,
      jam: parseLiter(cols[23]),
      kondisi: String(cols[24] || "").trim(),
      ket: String(cols[25] || "").trim(),
    });
  }

  return { items, monthly };
}

function parseKendaraanSheet(csvText) {
  const matrix = parseCsv(csvText);
  const items = [];
  const monthly = Array(12).fill(0);

  for (let i = 0; i < matrix.length; i++) {
    const cols = matrix[i];
    if (!cols || cols.length < 15) continue;
    const no = parseInt(String(cols[0] || "").trim(), 10);
    const tahun = String(cols[1] || "").trim();
    const lokasi = normUltg(cols[2]);
    if (!no || !/^20\d{2}$/.test(tahun) || !lokasi || /^TOTAL$/i.test(lokasi)) continue;

    const months = [];
    for (let m = 0; m < 12; m++) {
      const v = parseLiter(cols[9 + m]);
      months.push(v);
      if (v !== null) monthly[m] = Number((monthly[m] + v).toFixed(2));
    }

    const total = Number(months.reduce((a, b) => a + (b || 0), 0).toFixed(2));
    const bbm = normBbm(cols[4]);

    items.push({
      sheetRow: i + 1,
      no,
      tahun,
      lokasi,
      jenis: String(cols[3] || "").trim(),
      bbm,
      bbmGroup: bbmCategory(bbm),
      unit: String(cols[5] || "").trim(),
      plat: String(cols[6] || "").trim() || `Unit #${no}`,
      kepemilikan: String(cols[7] || "").trim() ? "Milik PLN" : "Sewa/Leasing",
      months,
      total,
      ket: String(cols[22] || "").trim(),
    });
  }

  return { items, monthly };
}

export default async function handler(req, res) {
  const sheetId = process.env.GENSET_SPREADSHEET_ID || DEFAULT_SHEET_ID;
  const gidGenset = process.env.GENSET_GID || DEFAULT_GID_GENSET;
  const gidKendaraan = process.env.KENDARAAN_GID || DEFAULT_GID_KENDARAAN;
  const appsScriptUrl = String(process.env.GENSET_APPS_SCRIPT_URL || "").trim();

  // POST: Kirim input BBM langsung ke Google Sheets melalui Apps Script Web App
  if (req.method === "POST") {
    if (!appsScriptUrl) {
      return res.status(501).json({
        error: "Endpoint tulis Google Sheets (GENSET_APPS_SCRIPT_URL) belum diatur di Vercel.",
        detail:
          "Pasang skrip scripts/genset_apps_script.gs di Google Sheets (Ekstensi > Apps Script > Deploy Web App), " +
          "lalu masukkan URL-nya ke Vercel Environment Variable GENSET_APPS_SCRIPT_URL.",
      });
    }

    try {
      const payload = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
      const { tipe, lokasi, plat, bulanIdx, liter, mode, jamOperasi, kondisi, keterangan } = payload;

      if (!["genset", "kendaraan"].includes(tipe)) {
        return res.status(400).json({ error: "Tipe input harus 'genset' atau 'kendaraan'." });
      }
      const mIdx = parseInt(bulanIdx, 10);
      const literVal = parseFloat(liter);
      if (isNaN(mIdx) || mIdx < 0 || mIdx > 11) {
        return res.status(400).json({ error: "Bulan tidak valid (0–11)." });
      }
      if (isNaN(literVal) || literVal < 0) {
        return res.status(400).json({ error: "Jumlah liter BBM harus berupa angka ≥ 0." });
      }

      const forward = await fetch(appsScriptUrl, {
        method: "POST",
        redirect: "follow",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tipe,
          lokasi: String(lokasi || "").trim(),
          plat: String(plat || "").trim(),
          bulanIdx: mIdx,
          bulan: MONTHS[mIdx],
          liter: literVal,
          mode: mode === "add" ? "add" : "set",
          jamOperasi: jamOperasi !== undefined && jamOperasi !== "" ? parseFloat(jamOperasi) : null,
          kondisi: String(kondisi || "").trim(),
          keterangan: String(keterangan || "").trim(),
        }),
      });

      const txt = await forward.text();
      let parsed = null;
      try {
        parsed = JSON.parse(txt);
      } catch (_) {}

      if (!forward.ok || (parsed && parsed.ok === false)) {
        return res.status(502).json({
          error: (parsed && parsed.error) || `Google Apps Script menolak permintaan (HTTP ${forward.status}).`,
          detail: (parsed && parsed.detail) || txt.slice(0, 300),
        });
      }

      return res.status(200).json({
        ok: true,
        message: (parsed && parsed.message) || "Data BBM berhasil disimpan ke Google Sheets.",
        result: parsed,
      });
    } catch (e) {
      return res.status(502).json({
        error: "Gagal mengirim data ke Google Apps Script.",
        detail: e.message,
      });
    }
  }

  // GET: Baca live kedua sheet (Genset 2026 + Kendaraan 2026)
  try {
    const bust = req.query && req.query.nocache ? `&_t=${Date.now()}` : "";
    const urlG = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gidGenset}${bust}`;
    const urlK = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gidKendaraan}${bust}`;

    const [resG, resK] = await Promise.all([
      fetch(urlG, { redirect: "follow", headers: { Accept: "text/csv,*/*" } }),
      fetch(urlK, { redirect: "follow", headers: { Accept: "text/csv,*/*" } }),
    ]);

    if (!resG.ok) {
      return res.status(resG.status).json({ error: `Gagal membaca sheet Genset 2026 (HTTP ${resG.status}).` });
    }

    const genset = parseGensetSheet(await resG.text());
    const kendaraan = resK.ok ? parseKendaraanSheet(await resK.text()) : { items: [], monthly: Array(12).fill(0) };

    const totalGenset = Number(genset.items.reduce((a, b) => a + b.total, 0).toFixed(2));
    const totalKendaraan = Number(kendaraan.items.reduce((a, b) => a + b.total, 0).toFixed(2));

    // Estimasi emisi Scope 1 GRK (faktor emisi IPCC/KLHK: Solar ≈ 2.68 kg CO2/L, Bensin ≈ 2.31 kg CO2/L)
    const solarTotal =
      genset.items.filter((x) => x.bbmGroup === "Solar").reduce((a, b) => a + b.total, 0) +
      kendaraan.items.filter((x) => x.bbmGroup === "Solar").reduce((a, b) => a + b.total, 0);
    const bensinTotal =
      genset.items.filter((x) => x.bbmGroup !== "Solar").reduce((a, b) => a + b.total, 0) +
      kendaraan.items.filter((x) => x.bbmGroup !== "Solar").reduce((a, b) => a + b.total, 0);
    const co2Ton = Number(((solarTotal * 2.68 + bensinTotal * 2.31) / 1000).toFixed(2));

    const monthly = MONTHS.map((bulan, i) => ({
      bulan,
      genset: genset.monthly[i],
      kendaraan: kendaraan.monthly[i],
      total: Number((genset.monthly[i] + kendaraan.monthly[i]).toFixed(2)),
    }));

    if (req.query && req.query.nocache) {
      res.setHeader("Cache-Control", "no-store");
    } else {
      res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=600");
    }

    return res.status(200).json({
      source: "google_sheets",
      canWrite: Boolean(appsScriptUrl),
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=${gidGenset}`,
      updatedAt: new Date().toISOString(),
      summary: {
        totalGenset,
        totalKendaraan,
        grandTotal: Number((totalGenset + totalKendaraan).toFixed(2)),
        unitGenset: genset.items.length,
        unitKendaraan: kendaraan.items.length,
        solarTotal: Number(solarTotal.toFixed(2)),
        bensinTotal: Number(bensinTotal.toFixed(2)),
        co2Ton,
      },
      monthly,
      genset: genset.items,
      kendaraan: kendaraan.items,
    });
  } catch (e) {
    return res.status(502).json({
      error: "Gagal mengambil data BBM Genset & Kendaraan dari Google Sheets.",
      detail: e.message,
    });
  }
}
