/**
 * Google Apps Script — Web App untuk menerima input bulanan "Pemakaian Sendiri" (kWh)
 * langsung ke sheet "Pemakaian Sendiri" dari Dashboard Lingkungan PLN UPT Palembang.
 *
 * Spreadsheet Target:
 * https://docs.google.com/spreadsheets/d/13n5coPIwF4mOJBC3VBSKCYeh9pr33Bk-Ie2c3CdlPJg/edit#gid=1336675569
 *
 * Cara Pasang (1 menit):
 * 1. Buka Google Sheets Efisiensi Energi di atas.
 * 2. Klik menu: Ekstensi (Extensions) -> Apps Script.
 * 3. Hapus isi editor, paste SELURUH kode ini, lalu tekan Ctrl+S untuk menyimpan.
 * 4. Klik tombol biru "Deploy" -> "New deployment" -> ikon gerigi -> pilih "Web app":
 *    - Description    : Input Bulanan Pemakaian Sendiri Energi
 *    - Execute as     : Me (email Anda)
 *    - Who has access : Anyone
 *    Klik "Deploy" dan izinkan akses Sheets ("Go to ... (unsafe)" -> "Allow").
 * 5. Salin "Web app URL" (berakhiran /exec), lalu tambahkan di Vercel -> Settings -> Environment Variables:
 *    - Key   : ENERGI_APPS_SCRIPT_URL
 *    - Value : https://script.google.com/macros/s/.../exec
 *    Lalu klik Redeploy di Vercel.
 */

var SHEET_NAME = "Pemakaian Sendiri";
var MONTHS_EN = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

var BABEL_LOCATIONS = [
  ["ULTG BANGKA", "KANTOR ULTG BANGKA"],
  ["ULTG BANGKA", "GI PANGKALPINANG"],
  ["ULTG BANGKA", "GI AIR ANYIR"],
  ["ULTG BANGKA", "GI SUNGAILIAT"],
  ["ULTG BANGKA", "GI KELAPA"],
  ["ULTG BANGKA", "GI MUNTOK"],
  ["ULTG BANGKA", "GI KOBA"],
  ["ULTG BANGKA", "GI TOBOALI"],
  ["ULTG BELITUNG", "KANTOR ULTG BELITUNG"],
  ["ULTG BELITUNG", "GI SUGE"],
  ["ULTG BELITUNG", "GI DUKONG"],
  ["ULTG BELITUNG", "GI MANGGAR"]
];

/**
 * Jalankan fungsi ini SEKALI dari editor Apps Script (menu Run -> tambahkanBarisBangkaBelitung2026)
 * untuk langsung menambahkan template baris Januari–Desember 2026 seluruh ULTG Bangka & ULTG Belitung
 * ke sheet "Pemakaian Sendiri" (aman dijalankan ulang, tidak membuat duplikat).
 */
function tambahkanBarisBangkaBelitung2026() {
  var res = seedBabelRows(2026);
  Logger.log(JSON.stringify(res));
  return res;
}

function seedBabelRows(targetYear) {
  var tahun = parseInt(targetYear, 10) || 2026;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) return { ok: false, error: 'Sheet "' + SHEET_NAME + '" tidak ditemukan.' };

  var vals = sh.getDataRange().getValues();
  var existing = {};
  var lastDataRow = 6;
  for (var r = 6; r < vals.length; r++) {
    var rowYear = parseInt(String(vals[r][0] || "").trim(), 10);
    var rowMonthIdx = parseMonthIdx(vals[r][1]);
    var rowLok = normStr(vals[r][3]);
    if (!isNaN(rowYear) && rowLok) {
      lastDataRow = r + 1;
      existing[rowYear + "|" + rowMonthIdx + "|" + rowLok] = true;
    }
  }

  var toAppend = [];
  for (var m = 0; m < 12; m++) {
    for (var i = 0; i < BABEL_LOCATIONS.length; i++) {
      var ultg = BABEL_LOCATIONS[i][0];
      var lok = BABEL_LOCATIONS[i][1];
      var key = tahun + "|" + m + "|" + normStr(lok);
      if (!existing[key]) {
        toAppend.push([tahun, " " + MONTHS_EN[m] + " ", ultg, lok, ""]);
      }
    }
  }

  if (toAppend.length > 0) {
    sh.getRange(lastDataRow + 1, 1, toAppend.length, 5).setValues(toAppend);
  }
  return {
    ok: true,
    tahun: tahun,
    addedRows: toAppend.length,
    message: toAppend.length > 0
      ? "Berhasil menambahkan " + toAppend.length + " baris ULTG Bangka & ULTG Belitung (" + tahun + ") ke sheet " + SHEET_NAME + "."
      : "Seluruh baris ULTG Bangka & ULTG Belitung (" + tahun + ") sudah ada di sheet " + SHEET_NAME + "."
  };
}

