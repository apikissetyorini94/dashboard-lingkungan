/**
 * Google Apps Script — Web App untuk Dashboard Lingkungan PLN UPT Palembang
 * Modul: Dokumentasi MSDS & Simbol B3 (Folder 2027 + Upload Foto/PDF Otomatis)
 *
 * Folder Induk Google Drive:
 * https://drive.google.com/drive/folders/1uuq1nrO53UdSIElmG9iV6FWcIQ8-tdcs
 *
 * Cara Pasang (2 menit):
 * 1. Buka https://script.google.com/ (login dengan akun Google pemilik/editor folder Drive di atas).
 * 2. Klik "New project" (Proyek baru), beri nama misal "Upload MSDS 2027 PLN UPT Palembang".
 * 3. Hapus isi editor, paste SELURUH kode ini, lalu tekan Ctrl+S untuk menyimpan.
 * 4. (Opsional) Pilih fungsi "setupFolder2027" di toolbar atas lalu klik "Run" (Jalankan)
 *    untuk langsung membuat folder "2027" + subfolder file + sheet rekap di dalam Google Drive.
 * 5. Klik tombol biru "Deploy" -> "New deployment" -> ikon gerigi -> pilih "Web app":
 *    - Description : Upload Dokumentasi MSDS 2027
 *    - Execute as  : Me (email Anda)
 *    - Who has access : Anyone
 *    Klik "Deploy", izinkan akses Google Drive & Sheets ("Advanced" -> "Go to ... (unsafe)" -> "Allow").
 * 6. Salin "Web app URL" (berakhiran /exec), lalu tambahkan di Vercel Environment Variables:
 *    - Key   : MSDS_APPS_SCRIPT_URL
 *    - Value : https://script.google.com/macros/s/.../exec
 *    Lalu Redeploy di Vercel.
 */

var ROOT_FOLDER_ID = "1uuq1nrO53UdSIElmG9iV6FWcIQ8-tdcs";
var TARGET_YEAR = "2027";
var FILES_SUBFOLDER_NAME = "DOKUMENTASI MSDS 2027 (File responses)";
var RESPONSES_SHEET_NAME = "DOKUMENTASI MSDS 2027 (Responses)";

/**
 * Jalankan fungsi ini sekali (atau otomatis dipanggil dari dashboard) untuk memastikan:
 * 1. Folder "2027" tersedia di dalam folder induk MSDS.
 * 2. Subfolder "DOKUMENTASI MSDS 2027 (File responses)" tersedia di dalam folder "2027".
 * 3. Google Sheets "DOKUMENTASI MSDS 2027 (Responses)" tersedia di dalam folder "2027".
 */
