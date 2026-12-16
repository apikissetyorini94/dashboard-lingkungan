// Vercel Serverless Function — tarik data Pengelolaan Limbah B3 (3 Sub-menu)
// langsung dari 3 Folder Google Drive resmi PLN UPT Palembang:
// 1. Rincian Teknis TPS LB3  : 1xAMF6VABr0ZZQrgEAyhWvGRUO9w4vPTi
// 2. Timbulan Limbah B3      : 1cG9ESOU13HhDZboFiXF2GtvMrECMAZiQ (auto-parse logsheet PDF bulanan)
// 3. Ketentuan Teknis TPS LB3: 1YK-RzYwbAvynbqdkoq8MJjgakSLunMMO (Checklist Sheet + Pihak Ketiga + Bangunan)
//
// Endpoint dipanggil dashboard sebagai: GET /api/limbahb3

import zlib from "node:zlib";

const FOLDER_RINTEK = "1xAMF6VABr0ZZQrgEAyhWvGRUO9w4vPTi";
const FOLDER_TIMBULAN = "1cG9ESOU13HhDZboFiXF2GtvMrECMAZiQ";
const FOLDER_KETENTUAN = "1YK-RzYwbAvynbqdkoq8MJjgakSLunMMO";

const CHECKLIST_GIDS = {
  ringkasan: "841290707",
  rekapTps: "1806758347",
  perbaikan: "599073929",
};

const MONTHS_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Ags", "Sep", "Okt", "Nov", "Des"];
const MONTHS_FULL = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

const CORE_TPS = [
  "TPS Talang Kelapa",
  "TPS GIS Kota Timur",
  "TPS GIS Kota Barat",
  "TPS GITET Sungai Lilin",
];

const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; PLN-UPT-Palembang-Dashboard/1.0)",
  Accept: "text/html,text/csv,application/pdf,*/*;q=0.8",
};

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
    const flm = url.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/);
    if (fm) {
      kind = "folder";
      id = fm[1];
    } else if (sm) {
      kind = "sheet";
      id = sm[1];
    } else if (flm) {
      kind = "file";
      id = flm[1];
    }
    entries.push({ title, url, kind, id });
  }
  return entries;
}

