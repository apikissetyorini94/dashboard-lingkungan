// Vercel Serverless Function — tarik data Pemakaian Sendiri & Program Penghematan Energi
// langsung dari Google Sheets Efisiensi Energi PLN UPT Palembang:
// https://docs.google.com/spreadsheets/d/13n5coPIwF4mOJBC3VBSKCYeh9pr33Bk-Ie2c3CdlPJg/edit#gid=1336675569
//
// GET  /api/energi -> membaca sheet "Pemakaian Sendiri" + seluruh sheet Program Penghematan (selain Grafik & Pemakaian Sendiri)
// POST /api/energi -> meneruskan input bulanan Pemakaian Sendiri (kWh) ke ENERGI_APPS_SCRIPT_URL

const DEFAULT_SHEET_ID = "13n5coPIwF4mOJBC3VBSKCYeh9pr33Bk-Ie2c3CdlPJg";

const GIDS = {
  ps: "1336675569",       // Pemakaian Sendiri
  lampu2026: "1718864492",// 2026 Optimalisasi Jam Lampu
  lampu2025: "0",         // 2025 Optimalisasi Jam Lampu
  ac2026: "1500490776",   // 2026 Optimalisasi Jam AC
  ac2025: "836383694",    // 2025 Optimalisasi Jam AC
  led2026: "2042549865",  // 2026 Penggantian Lampu LED (berisi 2025 & 2026)
  pc: "2076818611",       // Penggantian PC (PC ke Laptop, berisi 2024 & 2025)
  abs2026: "2048420823",  // 2026 Absolut Efisiensi Energi
  abs2025: "1452861254",  // 2025 Absolut Efisiensi Energi
};

const MONTHS = [
  { idx: 0, short: "Jan", full: "Januari", en: "January", re: /^jan/i },
  { idx: 1, short: "Feb", full: "Februari", en: "February", re: /^feb|^peb/i },
  { idx: 2, short: "Mar", full: "Maret", en: "March", re: /^mar/i },
  { idx: 3, short: "Apr", full: "April", en: "April", re: /^apr/i },
  { idx: 4, short: "Mei", full: "Mei", en: "May", re: /^mei|^may/i },
  { idx: 5, short: "Jun", full: "Juni", en: "June", re: /^jun/i },
  { idx: 6, short: "Jul", full: "Juli", en: "July", re: /^jul/i },
  { idx: 7, short: "Ags", full: "Agustus", en: "August", re: /^agu|^ags|^aug/i },
  { idx: 8, short: "Sep", full: "September", en: "September", re: /^sep/i },
  { idx: 9, short: "Okt", full: "Oktober", en: "October", re: /^okt|^oct/i },
  { idx: 10, short: "Nov", full: "November", en: "November", re: /^nov|^nop/i },
  { idx: 11, short: "Des", full: "Desember", en: "December", re: /^des|^dec/i },
];

const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; PLN-UPT-Palembang-Dashboard/1.0)",
  Accept: "text/csv,text/plain;q=0.9,*/*;q=0.8",
};

const TARIF_RP_PER_KWH = 1677;
const KWH_TO_GJ = 0.0036;

// Hari Libur Nasional Indonesia (untuk perhitungan Hari Kerja Efektif Senin–Jumat)
const ID_HOLIDAYS = {
  "2026": [
    "2026-01-01", "2026-01-16", "2026-02-17", "2026-03-19", "2026-03-20",
    "2026-03-23", "2026-04-03", "2026-05-01", "2026-05-14", "2026-05-27",
    "2026-06-01", "2026-06-16", "2026-08-17", "2026-08-25", "2026-12-25",
  ],
  "2027": [
    "2027-01-01", "2027-01-05", "2027-02-06", "2027-03-09", "2027-03-10",
    "2027-03-11", "2027-03-26", "2027-05-01", "2027-05-06", "2027-05-17",
    "2027-05-20", "2027-06-01", "2027-06-06", "2027-08-15", "2027-08-17",
    "2027-12-25",
  ],
};

function getWibTodayParts() {
  const wib = new Date(Date.now() + 7 * 3600 * 1000);
  return {
    y: wib.getUTCFullYear(),
    m: wib.getUTCMonth() + 1,
    d: wib.getUTCDate(),
  };
}

function pad2(n) {
  return n < 10 ? "0" + n : String(n);
}

