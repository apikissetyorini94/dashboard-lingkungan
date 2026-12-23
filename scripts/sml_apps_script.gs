/**
 * Google Apps Script — Web App untuk Dashboard Lingkungan PLN UPT Palembang
 * Modul: Sistem Manajemen Lingkungan (ISO 14001:2015)
 *        - Pembuatan Otomatis Folder "SML 2027" + 7 Klausul Utama + 32 Sub-Folder Kriteria
 *        - Upload Evidence Otomatis per Tahun & Sub-Klausul
 *
 * Folder Induk Google Drive Evidence SML:
 * https://drive.google.com/drive/folders/1ae5CVif4KhE7Ehgf83psbhiCzW4sa2OI
 *
 * Spreadsheet Checklist Audit SML:
 * https://docs.google.com/spreadsheets/d/1qWBj-Eg8TTWrMKnwKkkJmFYAeGZiaW9jhrJPdayIMME/edit#gid=572850963
 *
 * Cara Pasang / Update (1–2 menit):
 * 1. Buka Spreadsheet Checklist SML di atas -> menu "Ekstensi" -> "Apps Script".
 * 2. Hapus isi editor, paste SELURUH kode ini, lalu tekan Ctrl+S untuk menyimpan.
 * 3. (Opsional) Pilih fungsi "setupFolder2027" di toolbar atas lalu klik "Run"
 *    untuk langsung membuat folder "SML 2027" beserta 7 folder Klausul & 32 sub-folder kriteria.
 * 4. Klik "Deploy" -> "New deployment" (atau "Manage deployments" -> edit -> "New version") -> "Web app":
 *    - Execute as     : Me (email Anda)
 *    - Who has access : Anyone
 *    Klik "Deploy" & izinkan akses Google Drive & Sheets.
 * 5. Salin "Web app URL" (/exec) ke Vercel Environment Variables:
 *    - Key   : SML_APPS_SCRIPT_URL
 *    - Value : https://script.google.com/macros/s/.../exec
 *    Lalu Redeploy di Vercel.
 */

var ROOT_DRIVE_ID = "1ae5CVif4KhE7Ehgf83psbhiCzW4sa2OI";
var CHECKLIST_SHEET_ID = "1qWBj-Eg8TTWrMKnwKkkJmFYAeGZiaW9jhrJPdayIMME";
var LOG_TAB_NAME = "Log_Evidence_SML";

