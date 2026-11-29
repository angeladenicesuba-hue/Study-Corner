// Study Corner sync endpoint. Bound to the shop's Google Sheet.
// Deploy as web app: Execute as me, Anyone can access. Access is guarded by SYNC_TOKEN.

var FORM_TAB = 'Form Responses 1';
var STUDENT_NO_HEADER = 'Student No.';
var ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
var MAX_ROWS_PER_TAB = 500;
var ISO_UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
var ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// "name:type[maxLen]" with type s=string, n=number, b=boolean. Default max length 500.
function spec_(s) {
  return s.split(',').map(function (p) {
    var m = /^(\w+):([snb])(\d*)$/.exec(p.trim());
    return { name: m[1], type: m[2], max: m[3] ? Number(m[3]) : 500 };
  });
}

var COMMON = spec_('id:s64,updatedAt:s40,deviceId:s64,deleted:b');
var TABS = {
  Students: spec_('studentNo:s20,fullName:s200,mobile:s40,email:s200,school:s200,suggestions:s2000,memberCardNo:s40,isMember:b,formRow:n'),
  PlanSubs: spec_('studentId:s64,studentName:s200,planType:s40,startDate:s40,endDate:s40,price:n,isMember:b,active:b'),
  Visits: spec_('studentId:s64,studentName:s200,memberCardNo:s40,isMember:b,planSubId:s64,timeIn:s40,timeOut:s40,status:s40,notes:s2000'),
  VisitItems: spec_('visitId:s64,productId:s64,itemName:s200,qty:n,unitPrice:n,amount:n'),
  Sales: spec_('receiptNo:s40,createdAt:s40,staffName:s200,customerName:s200,isMember:b,minutesStayed:n,subtotal:n,discount:n,total:n,status:s40'),
  SaleLines: spec_('saleId:s64,type:s40,item:s200,qty:n,unitPrice:n,amount:n,productId:s64'),
  Payments: spec_('saleId:s64,method:s40,amount:n,tendered:n,refNo:s100'),
  Expenses: spec_('createdAt:s40,category:s100,amount:n,method:s40,note:s2000,staffName:s200'),
  RoomBookings: spec_('customerName:s200,contact:s100,pax:n,startAt:s40,endAt:s40,status:s40,total:n,downpayment:n,paid:n,notes:s2000,createdAt:s40,extensionHours:n'),
  RoomCharges: spec_('bookingId:s64,label:s200,amount:n'),
  Shifts: spec_('openedAt:s40,closedAt:s40,openedBy:s200,closedBy:s200,openingCash:n,countedCash:n,expectedCash:n,notes:s2000'),
  Products: spec_('name:s200,category:s100,price:n,active:b,imageUrl:s45000'),
  Materials: spec_('name:s200,unit:s40,lowAt:n'),
  ProductMaterials: spec_('productId:s64,materialId:s64,qty:n'),
  StockMoves: spec_('materialId:s64,delta:n,reason:s40,refId:s64,note:s500,createdAt:s40,staffName:s200'),
  Settings: spec_('key:s100,value:s20000')
};

function doPost(e) {
  var req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad request' });
  }
  if (!req || typeof req !== 'object' || !tokenOk_(req.token)) return json_({ ok: false });
  try {
    if (req.action === 'push') return json_(push_(req));
    if (req.action === 'pull') return json_(pull_(req));
    if (req.action === 'ping') return json_(ping_());
    if (req.action === 'preview') return json_(preview_(req));
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function tokenOk_(given) {
  var secret = PropertiesService.getScriptProperties().getProperty('SYNC_TOKEN');
  if (!secret || typeof given !== 'string') return false;
  var diff = given.length ^ secret.length;
  var n = Math.max(given.length, secret.length);
  for (var i = 0; i < n; i++) diff |= (given.charCodeAt(i) || 0) ^ (secret.charCodeAt(i) || 0);
  return diff === 0;
}

function tabDef_(tab) {
  if (!Object.prototype.hasOwnProperty.call(TABS, tab)) return null;
  var list = COMMON.concat(TABS[tab]);
  var byName = Object.create(null);
  list.forEach(function (c) { byName[c.name] = c; });
  return { list: list, byName: byName };
}

function validate_(row, def) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return 'row must be an object';
  for (var k in row) {
    if (!Object.prototype.hasOwnProperty.call(row, k)) continue;
    var c = def.byName[k];
    if (!c) return 'unknown column ' + String(k).slice(0, 40);
    var v = row[k];
    if (v === null || v === undefined) continue;
    if (c.type === 's' && (typeof v !== 'string' || v.length > c.max)) return k + ' must be text up to ' + c.max + ' characters';
    if (c.type === 'n' && (typeof v !== 'number' || !isFinite(v))) return k + ' must be a number';
    if (c.type === 'b' && typeof v !== 'boolean') return k + ' must be true or false';
  }
  if (typeof row.id !== 'string' || !ID_RE.test(row.id)) return 'id missing or invalid';
  if (typeof row.updatedAt !== 'string' || !ISO_UTC.test(row.updatedAt)) return 'updatedAt must be UTC like 2026-11-29T01:02:03.456Z';
  return '';
}

