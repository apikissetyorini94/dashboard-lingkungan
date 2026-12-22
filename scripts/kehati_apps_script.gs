/**
 * Google Apps Script — Web App untuk menerima input penambahan Keanekaragaman Hayati
 * (Tahun, Nama Spesies, Jumlah) dari Dashboard Lingkungan PLN UPT Palembang.
 *
 * Spreadsheet Target:
 * https://docs.google.com/spreadsheets/d/1KlPo7sgr2j1x05mi8ozqfffMgrbqzHglzvjJhNxezHI/edit#gid=1230558039
 *
 * Cara Pasang (1 menit):
 * 1. Buka Google Sheets Keanekaragaman Hayati di atas.
 * 2. Klik menu: Ekstensi (Extensions) -> Apps Script.
 * 3. Hapus isi editor, paste SELURUH kode ini, lalu tekan Ctrl+S.
 * 4. Klik "Deploy" -> "New deployment" -> ikon gerigi -> pilih "Web app":
 *    - Description    : Input Penambahan Keanekaragaman Hayati
 *    - Execute as     : Me (email Anda)
 *    - Who has access : Anyone
 *    Klik "Deploy" dan izinkan akses ("Go to ... (unsafe)" -> "Allow").
 * 5. Salin "Web app URL" (berakhiran /exec), lalu tambahkan di Vercel -> Settings -> Environment Variables:
 *    - Key   : KEHATI_APPS_SCRIPT_URL
 *    - Value : https://script.google.com/macros/s/.../exec
 *    Lalu Redeploy di Vercel.
 */

var SHEET_INDEKS = "%Indeks_Absolut";
var SHEET_REKAP = "Rekap Inventarisasi";

