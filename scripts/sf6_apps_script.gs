/**
 * Google Apps Script — Web App untuk Dashboard Lingkungan PLN UPT Palembang
 * Modul: Laporan Rutin -> Penggunaan Gas SF6 (6 Tab ULTG)
 *
 * Spreadsheet Target:
 * https://docs.google.com/spreadsheets/d/17LeOkQ-0G2BCLw92e5y6y4tpiELoHS55AC23Xb5ENx0/edit
 * Tab ULTG: Keramasan, Borang, Boombaru, Betung, Bangka, Belitung
 *
 * Cara Pasang (1 menit):
 * 1. Buka Spreadsheet SF6 di atas -> menu "Ekstensi" -> "Apps Script".
 * 2. Kosongkan editor (Ctrl+A -> Delete), paste SELURUH kode ini, lalu Ctrl+S.
 * 3. Klik "Deploy" -> "New deployment" -> ikon gerigi -> "Web app":
 *    - Description    : Input Penggunaan Gas SF6 UPT Palembang
 *    - Execute as     : Me (email Anda)
 *    - Who has access : Anyone
 *    Klik "Deploy" & izinkan akses ("Advanced" -> "Go to ... (unsafe)" -> "Allow").
 * 4. Salin "Web app URL" (/exec), simpan di Vercel -> Settings -> Environment Variables:
 *    - Key   : SF6_APPS_SCRIPT_URL
 *    - Value : https://script.google.com/macros/s/.../exec
 *    Lalu Redeploy di Vercel.
 */

var SHEET_ID = "17LeOkQ-0G2BCLw92e5y6y4tpiELoHS55AC23Xb5ENx0";

var SHEET_MAP = {
  "keramasan": "Keramasan",
  "ultg keramasan": "Keramasan",
  "borang": "Borang",
  "ultg borang": "Borang",
  "boombaru": "Boombaru",
  "boom baru": "Boombaru",
  "ultg boom baru": "Boombaru",
  "ultg boombaru": "Boombaru",
  "betung": "Betung",
  "ultg betung": "Betung",
  "bangka": "Bangka",
  "ultg bangka": "Bangka",
  "belitung": "Belitung",
  "ultg belitung": "Belitung"
};

function doGet() {
  return jsonOut({ ok: true, message: "Webhook Inventarisasi & Penggunaan Gas SF6 aktif." });
}