function push_(req) {
  if (typeof req.deviceId !== 'string' || !ID_RE.test(req.deviceId)) throw new Error('bad deviceId');
  if (!req.rows || typeof req.rows !== 'object' || Array.isArray(req.rows)) throw new Error('rows missing');
  var rejected = [];
  var assigned = {};
  var stale = [];
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    Object.keys(req.rows).forEach(function (tab) {
      var def = tabDef_(tab);
      var list = req.rows[tab];
      if (!def) return rejected.push({ tab: String(tab).slice(0, 40), reason: 'unknown tab' });
      if (!Array.isArray(list) || list.length > MAX_ROWS_PER_TAB) {
        return rejected.push({ tab: tab, reason: 'rows must be a list of at most ' + MAX_ROWS_PER_TAB });
      }
      var good = [];
      list.forEach(function (row) {
        var why = validate_(row, def);
        if (why) rejected.push({ tab: tab, id: row && typeof row.id === 'string' ? row.id.slice(0, 64) : null, reason: why });
        else good.push(row);
      });
      if (good.length) upsert_(tab, def, good, assigned, stale);
    });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return { ok: true, serverTime: new Date().toISOString(), assigned: assigned, rejected: rejected, stale: stale };
}

function ping_() {
  var tabs = SpreadsheetApp.getActiveSpreadsheet().getSheets().map(function (s) { return s.getName(); });
  return { ok: true, serverTime: new Date().toISOString(), tabs: tabs };
}

function preview_(req) {
  var tab = String(req.tab);
  if (tab !== FORM_TAB && !Object.prototype.hasOwnProperty.call(TABS, tab)) throw new Error('unknown tab');
  var limit = Math.min(Math.max(Math.floor(Number(req.limit)) || 50, 1), 50);
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(tab);
  if (!sheet || sheet.getLastColumn() < 1) return { ok: true, headers: [], rows: [] };
  var cols = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, cols).getValues()[0].map(String);
  var count = Math.min(limit, sheet.getLastRow() - 1);
  var rows = count < 1 ? [] : sheet.getRange(sheet.getLastRow() - count + 1, 1, count, cols).getValues();
  return {
    ok: true,
    headers: headers,
    rows: rows.map(function (r) {
      return r.map(function (v) { return v instanceof Date ? v.toISOString() : String(v); });
    })
  };
}

function openTab_(tab, def) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(tab) || ss.insertSheet(tab);
  var lastCol = sheet.getLastColumn();
  var head = lastCol ? sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String) : [];
  var missing = def.list.map(function (c) { return c.name; }).filter(function (n) { return head.indexOf(n) < 0; });
  if (missing.length) {
    sheet.getRange(1, head.length + 1, 1, missing.length).setValues([missing]);
    head = head.concat(missing);
    sheet.setFrozenRows(1);
  }
  return { sheet: sheet, head: head };
}

function upsert_(tab, def, rows, assigned, stale) {
  var t = openTab_(tab, def);
  var sheet = t.sheet;
  var head = t.head;
  var last = sheet.getLastRow();
  var data = last > 1 ? sheet.getRange(2, 1, last - 1, head.length).getValues() : [];
  var at = head.indexOf.bind(head);
  var index = new Map();
  data.forEach(function (r, i) { index.set(String(r[at('id')]), i); });
  var isStudents = tab === 'Students';

  rows.forEach(function (row) {
    var i = index.get(row.id);
    var target;
    if (i === undefined) {
      target = head.map(function () { return ''; });
      index.set(row.id, data.length);
      data.push(target);
    } else {
      target = data[i];
      var existingStamp = String(target[at('updatedAt')]);
      if (existingStamp && existingStamp > row.updatedAt) {
        if (isStudents) assigned[row.id] = String(target[at('studentNo')]);
        stale.push(row.id);
        return;
      }
    }
    var wasDeleted = target[at('deleted')] === true;
    def.list.forEach(function (c) {
      if (isStudents && c.name === 'studentNo') return;
      var v = row[c.name];
      if (v !== undefined && v !== null) target[at(c.name)] = v;
    });
    if (wasDeleted) target[at('deleted')] = true;
    if (isStudents) {
      var sc = at('studentNo');
      if (!target[sc]) target[sc] = studentNoFor_(row.formRow);
      assigned[row.id] = String(target[sc]);
    }
  });

  var need = data.length + 1 - sheet.getMaxRows();
  if (need > 0) sheet.insertRowsAfter(sheet.getMaxRows(), need);
  head.forEach(function (name, c) {
    var d = def.byName[name];
    if (d && d.type === 's') sheet.getRange(2, c + 1, data.length, 1).setNumberFormat('@');
  });
  sheet.getRange(2, 1, data.length, head.length).setValues(data);
}