function computeRunningDays(yearStr) {
  const y = parseInt(yearStr, 10);
  const isLeap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const totalYearDays = isLeap ? 366 : 365;
  const holidays = new Set(ID_HOLIDAYS[String(y)] || []);

  const countWorkDays = (endM, endD) => {
    let cnt = 0;
    const cur = new Date(Date.UTC(y, 0, 1));
    const end = new Date(Date.UTC(y, endM - 1, endD));
    while (cur <= end) {
      const dow = cur.getUTCDay();
      if (dow >= 1 && dow <= 5) {
        const iso = `${cur.getUTCFullYear()}-${pad2(cur.getUTCMonth() + 1)}-${pad2(cur.getUTCDate())}`;
        if (!holidays.has(iso)) cnt++;
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return cnt;
  };

  const totalWorkDays = countWorkDays(12, 31);
  const now = getWibTodayParts();
  const startUtc = Date.UTC(y, 0, 1);
  const endYearUtc = Date.UTC(y, 11, 31);
  const todayUtc = Date.UTC(now.y, now.m - 1, now.d);

  if (todayUtc < startUtc) {
    return {
      year: String(y),
      status: "upcoming",
      asOfIso: `${y}-01-01`,
      asOfLabel: `Belum mulai (mulai 1 Jan ${y})`,
      calendarDays: 0,
      workDays: 0,
      totalYearDays,
      totalWorkDays,
      progressPct: 0,
    };
  }

  const clampedUtc = Math.min(todayUtc, endYearUtc);
  const clampedDate = new Date(clampedUtc);
  const em = clampedDate.getUTCMonth() + 1;
  const ed = clampedDate.getUTCDate();
  const calendarDays = Math.floor((clampedUtc - startUtc) / 86400000) + 1;
  const workDays = countWorkDays(em, ed);
  const monthNamesId = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Ags", "Sep", "Okt", "Nov", "Des"];

  return {
    year: String(y),
    status: todayUtc >= endYearUtc ? "final" : "running",
    asOfIso: `${y}-${pad2(em)}-${pad2(ed)}`,
    asOfLabel: `${ed} ${monthNamesId[em - 1]} ${y}`,
    calendarDays,
    workDays,
    totalYearDays,
    totalWorkDays,
    progressPct: Math.round((calendarDays / totalYearDays) * 100),
  };
}

function is24HourLocation(lokasi, ruang, jamSebelum, sheetDays) {
  const lok = clean(lokasi).toUpperCase();
  const rng = clean(ruang).toUpperCase();
  if (/^(GI|GIS|GITET)\b/.test(lok)) return true;
  if (jamSebelum != null && jamSebelum >= 24) return true;
  if (/SERVER|MCC|KONTROL|SCADA|MATERIAL IT|GUDANG ALAT UJI|POS\s*SATPAM|SECURITY|24\s*JAM/.test(rng)) return true;
  // Jika pada sheet sebelumnya sudah diisi pola hari kalender (151 = Jan-Mei, 304 = Jan-Okt, >= 300)
  if (sheetDays != null && (sheetDays === 151 || sheetDays >= 300)) return true;
  return false;
}

async function fetchGvizSheetByName(sheetId, sheetName, signatureRegex) {
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetName)}`;
  const r = await fetch(url, { headers: FETCH_HEADERS, redirect: "follow" });
  if (!r.ok) return "";
  const txt = await r.text();
  if (!txt || /^\s*<!doctype\s+html/i.test(txt)) return "";
  const head = txt.slice(0, 600);
  // Google gviz mengembalikan tab pertama ("Grafik" / Pemakaian Sendiri) jika nama sheet belum ada
  if (/SUM of PEMAKAIAN SENDIRI/i.test(head)) return "";
  if (signatureRegex && !signatureRegex.test(head)) return "";
  return txt;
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

function clean(v) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim();
}

function parseNum(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = clean(v).replace(/^Rp\.?\s*/i, "");
  if (!s || s === "-" || /^nihil$/i.test(s) || s.startsWith("#")) return null;
  // Format campuran: "3,184,221" atau "1216" atau "4.3776" atau "2,039,232"
  let normalized = s;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(normalized)) {
    normalized = normalized.replace(/,/g, "");
  } else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(normalized)) {
    normalized = normalized.replace(/\./g, "").replace(",", ".");
  } else if (normalized.includes(",") && !normalized.includes(".")) {
    normalized = normalized.replace(",", ".");
  } else {
    normalized = normalized.replace(/,/g, "");
  }
  const n = parseFloat(normalized);
  return Number.isFinite(n) ? n : null;
}

function normMonthIdx(raw) {
  const s = clean(raw);
  const hit = MONTHS.find((m) => m.re.test(s));
  return hit ? hit.idx : -1;
}

function normUltg(raw) {
  const s = clean(raw).toUpperCase();
  if (/KERAMASAN/.test(s)) return "ULTG Keramasan";
  if (/BOOM\s*BARU|BOOMBARU/.test(s)) return "ULTG Boom Baru";
  if (/BORANG/.test(s)) return "ULTG Borang";
  if (/BETUNG/.test(s)) return "ULTG Betung";
  if (/BANGKA/.test(s)) return "ULTG Bangka";
  if (/BELITUNG/.test(s)) return "ULTG Belitung";
  if (/UPT\s*PALEMBANG/.test(s)) return "UPT Palembang";
  return clean(raw) || "UPT Palembang";
}

const BABEL_MASTER_LOCATIONS = [
  { ultg: "ULTG Bangka", lokasi: "Kantor ULTG Bangka", lokasiRaw: "KANTOR ULTG BANGKA" },
  { ultg: "ULTG Bangka", lokasi: "GI Pangkalpinang", lokasiRaw: "GI PANGKALPINANG" },
  { ultg: "ULTG Bangka", lokasi: "GI Air Anyir", lokasiRaw: "GI AIR ANYIR" },
  { ultg: "ULTG Bangka", lokasi: "GI Sungailiat", lokasiRaw: "GI SUNGAILIAT" },
  { ultg: "ULTG Bangka", lokasi: "GI Kelapa", lokasiRaw: "GI KELAPA" },
  { ultg: "ULTG Bangka", lokasi: "GI Muntok", lokasiRaw: "GI MUNTOK" },
  { ultg: "ULTG Bangka", lokasi: "GI Koba", lokasiRaw: "GI KOBA" },
  { ultg: "ULTG Bangka", lokasi: "GI Toboali", lokasiRaw: "GI TOBOALI" },
  { ultg: "ULTG Belitung", lokasi: "Kantor ULTG Belitung", lokasiRaw: "KANTOR ULTG BELITUNG" },
  { ultg: "ULTG Belitung", lokasi: "GI Suge", lokasiRaw: "GI SUGE" },
  { ultg: "ULTG Belitung", lokasi: "GI Dukong", lokasiRaw: "GI DUKONG" },
  { ultg: "ULTG Belitung", lokasi: "GI Manggar", lokasiRaw: "GI MANGGAR" },
];

function niceLokasi(raw) {
  const s = clean(raw);
  if (!s) return "";
  return s
    .split(" ")
    .map((w) => {
      const up = w.toUpperCase();
      if (["GI", "GIS", "GITET", "ULTG", "UPT", "PDKB", "DGA", "PC", "LED", "TL", "AC"].includes(up)) return up;
      return up.charAt(0) + up.slice(1).toLowerCase();
    })
    .join(" ");
}

async function fetchCsvSheet(sheetId, gid) {
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`;
  const r = await fetch(url, { headers: FETCH_HEADERS, redirect: "follow" });
  if (!r.ok) return "";
  const txt = await r.text();
  if (/^\s*<!doctype\s+html/i.test(txt)) return "";
  return txt;
}

