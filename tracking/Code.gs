/**
 * Hod Maden Satınalma — giriş takibi
 * Google Sheet > Uzantılar > Apps Script içine yapıştırılır, "Web uygulaması" olarak yayınlanır.
 * Uygulama her oturumda open / ping (dakikada bir) / close / logout gönderir.
 *  - "Log" sayfası: gelen her kayıt (ham)
 *  - "Oturumlar" sayfası: oturum başına tek satır; giriş, son görülme, süre (dk)
 */

function doPost(e) {
  let d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return out('bad'); }
  const user = String(d.user || '').slice(0, 60);
  const session = String(d.session || '').slice(0, 40);
  const event = String(d.event || '').slice(0, 10);
  const device = String(d.device || '').slice(0, 40);
  if (!user || !session || !/^(open|ping|close|logout)$/.test(event)) return out('bad');
  const now = new Date();   // sunucu saati; telefon saatine güvenmiyoruz

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    sheet(ss, 'Log', ['Zaman', 'Kullanıcı', 'Olay', 'Cihaz', 'Oturum'])
      .appendRow([now, user, event, device, session]);

    const s = sheet(ss, 'Oturumlar', ['Kullanıcı', 'Giriş', 'Son görülme', 'Süre (dk)', 'Cihaz', 'Durum', 'Oturum']);
    const hit = s.getRange('G:G').createTextFinder(session).matchEntireCell(true).findNext();
    const state = event === 'close' || event === 'logout' ? 'Kapandı' : 'Açık';
    if (hit) {
      const r = hit.getRow();
      const start = s.getRange(r, 2).getValue();
      s.getRange(r, 3, 1, 4).setValues([[now, Math.max(1, Math.round((now - start) / 60000)), device, state]]);
    } else {
      s.appendRow([user, now, now, 1, device, state, session]);
    }
  } finally { lock.releaseLock(); }
  return out('ok');
}

function doGet() { return out('Hod Maden giriş takibi çalışıyor.'); }

function sheet(ss, name, head) {
  let s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name);
    s.appendRow(head);
    s.setFrozenRows(1);
    s.getRange(1, 1, 1, head.length).setFontWeight('bold');
    s.getRange(name === 'Log' ? 'A:A' : 'B:C').setNumberFormat('dd.MM.yyyy HH:mm');
  }
  return s;
}
function out(t) { return ContentService.createTextOutput(t); }