function pull_(req) {
  var since = typeof req.since === 'string' ? req.since.slice(0, 40) : '';
  var serverTime = new Date().toISOString();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var out = {};
  Object.keys(TABS).forEach(function (tab) {
    var sheet = ss.getSheetByName(tab);
    if (!sheet || sheet.getLastRow() < 2) return;
    var def = tabDef_(tab);
    var head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
    var data = sheet.getRange(2, 1, sheet.getLastRow() - 1, head.length).getValues();
    var rows = [];
    data.forEach(function (r) {
      var o = {};
      head.forEach(function (h, i) {
        var d = def.byName[h];
        if (!d || (r[i] === '' && d.type !== 's')) return;
        o[h] = r[i];
      });
      if (o.id && (!since || String(o.updatedAt) > since)) rows.push(o);
    });
    if (rows.length) out[tab] = rows;
  });
  return { ok: true, serverTime: serverTime, rows: out, formRows: formRows_(Number(req.sinceRow) || 1) };
}

function formRows_(afterRow) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(FORM_TAB);
  if (!sheet || sheet.getLastRow() <= afterRow || sheet.getLastColumn() < 1) return [];
  var head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  var first = Math.max(2, afterRow + 1);
  var data = sheet.getRange(first, 1, sheet.getLastRow() - first + 1, head.length).getValues();
  return data.map(function (r, n) {
    var o = { _row: first + n };
    head.forEach(function (h, i) {
      if (h) o[h] = r[i] instanceof Date ? r[i].toISOString() : r[i];
    });
    return o;
  });
}

function studentNoCol_(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var head = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  var i = head.indexOf(STUDENT_NO_HEADER);
  if (i >= 0) return i + 1;
  var col = head.length + 1;
  if (head.length === 1 && head[0] === '') col = 1;
  sheet.getRange(1, col).setValue(STUDENT_NO_HEADER);
  sheet.getRange(2, col, sheet.getMaxRows() - 1, 1).setNumberFormat('@');
  return col;
}

function studentNoFor_(formRow) {
  var fs = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(FORM_TAB);
  if (fs && typeof formRow === 'number' && formRow >= 2 && formRow === Math.floor(formRow) && formRow <= fs.getLastRow()) {
    var cell = fs.getRange(formRow, studentNoCol_(fs));
    var existing = String(cell.getValue());
    if (existing) return existing;
    var no = nextStudentNo_();
    cell.setValue(no);
    return no;
  }
  return nextStudentNo_();
}

// Installable trigger: Triggers > Add Trigger > onFormSubmit > From spreadsheet > On form submit.
function onFormSubmit(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sheet = e.range.getSheet();
    var cell = sheet.getRange(e.range.getRow(), studentNoCol_(sheet));
    if (!cell.getValue()) cell.setValue(nextStudentNo_());
  } finally {
    lock.releaseLock();
  }
}

// Caller must hold the script lock.
function nextStudentNo_() {
  var props = PropertiesService.getScriptProperties();
  var n = parseInt(props.getProperty('SERIAL'), 10);
  if (isNaN(n)) n = maxSerial_();
  n += 1;
  props.setProperty('SERIAL', String(n));
  var suffix = '';
  for (var i = 0; i < 4; i++) suffix += ALPHABET.charAt(Math.floor(Math.random() * ALPHABET.length));
  return 'SC-' + String(n).padStart(5, '0') + '-' + suffix;
}

function maxSerial_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var max = 0;
  [[ss.getSheetByName('Students'), 'studentNo'], [ss.getSheetByName(FORM_TAB), STUDENT_NO_HEADER]].forEach(function (p) {
    var sheet = p[0];
    if (!sheet || sheet.getLastRow() < 2) return;
    var head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
    var c = head.indexOf(p[1]);
    if (c < 0) return;
    sheet.getRange(2, c + 1, sheet.getLastRow() - 1, 1).getValues().forEach(function (r) {
      var m = /^SC-(\d{5,})-/.exec(String(r[0]));
      if (m) max = Math.max(max, Number(m[1]));
    });
  });
  return max;
}