function parsePemakaianSendiri(csvText) {
  const rows = parseCsv(csvText);
  const yearBuckets = {};
  const locMasterMap = new Map();

  for (let i = 5; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length < 5) continue;
    const yr = clean(r[0]);
    if (!/^20\d{2}$/.test(yr)) continue;
    const mIdx = normMonthIdx(r[1]);
    if (mIdx < 0) continue;
    const ultg = normUltg(r[2]);
    const lokRaw = clean(r[3]);
    if (!lokRaw) continue;
    const lokasi = niceLokasi(lokRaw);
    const kwh = parseNum(r[4]);

    const locKey = lokasi.toUpperCase();
    if (!locMasterMap.has(locKey)) {
      locMasterMap.set(locKey, { ultg, lokasi, lokasiRaw: lokRaw });
    }

    if (!yearBuckets[yr]) {
      yearBuckets[yr] = {
        perLoc: new Map(),
      };
    }
    const perLoc = yearBuckets[yr].perLoc;
    if (!perLoc.has(locKey)) {
      perLoc.set(locKey, {
        ultg,
        lokasi,
        months: Array(12).fill(null),
      });
    }
    if (kwh !== null) {
      perLoc.get(locKey).months[mIdx] = Math.round(kwh * 100) / 100;
    }
  }

  // Pastikan seluruh lokasi ULTG Bangka & ULTG Belitung selalu tersedia (termasuk sebelum baris di sheet diisi)
  for (const b of BABEL_MASTER_LOCATIONS) {
    const locKey = b.lokasi.toUpperCase();
    if (!locMasterMap.has(locKey)) {
      locMasterMap.set(locKey, { ultg: b.ultg, lokasi: b.lokasi, lokasiRaw: b.lokasiRaw });
    }
    for (const yr of Object.keys(yearBuckets)) {
      if (parseInt(yr, 10) >= 2026) {
        const perLoc = yearBuckets[yr].perLoc;
        if (!perLoc.has(locKey)) {
          perLoc.set(locKey, { ultg: b.ultg, lokasi: b.lokasi, months: Array(12).fill(null) });
        }
      }
    }
  }

  const byYear = {};
  const availableYears = Object.keys(yearBuckets).sort((a, b) => b.localeCompare(a));

  for (const yr of availableYears) {
    const perLokasi = Array.from(yearBuckets[yr].perLoc.values()).map((it) => {
      const vals = it.months.filter((v) => v !== null && v > 0);
      const total = Math.round(vals.reduce((s, v) => s + v, 0));
      const avg = vals.length ? Math.round(total / vals.length) : 0;
      return {
        ultg: it.ultg,
        lokasi: it.lokasi,
        months: it.months,
        total,
        filledCount: vals.length,
        avg,
      };
    });

    const monthly = MONTHS.map((m) => {
      let sum = 0;
      let cnt = 0;
      for (const it of perLokasi) {
        const v = it.months[m.idx];
        if (v !== null && v > 0) {
          sum += v;
          cnt += 1;
        }
      }
      return {
        idx: m.idx,
        bulan: m.short,
        full: m.full,
        en: m.en,
        kwh: cnt > 0 ? Math.round(sum) : null,
        filledCount: cnt,
      };
    });

    const filledMonths = monthly.filter((m) => m.kwh !== null && m.kwh > 0);
    const totalKwh = filledMonths.reduce((s, m) => s + m.kwh, 0);
    const avgMonthly = filledMonths.length ? Math.round(totalKwh / filledMonths.length) : 0;
    const peakMonth = filledMonths.length
      ? filledMonths.reduce((a, b) => (b.kwh > a.kwh ? b : a))
      : { bulan: "–", full: "–", kwh: 0 };

    byYear[yr] = {
      year: yr,
      totalKwh,
      filledMonths: filledMonths.length,
      lastFilledMonth: filledMonths.length ? filledMonths[filledMonths.length - 1].bulan : "–",
      avgMonthly,
      peakMonth,
      monthly,
      perLokasi: perLokasi.sort((a, b) => b.total - a.total || a.lokasi.localeCompare(b.lokasi, "id")),
    };
  }

  const ultgOrder = {
    "UPT Palembang": 0,
    "ULTG Keramasan": 1,
    "ULTG Boom Baru": 2,
    "ULTG Borang": 3,
    "ULTG Betung": 4,
    "ULTG Bangka": 5,
    "ULTG Belitung": 6,
  };
  const locations = Array.from(locMasterMap.values()).sort((a, b) => {
    const oa = ultgOrder[a.ultg] ?? 9;
    const ob = ultgOrder[b.ultg] ?? 9;
    if (oa !== ob) return oa - ob;
    return a.lokasi.localeCompare(b.lokasi, "id");
  });

  return { availableYears, locations, byYear };
}

