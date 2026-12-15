// Vercel Serverless Function — tarik data Penggunaan Air Bersih 2026 (per GI per Bulan)
// langsung dari Google Sheets sheet "Air 2026" (+ bacaan penutup Des 2025 untuk selisih Jan 2026).
//
// Endpoint dipanggil dashboard sebagai: GET /api/air-bersih

const DEFAULT_SHEET_ID = "1no6SP6Ng2XBwi1es0BxIaldsb3laAeXLtD2VfJCMC4g";
const DEFAULT_SHEET_2026 = "Air 2026";
const DEFAULT_GID_2025 = "1859266602";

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

function parseMeterNum(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v == null) return null;
  let s = String(v).trim();
  if (!s || s === "-" || s === "–" || /^#/.test(s)) return null;

  // Format seperti "13,405.82" (koma ribuan, titik desimal)
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    s = s.replace(/,/g, "");
  } else if (/^\d{1,3}(\.\d{3})+\.\d{1,2}$/.test(s)) {
    // Format ambigu seperti "1.446.06" -> ribuan titik + desimal titik terakhir
    const lastDot = s.lastIndexOf(".");
    s = s.slice(0, lastDot).replace(/\./g, "") + s.slice(lastDot);
  } else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
    // Format Indonesia "1.446,06"
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (s.includes(",") && !s.includes(".")) {
    s = s.replace(",", ".");
  } else {
    s = s.replace(/,/g, "");
  }

  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

function normName(s) {
  return String(s || "")
    .toUpperCase()
    .replace(/^KANTOR\s+/, "")
    .replace(/BOOM\s+BARU/g, "BOOMBARU")
    .replace(/TANJUNG\s+API[\s-]+API/g, "TANJUNG API-API")
    .replace(/\s+/g, " ")
    .trim();
}

function inferUltg(sarana) {
  const s = String(sarana || "");
  if (/^kantor\s*upt|^upt\s*palembang/i.test(s)) return "Kantor UPT Palembang";
  if (/keramasan|bungaran|mariana|kedukan|jakabaring|kayu\s*agung/i.test(s)) return "ULTG Keramasan";
  if (/boom\s*baru|boombaru|juaro|seduduk|talang\s*ratu|siguntang|kota\s*timur/i.test(s)) return "ULTG Boom Baru";
  if (/borang|kota\s*barat|talang\s*kelapa|gandus|tanjung\s*api|kenten/i.test(s)) return "ULTG Borang";
  if (/betung|sekayu|sungai\s*lilin/i.test(s)) return "ULTG Betung";
  if (/pangkal|airanyir|sungai\s*liat|kelapa\b|muntok|koba|toboali|suge|dukong|manggar/i.test(s)) return "ULTG Bangka Belitung";
  return "UPT Palembang";
}

function normSumber(s) {
  const raw = String(s || "").trim();
  if (!raw) return "–";
  if (/pdam/i.test(raw)) return "PDAM";
  if (/pam/i.test(raw)) return "PAM Swasta";
  if (/hujan/i.test(raw)) return "Air Hujan";
  if (/kit|pembangkit/i.test(raw)) return "Air KIT Pembangkit";
  if (/tangki|tanki/i.test(raw)) return "Beli Air Tangki";
  if (/sumur\s*bor/i.test(raw)) return "Sumur Bor";
  if (/asin/i.test(raw)) return "Sumur Air Asin";
  if (/sumur/i.test(raw)) return "Sumur";
  return raw;
}

function extractDes2025Map(csvText) {
  const map = new Map();
  const matrix = parseCsv(csvText);
  // Di sheet 2025, baris meteran dimulai setelah header "BACAAN PADA METERAN"
  let inMeterSection = false;
  for (const cols of matrix) {
    const firstCells = `${cols[1] || ""} ${cols[2] || ""}`;
    if (/BACAAN PADA METERAN/i.test(firstCells)) {
      inMeterSection = true;
      continue;
    }
    if (inMeterSection && /PENGGUNAAN AIR PER MINGGU/i.test(firstCells)) {
      break;
    }
    if (!inMeterSection) continue;
    const no = parseInt(String(cols[1] || "").trim(), 10);
    const sarana = String(cols[2] || "").trim();
    if (!no || !sarana || /^contoh/i.test(sarana)) continue;

    // Kolom bacaan terakhir Des 2025 berada tepat sebelum kolom TOTAL (kolom index 55 atau 54)
    const desVal = parseMeterNum(cols[55]) ?? parseMeterNum(cols[54]);
    if (desVal !== null && desVal > 0) {
      map.set(normName(sarana), desVal);
    }
  }
  return map;
}

