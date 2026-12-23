// Vercel Serverless Function — Sistem Manajemen Lingkungan (ISO 14001:2015)
// Sumber ganda yang tersinkron otomatis:
// 1. Checklist Audit ISO 14001:2015 (Google Sheets):
//    https://docs.google.com/spreadsheets/d/1qWBj-Eg8TTWrMKnwKkkJmFYAeGZiaW9jhrJPdayIMME/edit#gid=572850963
// 2. Folder Evidence per Tahun (Google Drive):
//    https://drive.google.com/drive/folders/1ae5CVif4KhE7Ehgf83psbhiCzW4sa2OI
//
// GET /api/sml?year=2026 -> mengembalikan % pemenuhan kewajiban per klausul (4–10)
//                           yang disinkronkan dengan bukti aktual pada folder Drive tahun terpilih.

const DEFAULT_SHEET_ID = "1qWBj-Eg8TTWrMKnwKkkJmFYAeGZiaW9jhrJPdayIMME";
const DEFAULT_GID = "572850963";
const DEFAULT_DRIVE_ROOT_ID = "1ae5CVif4KhE7Ehgf83psbhiCzW4sa2OI";

const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; PLN-UPT-Palembang-Dashboard/1.0)",
  Accept: "text/html,text/csv,text/plain;q=0.9,*/*;q=0.8",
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

function decodeHtml(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function clean(v) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim();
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

function parseEmbeddedDriveHtml(html) {
  const entries = [];
  const re = /<a\s+href="([^"]+)"[^>]*>[\s\S]*?<div\s+class="flip-entry-title">([^<]+)<\/div>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const url = decodeHtml(m[1]);
    const title = decodeHtml(m[2]);
    if (!title || /^~\$/.test(title)) continue;
    let kind = "file";
    let id = "";
    const fm = url.match(/drive\.google\.com\/drive\/folders\/([A-Za-z0-9_-]+)/);
    const sm = url.match(/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
    const dm = url.match(/docs\.google\.com\/document\/d\/([A-Za-z0-9_-]+)/);
    const flm = url.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/);
    if (fm) {
      kind = "folder";
      id = fm[1];
    } else if (sm) {
      kind = "sheet";
      id = sm[1];
    } else if (dm) {
      kind = "doc";
      id = dm[1];
    } else if (flm) {
      kind = "file";
      id = flm[1];
    }
    entries.push({ title, url, kind, id });
  }
  return entries;
}