function parseLampuSheet(csvText, fallbackYear, runningMeta) {
  const rows = parseCsv(csvText);
  const byLoc = new Map();
  let totalKwh = 0;
  let totalGj = 0;
  let totalRp = 0;
  let totalUnit = 0;
  const dynamic = Boolean(runningMeta && parseInt(fallbackYear, 10) >= 2026);

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length < 12) continue;
    const yr = clean(r[0]);
    if (!/^20\d{2}$/.test(yr)) continue;
    if (yr !== String(fallbackYear)) continue;
    const ultg = normUltg(r[1]);
    const lokasi = niceLokasi(r[2]);
    if (!lokasi) continue;
    const watt = parseNum(r[4]) || 0;
    const qty = parseNum(r[5]) || 0;
    const jamBefore = parseNum(r[6]) || 0;
    const jamAfter = parseNum(r[7]) || 0;
    const sheetDays = parseNum(r[8]) || 0;
    const sheetKwh = parseNum(r[9]) || 0;
    const sheetGj = parseNum(r[10]) || (sheetKwh * KWH_TO_GJ);
    const sheetRp = parseNum(r[11]) || 0;

    const is24h = is24HourLocation(lokasi, "", jamBefore, sheetDays);
    const effDays = dynamic ? (is24h ? runningMeta.calendarDays : runningMeta.workDays) : sheetDays;

    let kwh = sheetKwh;
    let gj = sheetGj;
    let rp = sheetRp;
    if (dynamic) {
      if (watt > 0 && qty > 0 && jamBefore > jamAfter) {
        kwh = (watt * qty * (jamBefore - jamAfter) * effDays) / 1000;
      } else if (sheetKwh > 0 && sheetDays > 0) {
        kwh = sheetKwh * (effDays / sheetDays);
      } else {
        kwh = 0;
      }
      gj = kwh * KWH_TO_GJ;
      rp = kwh * TARIF_RP_PER_KWH;
    }
    if (kwh <= 0 && rp <= 0 && !(dynamic && runningMeta.status === "upcoming" && watt > 0 && qty > 0)) continue;

    totalKwh += kwh;
    totalGj += gj;
    totalRp += rp;
    totalUnit += qty;

    const key = lokasi.toUpperCase();
    if (!byLoc.has(key)) {
      byLoc.set(key, {
        tahun: yr || fallbackYear,
        ultg,
        lokasi,
        unitCount: 0,
        kwh: 0,
        gj: 0,
        rp: 0,
        has24h: false,
        hasWork: false,
        effectiveDays: effDays,
      });
    }
    const cur = byLoc.get(key);
    cur.unitCount += qty;
    cur.kwh += kwh;
    cur.gj += gj;
    cur.rp += rp;
    if (is24h) cur.has24h = true; else cur.hasWork = true;
    cur.effectiveDays = Math.max(cur.effectiveDays, effDays);
  }

  const items = Array.from(byLoc.values())
    .map((x) => ({
      tahun: x.tahun,
      ultg: x.ultg,
      lokasi: x.lokasi,
      unitCount: x.unitCount,
      kwh: Math.round(x.kwh * 100) / 100,
      gj: Math.round(x.gj * 1000) / 1000,
      rp: Math.round(x.rp),
      scheduleMode: x.has24h && x.hasWork ? "Campuran" : (x.has24h ? "24 Jam" : "Hari Kerja"),
      effectiveDays: x.effectiveDays,
    }))
    .sort((a, b) => b.kwh - a.kwh);

  return {
    year: fallbackYear,
    program: "Optimalisasi Jam Lampu",
    shortName: "Jam Lampu",
    totalKwh: Math.round(totalKwh * 100) / 100,
    totalGj: Math.round(totalGj * 1000) / 1000,
    totalRp: Math.round(totalRp),
    totalUnit: Math.round(totalUnit),
    locationCount: items.length,
    items,
  };
}