async function listDriveFolder(folderId) {
  try {
    const url = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
    const r = await fetch(url, { headers: FETCH_HEADERS, redirect: "follow" });
    if (!r.ok) return [];
    const html = await r.text();
    return parseEmbeddedDriveHtml(html);
  } catch (_) {
    return [];
  }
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

async function fetchSheetCsv(sheetId, gid) {
  try {
    const url = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`;
    const r = await fetch(url, { headers: FETCH_HEADERS, redirect: "follow" });
    if (!r.ok) return "";
    const txt = await r.text();
    if (/^\s*<!doctype\s+html/i.test(txt)) return "";
    return txt;
  } catch (_) {
    return "";
  }
}

function parseNum(v) {
  const s = String(v == null ? "" : v).replace(/[^\d.,-]/g, "").trim();
  if (!s || s === "-") return null;
  let norm = s;
  if (norm.includes(",") && !norm.includes(".")) norm = norm.replace(",", ".");
  else norm = norm.replace(/,/g, "");
  const n = parseFloat(norm);
  return Number.isFinite(n) ? n : null;
}

/* --- PARSER PDF LOGSHEET LB3 (Pure Node.js zlib + ToUnicode CMap) --- */
function extractLogsheetRowsFromPdf(buf) {
  try {
    const s = buf.toString("latin1");
    const objs = new Map();
    const objRe = /(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g;
    let om;
    while ((om = objRe.exec(s)) !== null) {
      objs.set(om[1], { body: om[2], offset: om.index + om[0].indexOf(om[2]) });
    }

    function decompressObj(num) {
      const rec = objs.get(String(num));
      if (!rec) return "";
      const stIdx = rec.body.indexOf("stream");
      if (stIdx < 0) return "";
      let pos = rec.offset + stIdx + 6;
      if (buf[pos] === 13) pos++;
      if (buf[pos] === 10) pos++;
      const endPos = s.indexOf("endstream", pos);
      if (endPos <= pos || buf[pos] !== 0x78) return "";
      try {
        return zlib.inflateSync(buf.subarray(pos, endPos)).toString("latin1");
      } catch (_) {
        try {
          return zlib.inflateRawSync(buf.subarray(pos + 2, endPos)).toString("latin1");
        } catch (__) {
          return "";
        }
      }
    }

    function parseCMap(txt) {
      const map = new Map();
      const bfCharRe = /beginbfchar([\s\S]*?)endbfchar/g;
      let bm;
      while ((bm = bfCharRe.exec(txt)) !== null) {
        const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
        let pm;
        while ((pm = pairRe.exec(bm[1])) !== null) {
          const code = pm[1].toUpperCase();
          const vh = pm[2];
          let out = "";
          for (let i = 0; i < vh.length; i += 4) {
            out += String.fromCharCode(parseInt(vh.slice(i, i + 4), 16));
          }
          map.set(code, out);
        }
      }
      const bfRangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
      while ((bm = bfRangeRe.exec(txt)) !== null) {
        const rngRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
        let rm;
        while ((rm = rngRe.exec(bm[1])) !== null) {
          const a = parseInt(rm[1], 16);
          const z = parseInt(rm[2], 16);
          const u = parseInt(rm[3], 16);
          for (let c = a; c <= z; c++) {
            map.set(c.toString(16).toUpperCase().padStart(4, "0"), String.fromCharCode(u + (c - a)));
          }
        }
      }
      return map;
    }

    const fontCmaps = new Map();
    for (const [, rec] of objs.entries()) {
      const fmBlock = rec.body.match(/\/Font\s*<<([\s\S]*?)>>/);
      if (!fmBlock) continue;
      const fRe = /\/(F\d+)\s+(\d+)\s+0\s+R/g;
      let fm;
      while ((fm = fRe.exec(fmBlock[1])) !== null) {
        const fName = fm[1];
        const fObj = objs.get(fm[2]);
        if (!fObj) continue;
        const tu = fObj.body.match(/\/ToUnicode\s+(\d+)\s+0\s+R/);
        if (tu) {
          fontCmaps.set(fName, parseCMap(decompressObj(tu[1])));
        }
      }
    }

    let bestCells = [];
    for (const [num] of objs.entries()) {
      const dec = decompressObj(num);
      if (dec.length < 1500 || !/\bBT\b[\s\S]*\bTj\b/.test(dec)) continue;
      const cells = [];
      const btRe = /\bBT\b([\s\S]*?)\bET\b/g;
      let bm;
      while ((bm = btRe.exec(dec)) !== null) {
        const blk = bm[1];
        const fnM = blk.match(/\/(F\d+)\s+[\d.]+\s+Tf/);
        const tmM = blk.match(/([\d.-]+)\s+([\d.-]+)\s+Tm/);
        if (!fnM || !tmM) continue;
        const cmap = fontCmaps.get(fnM[1]);
        if (!cmap) continue;
        const x = Math.round(parseFloat(tmM[1]));
        const y = Math.round(parseFloat(tmM[2]));
        let text = "";
        const hexRe = /<([0-9A-Fa-f]+)>/g;
        let hm;
        while ((hm = hexRe.exec(blk)) !== null) {
          const hex = hm[1].toUpperCase();
          for (let i = 0; i + 4 <= hex.length; i += 4) {
            const ch = cmap.get(hex.slice(i, i + 4));
            if (ch) text += ch;
          }
        }
        text = text.replace(/\s+/g, " ").trim();
        if (text) cells.push({ x, y, t: text });
      }
      if (cells.length > bestCells.length) bestCells = cells;
    }

    const hdr5 = bestCells.find((c) => c.t === "(5)");
    if (!hdr5) return [];

    // Posisi X tiap kolom (1)..(11) pada baris header
    const colX = {};
    for (const c of bestCells) {
      if (Math.abs(c.y - hdr5.y) <= 12) {
        const cm = c.t.match(/^\((\d+)\)$/);
        if (cm) colX[parseInt(cm[1], 10)] = c.x;
      }
    }

    const minY = hdr5.y + 8;
    const foot = bestCells
      .filter((c) => c.y > minY && /Melakukan Penyimpanan|Palembang,/i.test(c.t))
      .sort((a, b) => a.y - b.y)[0];
    const maxY = foot ? foot.y - 10 : minY + 420;

    // Kelompokkan sel berdasarkan baris Y (toleransi ~12px)
    const bodyCells = bestCells.filter((c) => c.y >= minY && c.y <= maxY).sort((a, b) => a.y - b.y || a.x - b.x);
    const rowGroups = [];
    for (const c of bodyCells) {
      let grp = rowGroups.find((g) => Math.abs(g.y - c.y) <= 12);
      if (!grp) {
        grp = { y: c.y, cells: [] };
        rowGroups.push(grp);
      }
      grp.cells.push(c);
    }

    // Mapping X sel ke nomor kolom terdekat (1..11)
    const colNums = Object.keys(colX).map(Number).sort((a, b) => a - b);
    function assignCol(x) {
      let best = 2;
      let bestDist = Infinity;
      for (const cn of colNums) {
        const dist = Math.abs(x - colX[cn]);
        if (dist < bestDist) {
          bestDist = dist;
          best = cn;
        }
      }
      return best;
    }

    const entries = [];
    for (const grp of rowGroups) {
      const cols = {};
      for (const c of grp.cells) {
        const cn = assignCol(c.x);
        cols[cn] = cols[cn] ? `${cols[cn]} ${c.t}` : c.t;
      }
      const jenis = String(cols[2] || "").trim();
      if (!jenis || jenis === "-" || jenis === "–") continue;
      const tglMasuk = String(cols[3] || "").trim();
      const sumber = String(cols[4] || "").trim();
      const jumlahTon = parseNum(cols[5]) || 0;
      const maksSimpan = String(cols[6] || "").trim();
      const tglKeluar = String(cols[7] || "").trim();
      const keluarTon = parseNum(cols[8]) || 0;
      const tujuan = String(cols[9] || "").trim();
      const manifest = String(cols[10] || "").trim();
      const sisaTon = parseNum(cols[11]);

      entries.push({
        jenis,
        tglMasuk: tglMasuk === "-" ? "" : tglMasuk,
        sumber: sumber === "-" ? "" : sumber,
        jumlahTon,
        jumlahKg: Math.round(jumlahTon * 1000 * 100) / 100,
        maksSimpan: maksSimpan === "-" ? "" : maksSimpan,
        tglKeluar: tglKeluar === "-" ? "" : tglKeluar,
        keluarTon,
        tujuan: tujuan === "-" ? "" : tujuan,
        manifest: manifest === "-" ? "" : manifest,
        sisaTon: sisaTon !== null ? sisaTon : Math.max(0, Math.round((jumlahTon - keluarTon) * 10000) / 10000),
      });
    }
    return entries;
  } catch (_) {
    return [];
  }
}

function inferLogsheetMeta(title) {
  const s = String(title || "");
  // Bulan & tahun dari awalan MMYY seperti 0126, 0426, 0926
  let monthIdx = -1;
  let year = "2026";
  const mPrefix = s.match(/^(\d{2})(\d{2})\b/);
  if (mPrefix) {
    const mm = parseInt(mPrefix[1], 10);
    if (mm >= 1 && mm <= 12) monthIdx = mm - 1;
    year = `20${mPrefix[2]}`;
  }
  if (monthIdx < 0) {
    const mNames = [/jan/i, /feb/i, /mar/i, /apr/i, /mei|may/i, /jun/i, /jul/i, /agu|ags|aug/i, /sep/i, /okt|oct/i, /nov/i, /des|dec/i];
    monthIdx = mNames.findIndex((re) => re.test(s));
  }

  let tps = "TPS Lainnya";
  if (/tl\.?\s*klp|tlkp|talang\s*kelapa/i.test(s)) tps = "TPS Talang Kelapa";
  else if (/kotim|kota\s*timur/i.test(s)) tps = "TPS GIS Kota Timur";
  else if (/kobar|kota\s*barat/i.test(s)) tps = "TPS GIS Kota Barat";
  else if (/sulin|sungai\s*lilin/i.test(s)) tps = "TPS GITET Sungai Lilin";

  return { year, monthIdx, bulan: monthIdx >= 0 ? MONTHS_ID[monthIdx] : "–", bulanFull: monthIdx >= 0 ? MONTHS_FULL[monthIdx] : "–", tps };
}

async function fetchPdfBuffer(fileId) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    const r = await fetch(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`, {
      headers: FETCH_HEADERS,
      redirect: "follow",
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!r.ok) return null;
    const ab = await r.arrayBuffer();
    return Buffer.from(ab);
  } catch (_) {
    return null;
  }
}

async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await fn(items[cur], cur);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

function classifyRintekDoc(title) {
  const s = String(title || "");
  if (/rintek|lampiran\s*3/i.test(s)) {
    return { kategori: "Rincian Teknis TPS LB3", lokasi: "TPS UPT Palembang / GI Talang Kelapa", status: "Berlaku" };
  }
  if (/sungai\s*lilin|sulin/i.test(s)) {
    return { kategori: "Persetujuan Lingkungan (Perling Integrasi)", lokasi: "TPS GITET Sungai Lilin", status: "Berlaku" };
  }
  if (/kotim|kobar/i.test(s)) {
    return { kategori: "SK Izin / Persetujuan TPS LB3", lokasi: "TPS GIS Kota Timur & GIS Kota Barat", status: "Berlaku" };
  }
  return { kategori: "Dokumen Teknis TPS LB3", lokasi: "UPT Palembang", status: "Tersedia" };
}

function parseChecklistRingkasan(csvText) {
  const rows = parseCsv(csvText);
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length < 6) continue;
    const no = parseInt(String(r[0] || "").trim(), 10);
    if (!Number.isFinite(no) || no <= 0) continue;
    const nama = String(r[1] || "").trim();
    if (!nama) continue;
    const tersedia = parseInt(String(r[2] || "0").trim(), 10) || 0;
    const tidakTersedia = parseInt(String(r[3] || "0").trim(), 10) || 0;
    const belumDiisi = parseInt(String(r[4] || "0").trim(), 10) || 0;
    const total = tersedia + tidakTersedia + belumDiisi || 27;
    const pct = Math.round((tersedia / total) * 100);
    const izinRaw = String(r[7] || "").trim();
    const hasIzin = Boolean(izinRaw && !/belum\s*(ada|perpanjangan)/i.test(izinRaw));
    const isCore = /talang\s*kelapa|kota\s*timur|kota\s*barat|sungai\s*lilin/i.test(nama);

    out.push({
      no,
      nama,
      tersedia,
      tidakTersedia,
      belumDiisi,
      total,
      pct,
      izinRaw: izinRaw || "Belum ada informasi",
      hasIzin,
      isCore,
      poinPerbaikan: [],
    });
  }
  return out;
}