async function listDriveFolder(folderId) {
  if (!folderId) return [];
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
      currentGroup = stripEvidenceText(line);
      continue;
    }
    const done = trackChecks ? hasCheckmark(line) : false;
    const text = stripEvidenceText(line);
    if (!text) continue;
    items.push({
      text: currentGroup ? `${currentGroup} — ${text}` : text,
      sheetDone: done,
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

function extractClauseNumberFromFolder(title) {
  const m = String(title || "").match(/kl?asul\s*(\d+)/i);
  if (m) return m[1];
  const m2 = String(title || "").match(/^(\d+)\s*[.\-)]/);
  if (m2 && Number(m2[1]) >= 4 && Number(m2[1]) <= 10) return m2[1];
  return "";
}

function extractSubCodeFromFolder(title) {
  const m = String(title || "").trim().match(/^(\d+\.\d+(?:\.\d+)?)\b/);
  return m ? m[1] : "";
}

function matchEvidenceToFiles(evText, candidates) {
  if (!candidates || !candidates.length) return null;
  const q = String(evText || "").toLowerCase();

  // Helper: cari file pertama yang nama (atau nama subfolder-nya) cocok dengan regex
  const findBy = (re) =>
    candidates.find((f) => re.test(`${f.title} ${f.subFolder || ""}`)) || null;

  // 1. Kode formulir / prosedur spesifik (prioritas tertinggi & paling akurat)
  if (/fr-?k3l-?plh[-_ ]?0?1\b/i.test(q)) {
    return findBy(/fr[-_ ]?k3l[-_ ]?plh[-_ ]?0?1|identifikasi.*(aspek|dampak)/i);
  }
  if (/fr-?k3l-?plh[-_ ]?0?2\b/i.test(q)) {
    return findBy(/fr[-_ ]?k3l[-_ ]?plh[-_ ]?0*2|seleksi\s*prioritas/i);
  }
  if (/fr-?k3l-?plh[-_ ]?0?3\b/i.test(q)) {
    return findBy(/fr[-_ ]?k3l[-_ ]?plh[-_ ]?0?3|\bfr0?3\b|peraturan.*persyaratan/i);
  }
  if (/fr-?k3l-?plh[-_ ]?0?4\b/i.test(q)) {
    return findBy(/fr[-_ ]?k3l[-_ ]?plh[-_ ]?0?4|\bfr0?4\b|evaluasi.*(kepatuhan|peraturan)/i);
  }
  if (/fr-?k3l-?plh[-_ ]?0?5\b/i.test(q)) {
    return findBy(/fr[-_ ]?k3l[-_ ]?plh[-_ ]?0?5|\bfr[-_ ]?05\b|matri[kx].*pengelolaan/i);
  }
  if (/fr-?k3l-?plh[-_ ]?14\b/i.test(q)) {
    return findBy(/fr[-_ ]?k3l[-_ ]?plh[-_ ]?14|action\s*plan|program.*lingkungan|matri[kx].*pengelolaan/i);
  }
  if (/pr-?k3l-?plh[-_ ]?0?1\b/i.test(q)) {
    return findBy(/pr[-_ ]?k3l[-_ ]?plh[-_ ]?0?1|prosedur.*identifikasi.*aspek/i);
  }
  if (/fr-?smt-?0?4\b/i.test(q)) {
    return findBy(/fr[-_ ]?smt[-_ ]?0?4|\blks\b|ketidaksesuaian|temuan\s*audit|audit/i);
  }
  if (/fr-?smt-?0?5\b/i.test(q)) {
    return findBy(/fr[-_ ]?smt[-_ ]?0?5|\blha\b|lap.*audit|audit/i);
  }
  if (/fr-?smt-?0?16\b/i.test(q)) {
    return findBy(/fr[-_ ]?smt[-_ ]?0?16|komunikasi|pr-?smt-?0?5|pr-?k3l-?kam-?017/i);
  }
  if (/pmt-?uip3bs|panduan\s*manajemen/i.test(q)) {
    return findBy(/pmt|panduan\s*manajemen/i);
  }

  // 2. Pencocokan kata kunci dokumen SML spesifik
  if (/profil\s*risiko/i.test(q)) {
    if (/notulen/i.test(q)) return findBy(/notulen.*(risiko|erm)|erm/i);
    return findBy(/profil.*risiko|kajian.*risiko/i);
  }
  if (/\brjp\b/i.test(q)) {
    return findBy(/\brjp\b/i);
  }
  if (/notulen.*(isu|harapan|pihak\s*berkepentingan)/i.test(q)) {
    return findBy(/notulen|erm/i);
  }
  if (/notulen|rtm|p2k3|undangan\s*rtm/i.test(q)) {
    return findBy(/\brtm\b|p2k3|notulen/i);
  }
  if (/kebijakan\s*lingkungan/i.test(q)) {
    return findBy(/kebijakan.*(lingkungan|pplh|3r)/i);
  }
  if (/komitmen\s*lingkungan/i.test(q)) {
    return findBy(/komitmen.*(lingkungan|pplh|5s)/i);
  }
  if (/sasaran\s*lingkungan/i.test(q)) {
    return findBy(/sasaran.*lingkungan|action\s*plan/i);
  }
  if (/sosialisasi|workshop|kampanye/i.test(q)) {
    return findBy(/sosialisasi|absensi|kampanye|tanda\s*terima|kebijakan.*3r/i);
  }
  if (/sk\s*tim.*(kedaruratan|tanggap\s*darurat)/i.test(q)) {
    return findBy(/sk.*tim.*(darurat|kedaruratan)|tanggap\s*darurat/i);
  }
  if (/simulasi|ceceran|tumpahan/i.test(q)) {
    return findBy(/simulasi|darurat.*\.mp4|ceceran|tumpahan|fr-?k3l-?plh-?09/i);
  }
  if (/dokumen\s*kedaruratan|program\s*kedaruratan/i.test(q)) {
    return findBy(/kedaruratan|darurat/i);
  }
  if (/sarana\s*penanggulangan|ketentuan\s*teknis|layout/i.test(q)) {
    return findBy(/layout|ketentuan\s*teknis|sarana|ceceran|msds/i);
  }
  if (/audit|survail|surveil|resertifikasi|\blha\b|\blks\b/i.test(q)) {
    return findBy(/audit|survail|surveil|\blha\b|\blks\b|temuan/i);
  }
  if (/maturity|self\s*asses/i.test(q)) {
    return findBy(/maturity|self.*assess|form\s*sa\b/i);
  }
  if (/kompetensi|pelatihan|sertifikasi/i.test(q)) {
    return findBy(/kompetensi|sertifikasi|pelatihan|0474_klh/i);
  }
  if (/komunikasi/i.test(q)) {
    return findBy(/komunikasi|pr-?k3l-?kam-?017|pr-?smt-?0?5/i);
  }
  if (/instansi\s*lingkungan|laporan\s*plb3|rkl-?rpl|ukl-?upl|rekaman.*(b3|lb3|pemantauan)/i.test(q)) {
    return findBy(/rkl|rpl|plb3|logsheet|log\s*book|neraca|msds|dokumen\s*lingkungan|tps|rekomendasi|form\s*sa|penetapan\s*limbah|pihak\s*ketiga/i);
  }
  if (/ketersediaan\s*dokumen\s*sml|proses\s*bisnis|prosedur|pembaharuan\s*dokumen/i.test(q)) {
    return findBy(/\bpr-?k3l|\bfr-?k3l|prosedur|daftar\s*perubahan|pmt/i);
  }
  if (/klausul.*rks|\brks\b/i.test(q)) {
    return findBy(/\brks\b|pihak\s*ketiga|transporter|fr-?k3l-?plh-?12/i);
  }
  if (/life\s*cycle|\blca\b/i.test(q)) {
    return findBy(/\blca\b|life\s*cycle/i);
  }
  if (/rkap/i.test(q)) {
    return findBy(/rkap/i);
  }
  if (/survey\s*awareness/i.test(q)) {
    return findBy(/survey|survei|awareness|kuisioner/i);
  }
  if (/struktur\s*organisasi|uraian\s*jabatan/i.test(q)) {
    return findBy(/struktur|uraian\s*jabatan/i);
  }
  if (/\bbpm\b/i.test(q)) {
    return findBy(/\bbpm\b/i);
  }

  return null;
}

async function scanDriveForYear(yearFolder) {
  const result = {
    year: yearFolder.year,
    folderId: yearFolder.id,
    folderUrl: yearFolder.url,
    byMajor: {},
    bySub: {},
    allFiles: [],
  };

  let lvl1 = await listDriveFolder(yearFolder.id);
  // Jika tahun dibungkus 1 folder induk (mis. 2025 -> "AUDITEE 2025"), masuk ke dalamnya
  const hasDirectClause = lvl1.some((e) => e.kind === "folder" && extractClauseNumberFromFolder(e.title));
  if (!hasDirectClause) {
    const wrapper = lvl1.find((e) => e.kind === "folder");
    if (wrapper) {
      result.folderUrl = wrapper.url;
      lvl1 = await listDriveFolder(wrapper.id);
    }
  }

  const clauseFolders = [];
  for (const entry of lvl1) {
    if (entry.kind === "folder") {
      const cNum = extractClauseNumberFromFolder(entry.title);
      if (cNum) {
        clauseFolders.push({ major: cNum, ...entry });
        continue;
      }
    }
    if (entry.kind !== "folder") {
      result.allFiles.push({ ...entry, major: "", subCode: "", subFolder: "" });
    }
  }

  // Ambil isi seluruh folder Klausul 4–10 secara paralel
  const clauseContents = await Promise.all(
    clauseFolders.map(async (cf) => {
      const items = await listDriveFolder(cf.id);
      return { cf, items };
    })
  );

  // Kumpulkan semua subfolder 1 tingkat di dalam masing-masing Klausul (4.1, 5.2, RTM 2026, MSDS, 9.1, dll.)
  const subFolderTasks = [];
  for (const { cf, items } of clauseContents) {
    if (!result.byMajor[cf.major]) {
      result.byMajor[cf.major] = {
        folderId: cf.id,
        folderTitle: cf.title,
        folderUrl: cf.url,
        files: [],
        subFolders: [],
      };
    }
    for (const it of items) {
      if (it.kind === "folder") {
        const subCode = extractSubCodeFromFolder(it.title);
        result.byMajor[cf.major].subFolders.push({
          title: it.title,
          id: it.id,
          url: it.url,
          subCode,
        });
        subFolderTasks.push({ major: cf.major, subCode, folder: it });
      } else {
        const rec = { ...it, major: cf.major, subCode: "", subFolder: "" };
        result.byMajor[cf.major].files.push(rec);
        result.allFiles.push(rec);
      }
    }
  }

  // Ambil isi subfolder 1 tingkat secara paralel (cepat: ~15-25 folder)
  const subResults = await Promise.all(
    subFolderTasks.map(async (t) => {
      const kids = await listDriveFolder(t.folder.id);
      return { ...t, kids };
    })
  );

  for (const sr of subResults) {
    const majBucket = result.byMajor[sr.major];
    if (sr.subCode && !result.bySub[sr.subCode]) {
      result.bySub[sr.subCode] = {
        folderId: sr.folder.id,
        folderTitle: sr.folder.title,
        folderUrl: sr.folder.url,
        files: [],
      };
    }

    // Jika subfolder kosong di level file tapi berisi subfolder anak (mis. 9.2 -> AUDITEE 2025, 9.3 -> RTM 2026), catat subfolder anak sebagai bukti
    for (const k of sr.kids) {
      const rec = {
        title: k.title,
        url: k.url,
        kind: k.kind,
        id: k.id,
        major: sr.major,
        subCode: sr.subCode,
        subFolder: sr.folder.title,
      };
      majBucket.files.push(rec);
      result.allFiles.push(rec);
      if (sr.subCode && result.bySub[sr.subCode]) {
        result.bySub[sr.subCode].files.push(rec);
      }
    }
  }

  return result;
}

function normMatchText(s) {
  return clean(s)
    .toLowerCase()
    .replace(/[✅✔☑✓]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

async function fetchLogFromAppsScript(appsScriptUrl, year) {
  if (!appsScriptUrl) return [];
  try {
    const sep = appsScriptUrl.includes("?") ? "&" : "?";
    const url = `${appsScriptUrl}${sep}action=log&year=${encodeURIComponent(year || "")}`;
    const r = await fetch(url, { headers: FETCH_HEADERS, redirect: "follow" });
    if (!r.ok) return [];
    const j = await r.json();
    return j && j.ok && Array.isArray(j.rows) ? j.rows : [];
  } catch (_) {
    return [];
  }
}

function parseSmlWithDrive(grid, driveData, logRows, selectedYear, isLatestYear) {
  const headerIdx = grid.findIndex(
    (r) =>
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
      const dMaj = driveData && driveData.byMajor ? driveData.byMajor[num] : null;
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
        driveFileCount: dMaj ? dMaj.files.length : 0,
        driveFolderUrl: dMaj ? dMaj.folderUrl : (driveData ? driveData.folderUrl : ""),
      });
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

    if (parts.length === 1) {
      ensureMajor(majorNum, judul || MAJOR_CLAUSE_NAMES[majorNum]);
      currentSubGroupTitle = "";
      continue;
    }

    const maj = ensureMajor(majorNum, MAJOR_CLAUSE_NAMES[majorNum]);

    const hasContent = Boolean(kriteria || clean(buktiUpRaw) || clean(buktiUiRaw) || clean(ketRaw));
    if (!hasContent) {
      currentSubGroupTitle = judul;
      continue;
    }

    const baseEvidence = parseEvidenceLines(clean(buktiUpRaw) ? buktiUpRaw : buktiUiRaw, false);
    const ketEvidence = parseEvidenceLines(ketRaw, true);

    let rawItems = [];
    if (isWholeCellDone(ketRaw) && baseEvidence.length > 0) {
      rawItems = baseEvidence.map((item) => ({ ...item, sheetDone: true }));
    } else if (ketEvidence.length > 0) {
      rawItems = ketEvidence;
    } else {
      rawItems = baseEvidence;
    }

    // Kumpulkan file Drive kandidat untuk sub-klausul ini pada tahun terpilih
    const dMaj = driveData && driveData.byMajor ? driveData.byMajor[majorNum] : null;
    const prefix2 = parts.length >= 2 ? `${parts[0]}.${parts[1]}` : "";
    const dSub =
      (driveData && driveData.bySub && (driveData.bySub[code] || driveData.bySub[prefix2])) || null;

    const subFiles = dSub ? dSub.files : [];
    const majFiles = dMaj ? dMaj.files : [];
    const hasClauseDriveFiles = majFiles.length > 0;
    const subFolderUrl = dSub ? dSub.folderUrl : (dMaj ? dMaj.folderUrl : (driveData ? driveData.folderUrl : ""));

    const evidence = rawItems.map((it) => {
      // 1. Cek log upload resmi dari Dashboard (Log_Evidence_SML) — akurasi 100%
      const itemNorm = normMatchText(it.text);
      let logHit = null;
      if (Array.isArray(logRows) && logRows.length) {
        const hits = logRows.filter((lr) => {
          if (String(lr.klausul || "").trim() !== code) return false;
          const lrNorm = normMatchText(lr.itemBukti);
          return lrNorm && (lrNorm === itemNorm || lrNorm.includes(itemNorm) || itemNorm.includes(lrNorm));
        });
        if (hits.length) logHit = hits[hits.length - 1];
      }

      // 2. Cek file bukti aktual di Google Drive folder tahun terpilih
      let matched = null;
      if (!logHit && hasClauseDriveFiles) {
        matched =
          matchEvidenceToFiles(it.text, subFiles) ||
          matchEvidenceToFiles(it.text, majFiles);
        // Untuk dokumen lintas klausul SML (Prosedur, PMT, SK Tim, Profil Risiko, RTM, Kebijakan) yang berada di folder klausul lain pada tahun yang sama
        if (!matched && driveData && driveData.allFiles.length) {
          matched = matchEvidenceToFiles(it.text, driveData.allFiles);
        }
      }

      // Pada tahun checklist aktif (2026), tanda ✅ di Google Sheet juga tetap dihargai sebagai terpenuhi
      const done = Boolean(logHit) || Boolean(matched) || (isLatestYear && Boolean(it.sheetDone));
      return {
        text: it.text,
        done,
        source: logHit ? "upload" : (matched ? "drive" : (isLatestYear && it.sheetDone ? "sheet" : "missing")),
        fileName: logHit ? logHit.fileName : (matched ? matched.title : ""),
        fileUrl: logHit ? logHit.fileUrl : (matched ? matched.url : ""),
        fileKind: logHit ? "file" : (matched ? matched.kind : ""),
      };
    });

    const totalBukti = evidence.length;
    const terpenuhi = evidence.filter((x) => x.done).length;
    const pct = totalBukti > 0 ? Math.round((terpenuhi / totalBukti) * 100) : 0;
    const status =
      totalBukti > 0 && terpenuhi === totalBukti
        ? "Terpenuhi"
        : terpenuhi > 0
        ? "Parsial"
        : "Belum";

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
      driveFolderUrl: subFolderUrl,
      driveFilesCount: subFiles.length || majFiles.length,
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
      selectedYear,
      totalClauses: clauses.length,
      totalSubClauses: subClauses.length,
      subComplete: subClauses.filter((x) => x.status === "Terpenuhi").length,
      subPartial: subClauses.filter((x) => x.status === "Parsial").length,
      subMissing: subClauses.filter((x) => x.status === "Belum").length,
      totalBukti,
      totalTerpenuhi,
      totalBelum: Math.max(0, totalBukti - totalTerpenuhi),
      totalDriveFiles: driveData ? driveData.allFiles.length : 0,
      overallPct,
    },
    clauses,
    subClauses,
  };
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const sheetId = process.env.SML_SHEET_ID || DEFAULT_SHEET_ID;
  const gid = process.env.SML_SHEET_GID || DEFAULT_GID;
  const rootDriveId = process.env.SML_DRIVE_FOLDER_ID || DEFAULT_DRIVE_ROOT_ID;
  const appsScriptUrl = (process.env.SML_APPS_SCRIPT_URL || "").trim();

  // POST: Inisialisasi folder 2027 (7 Klausul + 32 sub-folder kriteria) ATAU upload file evidence SML ke Google Drive
  if (req.method === "POST") {
    if (!appsScriptUrl) {
      return res.status(503).json({
        ok: false,
        needsSetup: true,
        error: "Webhook upload SML belum aktif. Pasang scripts/sml_apps_script.gs sebagai Web App dan simpan URL-nya pada Vercel Environment Variable SML_APPS_SCRIPT_URL.",
      });
    }
    try {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const action = String(body.action || "upload").trim();

      if (action === "init2027" || action === "initYear") {
        const year = String(body.year || "2027").trim();
        if (!/^20\d{2}$/.test(year)) {
          return res.status(400).json({ ok: false, error: "Tahun folder tidak valid." });
        }
        const upstream = await fetch(appsScriptUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "initYear", year }),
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
        if (!parsed.ok) return res.status(400).json(parsed);
        return res.status(200).json(parsed);
      }

      if (action === "initResumableUpload") {
        const year = String(body.year || "2026").trim();
        const klausul = String(body.klausul || "").trim();
        const itemBukti = String(body.itemBukti || "").trim();
        const fileName = String(body.fileName || "evidence.pdf").trim();
        const mimeType = String(body.mimeType || "application/octet-stream").trim();
        const fileSize = Number(body.fileSize || 0);
        const origin = String(body.origin || (req.headers && req.headers.origin) || "https://dashboard-lingkungan.vercel.app").trim();

        if (!/^20\d{2}$/.test(year)) return res.status(400).json({ ok: false, error: "Tahun evidence tidak valid." });
        if (!klausul || !itemBukti) return res.status(400).json({ ok: false, error: "Klausul dan item bukti wajib dipilih." });
        if (!fileSize || fileSize > 50 * 1024 * 1024) {
          return res.status(400).json({ ok: false, error: "Ukuran file maksimal 50 MB per file." });
        }

        const upstream = await fetch(appsScriptUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "initResumableUpload", year, klausul, itemBukti, fileName, mimeType, fileSize, origin }),
          redirect: "follow",
        });
        const txt = await upstream.text();
        let parsed;
        try {
          parsed = JSON.parse(txt);
        } catch (_) {
          return res.status(502).json({
            ok: false,
            error: "Respons Apps Script bukan JSON valid. Pastikan kode sml_apps_script.gs sudah diperbarui & di-redeploy.",
            detail: txt.slice(0, 240),
          });
        }
        if (!parsed.ok) return res.status(400).json(parsed);
        return res.status(200).json(parsed);
      }

      if (action === "finalizeUpload") {
        const year = String(body.year || "2026").trim();
        const klausul = String(body.klausul || "").trim();
        const itemBukti = String(body.itemBukti || "").trim();
        const keterangan = String(body.keterangan || "").trim();
        const uploadedFiles = Array.isArray(body.uploadedFiles) ? body.uploadedFiles : [];
        if (!uploadedFiles.length) {
          return res.status(400).json({ ok: false, error: "Daftar file hasil upload kosong." });
        }
        const upstream = await fetch(appsScriptUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "finalizeUpload", year, klausul, itemBukti, keterangan, uploadedFiles }),
          redirect: "follow",
        });
        const txt = await upstream.text();
        let parsed;
        try {
          parsed = JSON.parse(txt);
        } catch (_) {
          return res.status(502).json({
            ok: false,
            error: "Respons Apps Script saat finalisasi upload tidak valid.",
            detail: txt.slice(0, 240),
          });
        }
        if (!parsed.ok) return res.status(400).json(parsed);
        return res.status(200).json(parsed);
      }

      const year = String(body.year || "2026").trim();
      const klausul = String(body.klausul || "").trim();
      const itemBukti = String(body.itemBukti || "").trim();
      const keterangan = String(body.keterangan || "").trim();
      const files = Array.isArray(body.files) ? body.files : [];

      if (!/^20\d{2}$/.test(year)) {
        return res.status(400).json({ ok: false, error: "Tahun evidence tidak valid." });
      }
      if (!klausul || !itemBukti) {
        return res.status(400).json({ ok: false, error: "Klausul dan item bukti wajib dipilih." });
      }
      if (!files.length || files.length > 3) {
        return res.status(400).json({ ok: false, error: "Pilih 1 hingga 3 file bukti (PDF/Excel/Word/Foto)." });
      }

      const upstream = await fetch(appsScriptUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "upload", year, klausul, itemBukti, keterangan, files }),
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
      if (!parsed.ok) return res.status(400).json(parsed);
      return res.status(200).json(parsed);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: "Gagal menghubungi Google Drive SML.",
        detail: err && err.message ? err.message : String(err),
      });
    }
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Metode tidak diizinkan." });
  }

  const reqYear = req.query && req.query.year ? String(req.query.year).trim() : "";
  const nocache = req.query && (req.query.nocache === "1" || req.query.nocache === "true");

  try {
    // 1. Ambil Checklist CSV & Root Folder Drive secara paralel
    const sheetUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/export?format=csv&gid=${encodeURIComponent(gid)}`;
    const [sheetResp, rootEntries] = await Promise.all([
      fetch(sheetUrl, { headers: FETCH_HEADERS, redirect: "follow" }),
      listDriveFolder(rootDriveId),
    ]);

    if (!sheetResp.ok) throw new Error(`HTTP ${sheetResp.status} saat mengambil Google Sheets SML.`);
    const csvText = await sheetResp.text();
    if (!csvText || /^<!doctype/i.test(csvText.trim())) {
      throw new Error("Spreadsheet SML belum dapat diakses publik.");
    }
    const grid = parseCsv(csvText);

    // 2. Temukan semua folder tahun di Google Drive (mis. 2026, 2025, 2024, 2023)
    const yearFolders = [];
    for (const e of rootEntries) {
      if (e.kind !== "folder") continue;
      if (/template/i.test(e.title)) continue;
      const ym = e.title.match(/\b(20\d{2})\b/);
      if (ym) {
        yearFolders.push({ year: ym[1], title: e.title, id: e.id, url: e.url });
      }
    }
    yearFolders.sort((a, b) => Number(b.year) - Number(a.year));

    const hasFolder2027 = yearFolders.some((y) => y.year === "2027");
    const detectedYears = yearFolders.map((y) => y.year);
    const availableYears = [...new Set(["2027", ...detectedYears])].sort((a, b) => Number(b) - Number(a));
    const latestExistingYear = detectedYears[0] || "2026";
    const activeYearFolder =
      yearFolders.find((y) => y.year === reqYear) ||
      (reqYear && /^20\d{2}$/.test(reqYear) ? null : yearFolders[0]) ||
      null;
    const selectedYear = (reqYear && /^20\d{2}$/.test(reqYear)) ? reqYear : (activeYearFolder ? activeYearFolder.year : latestExistingYear);

    // 3. Pindai folder bukti Drive & log upload resmi Apps Script secara paralel
    const [driveData, logRows] = await Promise.all([
      activeYearFolder ? scanDriveForYear(activeYearFolder) : Promise.resolve(null),
      fetchLogFromAppsScript(appsScriptUrl, selectedYear),
    ]);

    const parsed = parseSmlWithDrive(grid, driveData, logRows, selectedYear, selectedYear === "2026");

    if (nocache) {
      res.setHeader("Cache-Control", "no-store, max-age=0");
    } else {
      res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=300");
    }

    return res.status(200).json({
      source: "google_drive_and_sheets",
      canWrite: Boolean(appsScriptUrl),
      hasFolder2027,
      yearExists: Boolean(activeYearFolder),
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=${gid}`,
      driveRootUrl: `https://drive.google.com/drive/folders/${rootDriveId}`,
      yearFolderUrl: driveData ? driveData.folderUrl : `https://drive.google.com/drive/folders/${rootDriveId}`,
      selectedYear,
      availableYears,
      updatedAt: new Date().toISOString(),
      ...parsed,
    });
  } catch (err) {
    return res.status(500).json({
      error: "Gagal memuat data Sistem Manajemen Lingkungan.",
      detail: err && err.message ? err.message : String(err),
    });
  }
};