function parseAcSheet(csvText, targetYear, runningMeta) {
  const rows = parseCsv(csvText);
  const byUnit = new Map();
  let totalKwh = 0;
  let totalGj = 0;
  let totalRp = 0;
  let totalAc = 0;
  const dynamic = Boolean(runningMeta && parseInt(targetYear, 10) >= 2026);

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length < 16) continue;
    const no = parseNum(r[0]);
    if (no === null || no <= 0) continue;
    const unitRaw = clean(r[1]);
    if (!unitRaw) continue;
    const unit = niceLokasi(unitRaw);
    const watt = parseNum(r[4]) || 0;
    const jamBefore = parseNum(r[5]) || 0;
    const jamAfter = parseNum(r[6]) || 0;
    const sheetDays = parseNum(r[8]) || 0;
    const ruang = clean(r[9]);
    const sheetKwh = parseNum(r[13]) || 0;
    const sheetGj = parseNum(r[14]) || (sheetKwh * KWH_TO_GJ);
    const sheetRp = parseNum(r[15]) || 0;

    const is24h = is24HourLocation(unit, ruang, jamBefore, sheetDays);
    const effDays = dynamic ? (is24h ? runningMeta.calendarDays : runningMeta.workDays) : sheetDays;

    let kwh = sheetKwh;
    let gj = sheetGj;
    let rp = sheetRp;
    if (dynamic) {
      if (watt > 0 && jamBefore > jamAfter) {
        kwh = (watt * (jamBefore - jamAfter) * effDays) / 1000;
      } else if (sheetKwh > 0 && sheetDays > 0) {
        kwh = sheetKwh * (effDays / sheetDays);
      } else {
        kwh = 0;
      }
      gj = kwh * KWH_TO_GJ;
      rp = kwh * TARIF_RP_PER_KWH;
    }
    if (kwh <= 0 && rp <= 0 && !(dynamic && runningMeta.status === "upcoming" && watt > 0 && jamBefore > jamAfter)) continue;

    totalKwh += kwh;
    totalGj += gj;
    totalRp += rp;
    totalAc += 1;

    const key = unit.toUpperCase();
    if (!byUnit.has(key)) {
      byUnit.set(key, {
        tahun: targetYear,
        ultg: "",
        lokasi: unit,
        unitCount: 0,
        kwh: 0,
        gj: 0,
        rp: 0,
        has24h: false,
        hasWork: false,
        effectiveDays: effDays,
      });
    }
    const cur = byUnit.get(key);
    cur.unitCount += 1;
    cur.kwh += kwh;
    cur.gj += gj;
    cur.rp += rp;
    if (is24h) cur.has24h = true; else cur.hasWork = true;
    cur.effectiveDays = Math.max(cur.effectiveDays, effDays);
  }

  const items = Array.from(byUnit.values())
    .map((x) => ({
      tahun: x.tahun,
      ultg: x.ultg,
      lokasi: x.lokasi,
      unitCount: x.unitCount,
      kwh: Math.round(x.kwh * 100) / 100,
      gj: Math.round(x.gj * 1000) / 1000,
      rp: Math.round(x.rp),
      scheduleMode: x.has24h && x.hasWork ? "Campuran" : (x.has24h ? "24 Jam" : "Hari Kerja"),
      effectiveDays: x.effectiveDays,
    }))
    .sort((a, b) => b.kwh - a.kwh);

  return {
    year: targetYear,
    program: "Optimalisasi Jam AC",
    shortName: "Jam AC",
    totalKwh: Math.round(totalKwh * 100) / 100,
    totalGj: Math.round(totalGj * 1000) / 1000,
    totalRp: Math.round(totalRp),
    totalUnit: totalAc,
    locationCount: items.length,
    items,
  };
}