export default async function handler(req, res) {
  const sheetId = process.env.AIR_BERSIH_SPREADSHEET_ID || DEFAULT_SHEET_ID;
  const sheet2026 = process.env.AIR_BERSIH_SHEET_NAME || DEFAULT_SHEET_2026;
  const gid2025 = process.env.AIR_BERSIH_GID_2025 || DEFAULT_GID_2025;
  const appsScriptUrl = String(process.env.AIR_BERSIH_APPS_SCRIPT_URL || "").trim();

  // POST: Kirim bacaan meteran / pemakaian air ke sheet "Air 2026" via Google Apps Script Web App
  if (req.method === "POST") {
    if (!appsScriptUrl) {
      return res.status(501).json({
        error: "Endpoint tulis Google Sheets (AIR_BERSIH_APPS_SCRIPT_URL) belum diatur di Vercel.",
        detail:
          "Pasang skrip scripts/air_bersih_apps_script.gs di Google Sheets Air 2026 (Ekstensi > Apps Script > Deploy Web App), " +
          "lalu masukkan URL /exec ke Vercel Environment Variable AIR_BERSIH_APPS_SCRIPT_URL.",
      });
    }

    try {
      const payload = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
      const { sarana, bulanIdx, nilai, mode, sumber, flowmeter } = payload;
      const mIdx = parseInt(bulanIdx, 10);
      const numVal = parseFloat(nilai);

      if (!sarana || String(sarana).trim() === "") {
        return res.status(400).json({ error: "Pilih sarana / Gardu Induk terlebih dahulu." });
      }
      if (isNaN(mIdx) || mIdx < 0 || mIdx > 11) {
        return res.status(400).json({ error: "Bulan tidak valid (0–11)." });
      }
      if (isNaN(numVal) || numVal < 0) {
        return res.status(400).json({ error: "Nilai meteran / pemakaian harus angka ≥ 0." });
      }

      const forward = await fetch(appsScriptUrl, {
        method: "POST",
        redirect: "follow",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sarana: String(sarana).trim(),
          bulanIdx: mIdx,
          bulan: MONTHS[mIdx],
          nilai: numVal,
          mode: mode === "usage" ? "usage" : "meter",
          sumber: String(sumber || "").trim(),
          flowmeter: String(flowmeter || "").trim(),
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
        message: (parsed && parsed.message) || "Data penggunaan air berhasil disimpan ke sheet Air 2026.",
        result: parsed,
      });
    } catch (e) {
      return res.status(502).json({
        error: "Gagal mengirim data ke Google Apps Script Air 2026.",
        detail: e.message,
      });
    }
  }

  const bust = req.query && req.query.nocache ? `&_t=${Date.now()}` : "";
  const url2026 = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheet2026)}${bust}`;
  const url2025 = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid2025}`;

  try {
    const [res2026, res2025] = await Promise.all([
      fetch(url2026, { redirect: "follow", headers: { Accept: "text/csv,*/*" } }),
      fetch(url2025, { redirect: "follow", headers: { Accept: "text/csv,*/*" } }).catch(() => null),
    ]);

    if (!res2026.ok) {
      return res.status(res2026.status).json({
        error: `Google Sheets sheet "${sheet2026}" menolak permintaan (HTTP ${res2026.status}).`,
        detail: "Pastikan spreadsheet dapat diakses publik (Viewer).",
      });
    }

    const csv2026 = await res2026.text();
    const des2025Map = res2025 && res2025.ok ? extractDes2025Map(await res2025.text()) : new Map();

    const matrix = parseCsv(csv2026);
    const items = [];
    const monthlyTotals = Array(12).fill(0);
    const monthlyActiveCount = Array(12).fill(0);

    for (const cols of matrix) {
      const no = parseInt(String(cols[1] || "").trim(), 10);
      const sarana = String(cols[2] || "").trim();
      if (!no || !sarana || /^contoh/i.test(sarana) || /^SARANA$/i.test(sarana)) continue;

      const sumber = normSumber(cols[4]);
      const flowmeter = /^ya$/i.test(String(cols[5] || "").trim());

      // Bacaan meteran bulanan: kolom index 6 (JAN) s.d. 17 (DES)
      const readings = [];
      for (let m = 0; m < 12; m++) {
        const val = parseMeterNum(cols[6 + m]);
        readings.push(val !== null && val > 0 ? Number(val.toFixed(2)) : null);
      }

      // Hitung pemakaian bulanan (m³) dari selisih bacaan meteran antar bulan
      const baseDes2025 = des2025Map.get(normName(sarana)) ?? null;
      const usage = Array(12).fill(null);
      const anomalies = [];
      let prevVal = baseDes2025;
      let prevIdx = baseDes2025 !== null ? -1 : null;

      for (let m = 0; m < 12; m++) {
        const cur = readings[m];
        if (cur === null) continue;
        if (prevVal !== null) {
          const diff = cur - prevVal;
          const gap = m - prevIdx;
          if (diff < 0) {
            // Bacaan turun (reset meteran / salah ketik) — tandai anomali, jangan jadi minus
            anomalies.push({ bulan: MONTHS[m], prev: prevVal, cur });
            usage[m] = null;
          } else if (diff > 15000) {
            // Outlier ekstrem salah ketik koma/desimal
            anomalies.push({ bulan: MONTHS[m], prev: prevVal, cur });
            usage[m] = null;
          } else if (gap === 1) {
            usage[m] = Number(diff.toFixed(2));
          } else if (gap > 1 && gap <= 4) {
            // Jika 1-3 bulan terlewat tidak dicatat, catat akumulasinya di bulan pembacaan terbaru
            usage[m] = Number(diff.toFixed(2));
          }
        }
        prevVal = cur;
        prevIdx = m;
      }

      const validUsage = usage.filter((v) => v !== null);
      const total2026 = Number(validUsage.reduce((a, b) => a + b, 0).toFixed(2));
      const avgMonthly = validUsage.length ? Number((total2026 / validUsage.length).toFixed(2)) : 0;
      const maxMonthly = validUsage.length ? Math.max(...validUsage) : 0;
      const hasData = readings.some((r) => r !== null);

      usage.forEach((v, idx) => {
        if (v !== null) {
          monthlyTotals[idx] = Number((monthlyTotals[idx] + v).toFixed(2));
          monthlyActiveCount[idx] += 1;
        }
      });

      items.push({
        no,
        ultg: inferUltg(sarana),
        sarana,
        sumber,
        flowmeter,
        baseDes2025,
        readings,
        usage,
        total2026,
        avgMonthly,
        maxMonthly,
        filledMonths: validUsage.length,
        hasData,
        anomalies,
      });
    }

    const monthly = MONTHS.map((bulan, idx) => ({
      bulan,
      total: monthlyTotals[idx],
      activeGI: monthlyActiveCount[idx],
    }));

    const grandTotal2026 = Number(monthlyTotals.reduce((a, b) => a + b, 0).toFixed(2));
    const activeMonths = monthly.filter((m) => m.total > 0).length;

    if (req.query && req.query.nocache) {
      res.setHeader("Cache-Control", "no-store");
    } else {
      res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=900");
    }
    return res.status(200).json({
      source: "google_sheets",
      canWrite: Boolean(appsScriptUrl),
      sheetName: sheet2026,
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=${gid2025}`,
      updatedAt: new Date().toISOString(),
      summary: {
        totalSarana: items.length,
        activeSarana: items.filter((x) => x.hasData).length,
        withFlowmeter: items.filter((x) => x.flowmeter).length,
        grandTotal2026,
        avgMonthlyAll: activeMonths ? Number((grandTotal2026 / activeMonths).toFixed(2)) : 0,
        activeMonths,
      },
      monthly,
      items,
    });
  } catch (e) {
    return res.status(502).json({
      error: "Gagal mengambil data Penggunaan Air 2026 dari Google Sheets.",
      detail: e.message,
    });
  }
}
