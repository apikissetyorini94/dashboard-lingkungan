/**
 * Google Apps Script — Web App untuk Dashboard Lingkungan PLN UPT Palembang
 * Modul: Laporan Rutin -> Inventarisasi B3 (Penyimpanan B3 & Penggunaan B3)
 *
 * Spreadsheet Target:
 * https://docs.google.com/spreadsheets/d/1seHZEpx60ha51EpbTd8VI1XCAMjhg90yHC4LWfS2G2Y/edit
 *   - Sheet "02. Penyimpanan B3 PLM" (B3 Disimpan dalam ton)
 *   - Sheet "03. Penggunaan B3 PLM"  (B3 Digunakan dalam ton)
 *
 * Cara Pasang (1 menit):
 * 1. Buka Spreadsheet Inventarisasi B3 di atas -> menu "Ekstensi" -> "Apps Script".
 * 2. Hapus isi editor, paste SELURUH kode ini, lalu tekan Ctrl+S untuk menyimpan.
 * 3. Klik tombol biru "Deploy" -> "New deployment" -> ikon gerigi -> pilih "Web app":
 *    - Description    : Input Penyimpanan & Penggunaan B3 UPT Palembang
 *    - Execute as     : Me (email Anda)
 *    - Who has access : Anyone
 *    Klik "Deploy" & izinkan akses Google Sheets ("Advanced" -> "Go to ... (unsafe)" -> "Allow").
 * 4. Salin "Web app URL" (/exec), tambahkan di Vercel Environment Variables:
 *    - Key   : B3_INV_APPS_SCRIPT_URL
 *    - Value : https://script.google.com/macros/s/.../exec
 *    Lalu Redeploy di Vercel.
 */

var SHEET_ID = "1seHZEpx60ha51EpbTd8VI1XCAMjhg90yHC4LWfS2G2Y";
var TAB_PENYIMPANAN = "02. Penyimpanan B3 PLM";
var TAB_PENGGUNAAN = "03. Penggunaan B3 PLM";
var MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agt", "Sep", "Okt", "Nov", "Des"];

function doGet() {
  return jsonOut({
    ok: true,
    message: "Webhook Penyimpanan & Penggunaan B3 PLN UPT Palembang aktif."
  });
}

function doPost(e) {
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : "{}");
    var tipe = String(data.tipe || "penyimpanan").toLowerCase();
    var tahun = String(data.tahun || "2026").trim();
    var bulanIdx = parseInt(data.bulanIdx, 10);
    var entries = Array.isArray(data.entries) ? data.entries : [];

    if (!/^20\d{2}$/.test(tahun)) {
      return jsonOut({ ok: false, error: "Tahun tidak valid." });
    }
    if (isNaN(bulanIdx) || bulanIdx < 0 || bulanIdx > 11) {
      return jsonOut({ ok: false, error: "Bulan tidak valid (0–11)." });
    }
    if (!entries.length) {
      return jsonOut({ ok: false, error: "Tidak ada data B3 yang dikirim." });
    }

    var ss = SpreadsheetApp.openById(SHEET_ID);
    var tabName = (tipe === "penggunaan") ? TAB_PENGGUNAAN : TAB_PENYIMPANAN;
    var sh = ss.getSheetByName(tabName);
    if (!sh) {
      return jsonOut({ ok: false, error: 'Sheet "' + tabName + '" tidak ditemukan.' });
    }

    var values = sh.getDataRange().getValues();
    var headRowIdx = -1;
    for (var i = 0; i < Math.min(12, values.length); i++) {
      for (var c = 0; c < values[i].length; c++) {
        if (/nama\s*dagang\s*b3/i.test(String(values[i][c] || ""))) {
          headRowIdx = i;
          break;
        }
      }
      if (headRowIdx >= 0) break;
    }
    if (headRowIdx < 0) {
      return jsonOut({ ok: false, error: 'Header "Nama Dagang B3" tidak ditemukan pada ' + tabName });
    }

    // Cari kolom awal tahun pada baris headRowIdx
    var yearStartCol = -1; // 0-indexed
    var hRow = values[headRowIdx];
    for (var hc = 3; hc < hRow.length; hc++) {
      var cellTxt = String(hRow[hc] || "");
      if (cellTxt.indexOf(tahun) >= 0) {
        yearStartCol = hc;
        break;
      }
    }

    // Jika tahun baru (mis. 2027) belum ada, tambahkan 12 kolom di sisi kanan
    if (yearStartCol < 0) {
      yearStartCol = hRow.length;
      var prefix = (tipe === "penggunaan") ? "B3 Digunakan (ton) " : "B3 Disimpan (ton) ";
      sh.getRange(headRowIdx + 1, yearStartCol + 1).setValue(prefix + tahun).setFontWeight("bold");
      for (var mi = 0; mi < 12; mi++) {
        sh.getRange(headRowIdx + 2, yearStartCol + 1 + mi).setValue(MONTH_LABELS[mi]).setFontWeight("bold");
      }
    }

    var targetCol1 = yearStartCol + bulanIdx + 1; // 1-indexed untuk getRange

    // Petakan nama B3 -> nomor baris (1-indexed)
    var rowMap = {};
    for (var r = headRowIdx + 2; r < values.length; r++) {
      var c0 = String(values[r][0] || "").trim();
      var c1 = String(values[r][1] || "").trim();
      if (/checklist\s*penyimpanan/i.test(c0)) break;
      if (!parseInt(c0, 10) || !c1) continue;
      rowMap[normKey(c1)] = r + 1;
    }

    var updated = 0;
    for (var k = 0; k < entries.length; k++) {
      var item = entries[k];
      if (!item || !item.nama) continue;
      var val = Number(item.nilaiTon);
      if (!isFinite(val) || val < 0) continue;
      var rowNum = rowMap[normKey(item.nama)];
      if (!rowNum) continue;
      sh.getRange(rowNum, targetCol1).setValue(val);
      updated++;
    }

    if (updated === 0) {
      return jsonOut({ ok: false, error: "Tidak ada baris B3 yang cocok di sheet " + tabName });
    }

    return jsonOut({
      ok: true,
      tipe: tipe,
      tabName: tabName,
      tahun: tahun,
      bulan: MONTH_LABELS[bulanIdx],
      updatedCount: updated,
      message: updated + " data " + (tipe === "penggunaan" ? "Penggunaan B3" : "Penyimpanan B3") + " bulan " + MONTH_LABELS[bulanIdx] + " " + tahun + " berhasil disimpan ke Google Sheets!"
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function normKey(s) {
  return String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