function parseLedSheet(csvText, runningByYear, forceYear) {
  const rows = parseCsv(csvText);
  const byYear = {};

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length < 13) continue;
    const yr = forceYear || clean(r[0]);
    if (!/^20\d{2}$/.test(yr)) continue;
    if (forceYear && clean(r[0]) && clean(r[0]) !== String(forceYear)) continue;
    const ultg = normUltg(r[1]);
    const lokasi = niceLokasi(r[2]);
    if (!lokasi) continue;
    const qty = parseNum(r[5]) || 0;
    const wattBefore = parseNum(r[6]) || 0;
    const wattAfter = parseNum(r[7]) || 0;
    const jamOp = parseNum(r[8]) || 0;
    const sheetDays = parseNum(r[9]) || 0;
    const sheetKwh = parseNum(r[10]) || 0;
    const sheetGj = parseNum(r[11]) || (sheetKwh * KWH_TO_GJ);
    const sheetRp = parseNum(r[12]) || 0;

    const rMeta = runningByYear && runningByYear[yr];
    const dynamic = Boolean(rMeta && parseInt(yr, 10) >= 2026);
    const is24h = is24HourLocation(lokasi, "", jamOp, sheetDays);
    const effDays = dynamic ? (is24h ? rMeta.calendarDays : rMeta.workDays) : sheetDays;

    let kwh = sheetKwh;
    let gj = sheetGj;
    let rp = sheetRp;
    if (dynamic) {
      if (wattBefore > wattAfter && qty > 0 && jamOp > 0) {
        kwh = ((wattBefore - wattAfter) * qty * jamOp * effDays) / 1000;
      } else if (sheetKwh > 0 && sheetDays > 0) {
        kwh = sheetKwh * (effDays / sheetDays);
      } else {
        kwh = 0;
      }
      gj = kwh * KWH_TO_GJ;
      rp = kwh * TARIF_RP_PER_KWH;
    }
    if (kwh <= 0 && rp <= 0 && !(dynamic && rMeta.status === "upcoming" && wattBefore > wattAfter && qty > 0)) continue;

    if (!byYear[yr]) byYear[yr] = [];
    byYear[yr].push({
      tahun: yr,
      ultg,
      lokasi,
      detail: `${clean(r[3]) || "TL"} → ${clean(r[4]) || "LED"} (${qty} bh)`,
      unitCount: qty,
      kwh: Math.round(kwh * 100) / 100,
      gj: Math.round(gj * 1000) / 1000,
      rp: Math.round(rp),
      scheduleMode: is24h ? "24 Jam" : "Hari Kerja",
      effectiveDays: effDays,
    });
  }

  const out = {};
  for (const yr of Object.keys(byYear)) {
    const items = byYear[yr].sort((a, b) => b.kwh - a.kwh);
    out[yr] = {
      year: yr,
      program: "Penggantian Lampu LED",
      shortName: "Lampu LED",
      totalKwh: Math.round(items.reduce((s, x) => s + x.kwh, 0) * 100) / 100,
      totalGj: Math.round(items.reduce((s, x) => s + x.gj, 0) * 1000) / 1000,
      totalRp: Math.round(items.reduce((s, x) => s + x.rp, 0)),
      totalUnit: items.reduce((s, x) => s + x.unitCount, 0),
      locationCount: items.length,
      items,
    };
  }
  return out;
}

function parsePcSheet(csvText, runningByYear, forceYear) {
  const rows = parseCsv(csvText);
  const byYear = {};

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length < 11) continue;
    const yr = forceYear || clean(r[0]);
    if (!/^20\d{2}$/.test(yr)) continue;
    if (forceYear && clean(r[0]) && clean(r[0]) !== String(forceYear)) continue;
    const ultg = normUltg(r[1]);
    const lokasi = niceLokasi(r[2]);
    if (!lokasi) continue;
    const qty = parseNum(r[3]) || 0;
    const wattBefore = parseNum(r[4]) || 0;
    const wattAfter = parseNum(r[5]) || 0;
    const jamOp = parseNum(r[6]) || 0;
    const sheetDays = parseNum(r[7]) || 0;
    const sheetKwh = parseNum(r[8]) || 0;
    const sheetGj = parseNum(r[9]) || (sheetKwh * KWH_TO_GJ);
    const sheetRp = parseNum(r[10]) || 0;

    const rMeta = runningByYear && runningByYear[yr];
    const dynamic = Boolean(rMeta && parseInt(yr, 10) >= 2026);
    const is24h = is24HourLocation(lokasi, "", jamOp, sheetDays);
    const effDays = dynamic ? (is24h ? rMeta.calendarDays : rMeta.workDays) : sheetDays;

    let kwh = sheetKwh;
    let gj = sheetGj;
    let rp = sheetRp;
    if (dynamic) {
      if (wattBefore > wattAfter && qty > 0 && jamOp > 0) {
        kwh = ((wattBefore - wattAfter) * qty * jamOp * effDays) / 1000;
      } else if (sheetKwh > 0 && sheetDays > 0) {
        kwh = sheetKwh * (effDays / sheetDays);
      } else {
        kwh = 0;
      }
      gj = kwh * KWH_TO_GJ;
      rp = kwh * TARIF_RP_PER_KWH;
    }
    if (kwh <= 0 && rp <= 0 && !(dynamic && rMeta.status === "upcoming" && wattBefore > wattAfter && qty > 0)) continue;

    if (!byYear[yr]) byYear[yr] = [];
    byYear[yr].push({
      tahun: yr,
      ultg,
      lokasi,
      detail: `PC → Laptop (${qty} unit)`,
      unitCount: qty,
      kwh: Math.round(kwh * 100) / 100,
      gj: Math.round(gj * 1000) / 1000,
      rp: Math.round(rp),
      scheduleMode: is24h ? "24 Jam" : "Hari Kerja",
      effectiveDays: effDays,
    });
  }

  const out = {};
  for (const yr of Object.keys(byYear)) {
    const items = byYear[yr].sort((a, b) => b.kwh - a.kwh);
    out[yr] = {
      year: yr,
      program: "Penggantian PC ke Laptop",
      shortName: "PC ke Laptop",
      totalKwh: Math.round(items.reduce((s, x) => s + x.kwh, 0) * 100) / 100,
      totalGj: Math.round(items.reduce((s, x) => s + x.gj, 0) * 1000) / 1000,
      totalRp: Math.round(items.reduce((s, x) => s + x.rp, 0)),
      totalUnit: items.reduce((s, x) => s + x.unitCount, 0),
      locationCount: items.length,
      items,
    };
  }
  return out;
}