function doPost(e) {
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : "{}");
    var rawSheet = String(data.sheet || data.ultg || "").toLowerCase().trim();
    var tabName = SHEET_MAP[rawSheet] || String(data.sheet || "").trim();
    var bagian = String(data.bagian || "bocor").toLowerCase().trim();

    var ss = SpreadsheetApp.openById(SHEET_ID);
    var sh = ss.getSheetByName(tabName);
    if (!sh) {
      return jsonOut({ ok: false, error: 'Tab ULTG "' + tabName + '" tidak ditemukan di spreadsheet SF6.' });
    }

    var values = sh.getDataRange().getValues();
    var secRegex;
    var nextRegex;
    if (bagian === "tabung") {
      secRegex = /^1\.\s*jumlah\s*tabung/i;
      nextRegex = /^2\.\s*jumlah\s*alat/i;
    } else if (bagian === "gudang") {
      secRegex = /^3\.\s*jumlah\s*alat.*gudang/i;
      nextRegex = /^[45]\.\s*pembelian/i;
    } else if (bagian === "pembelian") {
      secRegex = /^[45]\.\s*pembelian/i;
      nextRegex = null;
    } else {
      bagian = "bocor";
      secRegex = /^2\.\s*jumlah\s*alat.*bocor/i;
      nextRegex = /^3\.\s*jumlah\s*alat.*gudang/i;
    }

    // Cari baris mulai & batas akhir bagian target
    var secStart = -1;
    var secEnd = values.length;
    for (var i = 0; i < values.length; i++) {
      var c0 = String(values[i][0] || "").trim();
      if (secStart < 0 && secRegex.test(c0)) {
        secStart = i;
      } else if (secStart >= 0 && nextRegex && nextRegex.test(c0)) {
        secEnd = i;
        break;
      }
    }
    if (secStart < 0) {
      return jsonOut({ ok: false, error: 'Bagian "' + bagian + '" tidak ditemukan pada tab ' + tabName });
    }

    // Temukan baris header ("No.") di dalam bagian tersebut, lalu baris awal data
    var dataStart = secStart + 1;
    for (var h = secStart + 1; h < secEnd; h++) {
      var hc0 = String(values[h][0] || "").trim();
      var joined = values[h].join(" ");
      if (/^no\.?$/i.test(hc0) || /tinggi\s*\(m\)/i.test(joined)) {
        dataStart = h + 1;
      }
    }

    // Cari baris kosong pertama (kolom B/lokasi kosong dan bukan catatan "Data Tidak wajib")
    var targetRow0 = -1;
    var lastNo = 0;
    for (var r = dataStart; r < secEnd; r++) {
      var r0 = String(values[r][0] || "").trim();
      var r1 = String(values[r][1] || "").trim();
      var r2 = String(values[r][2] || "").trim();
      var r4 = String(values[r][4] || "").trim();
      if (/data\s*tidak\s*wajib/i.test(r1)) {
        secEnd = r;
        break;
      }
      var hasData = (bagian === "pembelian") ? Boolean(r1 || r2) : Boolean(r1 || r2 || r4);
      if (hasData) {
        var n = parseInt(r0, 10);
        if (!isNaN(n) && n > lastNo) lastNo = n;
        else lastNo++;
      } else if (targetRow0 < 0) {
        targetRow0 = r;
      }
    }

    var targetRow1;
    if (targetRow0 >= 0) {
      targetRow1 = targetRow0 + 1;
    } else if (nextRegex) {
      // Sisipkan 1 baris baru tepat sebelum bagian berikutnya agar tidak menimpa header bagian bawah
      sh.insertRowBefore(secEnd + 1);
      targetRow1 = secEnd + 1;
    } else {
      targetRow1 = values.length + 1;
    }

    var nextNo = lastNo + 1;
    var rowVals = [];

    if (bagian === "tabung") {
      var tTek = toNumOrEmpty(data.tekanan);
      var tTinggi = toNumOrEmpty(data.tinggi);
      var tDiam = toNumOrEmpty(data.diameter);
      var tLuas = toNumOrEmpty(data.luas);
      var tVol = toNumOrEmpty(data.volume);
      if (tLuas === "" && tTinggi !== "" && tDiam !== "") {
        tLuas = round3(Math.PI * tDiam * (tTinggi + tDiam / 2));
      }
      if (tVol === "" && tTinggi !== "" && tDiam !== "") {
        tVol = round4(Math.PI * Math.pow(tDiam / 2, 2) * tTinggi);
      }
      rowVals = [
        nextNo,
        clean(data.lokasi),
        clean(data.noSeri),
        clean(data.noId),
        tTek,
        tTinggi,
        tDiam,
        tLuas,
        tVol,
        toNumOrEmpty(data.berat),
        clean(data.keterangan)
      ];
    } else if (bagian === "gudang") {
      rowVals = [
        nextNo,
        clean(data.lokasi),
        clean(data.noSeri),
        clean(data.jenisAlat),
        clean(data.mengandung || "Ya")
      ];
    } else if (bagian === "pembelian") {
      rowVals = [
        nextNo,
        clean(data.jumlah),
        clean(data.waktu)
      ];
    } else {
      var bSeb = toNumOrEmpty(data.tekSebelum);
      var bSes = toNumOrEmpty(data.tekSesudah);
      var bSel = toNumOrEmpty(data.selisih);
      if (bSel === "" && bSeb !== "" && bSes !== "") {
        bSel = round3(bSes - bSeb);
      }
      var bTinggi = toNumOrEmpty(data.tinggi);
      var bDiam = toNumOrEmpty(data.diameter);
      var bLuas = toNumOrEmpty(data.luas);
      var bVol = toNumOrEmpty(data.volume);
      if (bLuas === "" && bTinggi !== "" && bDiam !== "") {
        bLuas = round3(Math.PI * bDiam * (bTinggi + bDiam / 2));
      }
      if (bVol === "" && bTinggi !== "" && bDiam !== "") {
        bVol = round4(Math.PI * Math.pow(bDiam / 2, 2) * bTinggi);
      }
      rowVals = [
        nextNo,
        clean(data.lokasi),
        clean(data.waktu),
        clean(data.noSeri),
        clean(data.jenisAlat),
        bSeb,
        bSes,
        bSel,
        bTinggi,
        bDiam,
        bLuas,
        bVol,
        toNumOrEmpty(data.berat),
        clean(data.keterangan)
      ];
    }

    sh.getRange(targetRow1, 1, 1, rowVals.length).setValues([rowVals]);

    return jsonOut({
      ok: true,
      tabName: tabName,
      bagian: bagian,
      rowNumber: targetRow1,
      no: nextNo,
      message: "Data SF6 berhasil disimpan ke tab " + tabName + " (baris " + targetRow1 + ")!"
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function clean(v) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim();
}

function toNumOrEmpty(v) {
  if (v === null || v === undefined || String(v).trim() === "") return "";
  var n = parseFloat(String(v).replace(",", "."));
  return isNaN(n) ? "" : n;
}

function round3(n) { return Math.round(n * 1000) / 1000; }
function round4(n) { return Math.round(n * 10000) / 10000; }

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