function parseChecklistPerbaikan(csvText) {
  const rows = parseCsv(csvText);
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length < 4) continue;
    const status = String(r[3] || "").trim();
    if (!/^tidak\s*tersedia$/i.test(status)) continue;
    out.push({
      tps: String(r[0] || "").trim(),
      no: parseInt(String(r[1] || "0").trim(), 10) || 0,
      ketentuan: String(r[2] || "").trim(),
      status,
      rencana: String(r[4] || "").trim(),
      target: String(r[5] || "").trim(),
    });
  }
  return out;
}

function buildPermitCompliance(vendorData, tpsChecklist) {
  const allVendorFiles = vendorData.flatMap((v) => v.files.map((f) => ({ ...f, vendor: v.name })));
  const matchFiles = (re) => allVendorFiles.filter((f) => re.test(f.title));

  const coreTps = tpsChecklist.filter((t) => t.isCore);
  const coreIzinOk = coreTps.filter((t) => t.hasIzin).length;
  const allIzinOk = tpsChecklist.filter((t) => t.hasIzin).length;

  const mouFiles = matchFiles(/\bmou\b/i);
  const angkutFiles = matchFiles(/rekom.*pengangkutan|angkutan\s*barang\s*khusus|izin\s*pengangkutan/i);
  const kendaraanFiles = matchFiles(/\[a5|\bbg\s*\d+|kendaraan|kartu\s*pengawasan/i);
  const pengolahFiles = matchFiles(/izin\s*(pemanfaatan|plib|pengolah)|slo\s*dan\s*perteks/i);
  const pernyataanFiles = matchFiles(/surat\s*pernyataan\s*tidak\s*bermasalah/i);

  return [
    {
      kode: "izin_tps",
      nama: "Izin / Rincian Teknis TPS LB3 (4 TPS Inti)",
      kategori: "Internal PLN UPT Palembang",
      terpenuhi: coreTps.length > 0 && coreIzinOk === coreTps.length,
      pct: coreTps.length ? Math.round((coreIzinOk / coreTps.length) * 100) : 100,
      detail: `${coreIzinOk}/${coreTps.length || 4} TPS inti berizin (total checklist: ${allIzinOk}/${tpsChecklist.length || 14} TPS)`,
      docCount: coreIzinOk,
      docs: [],
    },
    {
      kode: "izin_pengangkutan",
      nama: "Izin & Rekomendasi Pengangkutan LB3",
      kategori: "Pengangkut (PT RAMOS)",
      terpenuhi: angkutFiles.length >= 2,
      pct: angkutFiles.length >= 2 ? 100 : angkutFiles.length === 1 ? 50 : 0,
      detail: angkutFiles.length ? `${angkutFiles.length} dokumen (Rekom Pengangkutan & Sertifikat Standar Angkutan)` : "Belum tersedia",
      docCount: angkutFiles.length,
      docs: angkutFiles,
    },
    {
      kode: "izin_kendaraan",
      nama: "Izin Kendaraan Angkut LB3 (Armada)",
      kategori: "Armada Pengangkut (PT RAMOS)",
      terpenuhi: kendaraanFiles.length > 0,
      pct: kendaraanFiles.length > 0 ? 100 : 0,
      detail: kendaraanFiles.length ? `${kendaraanFiles.length} unit kendaraan terdaftar (${kendaraanFiles.map((f) => f.title.replace(/^\[[^\]]+\]\s*|\.pdf$/gi, "")).join(", ")})` : "Belum tersedia",
      docCount: kendaraanFiles.length,
      docs: kendaraanFiles,
    },
    {
      kode: "izin_pengolah",
      nama: "Izin Pengolah / Pemanfaat Akhir LB3 (SLO & Pertek)",
      kategori: "Pengolah Akhir (PT DAS & PT PLIB)",
      terpenuhi: pengolahFiles.length >= 2,
      pct: pengolahFiles.length >= 2 ? 100 : pengolahFiles.length === 1 ? 50 : 0,
      detail: pengolahFiles.length ? `${pengolahFiles.length} dokumen izin & SLO/Pertek (PT DAS & PT PLIB)` : "Belum tersedia",
      docCount: pengolahFiles.length,
      docs: pengolahFiles,
    },
    {
      kode: "mou_kerjasama",
      nama: "MOU / Kontrak Kerja Sama Pengelolaan LB3 2026",
      kategori: "PLN · RAMOS · DAS · PLIB",
      terpenuhi: mouFiles.length > 0,
      pct: mouFiles.length > 0 ? 100 : 0,
      detail: mouFiles.length ? `${mouFiles.length} dokumen MOU aktif 2026` : "Belum tersedia",
      docCount: mouFiles.length,
      docs: mouFiles,
    },
    {
      kode: "pernyataan_lingkungan",
      nama: "Surat Pernyataan Tidak Bermasalah Lingkungan 2026",
      kategori: "PT RAMOS · PT DAS · PT PLIB",
      terpenuhi: pernyataanFiles.length >= 3,
      pct: Math.min(100, Math.round((pernyataanFiles.length / 3) * 100)),
      detail: `${pernyataanFiles.length}/3 mitra pihak ketiga melampirkan pernyataan 2026`,
      docCount: pernyataanFiles.length,
      docs: pernyataanFiles,
    },
  ];
}

export default async function handler(req, res) {
  const folderRintek = process.env.LB3_RINTEK_FOLDER_ID || FOLDER_RINTEK;
  const folderTimbulan = process.env.LB3_TIMBULAN_FOLDER_ID || FOLDER_TIMBULAN;
  const folderKetentuan = process.env.LB3_KETENTUAN_FOLDER_ID || FOLDER_KETENTUAN;

  try {
    // 1. Pindai ke-3 folder utama secara paralel
    const [rintekEntries, timbulanEntries, ketentuanEntries] = await Promise.all([
      listDriveFolder(folderRintek),
      listDriveFolder(folderTimbulan),
      listDriveFolder(folderKetentuan),
    ]);

    // 2. Temukan subfolder & sheet di dalam Folder Ketentuan Teknis
    const bangunanFolder = ketentuanEntries.find((e) => e.kind === "folder" && /bangunan/i.test(e.title));
    const pihakKetigaFolder = ketentuanEntries.find((e) => e.kind === "folder" && /pihak\s*ketiga/i.test(e.title));
    const checklistSheet = ketentuanEntries.find((e) => e.kind === "sheet");

    const [bangunanFiles, vendorFolders, csvRingkasan, csvPerbaikan] = await Promise.all([
      bangunanFolder ? listDriveFolder(bangunanFolder.id) : Promise.resolve([]),
      pihakKetigaFolder ? listDriveFolder(pihakKetigaFolder.id) : Promise.resolve([]),
      checklistSheet ? fetchSheetCsv(checklistSheet.id, CHECKLIST_GIDS.ringkasan) : Promise.resolve(""),
      checklistSheet ? fetchSheetCsv(checklistSheet.id, CHECKLIST_GIDS.perbaikan) : Promise.resolve(""),
    ]);

    // 3. Pindai isi tiap folder Pihak Ketiga (PT DAS, PT PLIB, PT RAMOS, ...)
    const vendorData = await Promise.all(
      vendorFolders
        .filter((vf) => vf.kind === "folder")
        .map(async (vf) => {
          const files = await listDriveFolder(vf.id);
          let peran = "Mitra Pihak Ketiga LB3";
          if (/ramos/i.test(vf.title)) peran = "Pengangkut LB3 Berizin";
          else if (/das|plib/i.test(vf.title)) peran = "Pemanfaat / Pengolah Akhir LB3";
          return {
            name: vf.title,
            peran,
            folderUrl: vf.url,
            files,
          };
        })
    );

    // 4. Parse Checklist Ketentuan Teknis & Daftar Perbaikan
    const tpsChecklist = parseChecklistRingkasan(csvRingkasan);
    const perbaikan = parseChecklistPerbaikan(csvPerbaikan);
    for (const item of perbaikan) {
      const hit = tpsChecklist.find((t) => t.nama.toLowerCase() === item.tps.toLowerCase());
      if (hit) hit.poinPerbaikan.push(item.no);
    }

    const permitSummary = buildPermitCompliance(vendorData, tpsChecklist);

    // 5. Parse Logsheet PDF di Sub 2 (Timbulan Limbah B3)
    const pdfEntries = timbulanEntries.filter((e) => e.kind === "file" && /\.pdf$/i.test(e.title));
    const parsedLogs = await mapConcurrent(pdfEntries, 8, async (entry) => {
      const meta = inferLogsheetMeta(entry.title);
      const buf = await fetchPdfBuffer(entry.id);
      const rows = buf ? extractLogsheetRowsFromPdf(buf) : [];
      const totalKg = Math.round(rows.reduce((s, r) => s + (r.jumlahKg || 0), 0) * 100) / 100;
      const totalTon = Math.round(rows.reduce((s, r) => s + (r.jumlahTon || 0), 0) * 10000) / 10000;
      return {
        id: entry.id,
        title: entry.title,
        url: entry.url,
        ...meta,
        entryCount: rows.length,
        totalKg,
        totalTon,
        status: rows.length > 0 ? "Ada Timbulan" : "Nihil",
        rows,
      };
    });

    // Deduplikasi batch limbah masuk (agar limbah yang masih tersimpan di bulan berikutnya tidak dihitung ganda sebagai timbulan baru)
    const uniqueBatchMap = new Map();
    for (const log of parsedLogs) {
      for (const r of log.rows) {
        const key = `${log.tps}|${r.jenis.toUpperCase()}|${r.tglMasuk.toUpperCase()}|${r.jumlahTon}`;
        if (!uniqueBatchMap.has(key)) {
          uniqueBatchMap.set(key, {
            tps: log.tps,
            year: log.year,
            bulanPertama: log.bulan,
            monthIdx: log.monthIdx,
            logUrl: log.url,
            ...r,
          });
        }
      }
    }
    const uniqueBatches = Array.from(uniqueBatchMap.values());

    // Tren bulanan 2026: saldo tercatat di logsheet per bulan & jumlah logsheet terupload
    const monthlyTrend = MONTHS_ID.map((m, idx) => {
      const monthLogs = parsedLogs.filter((l) => l.monthIdx === idx);
      const recordedKg = Math.round(monthLogs.reduce((s, l) => s + l.totalKg, 0) * 100) / 100;
      const newEntryKg = Math.round(
        uniqueBatches.filter((b) => b.monthIdx === idx).reduce((s, b) => s + b.jumlahKg, 0) * 100
      ) / 100;
      return {
        idx,
        bulan: m,
        full: MONTHS_FULL[idx],
        logsheetCount: monthLogs.length,
        recordedKg,
        newEntryKg,
      };
    });

    // Agregasi per jenis limbah (unik)
    const jenisMap = new Map();
    for (const b of uniqueBatches) {
      const k = b.jenis;
      if (!jenisMap.has(k)) jenisMap.set(k, { jenis: k, kg: 0, ton: 0, tps: b.tps, sumber: b.sumber, maksSimpan: b.maksSimpan });
      const cur = jenisMap.get(k);
      cur.kg = Math.round((cur.kg + b.jumlahKg) * 100) / 100;
      cur.ton = Math.round((cur.ton + b.jumlahTon) * 10000) / 10000;
    }
    const byJenis = Array.from(jenisMap.values()).sort((a, b) => b.kg - a.kg);

    // Matriks kelengkapan logsheet per TPS
    const tpsMatrix = CORE_TPS.map((tps) => {
      const months = MONTHS_ID.map((_, idx) => {
        const hit = parsedLogs.find((l) => l.tps === tps && l.monthIdx === idx);
        return hit ? { id: hit.id, url: hit.url, status: hit.status, kg: hit.totalKg, title: hit.title } : null;
      });
      const filled = months.filter(Boolean).length;
      return { tps, filled, months };
    });

    // 6. Rincian Teknis Docs
    const rintekDocs = rintekEntries.map((e) => ({
      ...e,
      ...classifyRintekDoc(e.title),
    }));

    const nocache = req.query && (req.query.nocache === "1" || req.query.nocache === "true");
    res.setHeader(
      "Cache-Control",
      nocache ? "no-store, max-age=0" : "s-maxage=600, stale-while-revalidate=1800"
    );

    return res.status(200).json({
      source: "google_drive",
      updatedAt: new Date().toISOString(),
      rincianTeknis: {
        folderUrl: `https://drive.google.com/drive/folders/${folderRintek}`,
        docs: rintekDocs,
        tpsPermits: tpsChecklist,
      },
      timbulan: {
        folderUrl: `https://drive.google.com/drive/folders/${folderTimbulan}`,
        tpsList: CORE_TPS,
        totalLogsheets: parsedLogs.length,
        totalTimbulanKg: Math.round(uniqueBatches.reduce((s, b) => s + b.jumlahKg, 0) * 100) / 100,
        totalTimbulanTon: Math.round(uniqueBatches.reduce((s, b) => s + b.jumlahTon, 0) * 10000) / 10000,
        monthsReported: monthlyTrend.filter((m) => m.logsheetCount > 0).length,
        uniqueBatches,
        byJenis,
        monthlyTrend,
        tpsMatrix,
        logsheets: parsedLogs.sort((a, b) => b.monthIdx - a.monthIdx || a.tps.localeCompare(b.tps, "id")),
      },
      ketentuanTeknis: {
        folderUrl: `https://drive.google.com/drive/folders/${folderKetentuan}`,
        checklistUrl: checklistSheet ? checklistSheet.url : "",
        bangunanUrl: bangunanFolder ? bangunanFolder.url : "",
        pihakKetigaUrl: pihakKetigaFolder ? pihakKetigaFolder.url : "",
        bangunanFiles,
        permitSummary,
        vendors: vendorData,
        tpsChecklist,
        perbaikan,
      },
    });
  } catch (err) {
    return res.status(500).json({
      error: "Gagal menarik data Pengelolaan Limbah B3 dari Google Drive.",
      detail: err?.message || String(err),
    });
  }
}