// Struktur baku ISO 14001:2015 — 7 Klausul Utama & 32 Sub-Folder Kriteria
var SML_FOLDER_BLUEPRINT = [
  {
    major: "4",
    folderName: "Klausul 4 - Konteks Organisasi",
    subs: [
      { code: "4.1", name: "4.1 Memahami organisasi dan konteksnya" },
      { code: "4.2", name: "4.2 Kebutuhan & harapan pihak berkepentingan" },
      { code: "4.3", name: "4.3 Menentukan lingkup SML" },
      { code: "4.4", name: "4.4 Sistem manajemen lingkungan" }
    ]
  },
  {
    major: "5",
    folderName: "Klausul 5 - Kepemimpinan",
    subs: [
      { code: "5.1", name: "5.1 Kepemimpinan dan komitmen" },
      { code: "5.2", name: "5.2 Kebijakan lingkungan" },
      { code: "5.3", name: "5.3 Peran, tanggung jawab & kewenangan" }
    ]
  },
  {
    major: "6",
    folderName: "Klausul 6 - Perencanaan",
    subs: [
      { code: "6.1.1", name: "6.1.1 Peluang & risiko (Umum)" },
      { code: "6.1.2", name: "6.1.2 Aspek lingkungan" },
      { code: "6.1.3", name: "6.1.3 Kewajiban penaatan" },
      { code: "6.1.4", name: "6.1.4 Tindakan perencanaan" },
      { code: "6.2.1", name: "6.2.1 Sasaran lingkungan" },
      { code: "6.2.2", name: "6.2.2 Perencanaan pencapaian sasaran" }
    ]
  },
  {
    major: "7",
    folderName: "Klausul 7 - Dukungan",
    subs: [
      { code: "7.1", name: "7.1 Sumber daya" },
      { code: "7.2", name: "7.2 Kompetensi" },
      { code: "7.3", name: "7.3 Kepedulian" },
      { code: "7.4.1", name: "7.4.1 Komunikasi (Umum)" },
      { code: "7.4.2", name: "7.4.2 Komunikasi internal" },
      { code: "7.4.3", name: "7.4.3 Komunikasi eksternal" },
      { code: "7.5.1", name: "7.5.1 Informasi terdokumentasi (Umum)" },
      { code: "7.5.2", name: "7.5.2 Pembuatan & pemutakhiran" },
      { code: "7.5.3", name: "7.5.3 Pengendalian informasi terdokumentasi" }
    ]
  },
  {
    major: "8",
    folderName: "Klausul 8 - Operasi",
    subs: [
      { code: "8.1", name: "8.1 Perencanaan & pengendalian operasional" },
      { code: "8.2", name: "8.2 Kesiagaan & tanggap darurat" }
    ]
  },
  {
    major: "9",
    folderName: "Klausul 9 - Evaluasi Kinerja",
    subs: [
      { code: "9.1.1", name: "9.1.1 Pemantauan, pengukuran & evaluasi" },
      { code: "9.1.2", name: "9.1.2 Evaluasi penaatan" },
      { code: "9.2.1", name: "9.2.1 Audit internal (Umum)" },
      { code: "9.2.2", name: "9.2.2 Program audit internal" },
      { code: "9.3", name: "9.3 Tinjauan manajemen" }
    ]
  },
  {
    major: "10",
    folderName: "Klausul 10 - Perbaikan",
    subs: [
      { code: "10.1", name: "10.1 Umum" },
      { code: "10.2", name: "10.2 Ketidaksesuaian & tindakan korektif" },
      { code: "10.3", name: "10.3 Perbaikan berkelanjutan" }
    ]
  }
];

/**
 * Jalankan fungsi ini sekali (atau otomatis via tombol di Dashboard) untuk membuat:
 * - Folder "SML 2027" di dalam folder induk Evidence SML
 * - 7 folder Klausul Utama (Klausul 4 s.d. Klausul 10)
 * - 32 sub-folder kriteria per sub-klausul (4.1 s.d. 10.3)
 * Aman dijalankan berulang (idempotent — tidak menduplikasi folder yang sudah ada).
 */
function setupFolder2027() {
  return setupFolderYear("2027");
}

function setupFolderYear(year) {
  var yr = String(year || "2027").trim();
  var root = DriveApp.getFolderById(ROOT_DRIVE_ID);
  var yearFolder = findFolderByRegex(root, new RegExp("\\b" + yr + "\\b"));
  if (!yearFolder) {
    yearFolder = root.createFolder("SML " + yr);
  }
  setPublicViewSafe(yearFolder);

  var createdClauses = 0;
  var createdSubs = 0;
  var totalSubs = 0;

  for (var i = 0; i < SML_FOLDER_BLUEPRINT.length; i++) {
    var bp = SML_FOLDER_BLUEPRINT[i];
    var clauseFolder = findFolderByRegex(
      yearFolder,
      new RegExp("kl?asul\\s*" + bp.major + "\\b", "i")
    );
    if (!clauseFolder) {
      clauseFolder = yearFolder.createFolder(bp.folderName);
      createdClauses++;
    }
    setPublicViewSafe(clauseFolder);

    for (var j = 0; j < bp.subs.length; j++) {
      totalSubs++;
      var subSpec = bp.subs[j];
      var existingSub = findFolderByRegex(
        clauseFolder,
        new RegExp("^" + escapeRegex(subSpec.code) + "(?:\\b|\\s|$)")
      );
      if (!existingSub) {
        existingSub = clauseFolder.createFolder(subSpec.name);
        createdSubs++;
      }
      setPublicViewSafe(existingSub);
    }
  }

  getOrCreateLogSheet();

  return {
    year: yr,
    folderId: yearFolder.getId(),
    folderName: yearFolder.getName(),
    folderUrl: yearFolder.getUrl(),
    totalClauses: SML_FOLDER_BLUEPRINT.length,
    totalSubs: totalSubs,
    createdClauses: createdClauses,
    createdSubs: createdSubs
  };
}