function parseAbsolutSummary(csvText) {
  const rows = parseCsv(csvText);
  const res = { y2025: null, y2026: null };
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length < 9) continue;
    if (/^TOTAL$/i.test(clean(r[0]))) {
      res.y2025 = {
        gj: parseNum(r[3]) || 0,
        anggaranRp: parseNum(r[4]) || 0,
        penghematanRp: parseNum(r[5]) || 0,
      };
      res.y2026 = {
        gj: parseNum(r[6]) || 0,
        anggaranRp: parseNum(r[7]) || 0,
        penghematanRp: parseNum(r[8]) || 0,
      };
    }
  }
  return res;
}

export default async function handler(req, res) {
  const sheetId = process.env.ENERGI_SPREADSHEET_ID || DEFAULT_SHEET_ID;
  const appsScriptUrl = process.env.ENERGI_APPS_SCRIPT_URL || "";
  const spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=${GIDS.ps}`;

  // POST: Input bulanan Pemakaian Sendiri ke Google Sheets
  if (req.method === "POST") {
    if (!appsScriptUrl) {
      return res.status(501).json({
        ok: false,
        needsSetup: true,
        error: "Apps Script Input Pemakaian Sendiri belum dikonfigurasi (ENERGI_APPS_SCRIPT_URL kosong di Vercel).",
      });
    }
    try {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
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
          detail: txt.slice(0, 220),
        });
      }
      if (!parsed.ok) return res.status(400).json(parsed);
      return res.status(200).json(parsed);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: "Gagal menyimpan data Pemakaian Sendiri ke Google Sheets.",
        detail: err?.message || String(err),
      });
    }
  }

  // GET: Tarik seluruh data Pemakaian Sendiri + Program Penghematan Energi
  try {
    const [
      csvPs,
      csvLampu26,
      csvLampu25,
      csvAc26,
      csvAc25,
      csvLed26,
      csvPc,
      csvAbs26,
      csvLampu27,
      csvAc27,
      csvLed27,
      csvPc27,
    ] = await Promise.all([
      fetchCsvSheet(sheetId, GIDS.ps),
      fetchCsvSheet(sheetId, GIDS.lampu2026),
      fetchCsvSheet(sheetId, GIDS.lampu2025),
      fetchCsvSheet(sheetId, GIDS.ac2026),
      fetchCsvSheet(sheetId, GIDS.ac2025),
      fetchCsvSheet(sheetId, GIDS.led2026),
      fetchCsvSheet(sheetId, GIDS.pc),
      fetchCsvSheet(sheetId, GIDS.abs2026),
      fetchGvizSheetByName(sheetId, "2027 Optimalisasi Jam Lampu", /OPTIMALISASI JAM OPERASIONAL LAMPU/i),
      fetchGvizSheetByName(sheetId, "2027 Optimalisasi Jam AC", /OPTIMALISASI JAM OPERASIONAL AC/i),
      fetchGvizSheetByName(sheetId, "2027 Penggantian Lampu LED", /LAMPU LED/i),
      fetchGvizSheetByName(sheetId, "2027 Penggantian PC", /PC KE LAPTOP/i),
    ]);

    if (!csvPs) {
      return res.status(502).json({
        error: "Gagal membaca sheet 'Pemakaian Sendiri' dari Google Sheets.",
        detail: "Pastikan izin berbagi spreadsheet diatur ke 'Siapa saja yang memiliki link dapat melihat'.",
      });
    }

    const pemakaianSendiri = parsePemakaianSendiri(csvPs);

    const runningByYear = {
      "2026": computeRunningDays("2026"),
      "2027": computeRunningDays("2027"),
    };

    const lampu26 = parseLampuSheet(csvLampu26, "2026", runningByYear["2026"]);
    const lampu25 = parseLampuSheet(csvLampu25, "2025", null);
    const ac26 = parseAcSheet(csvAc26, "2026", runningByYear["2026"]);
    const ac25 = parseAcSheet(csvAc25, "2025", null);
    const ledByYear = parseLedSheet(csvLed26, runningByYear, null);
    const pcByYear = parsePcSheet(csvPc, runningByYear, null);
    const absolut = parseAbsolutSummary(csvAbs26);

    // Deteksi otomatis sheet Program Penghematan 2027 bila sudah dibuat di spreadsheet
    const lampu27 = csvLampu27 ? parseLampuSheet(csvLampu27, "2027", runningByYear["2027"]) : null;
    const ac27 = csvAc27 ? parseAcSheet(csvAc27, "2027", runningByYear["2027"]) : null;
    const led27Map = csvLed27 ? parseLedSheet(csvLed27, runningByYear, "2027") : {};
    const pc27Map = csvPc27 ? parsePcSheet(csvPc27, runningByYear, "2027") : {};
    const has2027Sheets = Boolean(
      (lampu27 && lampu27.locationCount > 0) ||
      (ac27 && ac27.locationCount > 0) ||
      (led27Map["2027"] && led27Map["2027"].locationCount > 0) ||
      (pc27Map["2027"] && pc27Map["2027"].locationCount > 0)
    );

    const progYears = has2027Sheets ? ["2027", "2026", "2025", "2024"] : ["2026", "2025", "2024"];
    const programsByYear = {};

    for (const yr of progYears) {
      const list = [];
      if (yr === "2027") {
        if (lampu27 && lampu27.locationCount > 0) list.push(lampu27);
        if (ac27 && ac27.locationCount > 0) list.push(ac27);
        if (led27Map["2027"] && led27Map["2027"].locationCount > 0) list.push(led27Map["2027"]);
        if (pc27Map["2027"] && pc27Map["2027"].locationCount > 0) list.push(pc27Map["2027"]);
      }
      if (yr === "2026" && lampu26.totalKwh > 0) list.push(lampu26);
      if (yr === "2025" && lampu25.totalKwh > 0) list.push(lampu25);
      if (yr === "2026" && ac26.totalKwh > 0) list.push(ac26);
      if (yr === "2025" && ac25.totalKwh > 0) list.push(ac25);
      if (yr !== "2027" && ledByYear[yr] && ledByYear[yr].totalKwh > 0) list.push(ledByYear[yr]);
      if (yr !== "2027" && pcByYear[yr] && pcByYear[yr].totalKwh > 0) list.push(pcByYear[yr]);

      const totalKwh = Math.round(list.reduce((s, p) => s + p.totalKwh, 0) * 100) / 100;
      const totalGj = Math.round(list.reduce((s, p) => s + p.totalGj, 0) * 1000) / 1000;
      const totalRp = Math.round(list.reduce((s, p) => s + p.totalRp, 0));
      const co2Ton = Math.round((totalKwh * 0.80 / 1000) * 100) / 100;

      // Gabungkan top lokasi penghematan dari semua program di tahun ini
      const locAgg = new Map();
      for (const p of list) {
        for (const it of p.items) {
          const k = it.lokasi.toUpperCase();
          if (!locAgg.has(k)) {
            locAgg.set(k, { lokasi: it.lokasi, ultg: it.ultg || "", lampu: 0, ac: 0, led: 0, pc: 0, totalKwh: 0, totalRp: 0 });
          }
          const cur = locAgg.get(k);
          if (p.shortName === "Jam Lampu") cur.lampu += it.kwh;
          else if (p.shortName === "Jam AC") cur.ac += it.kwh;
          else if (p.shortName === "Lampu LED") cur.led += it.kwh;
          else if (p.shortName === "PC ke Laptop") cur.pc += it.kwh;
          cur.totalKwh += it.kwh;
          cur.totalRp += it.rp;
        }
      }
      const topLocations = Array.from(locAgg.values())
        .map((x) => ({
          ...x,
          lampu: Math.round(x.lampu),
          ac: Math.round(x.ac),
          led: Math.round(x.led),
          pc: Math.round(x.pc),
          totalKwh: Math.round(x.totalKwh),
          totalRp: Math.round(x.totalRp),
        }))
        .sort((a, b) => b.totalKwh - a.totalKwh);

      programsByYear[yr] = {
        year: yr,
        totalKwh,
        totalGj,
        totalRp,
        co2Ton,
        programCount: list.length,
        programs: list,
        topLocations,
        runningMeta: runningByYear[yr] || null,
      };
    }

    const nocache = req.query && (req.query.nocache === "1" || req.query.nocache === "true");
    res.setHeader(
      "Cache-Control",
      nocache ? "no-store, max-age=0" : "s-maxage=300, stale-while-revalidate=900"
    );

    return res.status(200).json({
      source: "google_sheets",
      spreadsheetUrl,
      canWrite: Boolean(appsScriptUrl),
      updatedAt: new Date().toISOString(),
      pemakaianSendiri,
      programs: {
        availableYears: progYears,
        has2027Sheets,
        runningByYear,
        byYear: programsByYear,
        absolut,
      },
    });
  } catch (err) {
    return res.status(500).json({
      error: "Gagal menarik data Efisiensi Energi dari Google Sheets.",
      detail: err?.message || String(err),
    });
  }
}
