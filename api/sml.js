// Vercel Serverless Function — tarik data Sistem Manajemen Lingkungan (ISO 14001:2015)
// langsung dari Google Sheets Formulir Checklist Audit SML PLN UPT Palembang:
// https://docs.google.com/spreadsheets/d/1qWBj-Eg8TTWrMKnwKkkJmFYAeGZiaW9jhrJPdayIMME/edit#gid=572850963
//
// GET /api/sml -> mengembalikan rekap % pemenuhan kewajiban per klausul utama (4-10)
//                 dan detail setiap sub-klausul beserta daftar bukti pemenuhan (✅ vs belum).

const DEFAULT_SHEET_ID = "1qWBj-Eg8TTWrMKnwKkkJmFYAeGZiaW9jhrJPdayIMME";
const DEFAULT_GID = "572850963";

const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; PLN-UPT-Palembang-Dashboard/1.0)",
  Accept: "text/csv,text/plain;q=0.9,*/*;q=0.8",
};

const MAJOR_CLAUSE_NAMES = {
  "4": "Konteks Organisasi",
  "5": "Kepemimpinan",
  "6": "Perencanaan",
  "7": "Dukungan",
  "8": "Operasi",
  "9": "Evaluasi Kinerja",
  "10": "Perbaikan",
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

function normalizeClauseCode(raw) {
  const s = clean(raw).replace(/,/g, ".");
  const m = s.match(/^(\d+(?:\.\d+)*)$/);
  return m ? m[1] : "";
}

function hasCheckmark(text) {
  return /[✅✔☑✓]/.test(String(text || ""));
}

function stripEvidenceText(line) {
  return clean(
    String(line || "")
      .replace(/[✅✔☑✓]/g, "")
      .replace(/^\d+\s*[.)]\s*/, "")
      .replace(/^["'\s]+|["'\s]+$/g, "")
  );
}

function parseEvidenceLines(rawText, trackChecks) {
  const rawLines = String(rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (!rawLines.length) return [];

  const hasNumbered = rawLines.some((l) => /^\d+\s*[.)]/.test(l));
  const items = [];
  let currentGroup = "";

  for (const line of rawLines) {
    const isNumbered = /^\d+\s*[.)]/.test(line);
    if (hasNumbered && !isNumbered) {
      // Sub-heading seperti "Kebijakan Lingkungan" / "Komitmen Lingkungan" pada klausul 5.2
      currentGroup = stripEvidenceText(line);
      continue;
    }
    const done = trackChecks ? hasCheckmark(line) : false;
    const text = stripEvidenceText(line);
    if (!text) continue;
    items.push({
      text: currentGroup ? `${currentGroup} — ${text}` : text,
      done,
    });
  }
  return items;
}

function isWholeCellDone(rawKet) {
  const s = clean(rawKet);
  if (!s) return false;
  if (/^[✅✔☑✓\s]+$/.test(s)) return true;
  if (/^(sudah|terpenuhi|lengkap|sesuai|ok|done|100%)\s*[✅✔☑✓]?$/i.test(s)) return true;
  return false;
}

function parseSmlGrid(grid) {
  const headerIdx = grid.findIndex((r) =>
    r.some((c) => /^klausul$/i.test(clean(c))) &&
    r.some((c) => /kriteria/i.test(clean(c)))
  );
  if (headerIdx < 0) {
    throw new Error("Header kolom 'Klausul' & 'Kriteria' tidak ditemukan pada spreadsheet SML.");
  }

  const hRow = grid[headerIdx];
  const idxKlausul = hRow.findIndex((c) => /^klausul$/i.test(clean(c)));
  const idxKriteria = hRow.findIndex((c) => /kriteria/i.test(clean(c)));
  const idxBuktiUi = hRow.findIndex((c) => /bukti\s*pemenuhan\s*unit\s*induk/i.test(clean(c)));
  const idxBuktiUp = hRow.findIndex((c) => /bukti\s*pemenuhan\s*unit\s*pelaksana/i.test(clean(c)));
  const idxAktifitas = hRow.findIndex((c) => /aktifitas|aktivitas/i.test(clean(c)));
  const idxKet = hRow.findIndex((c) => /keterangan/i.test(clean(c)));
  const idxJudul = idxKlausul + 1;

  const majorMap = new Map();
  const ensureMajor = (num, title) => {
    if (!majorMap.has(num)) {
      majorMap.set(num, {
        klausul: num,
        judul: title || MAJOR_CLAUSE_NAMES[num] || `Klausul ${num}`,
        subCount: 0,
        subComplete: 0,
        subPartial: 0,
        subMissing: 0,
        totalBukti: 0,
        terpenuhi: 0,
        pct: 0,
      });
    } else if (title && !MAJOR_CLAUSE_NAMES[num]) {
      majorMap.get(num).judul = title;
    }
    return majorMap.get(num);
  };

  const subClauses = [];
  let currentSubGroupTitle = "";

  for (let i = headerIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    const code = normalizeClauseCode(r[idxKlausul]);
    const judul = clean(r[idxJudul]);
    if (!code) continue;

    const parts = code.split(".");
    const majorNum = parts[0];
    const kriteria = idxKriteria >= 0 ? clean(r[idxKriteria]) : "";
    const buktiUiRaw = idxBuktiUi >= 0 ? String(r[idxBuktiUi] || "") : "";
    const buktiUpRaw = idxBuktiUp >= 0 ? String(r[idxBuktiUp] || "") : "";
    const aktifitas = idxAktifitas >= 0 ? clean(r[idxAktifitas]) : "";
    const ketRaw = idxKet >= 0 ? String(r[idxKet] || "") : "";

    // Baris header klausul utama (4, 5, 6, 7, 8, 9, 10)
    if (parts.length === 1) {
      ensureMajor(majorNum, judul || MAJOR_CLAUSE_NAMES[majorNum]);
      currentSubGroupTitle = "";
      continue;
    }

    const maj = ensureMajor(majorNum, MAJOR_CLAUSE_NAMES[majorNum]);

    // Baris sub-header tanpa kriteria & bukti (mis. 6.1, 6.2, 7.4, 7.5, 9.1, 9.2)
    const hasContent = Boolean(kriteria || clean(buktiUpRaw) || clean(buktiUiRaw) || clean(ketRaw));
    if (!hasContent) {
      currentSubGroupTitle = judul;
      continue;
    }

    // Parse daftar bukti pemenuhan (prioritaskan Keterangan jika berisi rincian checklist, fallback ke Bukti UP / UI)
    const baseEvidence = parseEvidenceLines(clean(buktiUpRaw) ? buktiUpRaw : buktiUiRaw, false);
    const ketEvidence = parseEvidenceLines(ketRaw, true);

    let evidence = [];
    if (isWholeCellDone(ketRaw) && baseEvidence.length > 0) {
      evidence = baseEvidence.map((item) => ({ ...item, done: true }));
    } else if (ketEvidence.length > 0) {
      evidence = ketEvidence;
    } else {
      evidence = baseEvidence;
    }

    const totalBukti = evidence.length;
    const terpenuhi = evidence.filter((x) => x.done).length;
    const pct = totalBukti > 0 ? Math.round((terpenuhi / totalBukti) * 100) : 0;
    const status =
      totalBukti > 0 && terpenuhi === totalBukti
        ? "Terpenuhi"
        : terpenuhi > 0
        ? "Parsial"
        : "Belum";

    // Gabungkan judul sub-grup jika judul baris adalah "Umum" agar komunikatif (mis. "Umum (Komunikasi)")
    const displayJudul =
      /^umum$/i.test(judul) && parts.length === 3 && currentSubGroupTitle
        ? `${judul} — ${currentSubGroupTitle}`
        : judul;

    subClauses.push({
      klausul: code,
      major: majorNum,
      majorJudul: maj.judul,
      judul: displayJudul,
      aktifitas,
      totalBukti,
      terpenuhi,
      belum: Math.max(0, totalBukti - terpenuhi),
      pct,
      status,
      evidence,
    });

    maj.subCount += 1;
    maj.totalBukti += totalBukti;
    maj.terpenuhi += terpenuhi;
    if (status === "Terpenuhi") maj.subComplete += 1;
    else if (status === "Parsial") maj.subPartial += 1;
    else maj.subMissing += 1;
  }

  const clauses = Array.from(majorMap.values())
    .sort((a, b) => Number(a.klausul) - Number(b.klausul))
    .map((m) => ({
      ...m,
      belum: Math.max(0, m.totalBukti - m.terpenuhi),
      pct: m.totalBukti > 0 ? Math.round((m.terpenuhi / m.totalBukti) * 100) : 0,
    }));

  const totalBukti = clauses.reduce((s, c) => s + c.totalBukti, 0);
  const totalTerpenuhi = clauses.reduce((s, c) => s + c.terpenuhi, 0);
  const overallPct = totalBukti > 0 ? Math.round((totalTerpenuhi / totalBukti) * 100) : 0;

  return {
    summary: {
      totalClauses: clauses.length,
      totalSubClauses: subClauses.length,
      subComplete: subClauses.filter((x) => x.status === "Terpenuhi").length,
      subPartial: subClauses.filter((x) => x.status === "Parsial").length,
      subMissing: subClauses.filter((x) => x.status === "Belum").length,
      totalBukti,
      totalTerpenuhi,
      totalBelum: Math.max(0, totalBukti - totalTerpenuhi),
      overallPct,
    },
    clauses,
    subClauses,
  };
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Metode tidak diizinkan." });
  }

  const sheetId = process.env.SML_SHEET_ID || DEFAULT_SHEET_ID;
  const gid = process.env.SML_SHEET_GID || DEFAULT_GID;
  const nocache = req.query && (req.query.nocache === "1" || req.query.nocache === "true");

  try {
    const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/export?format=csv&gid=${encodeURIComponent(gid)}`;
    const r = await fetch(url, { headers: FETCH_HEADERS, redirect: "follow" });
    if (!r.ok) throw new Error(`HTTP ${r.status} saat mengambil Google Sheets SML.`);
    const csvText = await r.text();
    if (!csvText || /^<!doctype/i.test(csvText.trim())) {
      throw new Error("Spreadsheet SML belum dapat diakses publik (periksa pengaturan berbagi).");
    }

    const grid = parseCsv(csvText);
    const parsed = parseSmlGrid(grid);

    if (nocache) {
      res.setHeader("Cache-Control", "no-store, max-age=0");
    } else {
      res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=300");
    }

    return res.status(200).json({
      source: "google_sheets",
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=${gid}`,
      updatedAt: new Date().toISOString(),
      ...parsed,
    });
  } catch (err) {
    return res.status(500).json({
      error: "Gagal memuat data Sistem Manajemen Lingkungan dari Google Sheets.",
      detail: err && err.message ? err.message : String(err),
    });
  }
};
