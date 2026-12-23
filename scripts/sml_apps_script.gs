/**
 * Google Apps Script — Web App untuk Dashboard Lingkungan PLN UPT Palembang
 * Modul: Sistem Manajemen Lingkungan (ISO 14001:2015) — Upload Evidence Otomatis per Tahun & Klausul
 *
 * Folder Induk Google Drive Evidence SML:
 * https://drive.google.com/drive/folders/1ae5CVif4KhE7Ehgf83psbhiCzW4sa2OI
 *
 * Spreadsheet Checklist Audit SML:
 * https://docs.google.com/spreadsheets/d/1qWBj-Eg8TTWrMKnwKkkJmFYAeGZiaW9jhrJPdayIMME/edit#gid=572850963
 *
 * Cara Pasang (1–2 menit):
 * 1. Buka Spreadsheet Checklist SML di atas -> menu "Ekstensi" -> "Apps Script"
 *    (atau buka https://script.google.com/ dengan akun Google pemilik/editor folder Drive di atas).
 * 2. Hapus isi editor, paste SELURUH kode ini, lalu tekan Ctrl+S untuk menyimpan.
 * 3. Klik tombol biru "Deploy" -> "New deployment" -> ikon gerigi -> pilih "Web app":
 *    - Description    : Upload Evidence SML ISO 14001:2015
 *    - Execute as     : Me (email Anda)
 *    - Who has access : Anyone
 *    Klik "Deploy" lalu izinkan akses Google Drive & Sheets ("Advanced" -> "Go to ... (unsafe)" -> "Allow").
 * 4. Salin "Web app URL" (berakhiran /exec), lalu tambahkan di Vercel Environment Variables:
 *    - Key   : SML_APPS_SCRIPT_URL
 *    - Value : https://script.google.com/macros/s/.../exec
 *    Lalu Redeploy di Vercel.
 */

var ROOT_DRIVE_ID = "1ae5CVif4KhE7Ehgf83psbhiCzW4sa2OI";
var CHECKLIST_SHEET_ID = "1qWBj-Eg8TTWrMKnwKkkJmFYAeGZiaW9jhrJPdayIMME";
var LOG_TAB_NAME = "Log_Evidence_SML";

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
    var year = String(data.year || "2026").trim();
    var klausul = String(data.klausul || "").trim().replace(/,/g, ".");
    var itemBukti = String(data.itemBukti || "").trim();
    var keterangan = String(data.keterangan || "").trim();
    var files = Array.isArray(data.files) ? data.files : [];

    if (!/^20\d{2}$/.test(year)) {
      return jsonOut({ ok: false, error: "Tahun evidence tidak valid (contoh: 2026)." });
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

/**
 * Cari atau buat folder tujuan:
 * Root -> Tahun (mis. "SML 2026" atau "2025/AUDITEE 2025" atau "SML 2027")
 *      -> Klausul X (cocokkan "Klausul X" / "Klasul X" / "klausul X")
 *      -> Sub-klausul jika sudah ada folder spesifik (mis. "4.1", "5.2", "7.2 Kompetensi", "9.1")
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

  var clauseFolder = findFolderByRegex(
    baseForClause,
    new RegExp("kl?asul\\s*" + major + "\\b", "i")
  );
  if (!clauseFolder) {
    clauseFolder = baseForClause.createFolder("Klausul " + major);
    setPublicViewSafe(clauseFolder);
  }

  // Jika sudah ada subfolder spesifik untuk sub-klausul ini (mis. "4.1", "5.2", "7.2 Kompetensi", "9.1")
  var parts = klausul.split(".");
  var prefix2 = parts.length >= 2 ? (parts[0] + "." + parts[1]) : klausul;
  var subFolder =
    findFolderByRegex(clauseFolder, new RegExp("^" + escapeRegex(klausul) + "(?:\\b|\\s|$)")) ||
    findFolderByRegex(clauseFolder, new RegExp("^" + escapeRegex(prefix2) + "(?:\\b|\\s|$)"));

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
  } catch (e) {
    // Abaikan jika Sheet1 berbeda format; data utama tetap aman di Log_Evidence_SML & Google Drive
  }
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