function doPost(e) {
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : "{}");
    var tahun = String(data.tahun || "").trim();
    var namaSpesies = String(data.namaSpesies || "").replace(/\s+/g, " ").trim();
    var jumlah = parseFloat(data.jumlah);
    var mode = data.mode === "set" ? "set" : "add";
    var satuan = String(data.satuan || "Batang").trim() || "Batang";

    if (!/^20\d{2}$/.test(tahun)) {
      return jsonOut({ ok: false, error: "Tahun tidak valid (gunakan format 4 digit, misal 2026)." });
    }
    if (!namaSpesies) {
      return jsonOut({ ok: false, error: "Nama Spesies wajib diisi." });
    }
    if (isNaN(jumlah) || jumlah <= 0) {
      return jsonOut({ ok: false, error: "Jumlah harus lebih dari 0." });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_INDEKS);
    if (!sh) return jsonOut({ ok: false, error: 'Sheet "' + SHEET_INDEKS + '" tidak ditemukan.' });

    var vals = sh.getDataRange().getValues();
    // Cari baris header ("Nama Spesies") dan sub-header tahun
    var headRowIdx = -1;
    var colNo = -1;
    var colNama = -1;
    var colPiStart = -1;
    for (var r = 0; r < Math.min(15, vals.length); r++) {
      for (var c = 0; c < vals[r].length; c++) {
        var cell = String(vals[r][c] || "").trim();
        if (/^nama\s*spesies$/i.test(cell)) {
          headRowIdx = r;
          colNama = c;
        }
        if (headRowIdx === r && /^no$/i.test(cell)) colNo = c;
        if (headRowIdx === r && /^pi$/i.test(cell)) colPiStart = c;
      }
      if (headRowIdx >= 0) break;
    }
    if (headRowIdx < 0) return jsonOut({ ok: false, error: 'Header "Nama Spesies" tidak ditemukan.' });

    var subRow = vals[headRowIdx + 1] || [];
    var nEnd = colPiStart > colNama ? colPiStart : colNama + 10;

    // Cari kolom tahun di blok n (jika tahun sama muncul 2x, pilih kolom pertama yang berisi data)
    var candidateCols = [];
    for (var c2 = colNama + 1; c2 < nEnd; c2++) {
      if (String(subRow[c2] || "").trim() === tahun) {
        candidateCols.push(c2);
      }
    }
    if (!candidateCols.length) {
      return jsonOut({ ok: false, error: 'Kolom Tahun "' + tahun + '" tidak ditemukan pada sheet ' + SHEET_INDEKS + '.' });
    }

    var targetCol = candidateCols[0];
    if (candidateCols.length > 1) {
      var bestCnt = -1;
      for (var k = 0; k < candidateCols.length; k++) {
        var cc = candidateCols[k];
        var cnt = 0;
        for (var rr = headRowIdx + 2; rr < vals.length; rr++) {
          var v = parseFloat(vals[rr][cc]);
          if (!isNaN(v) && v > 0) cnt++;
        }
        if (cnt > bestCnt) {
          bestCnt = cnt;
          targetCol = cc;
        }
      }
    }

    // Cari baris spesies atau baris TOTAL
    var targetKey = normKey(namaSpesies);
    var foundRow = -1;
    var totalRow = -1;
    var maxNo = 0;

    for (var i = headRowIdx + 2; i < vals.length; i++) {
      var sNo = String(vals[i][colNo] || "").trim();
      var sNama = String(vals[i][colNama] || "").trim();
      if (/^total/i.test(sNo) || /^total/i.test(sNama)) {
        totalRow = i + 1; // 1-indexed
        break;
      }
      var numNo = parseInt(sNo, 10);
      if (!isNaN(numNo) && numNo > maxNo) maxNo = numNo;
      if (sNama && normKey(sNama) === targetKey) {
        foundRow = i + 1; // 1-indexed
      }
    }

    var actionType = "update";
    var prevVal = 0;
    var newVal = Math.round(jumlah);

    if (foundRow > 0) {
      var curRaw = sh.getRange(foundRow, targetCol + 1).getValue();
      prevVal = parseFloat(curRaw) || 0;
      newVal = mode === "add" ? Math.round(prevVal + jumlah) : Math.round(jumlah);
      sh.getRange(foundRow, targetCol + 1).setValue(newVal);
    } else {
      actionType = "append";
      var insertRow = totalRow > 0 ? totalRow : sh.getLastRow() + 1;
      if (totalRow > 0) {
        sh.insertRowBefore(totalRow);
        // Salin rumus pi dan pi ln pi dari baris sebelumnya agar Indeks H' tetap terhitung otomatis
        var prevRow = insertRow - 1;
        var lastCol = sh.getLastColumn();
        if (colPiStart > 0 && lastCol > colPiStart) {
          sh.getRange(prevRow, colPiStart + 1, 1, lastCol - colPiStart)
            .copyTo(sh.getRange(insertRow, colPiStart + 1, 1, lastCol - colPiStart), SpreadsheetApp.CopyPasteType.PASTE_FORMULA, false);
        }
      }
      sh.getRange(insertRow, colNo + 1).setValue(maxNo + 1);
      sh.getRange(insertRow, colNama + 1).setValue(namaSpesies);
      sh.getRange(insertRow, targetCol + 1).setValue(newVal);
      foundRow = insertRow;
    }

    // Ikut sinkronkan ke sheet "Rekap Inventarisasi" jika tersedia
    try {
      syncRekapSheet(ss, tahun, namaSpesies, newVal, satuan);
    } catch (_) {}

    return jsonOut({
      ok: true,
      sheet: SHEET_INDEKS,
      action: actionType,
      row: foundRow,
      tahun: tahun,
      namaSpesies: namaSpesies,
      prevValue: prevVal,
      added: Math.round(jumlah),
      newValue: newVal,
      message: actionType === "append"
        ? "Spesies baru \"" + namaSpesies + "\" (" + newVal + " " + satuan + ") berhasil ditambahkan pada Tahun " + tahun + "."
        : "Data \"" + namaSpesies + "\" Tahun " + tahun + " diperbarui dari " + prevVal + " menjadi " + newVal + " " + satuan + "."
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function syncRekapSheet(ss, tahun, namaSpesies, newVal, satuan) {
  var sh = ss.getSheetByName(SHEET_REKAP);
  if (!sh) return;
  var vals = sh.getDataRange().getValues();
  var headIdx = -1;
  var colLokal = -1;
  var colSat = -1;
  for (var r = 0; r < Math.min(10, vals.length); r++) {
    for (var c = 0; c < vals[r].length; c++) {
      var cell = String(vals[r][c] || "").trim();
      if (/^nama\s*lokal$/i.test(cell)) { headIdx = r; colLokal = c; }
      if (headIdx === r && /^satuan$/i.test(cell)) colSat = c;
    }
    if (headIdx >= 0) break;
  }
  if (headIdx < 0) return;

  var subRow = vals[headIdx + 1] || [];
  var colYear = -1;
  for (var c2 = colSat + 1; c2 < subRow.length; c2++) {
    if (String(subRow[c2] || "").trim() === tahun) {
      colYear = c2;
      break;
    }
  }
  if (colYear < 0) return;

  var targetKey = normKey(namaSpesies);
  var found = -1;
  for (var i = headIdx + 2; i < vals.length; i++) {
    var nm = String(vals[i][colLokal] || "").trim();
    if (nm && normKey(nm) === targetKey) {
      found = i + 1;
      break;
    }
  }
  if (found > 0) {
    sh.getRange(found, colYear + 1).setValue(newVal);
  } else {
    var newRow = sh.getLastRow() + 1;
    sh.getRange(newRow, 1).setValue(newRow - headIdx - 1);
    sh.getRange(newRow, colLokal + 1).setValue(namaSpesies);
    sh.getRange(newRow, colLokal + 3).setValue("Flora");
    if (colSat >= 0) sh.getRange(newRow, colSat + 1).setValue(satuan);
    sh.getRange(newRow, colYear + 1).setValue(newVal);
  }
}

function normKey(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
