// Vercel Serverless Function — tarik & simpan data Keanekaragaman Hayati (Kehati)
// langsung dari Google Sheets PLN UPT Palembang:
// https://docs.google.com/spreadsheets/d/1KlPo7sgr2j1x05mi8ozqfffMgrbqzHglzvjJhNxezHI/edit#gid=1230558039
//
// GET  /api/kehati -> membaca sheet "%Indeks_Absolut", "Grafik_Hasil_Absolut", dan "Rekap Inventarisasi"
// POST /api/kehati -> meneruskan input penambahan Kehati (Tahun, Nama Spesies, Jumlah) ke KEHATI_APPS_SCRIPT_URL

const DEFAULT_SHEET_ID = "1KlPo7sgr2j1x05mi8ozqfffMgrbqzHglzvjJhNxezHI";

const GIDS = {
  indeks: "1230558039",   // %Indeks_Absolut
  grafik: "1967272872",   // Grafik_Hasil_Absolut
  rekap: "639692523",     // Rekap Inventarisasi
};

const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; PLN-UPT-Palembang-Dashboard/1.0)",
  Accept: "text/csv,text/plain;q=0.9,*/*;q=0.8",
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

function clean(v) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim();
}

function normKey(v) {
  return clean(v).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function parseNum(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = clean(v).replace(/^Rp\.?\s*/i, "");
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

function parseRekapMeta(grid) {
  const metaMap = new Map();
  const headerIdx = grid.findIndex((r) => r.some((c) => /nama\s*lokal/i.test(clean(c))));
  if (headerIdx < 0) return metaMap;
  const hRow = grid[headerIdx];
  const idxLokal = hRow.findIndex((c) => /nama\s*lokal/i.test(clean(c)));
  const idxIlmiah = hRow.findIndex((c) => /nama\s*ilmiah/i.test(clean(c)));
  const idxKlas = hRow.findIndex((c) => /klasifikasi/i.test(clean(c)));
  const idxSat = hRow.findIndex((c) => /satuan/i.test(clean(c)));

  // Kolom status IUCN, PP 7/1999, PermenLHK 106/2018 ada di baris headerIdx + 1
  const subRow = grid[headerIdx + 1] || [];
  const idxIucn = subRow.findIndex((c) => /iucn/i.test(clean(c)));
  const idxPp = subRow.findIndex((c) => /pp\s*no/i.test(clean(c)));
  const idxPermen = subRow.findIndex((c) => /permenlhk/i.test(clean(c)));

  for (let i = headerIdx + 2; i < grid.length; i++) {
    const r = grid[i];
    const lokal = clean(r[idxLokal]);
    if (!lokal || /^total$/i.test(lokal)) continue;
    metaMap.set(normKey(lokal), {
      ilmiah: idxIlmiah >= 0 ? clean(r[idxIlmiah]) : "",
      klasifikasi: idxKlas >= 0 ? clean(r[idxKlas]) || "Flora" : "Flora",
      iucn: idxIucn >= 0 ? clean(r[idxIucn]) || "LC" : "LC",
      statusPp: idxPp >= 0 ? clean(r[idxPp]) || "Tidak dilindungi" : "Tidak dilindungi",
      statusPermen: idxPermen >= 0 ? clean(r[idxPermen]) || "Tidak dilindungi" : "Tidak dilindungi",
      satuan: idxSat >= 0 ? clean(r[idxSat]) || "Batang" : "Batang",
    });
  }
  return metaMap;
}

function parseIndeksSheet(grid, metaMap) {
  // Cari baris yang memuat "Nama Spesies"
  const headIdx = grid.findIndex((r) => r.some((c) => /nama\s*spesies/i.test(clean(c))));
  if (headIdx < 0) return { years: [], species: [], totalsByYear: {}, shannonByYear: {} };

  const hRow = grid[headIdx];
  const subRow = grid[headIdx + 1] || [];
  const idxNo = hRow.findIndex((c) => /^no$/i.test(clean(c)));
  const idxNama = hRow.findIndex((c) => /nama\s*spesies/i.test(clean(c)));
  const idxPiStart = hRow.findIndex((c) => /^pi$/i.test(clean(c)));
  const idxPiLnStart = hRow.findIndex((c) => /pi\s*ln\s*pi/i.test(clean(c)));

  const nEnd = idxPiStart > idxNama ? idxPiStart : idxNama + 10;

  // Petakan kolom tahun pada blok n (hindari duplikat header "2026" kosong)
  const rawYearCols = [];
  for (let c = idxNama + 1; c < nEnd; c++) {
    const lbl = clean(subRow[c]);
    if (/^(rona\s*awal|20\d{2})$/i.test(lbl)) {
      rawYearCols.push({ col: c, label: /^rona/i.test(lbl) ? "Rona Awal" : lbl });
    }
  }

  // Untuk label tahun yang duplikat (misal 2026 muncul 2x), pilih kolom yang memiliki data terbanyak
  const chosenYearCols = [];
  const seenYears = new Set();
  for (const yc of rawYearCols) {
    if (seenYears.has(yc.label)) continue;
    seenYears.add(yc.label);
    const sameLabelCols = rawYearCols.filter((x) => x.label === yc.label);
    if (sameLabelCols.length === 1) {
      chosenYearCols.push(yc);
    } else {
      let best = sameLabelCols[0];
      let bestCount = -1;
      for (const cand of sameLabelCols) {
        let cnt = 0;
        for (let r = headIdx + 2; r < grid.length; r++) {
          if (/^total/i.test(clean(grid[r][idxNo])) || /^total/i.test(clean(grid[r][idxNama]))) continue;
          const v = parseNum(grid[r][cand.col]);
          if (v !== null && v > 0) cnt++;
        }
        if (cnt > bestCount) {
          bestCount = cnt;
          best = cand;
        }
      }
      chosenYearCols.push(best);
    }
  }

  // Petakan kolom pi ln pi untuk baca H' dari baris TOTAL
  const piLnCols = [];
  if (idxPiLnStart > 0) {
    const seenH = new Set();
    for (let c = idxPiLnStart; c < subRow.length; c++) {
      const lbl = clean(subRow[c]);
      if (/^(rona\s*awal|20\d{2})$/i.test(lbl)) {
        const normLbl = /^rona/i.test(lbl) ? "Rona Awal" : lbl;
        if (!seenH.has(normLbl)) {
          seenH.add(normLbl);
          piLnCols.push({ col: c, label: normLbl });
        }
      }
    }
  }

  const species = [];
  const totalsByYear = {};
  const shannonByYear = {};

  for (let r = headIdx + 2; r < grid.length; r++) {
    const row = grid[r];
    const noCell = clean(row[idxNo]);
    const nama = clean(row[idxNama]);

    if (/^total/i.test(noCell) || /^total/i.test(nama)) {
      for (const yc of chosenYearCols) {
        const tv = parseNum(row[yc.col]);
        if (tv !== null) totalsByYear[yc.label] = Math.round(tv);
      }
      for (const hc of piLnCols) {
        const hv = parseNum(row[hc.col]);
        if (hv !== null) shannonByYear[hc.label] = Math.round(hv * 10000) / 10000;
      }
      continue;
    }

    if (!nama) continue;

    const counts = {};
    let latestVal = 0;
    let latestYear = "";
    for (const yc of chosenYearCols) {
      const val = parseNum(row[yc.col]);
      if (val !== null) {
        counts[yc.label] = Math.round(val);
        if (val > 0 || !latestYear) {
          latestVal = Math.round(val);
          latestYear = yc.label;
        }
      } else {
        counts[yc.label] = null;
      }
    }

    const meta = metaMap.get(normKey(nama)) || {
      ilmiah: "",
      klasifikasi: "Flora",
      iucn: "LC",
      statusPp: "Tidak dilindungi",
      statusPermen: "Tidak dilindungi",
      satuan: /rumput/i.test(nama) ? "m2" : "Batang",
    };

    species.push({
      no: parseInt(noCell, 10) || species.length + 1,
      nama,
      ilmiah: meta.ilmiah,
      klasifikasi: meta.klasifikasi,
      iucn: meta.iucn,
      statusPp: meta.statusPp,
      statusPermen: meta.statusPermen,
      satuan: meta.satuan,
      counts,
      latestVal,
      latestYear,
    });
  }

  // Hitung ulang total tahun bila baris TOTAL kosong pada tahun baru (misal 2027+)
  const years = chosenYearCols.map((y) => y.label);
  for (const yr of years) {
    const sum = species.reduce((acc, sp) => acc + (Number(sp.counts[yr]) || 0), 0);
    if (sum > 0 && (!totalsByYear[yr] || totalsByYear[yr] === 0)) {
      totalsByYear[yr] = sum;
    }
  }

  return { years, species, totalsByYear, shannonByYear };
}

function parseGrafikSheet(grid, indeksData) {
  const headIdx = grid.findIndex((r) => r.some((c) => /^tahun$/i.test(clean(c))));
  const trendMap = new Map();

  if (headIdx >= 0) {
    const hRow = grid[headIdx];
    const idxTh = hRow.findIndex((c) => /^tahun$/i.test(clean(c)));
    const idxVar = hRow.findIndex((c) => /variasi\s*spesies/i.test(clean(c)));
    const idxJml = hRow.findIndex((c) => /jumlah\s*pohon/i.test(clean(c)));
    const idxH = hRow.findIndex((c) => /indeks|h[’']/i.test(clean(c)));
    const idxAng = hRow.findIndex((c) => /anggaran/i.test(clean(c)));

    for (let i = headIdx + 1; i < grid.length; i++) {
      const r = grid[i];
      const thRaw = clean(r[idxTh]);
      if (!thRaw) continue;
      const tahun = /^rona/i.test(thRaw) ? "Rona Awal" : thRaw;
      const variasi = idxVar >= 0 ? parseNum(r[idxVar]) : null;
      const jumlah = idxJml >= 0 ? parseNum(r[idxJml]) : null;
      const indeksH = idxH >= 0 ? parseNum(r[idxH]) : null;
      const anggaran = idxAng >= 0 ? parseNum(r[idxAng]) : null;
      if (variasi === null && jumlah === null && indeksH === null && anggaran === null) continue;
      trendMap.set(tahun, {
        tahun,
        variasi: variasi !== null ? Math.round(variasi) : 0,
        jumlah: jumlah !== null ? Math.round(jumlah) : 0,
        indeksH: indeksH !== null ? Math.round(indeksH * 10000) / 10000 : 0,
        anggaran: anggaran !== null ? Math.round(anggaran) : 0,
      });
    }
  }

  // Pastikan setiap tahun yang memiliki data pada %Indeks_Absolut ter-update (termasuk input baru tahun 2027+)
  for (const yr of indeksData.years) {
    const spActive = indeksData.species.filter((sp) => (Number(sp.counts[yr]) || 0) > 0);
    const totalN = spActive.reduce((s, sp) => s + (Number(sp.counts[yr]) || 0), 0);
    if (totalN <= 0) continue;

    // Hitung Shannon-Wiener standar H' = -Σ(pi * ln(pi)) sebagai fallback bila tahun belum ada di sheet grafik
    let calcH = 0;
    for (const sp of spActive) {
      const pi = Number(sp.counts[yr]) / totalN;
      if (pi > 0) calcH += -pi * Math.log(pi);
    }

    if (trendMap.has(yr)) {
      const cur = trendMap.get(yr);
      // Jika total dari %Indeks_Absolut berubah karena input baru, sinkronkan jumlah & variasi
      if (totalN > cur.jumlah) cur.jumlah = totalN;
      if (spActive.length > cur.variasi) cur.variasi = spActive.length;
    } else {
      trendMap.set(yr, {
        tahun: yr,
        variasi: spActive.length,
        jumlah: totalN,
        indeksH: indeksData.shannonByYear[yr] || Math.round(calcH * 10000) / 10000,
        anggaran: 0,
      });
    }
  }

  const orderWeight = (t) => (t === "Rona Awal" ? 0 : parseInt(t, 10) || 9999);
  return Array.from(trendMap.values()).sort((a, b) => orderWeight(a.tahun) - orderWeight(b.tahun));
}

export default async function handler(req, res) {
  const sheetId = process.env.KEHATI_SHEET_ID || DEFAULT_SHEET_ID;
  const appsScriptUrl = process.env.KEHATI_APPS_SCRIPT_URL || "";

  if (req.method === "POST") {
    try {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      const tahun = String(body.tahun || "").trim();
      const namaSpesies = clean(body.namaSpesies || body.spesies || "");
      const jumlah = parseNum(body.jumlah);
      const mode = body.mode === "set" ? "set" : "add";
      const satuan = clean(body.satuan || "Batang") || "Batang";

      if (!/^20\d{2}$/.test(tahun)) {
        return res.status(400).json({ ok: false, error: "Tahun tidak valid (gunakan format 4 digit, misal 2026)." });
      }
      if (!namaSpesies) {
        return res.status(400).json({ ok: false, error: "Nama Spesies wajib diisi." });
      }
      if (jumlah === null || jumlah <= 0) {
        return res.status(400).json({ ok: false, error: "Jumlah penambahan harus berupa angka lebih dari 0." });
      }

      if (!appsScriptUrl) {
        return res.status(501).json({
          ok: false,
          needsSetup: true,
          error: "Webhook Google Apps Script Keanekaragaman Hayati (KEHATI_APPS_SCRIPT_URL) belum terpasang di Vercel.",
        });
      }

      const fwd = await fetch(appsScriptUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tahun, namaSpesies, jumlah: Math.round(jumlah), mode, satuan }),
        redirect: "follow",
      });
      const text = await fwd.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (_) {
        parsed = { ok: fwd.ok, raw: text.slice(0, 300) };
      }
      if (!fwd.ok || !parsed.ok) {
        return res.status(502).json({
          ok: false,
          error: parsed.error || `Gagal menulis ke Google Sheets (HTTP ${fwd.status}).`,
        });
      }
      return res.status(200).json(parsed);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: "Gagal menyimpan data penambahan Keanekaragaman Hayati.",
        detail: err?.message || String(err),
      });
    }
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const [indeksGrid, grafikGrid, rekapGrid] = await Promise.all([
      fetchSheetGrid(sheetId, GIDS.indeks),
      fetchSheetGrid(sheetId, GIDS.grafik),
      fetchSheetGrid(sheetId, GIDS.rekap).catch(() => []),
    ]);

    const metaMap = parseRekapMeta(rekapGrid);
    const indeksData = parseIndeksSheet(indeksGrid, metaMap);
    const yearlyTrend = parseGrafikSheet(grafikGrid, indeksData);

    const activeYears = yearlyTrend.map((x) => x.tahun);
    const latestTrend = yearlyTrend[yearlyTrend.length - 1] || {
      tahun: "2026",
      variasi: indeksData.species.length,
      jumlah: 0,
      indeksH: 0,
      anggaran: 0,
    };
    const baselineTrend = yearlyTrend[0] || { tahun: "Rona Awal", variasi: 0, jumlah: 0, indeksH: 0, anggaran: 0 };
    const totalAnggaran = yearlyTrend.reduce((s, x) => s + (Number(x.anggaran) || 0), 0);

    const nocache = req.query && (req.query.nocache === "1" || req.query.nocache === "true");
    res.setHeader(
      "Cache-Control",
      nocache ? "no-store, max-age=0" : "s-maxage=300, stale-while-revalidate=900"
    );

    return res.status(200).json({
      source: "google_sheets",
      canWrite: Boolean(appsScriptUrl),
      updatedAt: new Date().toISOString(),
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=${GIDS.indeks}`,
      years: indeksData.years,
      activeYears,
      summary: {
        latestYear: latestTrend.tahun,
        totalSpesies: latestTrend.variasi,
        totalPohon: latestTrend.jumlah,
        indeksH: latestTrend.indeksH,
        baselinePohon: baselineTrend.jumlah,
        baselineSpesies: baselineTrend.variasi,
        growthPohon: Math.max(0, latestTrend.jumlah - baselineTrend.jumlah),
        growthPct: baselineTrend.jumlah > 0
          ? Math.round(((latestTrend.jumlah - baselineTrend.jumlah) / baselineTrend.jumlah) * 1000) / 10
          : 0,
        totalAnggaran,
      },
      yearlyTrend,
      species: indeksData.species,
    });
  } catch (err) {
    return res.status(500).json({
      error: "Gagal menarik data Keanekaragaman Hayati dari Google Sheets.",
      detail: err?.message || String(err),
    });
  }
}