function setupFolder2027() {
  var root = DriveApp.getFolderById(ROOT_FOLDER_ID);
  var yearFolder = getOrCreateSubfolder(root, TARGET_YEAR);
  setPublicViewSafe(yearFolder);

  var filesFolder = getOrCreateSubfolder(yearFolder, FILES_SUBFOLDER_NAME);
  setPublicViewSafe(filesFolder);

  var sheetFile = findFileInFolder(yearFolder, RESPONSES_SHEET_NAME, MimeType.GOOGLE_SHEETS);
  var ss;
  if (sheetFile) {
    ss = SpreadsheetApp.openById(sheetFile.getId());
  } else {
    ss = SpreadsheetApp.create(RESPONSES_SHEET_NAME);
    var sh = ss.getActiveSheet();
    sh.setName("Form Responses 1");
    sh.appendRow([
      "Timestamp",
      "ULTG",
      "GARDU INDUK",
      "Dokumentasi MSDS (foto menggunakan timestamp)",
      "Keterangan"
    ]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, 5).setFontWeight("bold").setBackground("#00264D").setFontColor("#FFFFFF");
    sh.setColumnWidth(1, 170);
    sh.setColumnWidth(2, 180);
    sh.setColumnWidth(3, 200);
    sh.setColumnWidth(4, 420);
    sh.setColumnWidth(5, 240);

    sheetFile = DriveApp.getFileById(ss.getId());
    sheetFile.moveTo(yearFolder);
  }
  setPublicViewSafe(sheetFile);

  return {
    yearFolder: yearFolder,
    filesFolder: filesFolder,
    sheetFile: sheetFile,
    spreadsheet: ss
  };
}

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : "status";
    var res = setupFolder2027();
    var sh = res.spreadsheet.getSheets()[0];
    var values = sh.getDataRange().getValues();
    var rows = [];
    for (var i = 1; i < values.length; i++) {
      var r = values[i];
      if (!r[1] && !r[2] && !r[3]) continue;
      rows.push({
        timestamp: r[0] ? formatTs(r[0]) : "",
        ultg: String(r[1] || "").trim(),
        gi: String(r[2] || "").trim(),
        urlsRaw: String(r[3] || "").trim(),
        keterangan: String(r[4] || "").trim()
      });
    }
    return jsonOut({
      ok: true,
      action: action,
      year: TARGET_YEAR,
      folder2027Id: res.yearFolder.getId(),
      folder2027Url: res.yearFolder.getUrl(),
      filesFolderId: res.filesFolder.getId(),
      filesFolderUrl: res.filesFolder.getUrl(),
      sheetId: res.sheetFile.getId(),
      sheetUrl: res.sheetFile.getUrl(),
      rows: rows,
      message: "Folder 2027 & sheet rekap MSDS 2027 siap digunakan."
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : "{}");
    var action = String(data.action || "upload");

    var env = setupFolder2027();
    if (action === "init2027") {
      return jsonOut({
        ok: true,
        folder2027Id: env.yearFolder.getId(),
        folder2027Url: env.yearFolder.getUrl(),
        filesFolderUrl: env.filesFolder.getUrl(),
        sheetUrl: env.sheetFile.getUrl(),
        message: 'Folder "2027" beserta subfolder file & rekap sheet berhasil disiapkan di Google Drive.'
      });
    }

    var ultg = String(data.ultg || "").trim();
    var gi = String(data.gi || "").trim();
    var keterangan = String(data.keterangan || "").trim();
    var files = Array.isArray(data.files) ? data.files : [];

    if (!ultg) return jsonOut({ ok: false, error: "ULTG wajib dipilih." });
    if (!gi) return jsonOut({ ok: false, error: "Gardu Induk wajib dipilih." });
    if (!files.length) return jsonOut({ ok: false, error: "Minimal 1 file foto/PDF dokumentasi MSDS wajib diunggah." });

    var now = new Date();
    var stampFile = Utilities.formatDate(now, "Asia/Jakarta", "yyyyMMdd_HHmmss");
    var stampDisplay = Utilities.formatDate(now, "Asia/Jakarta", "M/d/yyyy HH:mm:ss");
    var savedUrls = [];
    var savedFiles = [];

    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!f || !f.dataBase64) continue;
      var origName = sanitizeFileName(f.name || ("foto_msds_" + (i + 1) + ".jpg"));
      var mimeType = f.mimeType || "image/jpeg";
      var cleanGi = sanitizeFileName(gi);
      var cleanUltg = sanitizeFileName(ultg);
      var finalName = TARGET_YEAR + "_" + cleanUltg + "_" + cleanGi + "_" + stampFile + "_" + origName;

      var bytes = Utilities.base64Decode(f.dataBase64);
      var blob = Utilities.newBlob(bytes, mimeType, finalName);
      var created = env.filesFolder.createFile(blob);
      setPublicViewSafe(created);

      var openUrl = "https://drive.google.com/open?id=" + created.getId();
      savedUrls.push(openUrl);
      savedFiles.push({
        id: created.getId(),
        name: finalName,
        url: openUrl
      });
    }

    if (!savedUrls.length) {
      return jsonOut({ ok: false, error: "File tidak valid atau gagal dibaca." });
    }

    var sh = env.spreadsheet.getSheets()[0];
    sh.appendRow([
      stampDisplay,
      ultg,
      gi,
      savedUrls.join(", "),
      keterangan || "Upload via Dashboard Lingkungan"
    ]);

    return jsonOut({
      ok: true,
      year: TARGET_YEAR,
      ultg: ultg,
      gi: gi,
      fileCount: savedUrls.length,
      fileUrls: savedUrls,
      files: savedFiles,
      folder2027Url: env.yearFolder.getUrl(),
      filesFolderUrl: env.filesFolder.getUrl(),
      sheetUrl: env.sheetFile.getUrl(),
      message: "Dokumentasi MSDS 2027 untuk " + gi + " (" + savedUrls.length + " file) berhasil tersimpan di folder 2027 Google Drive!"
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function getOrCreateSubfolder(parent, name) {
  var it = parent.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parent.createFolder(name);
}

function findFileInFolder(folder, name, mimeType) {
  var it = folder.getFilesByName(name);
  while (it.hasNext()) {
    var f = it.next();
    if (!mimeType || f.getMimeType() === mimeType) return f;
  }
  return null;
}

function setPublicViewSafe(item) {
  try {
    item.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    // Abaikan jika kebijakan domain membatasi sharing publik
  }
}

function sanitizeFileName(name) {
  return String(name || "file")
    .replace(/[\/\\:*?"<>|]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 80);
}

function formatTs(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, "Asia/Jakarta", "M/d/yyyy HH:mm:ss");
  }
  return String(v || "").trim();
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
