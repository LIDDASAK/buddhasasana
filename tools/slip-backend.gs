/**
 * ພຸດທະສາສນາ – ລະບົບຮັບສະລິບການຈາຄະ (Donation slip receiver backend)
 * Saves uploaded transfer slip images to a Google Drive folder named "Dhammawong Slips"
 * and logs each donation row into a Google Sheet named "Dhammawong Donations".
 * Deploy: Deploy > New deployment > Web app, Execute as: Me, Who has access: Anyone.
 */
var FOLDER_NAME = 'Dhammawong Slips';
var SHEET_NAME = 'Dhammawong Donations';
var MAX_IMG_CHARS = 4 * 1024 * 1024; // ~3 MB base64 image limit

function doGet(e) {
  return out_({ ok: true, app: 'dhammawong-slip', v: 1 });
}

function doPost(e) {
  var p = {};
  try { p = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (x) {}
  try { return out_(handle_(p)); } catch (err) { return out_({ ok: false, err: 'server' }); }
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function props_() { return PropertiesService.getScriptProperties(); }
function clean_(s, n) {
  return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, n);
}
function safe_(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; }

function sheet_() {
  var P = props_(), id = P.getProperty('SHEET'), ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (x) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create(SHEET_NAME);
    P.setProperty('SHEET', ss.getId());
    var sh = ss.getSheets()[0];
    sh.setName('slips');
    sh.appendRow(['time', 'ref', 'name', 'amount_lak', 'qr_label', 'note', 'slip_url']);
    sh.setFrozenRows(1);
  }
  return ss.getSheetByName('slips');
}

function folder_() {
  var P = props_(), id = P.getProperty('FOLDER'), fd = null;
  if (id) { try { fd = DriveApp.getFolderById(id); } catch (x) { fd = null; } }
  if (!fd) {
    fd = DriveApp.createFolder(FOLDER_NAME);
    P.setProperty('FOLDER', fd.getId());
  }
  return fd;
}

function handle_(p) {
  var a = String(p.a || '');
  if (a === 'ping') return { ok: true, app: 'dhammawong-slip' };
  if (a !== 'slip') return { ok: false, err: 'action' };

  var ref = clean_(p.ref, 24) || ('DW' + Date.now().toString(36).toUpperCase().slice(-6));
  var name = clean_(p.name, 80);
  var amount = Math.max(0, Math.round(Number(p.amount) || 0));
  var note = clean_(p.note, 200);
  var qrLabel = clean_(p.qrLabel, 80);
  var img = String(p.img || '');

  if (!amount) return { ok: false, err: 'amount' };
  if (!img || img.length > MAX_IMG_CHARS) return { ok: false, err: 'image' };

  var m = img.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return { ok: false, err: 'image_type' };

  var c = CacheService.getScriptCache();
  var day = 'sd' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd');
  var cnt = +(c.get(day) || 0);
  if (cnt >= 500) return { ok: false, err: 'busy' };
  c.put(day, String(cnt + 1), 21600);

  var mime = m[1] === 'image/jpg' ? 'image/jpeg' : m[1];
  var ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  var bytes = Utilities.base64Decode(m[2]);
  var fname = ref + '-' + amount + '.' + ext;
  var blob = Utilities.newBlob(bytes, mime, fname);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var file = folder_().createFile(blob);
    var url = file.getUrl();
    var ts = Utilities.formatDate(new Date(), 'Asia/Vientiane', 'yyyy-MM-dd HH:mm:ss');
    sheet_().appendRow([ts, safe_(ref), safe_(name), amount, safe_(qrLabel), safe_(note), url]);
    return { ok: true, ref: ref, url: url };
  } finally {
    lock.releaseLock();
  }
}