function doGet(e) {
  try {
    var yearFilter = (e && e.parameter && e.parameter.year) ? String(e.parameter.year).trim() : "";
    var sh = getOrCreateLogSheet();
    var values = sh.getDataRange().getValues();
    var rows = [];
    for (var i = 1; i < values.length; i++) {
      var r = values[i];
      var yr = String(r[1] || "").trim();
      var kl = String(r[2] || "").trim();
      var item = String(r[3] || "").trim();
      var fname = String(r[4] || "").trim();
      var furl = String(r[5] || "").trim();
      if (!kl || !furl) continue;
      if (yearFilter && yr !== yearFilter) continue;
      rows.push({
        timestamp: formatTs(r[0]),
        year: yr,
        klausul: kl,
        itemBukti: item,
        fileName: fname,
        fileUrl: furl,
        keterangan: String(r[6] || "").trim()
      });
    }
    return jsonOut({
      ok: true,
      count: rows.length,
      rows: rows
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : "{}");
    var action = String(data.action || "upload").trim();

    if (action === "init2027" || action === "initYear") {
      var targetYr = String(data.year || "2027").trim();
      if (!/^20\d{2}$/.test(targetYr)) {
        return jsonOut({ ok: false, error: "Tahun folder tidak valid." });
      }
      var res = setupFolderYear(targetYr);
      return jsonOut({
        ok: true,
        year: res.year,
        folderId: res.folderId,
        folderUrl: res.folderUrl,
        totalClauses: res.totalClauses,
        totalSubs: res.totalSubs,
        createdClauses: res.createdClauses,
        createdSubs: res.createdSubs,
        message: 'Folder "' + res.folderName + '" siap digunakan (' + res.totalClauses + ' Klausul Utama & ' + res.totalSubs + ' sub-folder kriteria ISO 14001:2015)!'
      });
    }

    // Mode Resumable Upload (untuk file besar hingga 50 MB langsung dari browser ke Google Drive)
    if (action === "initResumableUpload") {
      var rYear = String(data.year || "2026").trim();
      var rKlausul = String(data.klausul || "").trim().replace(/,/g, ".");
      var rItem = String(data.itemBukti || "").trim();
      var rOrigName = sanitizeFileName(data.fileName || "evidence.pdf");
      var rMime = String(data.mimeType || "application/octet-stream").trim();
      var rSize = Number(data.fileSize || 0);
      var rOrigin = String(data.origin || "https://dashboard-lingkungan.vercel.app").trim();

      if (!/^20\d{2}$/.test(rYear)) return jsonOut({ ok: false, error: "Tahun evidence tidak valid." });
      if (!/^\d+(?:\.\d+)*$/.test(rKlausul) || !rItem) return jsonOut({ ok: false, error: "Klausul & item bukti wajib dipilih." });
      if (!rSize || rSize > 50 * 1024 * 1024) return jsonOut({ ok: false, error: "Ukuran file melebihi batas maksimal 50 MB." });

      var rMajor = rKlausul.split(".")[0];
      var rFolder = resolveTargetDriveFolder(rYear, rMajor, rKlausul);
      var rCleanItem = sanitizeFileName(rItem).slice(0, 48);
      var rFinalName = rKlausul + "_" + rCleanItem + "_" + rYear + "_" + rOrigName;

      var initHeaders = {
        Authorization: "Bearer " + ScriptApp.getOAuthToken(),
        "X-Upload-Content-Type": rMime,
        "X-Upload-Content-Length": String(Math.round(rSize))
      };
      if (rOrigin) initHeaders.Origin = rOrigin;

      var initResp = UrlFetchApp.fetch(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name",
        {
          method: "post",
          contentType: "application/json; charset=UTF-8",
          headers: initHeaders,
          payload: JSON.stringify({
            name: rFinalName,
            parents: [rFolder.getId()]
          }),
          muteHttpExceptions: true
        }
      );

      var initCode = initResp.getResponseCode();
      var respHeaders = initResp.getAllHeaders();
      var uploadUrl = respHeaders.Location || respHeaders.location || "";
      if (initCode < 200 || initCode >= 300 || !uploadUrl) {
        return jsonOut({
          ok: false,
          error: "Gagal membuat sesi upload Google Drive (HTTP " + initCode + "). Pastikan Apps Script sudah di-redeploy & diizinkan akses penuh.",
          detail: String(initResp.getContentText() || "").slice(0, 240)
        });
      }

      return jsonOut({
        ok: true,
        uploadUrl: uploadUrl,
        finalName: rFinalName,
        folderUrl: rFolder.getUrl()
      });
    }

    if (action === "finalizeUpload") {
      var fYear = String(data.year || "2026").trim();
      var fKlausul = String(data.klausul || "").trim().replace(/,/g, ".");
      var fItem = String(data.itemBukti || "").trim();
      var fKet = String(data.keterangan || "").trim();
      var fIds = Array.isArray(data.uploadedFiles) ? data.uploadedFiles : [];
      if (!fIds.length) return jsonOut({ ok: false, error: "Data file hasil upload kosong." });

      var fStamp = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
      var fLogSh = getOrCreateLogSheet();
      var finalized = [];

      for (var fi = 0; fi < fIds.length; fi++) {
        var entry = fIds[fi];
        if (!entry || !entry.id) continue;
        try {
          var driveFile = DriveApp.getFileById(entry.id);
          setPublicViewSafe(driveFile);
        } catch (e) {}
        var fUrl = "https://drive.google.com/file/d/" + entry.id + "/view";
        var fName = String(entry.name || "evidence").trim();
        fLogSh.appendRow([
          fStamp,
          fYear,
          fKlausul,
          fItem,
          fName,
          fUrl,
          fKet || "Upload via Dashboard Lingkungan"
        ]);
        finalized.push({ id: entry.id, name: fName, url: fUrl });
      }

      var fTicked = false;
      if (fYear === "2026") {
        fTicked = tryTickChecklistSheet(fKlausul, fItem);
      }

      return jsonOut({
        ok: true,
        year: fYear,
        klausul: fKlausul,
        itemBukti: fItem,
        fileCount: finalized.length,
        files: finalized,
        sheetTicked: fTicked,
        message: "Evidence Klausul " + fKlausul + " (" + finalized.length + " file) berhasil diunggah ke folder Google Drive Tahun " + fYear + "!"
      });
    }

    var year = String(data.year || "2026").trim();
    var klausul = String(data.klausul || "").trim().replace(/,/g, ".");
    var itemBukti = String(data.itemBukti || "").trim();
    var keterangan = String(data.keterangan || "").trim();
    var files = Array.isArray(data.files) ? data.files : [];

    if (!/^20\d{2}$/.test(year)) {
      return jsonOut({ ok: false, error: "Tahun evidence tidak valid (contoh: 2026 atau 2027)." });
    }
    if (!/^\d+(?:\.\d+)*$/.test(klausul)) {
      return jsonOut({ ok: false, error: "Nomor klausul wajib dipilih." });
    }
    if (!itemBukti) {
      return jsonOut({ ok: false, error: "Item bukti pemenuhan wajib dipilih." });
    }
    if (!files.length) {
      return jsonOut({ ok: false, error: "Minimal 1 file bukti (PDF/Excel/Word/Foto) wajib dipilih." });
    }

    var major = klausul.split(".")[0];
    var targetFolder = resolveTargetDriveFolder(year, major, klausul);

    var now = new Date();
    var stampDisplay = Utilities.formatDate(now, "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
    var cleanItem = sanitizeFileName(itemBukti).slice(0, 48);
    var savedFiles = [];

    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!f || !f.dataBase64) continue;
      var origName = sanitizeFileName(f.name || ("evidence_" + (i + 1) + ".pdf"));
      var mimeType = f.mimeType || "application/pdf";
      var finalName = klausul + "_" + cleanItem + "_" + year + "_" + origName;

      var bytes = Utilities.base64Decode(f.dataBase64);
      var blob = Utilities.newBlob(bytes, mimeType, finalName);
      var created = targetFolder.createFile(blob);
      setPublicViewSafe(created);

      var fileUrl = "https://drive.google.com/file/d/" + created.getId() + "/view";
      savedFiles.push({
        id: created.getId(),
        name: finalName,
        url: fileUrl
      });
    }

    if (!savedFiles.length) {
      return jsonOut({ ok: false, error: "File tidak valid atau gagal diproses." });
    }

    // 1. Catat setiap file ke tab Log_Evidence_SML pada Spreadsheet Checklist SML
    var logSh = getOrCreateLogSheet();
    for (var j = 0; j < savedFiles.length; j++) {
      logSh.appendRow([
        stampDisplay,
        year,
        klausul,
        itemBukti,
        savedFiles[j].name,
        savedFiles[j].url,
        keterangan || "Upload via Dashboard Lingkungan"
      ]);
    }

    // 2. Untuk checklist tahun berjalan (2026), coba tandai ✅ otomatis pada Sheet1 kolom Keterangan
    var sheetTicked = false;
    if (year === "2026") {
      sheetTicked = tryTickChecklistSheet(klausul, itemBukti);
    }

    return jsonOut({
      ok: true,
      year: year,
      klausul: klausul,
      itemBukti: itemBukti,
      fileCount: savedFiles.length,
      files: savedFiles,
      folderUrl: targetFolder.getUrl(),
      sheetTicked: sheetTicked,
      message: "Evidence Klausul " + klausul + " (" + savedFiles.length + " file) berhasil diunggah ke folder Google Drive Tahun " + year + "!"
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function getBlueprintClause(major) {
  for (var i = 0; i < SML_FOLDER_BLUEPRINT.length; i++) {
    if (SML_FOLDER_BLUEPRINT[i].major === String(major)) return SML_FOLDER_BLUEPRINT[i];
  }
  return null;
}

function getBlueprintSub(major, klausul) {
  var bp = getBlueprintClause(major);
  if (!bp) return null;
  for (var j = 0; j < bp.subs.length; j++) {
    if (bp.subs[j].code === klausul) return bp.subs[j];
  }
  return null;
}

/**
 * Cari atau buat folder tujuan:
 * Root -> Tahun (mis. "SML 2027", "SML 2026", atau "2025/AUDITEE 2025")
 *      -> Klausul X
 *      -> Sub-folder kriteria (otomatis dibuat jika tahun >= 2027 atau jika sudah ada)
 */
function resolveTargetDriveFolder(year, major, klausul) {
  var root = DriveApp.getFolderById(ROOT_DRIVE_ID);
  var yearFolder = findFolderByRegex(root, new RegExp("\\b" + year + "\\b"));
  if (!yearFolder) {
    yearFolder = root.createFolder("SML " + year);
    setPublicViewSafe(yearFolder);
  }

  // Jika folder tahun dibungkus 1 folder induk seperti "AUDITEE 2025"
  var baseForClause = yearFolder;
  var directClause = findFolderByRegex(yearFolder, /kl?asul\s*\d+/i);
  if (!directClause) {
    var subIt = yearFolder.getFolders();
    if (subIt.hasNext()) {
      var firstSub = subIt.next();
      if (!subIt.hasNext()) {
        baseForClause = firstSub;
      }
    }
  }

  var bpClause = getBlueprintClause(major);
  var clauseFolder = findFolderByRegex(
    baseForClause,
    new RegExp("kl?asul\\s*" + major + "\\b", "i")
  );
  if (!clauseFolder) {
    clauseFolder = baseForClause.createFolder(bpClause ? bpClause.folderName : ("Klausul " + major));
    setPublicViewSafe(clauseFolder);
  }

  var parts = klausul.split(".");
  var prefix2 = parts.length >= 2 ? (parts[0] + "." + parts[1]) : klausul;
  var subFolder =
    findFolderByRegex(clauseFolder, new RegExp("^" + escapeRegex(klausul) + "(?:\\b|\\s|$)")) ||
    findFolderByRegex(clauseFolder, new RegExp("^" + escapeRegex(prefix2) + "(?:\\b|\\s|$)"));

  if (!subFolder && Number(year) >= 2027) {
    var bpSub = getBlueprintSub(major, klausul);
    subFolder = clauseFolder.createFolder(bpSub ? bpSub.name : klausul);
    setPublicViewSafe(subFolder);
  }

  return subFolder || clauseFolder;
}

function getOrCreateLogSheet() {
  var ss = SpreadsheetApp.openById(CHECKLIST_SHEET_ID);
  var sh = ss.getSheetByName(LOG_TAB_NAME);
  if (!sh) {
    sh = ss.insertSheet(LOG_TAB_NAME);
    sh.appendRow([
      "Timestamp",
      "Tahun",
      "Klausul",
      "Item Bukti",
      "Nama File",
      "URL File",
      "Keterangan"
    ]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, 7).setFontWeight("bold").setBackground("#00264D").setFontColor("#FFFFFF");
    sh.setColumnWidth(1, 160);
    sh.setColumnWidth(2, 70);
    sh.setColumnWidth(3, 80);
    sh.setColumnWidth(4, 300);
    sh.setColumnWidth(5, 280);
    sh.setColumnWidth(6, 320);
    sh.setColumnWidth(7, 220);
  }
  return sh;
}

function tryTickChecklistSheet(klausul, itemBukti) {
  try {
    var ss = SpreadsheetApp.openById(CHECKLIST_SHEET_ID);
    var sh = ss.getSheets()[0];
    var values = sh.getDataRange().getValues();
    var targetNorm = normStr(itemBukti);
    for (var i = 0; i < values.length; i++) {
      var code = String(values[i][0] || "").trim().replace(/,/g, ".");
      if (code !== klausul) continue;
      var colBuktiUp = String(values[i][4] || "");
      var colKet = String(values[i][6] || "");
      var baseText = colKet.trim() ? colKet : colBuktiUp;
      if (!baseText.trim()) return false;

      var lines = baseText.split(/\r?\n/);
      var changed = false;
      for (var k = 0; k < lines.length; k++) {
        var ln = lines[k];
        if (/[✅✔☑✓]/.test(ln)) continue;
        var lnNorm = normStr(ln.replace(/^\d+\s*[.)]\s*/, ""));
        if (lnNorm && (lnNorm.indexOf(targetNorm) >= 0 || targetNorm.indexOf(lnNorm) >= 0)) {
          lines[k] = ln.replace(/\s+$/, "") + " ✅";
          changed = true;
          break;
        }
      }
      if (changed) {
        sh.getRange(i + 1, 7).setValue(lines.join("\n"));
        return true;
      }
    }
  } catch (e) {}
  return false;
}

function findFolderByRegex(parent, re) {
  var it = parent.getFolders();
  while (it.hasNext()) {
    var f = it.next();
    if (re.test(f.getName().trim())) return f;
  }
  return null;
}

function setPublicViewSafe(item) {
  try {
    item.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {}
}

function sanitizeFileName(name) {
  return String(name || "file")
    .replace(/[\/\\:*?"<>|]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 90);
}

function normStr(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[✅✔☑✓]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function escapeRegex(s) {
  return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatTs(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  }
  return String(v || "").trim();
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
