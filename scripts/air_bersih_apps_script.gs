/**
 * Google Apps Script — Web App untuk menerima input bacaan meteran / pemakaian air bersih
 * ke sheet "Air 2026" dari Dashboard Lingkungan PLN UPT Palembang.
 *
 * Cara Pasang (1 menit):
 * 1. Buka Google Sheets Penggunaan Air Anda:
 *    https://docs.google.com/spreadsheets/d/1no6SP6Ng2XBwi1es0BxIaldsb3laAeXLtD2VfJCMC4g/edit
 * 2. Klik menu: Ekstensi (Extensions) -> Apps Script
 * 3. Hapus isi editor, paste seluruh kode ini, lalu klik Simpan (Ctrl+S).
 * 4. Klik "Deploy" -> "New deployment" -> ikon gerigi -> "Web app":
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Salin "Web app URL" (berakhiran /exec) -> tambahkan di Vercel Environment Variable:
 *    AIR_BERSIH_APPS_SCRIPT_URL = https://script.google.com/macros/s/.../exec
 *    lalu Redeploy di Vercel.
 */

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents || "{}");
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName("Air 2026");
    if (!sh) return jsonOut({ ok: false, error: 'Sheet "Air 2026" tidak ditemukan.' });

    var targetSarana = normStr(data.sarana);
    var bulanIdx = parseInt(data.bulanIdx, 10); // 0 = JAN .. 11 = DES
    var nilai = parseFloat(data.nilai);
    var mode = data.mode === "usage" ? "usage" : "meter";

    if (!targetSarana) return jsonOut({ ok: false, error: "Nama sarana / GI kosong." });
    if (isNaN(bulanIdx) || bulanIdx < 0 || bulanIdx > 11) return jsonOut({ ok: false, error: "Bulan tidak valid." });
    if (isNaN(nilai) || nilai < 0) return jsonOut({ ok: false, error: "Nilai meteran tidak valid." });

    var vals = sh.getDataRange().getValues();
    var foundRow = -1;
    for (var r = 5; r < vals.length; r++) {
      // Kolom C (index 2) adalah SARANA
      if (normStr(vals[r][2]) === targetSarana) {
        foundRow = r + 1; // 1-indexed
        break;
      }
    }
    if (foundRow < 0) {
      return jsonOut({ ok: false, error: 'Sarana "' + data.sarana + '" tidak ditemukan di sheet Air 2026.' });
    }

    // Kolom G (7) = JAN .. Kolom R (18) = DES
    var colMonth = 7 + bulanIdx;
    var finalVal = round2(nilai);

    if (mode === "usage") {
      // Cari bacaan meteran terakhir sebelum bulan terpilih
      var prevMeter = 0;
      for (var m = bulanIdx - 1; m >= 0; m--) {
        var pv = parseFloat(String(vals[foundRow - 1][6 + m]).replace(/,/g, ""));
        if (!isNaN(pv) && pv > 0) {
          prevMeter = pv;
          break;
        }
      }
      finalVal = round2(prevMeter + nilai);
    }

    sh.getRange(foundRow, colMonth).setValue(finalVal);

    if (data.sumber) sh.getRange(foundRow, 5).setValue(String(data.sumber));
    if (data.flowmeter) sh.getRange(foundRow, 6).setValue(String(data.flowmeter));

    return jsonOut({
      ok: true,
      sheet: "Air 2026",
      row: foundRow,
      sarana: data.sarana,
      bulan: data.bulan,
      value: finalVal,
      message: "Bacaan meteran " + data.sarana + " (" + data.bulan + " 2026) tersimpan: " + finalVal + " m³."
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function normStr(s) {
  return String(s || "").replace(/\s+/g, " ").trim().toUpperCase();
}
function round2(n) {
  return Math.round(n * 100) / 100;
}
function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