function doPost(e) {
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : "{}");
    if (data.action === "seed_babel") {
      return jsonOut(seedBabelRows(data.tahun || 2026));
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_NAME);
    if (!sh) return jsonOut({ ok: false, error: 'Sheet "' + SHEET_NAME + '" tidak ditemukan.' });

    var tahun = parseInt(data.tahun, 10);
    var bulanIdx = parseInt(data.bulanIdx, 10); // 0 = January .. 11 = December
    var ultg = String(data.ultg || "").trim().toUpperCase();
    var lokasi = String(data.lokasi || "").trim();
    var kwh = parseFloat(data.kwh);

    if (isNaN(tahun) || tahun < 2020 || tahun > 2050) {
      return jsonOut({ ok: false, error: "Tahun tidak valid." });
    }
    if (isNaN(bulanIdx) || bulanIdx < 0 || bulanIdx > 11) {
      return jsonOut({ ok: false, error: "Bulan tidak valid." });
    }
    if (!lokasi) {
      return jsonOut({ ok: false, error: "Lokasi / Gardu Induk wajib dipilih." });
    }
    if (isNaN(kwh) || kwh < 0) {
      return jsonOut({ ok: false, error: "Nilai Pemakaian Sendiri (kWh) tidak valid." });
    }

    var monthNameEn = MONTHS_EN[bulanIdx];
    var targetLokasi = normStr(lokasi);
    var vals = sh.getDataRange().getValues();
    var foundRow = -1;
    var lastDataRow = 6;

    for (var r = 6; r < vals.length; r++) {
      var rowYear = parseInt(String(vals[r][0] || "").trim(), 10);
      var rowMonthIdx = parseMonthIdx(vals[r][1]);
      var rowLok = normStr(vals[r][3]);

      if (!isNaN(rowYear) && rowLok) {
        lastDataRow = r + 1; // 1-indexed
      }
      if (rowYear === tahun && rowMonthIdx === bulanIdx && rowLok === targetLokasi) {
        foundRow = r + 1;
        break;
      }
    }

    var finalVal = Math.round(kwh * 100) / 100;
    var actionType = "update";

    if (foundRow > 0) {
      // Perbarui nilai di kolom E (PEMAKAIAN SENDIRI kWh)
      sh.getRange(foundRow, 5).setValue(finalVal);
    } else {
      // Tambahkan baris baru (misal untuk tahun baru 2027 atau lokasi baru) di kolom A..E
      actionType = "append";
      foundRow = lastDataRow + 1;
      sh.getRange(foundRow, 1, 1, 5).setValues([[
        tahun,
        " " + monthNameEn + " ",
        ultg || "UPT PALEMBANG",
        lokasi.toUpperCase(),
        finalVal
      ]]);
    }

    return jsonOut({
      ok: true,
      sheet: SHEET_NAME,
      action: actionType,
      row: foundRow,
      tahun: tahun,
      bulan: monthNameEn,
      lokasi: lokasi,
      value: finalVal,
      message: "Pemakaian Sendiri " + lokasi + " (" + monthNameEn + " " + tahun + ") tersimpan: " + finalVal.toLocaleString("id-ID") + " kWh."
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function normStr(s) {
  return String(s || "").replace(/\s+/g, " ").trim().toUpperCase();
}

function parseMonthIdx(raw) {
  var s = normStr(raw);
  if (!s) return -1;
  var prefixes = ["JAN", "FEB", "MAR", "APR", "M", "JUN", "JUL", "A", "SEP", "O", "NOV", "D"];
  if (/^JAN/.test(s)) return 0;
  if (/^FEB|^PEB/.test(s)) return 1;
  if (/^MAR/.test(s)) return 2;
  if (/^APR/.test(s)) return 3;
  if (/^MEI|^MAY/.test(s)) return 4;
  if (/^JUN/.test(s)) return 5;
  if (/^JUL/.test(s)) return 6;
  if (/^AGU|^AGS|^AUG/.test(s)) return 7;
  if (/^SEP/.test(s)) return 8;
  if (/^OKT|^OCT/.test(s)) return 9;
  if (/^NOV|^NOP/.test(s)) return 10;
  if (/^DES|^DEC/.test(s)) return 11;
  return -1;
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
