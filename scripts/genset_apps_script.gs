/**
 * Google Apps Script — Web App untuk menerima input BBM Genset 2026 & Kendaraan 2026
 * dari Dashboard Lingkungan PLN UPT Palembang.
 *
 * Cara Pasang (1 menit):
 * 1. Buka Google Sheets BBM Genset & Kendaraan Anda:
 *    https://docs.google.com/spreadsheets/d/1jcqZuqs-My9Icg8XxxJnRe7xujN-19KfXBwpjqvcKS4/edit
 * 2. Klik menu: Ekstensi (Extensions) -> Apps Script
 * 3. Hapus isi editor, paste seluruh kode ini, lalu klik Simpan (Ctrl+S).
 * 4. Klik "Terapkan" (Deploy) -> "Deployment baru" (New deployment) -> jenis "Aplikasi Web" (Web app):
 *    - Jalankan sebagai (Execute as): Saya (Me)
 *    - Yang memiliki akses (Who has access): Siapa saja (Anyone)
 * 5. Salin "URL Aplikasi Web" (akhiran /exec) -> tambahkan di Vercel Environment Variable:
 *    GENSET_APPS_SCRIPT_URL = https://script.google.com/macros/s/.../exec
 *    lalu Redeploy di Vercel.
 */

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents || "{}");
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var tipe = String(data.tipe || "").toLowerCase();
    var bulanIdx = parseInt(data.bulanIdx, 10); // 0 = Jan .. 11 = Des
    var liter = parseFloat(data.liter);
    var mode = data.mode === "add" ? "add" : "set";

    if (isNaN(bulanIdx) || bulanIdx < 0 || bulanIdx > 11) {
      return jsonOut({ ok: false, error: "Bulan tidak valid." });
    }
    if (isNaN(liter) || liter < 0) {
      return jsonOut({ ok: false, error: "Jumlah liter tidak valid." });
    }

    if (tipe === "genset") {
      var sh = ss.getSheetByName("Genset 2026");
      if (!sh) return jsonOut({ ok: false, error: 'Sheet "Genset 2026" tidak ditemukan.' });

      var targetLok = normStr(data.lokasi);
      var vals = sh.getDataRange().getValues();
      var foundRow = -1;
      for (var r = 10; r < vals.length; r++) {
        if (normStr(vals[r][2]) === targetLok && String(vals[r][1]).trim() === "2026") {
          foundRow = r + 1; // 1-indexed
          break;
        }
      }
      if (foundRow < 0) {
        return jsonOut({ ok: false, error: 'Lokasi genset "' + data.lokasi + '" tidak ditemukan di sheet Genset 2026.' });
      }

      // Kolom K (11) = Januari .. Kolom V (22) = Desember
      var colMonth = 11 + bulanIdx;
      var cell = sh.getRange(foundRow, colMonth);
      var prev = parseFloat(String(cell.getValue()).replace(",", ".")) || 0;
      var nextVal = mode === "add" ? round2(prev + liter) : round2(liter);
      cell.setValue(nextVal);

      // Update Jam Operasi (col 24), Kondisi (col 25), Keterangan (col 26) jika diisi
      if (data.jamOperasi !== null && data.jamOperasi !== undefined && !isNaN(parseFloat(data.jamOperasi))) {
        sh.getRange(foundRow, 24).setValue(parseFloat(data.jamOperasi));
      }
      if (data.kondisi) {
        sh.getRange(foundRow, 25).setValue(String(data.kondisi));
      }
      if (data.keterangan) {
        sh.getRange(foundRow, 26).setValue(String(data.keterangan));
      }

      return jsonOut({
        ok: true,
        sheet: "Genset 2026",
        row: foundRow,
        lokasi: data.lokasi,
        bulan: data.bulan,
        value: nextVal,
        message: "BBM Genset " + data.lokasi + " (" + data.bulan + ") tersimpan: " + nextVal + " L."
      });
    }

    if (tipe === "kendaraan") {
      var shK = ss.getSheetByName("Kendaraan 2026");
      if (!shK) return jsonOut({ ok: false, error: 'Sheet "Kendaraan 2026" tidak ditemukan.' });

      var targetPlat = normStr(data.plat);
      var targetLokK = normStr(data.lokasi);
      var valsK = shK.getDataRange().getValues();
      var foundRowK = -1;
      for (var rk = 12; rk < valsK.length; rk++) {
        var rowPlat = normStr(valsK[rk][6]);
        var rowLok = normStr(valsK[rk][2]);
        if (targetPlat && rowPlat === targetPlat) {
          foundRowK = rk + 1;
          break;
        }
        if (!targetPlat && rowLok === targetLokK) {
          foundRowK = rk + 1;
          break;
        }
      }
      if (foundRowK < 0) {
        return jsonOut({ ok: false, error: 'Kendaraan "' + (data.plat || data.lokasi) + '" tidak ditemukan di sheet Kendaraan 2026.' });
      }

      // Kolom J (10) = Jan .. Kolom U (21) = Des
      var colMonthK = 10 + bulanIdx;
      var cellK = shK.getRange(foundRowK, colMonthK);
      var prevK = parseFloat(String(cellK.getValue()).replace(",", ".")) || 0;
      var nextValK = mode === "add" ? round2(prevK + liter) : round2(liter);
      cellK.setValue(nextValK);

      if (data.keterangan) {
        shK.getRange(foundRowK, 23).setValue(String(data.keterangan));
      }

      return jsonOut({
        ok: true,
        sheet: "Kendaraan 2026",
        row: foundRowK,
        plat: data.plat,
        bulan: data.bulan,
        value: nextValK,
        message: "BBM Kendaraan " + data.plat + " (" + data.bulan + ") tersimpan: " + nextValK + " L."
      });
    }

    return jsonOut({ ok: false, error: "Tipe harus 'genset' atau 'kendaraan'." });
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
