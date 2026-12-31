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
    if (data.action === "enable_running_days") {
      return jsonOut(applyRunningDayFormulasForYear(parseInt(data.tahun, 10) || 2026));
    }
    if (data.action === "setup_2027_sheets") {
      return jsonOut(buatSheetProgram2027());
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

/* ============================================================================
 * OTOMATISASI HARI BERJALAN (HARI KERJA vs 24 JAM) & SHEET PROGRAM 2027
 * ============================================================================
 * 1. Jalankan `aktifkanHariBerjalan2026` sekali dari toolbar Run Apps Script:
 *    - Mengganti angka hari statis pada sheet 2026 (Jam Lampu, Jam AC, Lampu LED, PC)
 *      menjadi rumus otomatis harian Google Sheets:
 *      • 24 Jam / Setiap Hari (GI, GIS, GITET, Ruang Server/MCC, Gudang IT):
 *        =MAX(0, MIN(TODAY(), DATE(2026,12,31)) - DATE(2026,1,1) + 1)
 *      • Hari Kerja (Kantor UPT, Kantor ULTG, Basecamp PDKB, ruang kantor reguler):
 *        =MAX(0, NETWORKDAYS(DATE(2026,1,1), MIN(TODAY(), DATE(2026,12,31)), {...libur 2026}))
 *    - Otomatis bertambah setiap hari & berhenti rapi di 31 Desember 2026.
 *
 * 2. Jalankan `buatSheetProgram2027` saat siap membuat sheet Program Penghematan 2027:
 *    - Membuat 4 sheet baru:
 *      • "2027 Optimalisasi Jam Lampu"
 *      • "2027 Optimalisasi Jam AC"
 *      • "2027 Penggantian Lampu LED"
 *      • "2027 Penggantian PC"
 *    - Langsung terpasang rumus hari berjalan 2027 (1 Jan–31 Des 2027) dan
 *      otomatis terbaca oleh Dashboard NADI tanpa perlu ubah kode!
 */

var HOLIDAYS_FORMULA_2026 =
  "{DATE(2026,1,1);DATE(2026,1,16);DATE(2026,2,17);DATE(2026,3,19);DATE(2026,3,20);" +
  "DATE(2026,3,23);DATE(2026,4,3);DATE(2026,5,1);DATE(2026,5,14);DATE(2026,5,27);" +
  "DATE(2026,6,1);DATE(2026,6,16);DATE(2026,8,17);DATE(2026,8,25);DATE(2026,12,25)}";

var HOLIDAYS_FORMULA_2027 =
  "{DATE(2027,1,1);DATE(2027,1,5);DATE(2027,2,6);DATE(2027,3,9);DATE(2027,3,10);" +
  "DATE(2027,3,11);DATE(2027,3,26);DATE(2027,5,1);DATE(2027,5,6);DATE(2027,5,17);" +
  "DATE(2027,5,20);DATE(2027,6,1);DATE(2027,6,6);DATE(2027,8,15);DATE(2027,8,17);DATE(2027,12,25)}";

function buildCalendarDayFormula(year) {
  return "=MAX(0, MIN(TODAY(), DATE(" + year + ",12,31)) - DATE(" + year + ",1,1) + 1)";
}

function buildWorkDayFormula(year) {
  var hols = year === 2027 ? HOLIDAYS_FORMULA_2027 : HOLIDAYS_FORMULA_2026;
  return "=MAX(0, NETWORKDAYS(DATE(" + year + ",1,1), MIN(TODAY(), DATE(" + year + ",12,31)), " + hols + "))";
}

function isRow24Hours(lokasi, ruang, jamSebelum, curDays) {
  var lok = normStr(lokasi);
  var rng = normStr(ruang);
  if (/^(GI|GIS|GITET)\b/.test(lok)) return true;
  if (parseFloat(jamSebelum) >= 24) return true;
  if (/SERVER|MCC|KONTROL|SCADA|MATERIAL IT|GUDANG ALAT UJI|POS\s*SATPAM|SECURITY|24\s*JAM/.test(rng)) return true;
  var d = parseInt(curDays, 10);
  if (d === 151 || d >= 300) return true;
  return false;
}

function aktifkanHariBerjalan2026() {
  var res = applyRunningDayFormulasForYear(2026);
  Logger.log(JSON.stringify(res));
  return res;
}

function applyRunningDayFormulasForYear(year) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var fCal = buildCalendarDayFormula(year);
  var fWork = buildWorkDayFormula(year);
  var summary = [];

  // 1. Optimalisasi Jam Lampu
  var shLampu = ss.getSheetByName(year + " Optimalisasi Jam Lampu");
  if (shLampu) {
    var vals = shLampu.getDataRange().getValues();
    var updated = 0;
    for (var r = 5; r < vals.length; r++) {
      var yr = parseInt(String(vals[r][0] || "").trim(), 10);
      var lok = String(vals[r][2] || "").trim();
      if (yr !== year || !lok) continue;
      var is24 = isRow24Hours(lok, "", vals[r][6], vals[r][8]);
      shLampu.getRange(r + 1, 9).setFormula(is24 ? fCal : fWork);
      updated++;
    }
    summary.push(shLampu.getName() + ": " + updated + " baris");
  }

  // 2. Optimalisasi Jam AC
  var shAc = ss.getSheetByName(year + " Optimalisasi Jam AC");
  if (shAc) {
    var valsAc = shAc.getDataRange().getValues();
    var updatedAc = 0;
    for (var r2 = 4; r2 < valsAc.length; r2++) {
      var no = parseInt(String(valsAc[r2][0] || "").trim(), 10);
      var unit = String(valsAc[r2][1] || "").trim();
      if (isNaN(no) || no <= 0 || !unit) continue;
      var is24Ac = isRow24Hours(unit, valsAc[r2][9], valsAc[r2][5], valsAc[r2][8]);
      shAc.getRange(r2 + 1, 9).setFormula(is24Ac ? fCal : fWork);
      updatedAc++;
    }
    summary.push(shAc.getName() + ": " + updatedAc + " baris");
  }

  // 3. Penggantian Lampu LED
  var shLed = ss.getSheetByName(year + " Penggantian Lampu LED");
  if (shLed) {
    var valsLed = shLed.getDataRange().getValues();
    var updatedLed = 0;
    for (var r3 = 5; r3 < valsLed.length; r3++) {
      var yr3 = parseInt(String(valsLed[r3][0] || "").trim(), 10);
      var lok3 = String(valsLed[r3][2] || "").trim();
      if (yr3 !== year || !lok3) continue;
      var is24Led = isRow24Hours(lok3, "", valsLed[r3][8], valsLed[r3][9]);
      shLed.getRange(r3 + 1, 10).setFormula(is24Led ? fCal : fWork);
      updatedLed++;
    }
    summary.push(shLed.getName() + ": " + updatedLed + " baris");
  }

  // 4. Penggantian PC (sheet khusus tahun tsb atau sheet "Penggantian PC")
  var shPc = ss.getSheetByName(year + " Penggantian PC") || ss.getSheetByName("Penggantian PC");
  if (shPc) {
    var valsPc = shPc.getDataRange().getValues();
    var updatedPc = 0;
    for (var r4 = 5; r4 < valsPc.length; r4++) {
      var yr4 = parseInt(String(valsPc[r4][0] || "").trim(), 10);
      var lok4 = String(valsPc[r4][2] || "").trim();
      if (yr4 !== year || !lok4) continue;
      var is24Pc = isRow24Hours(lok4, "", valsPc[r4][6], valsPc[r4][7]);
      shPc.getRange(r4 + 1, 8).setFormula(is24Pc ? fCal : fWork);
      updatedPc++;
    }
    if (updatedPc > 0) summary.push(shPc.getName() + ": " + updatedPc + " baris");
  }

  return {
    ok: true,
    year: year,
    updated: summary,
    message: "Rumus hari berjalan " + year + " (Hari Kerja vs 24 Jam, s.d. 31 Des " + year + ") berhasil dipasang: " + summary.join(" | ")
  };
}

function buatSheetProgram2027() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var created = [];
  var skipped = [];

  var specs = [
    { src: "2026 Optimalisasi Jam Lampu", dst: "2027 Optimalisasi Jam Lampu", type: "lampu" },
    { src: "2026 Optimalisasi Jam AC", dst: "2027 Optimalisasi Jam AC", type: "ac" },
    { src: "2026 Penggantian Lampu LED", dst: "2027 Penggantian Lampu LED", type: "led" },
    { src: "Penggantian PC", dst: "2027 Penggantian PC", type: "pc" }
  ];

  for (var i = 0; i < specs.length; i++) {
    var sp = specs[i];
    if (ss.getSheetByName(sp.dst)) {
      skipped.push(sp.dst);
      continue;
    }
    var srcSh = ss.getSheetByName(sp.src);
    if (!srcSh) continue;

    var newSh = srcSh.copyTo(ss).setName(sp.dst);
    var vals = newSh.getDataRange().getValues();

    if (sp.type === "lampu") {
      for (var r = 5; r < vals.length; r++) {
        if (parseInt(String(vals[r][0] || "").trim(), 10) === 2026 && String(vals[r][2] || "").trim()) {
          newSh.getRange(r + 1, 1).setValue(2027);
        }
      }
    } else if (sp.type === "ac") {
      // Ubah label header kolom N "Nilai Absolute Efisiensi Energi 2026" -> 2027
      for (var h = 0; h < Math.min(6, vals.length); h++) {
        for (var c = 0; c < Math.min(18, vals[h].length); c++) {
          var txt = String(vals[h][c] || "");
          if (txt.indexOf("2026") >= 0) {
            newSh.getRange(h + 1, c + 1).setValue(txt.replace(/2026/g, "2027"));
          }
        }
      }
    } else if (sp.type === "led") {
      // Ubah baris 2026 -> 2027 (hapus baris 2025 lama agar bersih untuk 2027)
      for (var rl = vals.length - 1; rl >= 5; rl--) {
        var yrl = parseInt(String(vals[rl][0] || "").trim(), 10);
        if (yrl === 2026) {
          newSh.getRange(rl + 1, 1).setValue(2027);
        } else if (yrl > 0 && yrl < 2026) {
          newSh.deleteRow(rl + 1);
        }
      }
    } else if (sp.type === "pc") {
      // Ambil baris tahun terakhir di Penggantian PC lalu ubah jadi template 2027
      var maxYr = 0;
      for (var rp = 5; rp < vals.length; rp++) {
        var yrp = parseInt(String(vals[rp][0] || "").trim(), 10);
        if (yrp > maxYr) maxYr = yrp;
      }
      for (var rp2 = vals.length - 1; rp2 >= 5; rp2--) {
        var yrp2 = parseInt(String(vals[rp2][0] || "").trim(), 10);
        if (yrp2 === maxYr && maxYr > 0) {
          newSh.getRange(rp2 + 1, 1).setValue(2027);
        } else if (yrp2 > 0 && yrp2 < maxYr) {
          newSh.deleteRow(rp2 + 1);
        }
      }
    }

    created.push(sp.dst + " (gid=" + newSh.getSheetId() + ")");
  }

  // Pasang rumus hari berjalan 2027 pada semua sheet 2027 yang baru dibuat
  var fRes = applyRunningDayFormulasForYear(2027);
  var out = {
    ok: true,
    created: created,
    skipped: skipped,
    formulas2027: fRes.updated,
    message: "Sheet Program 2027 siap! Dibuat: " + (created.length ? created.join(", ") : "0") +
      (skipped.length ? " | Sudah ada: " + skipped.join(", ") : "")
  };
  Logger.log(JSON.stringify(out));
  return out;
}
