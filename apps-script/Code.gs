// Study Corner sync endpoint. Bound to the shop's Google Sheet.
// Deploy as web app: Execute as me, Anyone can access. Access is guarded by SYNC_TOKEN.

var DEFAULT_FORM_TAB = 'Form Responses 1';
var STUDENT_NO_HEADER = 'Student No.';
var ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
var MAX_ROWS_PER_TAB = 500;
var ISO_UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
var ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
var KNOWN_FORM_TABS = { 'Form Responses 1': 1, 'Mga Tugon sa Form 1': 1 };
var KNOWN_FORM_RE = /^(Form Responses|Mga Tugon sa Form|Respuestas de formulario|Réponses au formulaire)\s*\d*$/i;

var FORM_NAME_KEYS = {
  fullname: 1, name: 1, studentname: 1, customername: 1, nameofstudent: 1
};
var FORM_TIMESTAMP_KEYS = {
  timestamp: 1, submittedat: 1, datesubmitted: 1, timedate: 1, oras: 1
};
var FORM_MOBILE_KEYS = {
  mobilenumber: 1, mobileno: 1, mobile: 1, phone: 1, phonenumber: 1, phoneno: 1,
  contact: 1, contactno: 1, contactnumber: 1, cellphone: 1, cellphonenumber: 1, cellno: 1
};
var FORM_EMAIL_KEYS = {
  emailaddress: 1, email: 1, emailadd: 1
};
var FORM_SCHOOL_KEYS = {
  schoolcompanyetc: 1, schoolcompany: 1, schoolcompanyoffice: 1, school: 1,
  company: 1, schooloffice: 1, affiliation: 1, schooluniversitycompany: 1,
  schoolorcompany: 1, nameofschoolcompany: 1, schoolcompanyaffiliation: 1,
  schoolworkcompany: 1, schooluniversity: 1
};
var FORM_MEMBER_KEYS = {
  membercardnumber: 1, membercardno: 1, membercard: 1, cardnumber: 1,
  cardno: 1, memberno: 1, membershipcardnumber: 1, oldcard: 1,
  membercardnoifany: 1, membershipcard: 1, cardid: 1, idcard: 1
};
var FORM_SUGGESTION_KEYS = {
  suggestions: 1, suggestion: 1, comments: 1, feedback: 1, remarks: 1,
  suggestionsimprovements: 1, improvements: 1, improvement: 1, commentsimprovements: 1
};
var FORM_STUDENT_NO_KEYS = {
  studentno: 1, studentid: 1, studentnumber: 1
};
var CORE_FORM_CATS = {
  timestamp: 1, name: 1, mobile: 1, email: 1, school: 1, suggestions: 1, memberCard: 1
};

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

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Study Corner')
    .addItem('Set up Study Corner', 'menuSetup')
    .addItem('Show connection code', 'menuConnectionCode')
    .addItem('Edit registration form', 'menuEditForm')
    .addSeparator()
    .addItem('Set form start row', 'menuSetFormStartRow')
    .addItem('Make a new registration form', 'menuSetupNewForm')
    .addToUi();
}

// One click: app tabs, the Form (only when no Form is linked yet), the form trigger and the token.
function menuSetup() {
  var resolved = resolveFormSheet_();
  setupSheetAndForm({ createForm: !resolved.sheet });
  ensureToken_();
  menuConnectionCode();
}

function menuSetupNewForm() {
  var ui = SpreadsheetApp.getUi();
  var ans = ui.alert(
    'Make a new registration form?',
    'The current form keeps its responses but stops feeding the app. Use this only to start over with a fresh form.',
    ui.ButtonSet.YES_NO
  );
  if (ans !== ui.Button.YES) return;
  setupSheetAndForm({ createForm: true, forceNew: true });
  ensureToken_();
  menuConnectionCode();
}

function ensureToken_() {
  var props = PropertiesService.getScriptProperties();
  var token = (props.getProperty('SYNC_TOKEN') || '').trim();
  if (token) return token;
  token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  props.setProperty('SYNC_TOKEN', token);
  return token;
}

function esc_(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function webAppUrl_() {
  try {
    var url = ScriptApp.getService().getUrl() || '';
    return /\/exec$/.test(url) ? url : '';
  } catch (err) {
    return '';
  }
}

function menuConnectionCode() {
  var info = ping_();
  var token = ensureToken_();
  var url = webAppUrl_();
  var trigger = info.hasFormTrigger === true ? 'installed' : info.hasFormTrigger === false ? 'missing (run Set up again)' : 'permission needed';
  var body = url
    ? '<p>Copy this code and paste it in the app: <b>Settings &gt; Sheet &gt; Connection code</b>.</p>' +
      '<textarea id="c" readonly style="width:100%;height:90px;font:13px monospace">' + esc_(url + '#' + token) + '</textarea>' +
      '<p><button onclick="var c=document.getElementById(\'c\');c.select();document.execCommand(\'copy\');this.textContent=\'Copied\'">Copy code</button></p>' +
      '<p style="color:#92400e">Keep this code secret: anyone who has it can read and change this Sheet.</p>'
    : '<p><b>Not deployed yet.</b> In Apps Script click <b>Deploy &gt; New deployment</b>, choose <b>Web app</b>, ' +
      'Execute as <b>Me</b>, Who has access <b>Anyone</b>, then <b>Deploy</b>. Then run <b>Study Corner &gt; Show connection code</b> again.</p>';
  var html = '<div style="font:14px Arial,sans-serif">' + body +
    '<hr><p style="color:#475569">Form tab: ' + esc_(info.formTab || 'none yet') +
    '<br>Form trigger: ' + esc_(trigger) +
    '<br>Start row: ' + esc_(info.formStartRow) + '</p></div>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(460).setHeight(url ? 340 : 240), 'Study Corner connection');
}

function menuEditForm() {
  var ui = SpreadsheetApp.getUi();
  var info = ping_();
  if (!info.formUrl) {
    ui.alert('No registration form yet', 'Run Study Corner > Set up Study Corner first.', ui.ButtonSet.OK);
    return;
  }
  var sheet = resolveFormSheet_().sheet;
  var linked = '';
  try { linked = sheet ? sheet.getFormUrl() || '' : ''; } catch (err) { linked = ''; }
  var editUrl = '';
  try { editUrl = FormApp.openByUrl(linked || info.formUrl).getEditUrl(); } catch (err) { editUrl = ''; }
  var link = editUrl || info.formUrl;
  var html = '<div style="font:14px Arial,sans-serif">' +
    '<p><a href="' + esc_(link) + '" target="_blank">Open the registration form</a></p>' +
    '<p>Change the theme, colors, header image, descriptions and add questions freely. ' +
    'Keep these questions so the app can read them: <b>Full Name</b>, <b>Mobile Number</b>, <b>Email Address</b>, ' +
    '<b>School / Company</b>, <b>Member Card No.</b> (renaming to Name, Contact No., School, Card No. also works).</p>' +
    '<p style="color:#475569">Extra questions stay in the Sheet; the app lists them as ignored columns.</p></div>';
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(460).setHeight(260), 'Edit registration form');
}

function menuSetFormStartRow() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt(
    'Set Form Start Row',
    'Current start row: ' + getFormStartRow_() +
    '\nEnter the first Form response row to import (2 or higher, e.g. 603):',
    ui.ButtonSet.OK_CANCEL
  );
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var n = Math.floor(Number(res.getResponseText().trim()));
  if (!isFinite(n) || n < 2) {
    ui.alert('Invalid Row', 'Please enter a whole number of 2 or higher (row 1 is headers).', ui.ButtonSet.OK);
    return;
  }
  PropertiesService.getScriptProperties().setProperty('FORM_START_ROW', String(n));
  ui.alert('Start Row Updated', 'Form imports will start at row ' + n + ' across all devices.', ui.ButtonSet.OK);
}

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
    if (req.action === 'configure') return json_(configure_(req));
    if (req.action === 'setup') {
      return json_(setupSheetAndForm({
        createForm: !!req.createForm,
        forceNew: !!req.forceNew,
        formTitle: req.formTitle,
        formStartRow: req.formStartRow
      }));
    }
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

function isSyncTab_(name) {
  return Object.prototype.hasOwnProperty.call(TABS, name);
}

function normHeader_(h) {
  return String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function classifyFormHeader_(h) {
  var k = normHeader_(h);
  if (!k) return '';
  if (FORM_NAME_KEYS[k]) return 'name';
  if (FORM_TIMESTAMP_KEYS[k]) return 'timestamp';
  if (FORM_MOBILE_KEYS[k]) return 'mobile';
  if (FORM_EMAIL_KEYS[k]) return 'email';
  if (FORM_SCHOOL_KEYS[k] || k.indexOf('school') >= 0 || k.indexOf('university') >= 0 || k.indexOf('affiliation') >= 0) return 'school';
  if (FORM_STUDENT_NO_KEYS[k]) return 'studentNo';
  if (FORM_MEMBER_KEYS[k] || ((k.indexOf('card') >= 0 || k.indexOf('memberno') >= 0) && k.indexOf('student') < 0)) return 'memberCard';
  if (FORM_SUGGESTION_KEYS[k] || k.indexOf('suggest') >= 0 || k.indexOf('improv') >= 0 || k.indexOf('feedback') >= 0 || k.indexOf('comment') >= 0 || k.indexOf('remark') >= 0) return 'suggestions';
  return '';
}

function analyzeFormHeaders_(sheet) {
  var cols = sheet.getLastColumn();
  if (cols < 1) return { score: 0, heuristic: false };
  var head = sheet.getRange(1, 1, 1, cols).getValues()[0];
  var seen = {};
  for (var i = 0; i < head.length; i++) {
    var cat = classifyFormHeader_(head[i]);
    if (cat) seen[cat] = true;
  }
  var secondary = (seen.timestamp ? 1 : 0) + (seen.mobile ? 1 : 0) + (seen.email ? 1 : 0) + (seen.school ? 1 : 0) + (seen.memberCard ? 1 : 0);
  var total = secondary + (seen.name ? 1 : 0) + (seen.suggestions ? 1 : 0) + (seen.studentNo ? 1 : 0);
  return {
    score: total * 10 + (seen.name ? 2 : 0) + (sheet.getLastRow() > 1 ? 1 : 0),
    heuristic: Boolean(seen.name && secondary >= 2)
  };
}

function pickBestSheet_(sheets) {
  if (!sheets.length) return null;
  if (sheets.length === 1) return sheets[0];
  var best = sheets[0];
  var bestScore = analyzeFormHeaders_(best).score;
  for (var i = 1; i < sheets.length; i++) {
    var score = analyzeFormHeaders_(sheets[i]).score;
    if (score > bestScore) {
      best = sheets[i];
      bestScore = score;
    }
  }
  return best;
}

function resolveFormSheet_(ss) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  var override = (PropertiesService.getScriptProperties().getProperty('FORM_TAB') || '').trim();
  if (override) {
    var byProp = ss.getSheetByName(override);
    if (byProp) return { sheet: byProp, name: byProp.getName(), source: 'property' };
    return { sheet: null, name: null, source: 'property_missing' };
  }

  var nonSync = ss.getSheets().filter(function (s) { return !isSyncTab_(s.getName()); });

  var linked = nonSync.filter(function (s) {
    try { return Boolean(s.getFormUrl()); } catch (err) { return false; }
  });
  if (linked.length) {
    var bestLinked = pickBestSheet_(linked);
    return { sheet: bestLinked, name: bestLinked.getName(), source: 'form_url' };
  }

  var exactKnown = nonSync.filter(function (s) { return KNOWN_FORM_TABS[s.getName()]; });
  if (exactKnown.length) {
    var bestExact = pickBestSheet_(exactKnown);
    return { sheet: bestExact, name: bestExact.getName(), source: 'localized_name' };
  }

  var regexKnown = nonSync.filter(function (s) { return KNOWN_FORM_RE.test(s.getName().trim()); });
  if (regexKnown.length) {
    var bestRegex = pickBestSheet_(regexKnown);
    return { sheet: bestRegex, name: bestRegex.getName(), source: 'localized_name' };
  }

  var heuristicMatches = nonSync.filter(function (s) { return analyzeFormHeaders_(s).heuristic; });
  if (heuristicMatches.length) {
    var bestHeuristic = pickBestSheet_(heuristicMatches);
    return { sheet: bestHeuristic, name: bestHeuristic.getName(), source: 'header_heuristic' };
  }

  return { sheet: null, name: null, source: 'none' };
}

function getFormStartRow_() {
  var raw = PropertiesService.getScriptProperties().getProperty('FORM_START_ROW');
  var n = Math.floor(Number(raw));
  return isFinite(n) && n >= 2 ? n : 2;
}

function applyFormStartRow_(props, val) {
  if (val === undefined || val === null || val === '') return false;
  var n = Math.floor(Number(val));
  if (!isFinite(n) || n <= 1) props.deleteProperty('FORM_START_ROW');
  else props.setProperty('FORM_START_ROW', String(n));
  return true;
}

function hasFormTrigger_(ss) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  try {
    var triggers = ScriptApp.getProjectTriggers();
    for (var i = 0; i < triggers.length; i++) {
      var t = triggers[i];
      if (
        t.getHandlerFunction() === 'onFormSubmit' &&
        t.getEventType() === ScriptApp.EventType.ON_FORM_SUBMIT &&
        t.getTriggerSource() === ScriptApp.TriggerSource.SPREADSHEETS &&
        (!t.getTriggerSourceId || t.getTriggerSourceId() === ss.getId())
      ) {
        return true;
      }
    }
    return false;
  } catch (err) {
    return null;
  }
}

function ensureFormTrigger_(ss) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  if (hasFormTrigger_(ss) === true) return;
  ScriptApp.newTrigger('onFormSubmit').forSpreadsheet(ss).onFormSubmit().create();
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
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tabs = ss.getSheets().map(function (s) { return s.getName(); });
  var resolved = resolveFormSheet_(ss);
  var props = PropertiesService.getScriptProperties();
  var sheetFormUrl = null;
  if (resolved.sheet) {
    try { sheetFormUrl = resolved.sheet.getFormUrl() || null; } catch (err) { sheetFormUrl = null; }
  }
  var formUrl = (props.getProperty('FORM_URL') || '').trim() || sheetFormUrl || null;
  return {
    ok: true,
    serverTime: new Date().toISOString(),
    tabs: tabs,
    formTab: resolved.sheet ? resolved.name : null,
    formTabSource: resolved.source,
    formUrl: formUrl,
    formStartRow: getFormStartRow_(),
    hasFormTrigger: hasFormTrigger_(ss)
  };
}

function configure_(req) {
  var props = PropertiesService.getScriptProperties();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (typeof req.formTab === 'string') {
    var prevTab = (props.getProperty('FORM_TAB') || '').trim();
    var ft = req.formTab.trim();
    if (!ft) {
      props.deleteProperty('FORM_TAB');
      props.deleteProperty('FORM_URL');
    } else {
      var target = ss.getSheetByName(ft);
      if (!target) throw new Error('Form tab not found: ' + ft);
      if (isSyncTab_(target.getName())) throw new Error('Cannot use sync tab as form tab: ' + ft);
      props.setProperty('FORM_TAB', target.getName());
      if (ft !== prevTab) props.deleteProperty('FORM_URL');
    }
  }
  applyFormStartRow_(props, req.formStartRow);
  return ping_();
}

function setupSheetAndForm(opts) {
  opts = opts || {};
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var props = PropertiesService.getScriptProperties();

    Object.keys(TABS).forEach(function (tab) {
      openTab_(tab, tabDef_(tab));
    });

    var resolved = resolveFormSheet_(ss);
    var sheetFormUrl = null;
    if (resolved.sheet) {
      try { sheetFormUrl = resolved.sheet.getFormUrl() || null; } catch (err) { sheetFormUrl = null; }
    }
    var existingFormUrl = (props.getProperty('FORM_URL') || '').trim() || sheetFormUrl || null;

    var didCreateForm = false;
    if (opts.createForm && (!resolved.sheet || !existingFormUrl || opts.forceNew)) {
      var title = typeof opts.formTitle === 'string' && opts.formTitle.trim()
        ? opts.formTitle.trim()
        : 'Study Corner Registration';
      var beforeIds = {};
      ss.getSheets().forEach(function (s) { beforeIds[s.getSheetId()] = true; });

      var form = FormApp.create(title);
      form.setCollectEmail(false);
      form.setLimitOneResponsePerUser(false);
      form.setAllowResponseEdits(false);
      form.addTextItem().setTitle('Full Name').setRequired(true);
      form.addTextItem().setTitle('Mobile Number').setHelpText('Format: 09XXXXXXXXX').setRequired(true);
      form.addTextItem().setTitle('Email Address').setRequired(false);
      form.addTextItem().setTitle('School / Company').setRequired(false);
      form.addParagraphTextItem().setTitle('Suggestions / Improvements').setRequired(false);
      form.addTextItem().setTitle('Member Card No.').setHelpText('Leave blank if non-member').setRequired(false);

      form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
      SpreadsheetApp.flush();

      var formUrl = form.getPublishedUrl();
      var sheets = ss.getSheets();
      var newSheet = null;
      var i;
      for (i = 0; i < sheets.length; i++) {
        if (!beforeIds[sheets[i].getSheetId()] && !isSyncTab_(sheets[i].getName())) {
          newSheet = sheets[i];
          try { if (sheets[i].getFormUrl()) break; } catch (err) {}
        }
      }
      if (!newSheet) {
        for (i = 0; i < sheets.length; i++) {
          if (!isSyncTab_(sheets[i].getName())) {
            try {
              if (sheets[i].getFormUrl() === formUrl) {
                newSheet = sheets[i];
                break;
              }
            } catch (err) {}
          }
        }
      }
      if (!newSheet) throw new Error('Created registration form but could not find its response tab');

      formatFormTextCols_(newSheet);
      props.setProperty('FORM_TAB', newSheet.getName());
      props.setProperty('FORM_URL', formUrl);
      didCreateForm = true;
    } else if (resolved.sheet) {
      formatFormTextCols_(resolved.sheet);
    }

    ensureFormTrigger_(ss);
    if (!applyFormStartRow_(props, opts.formStartRow) && didCreateForm) {
      props.deleteProperty('FORM_START_ROW');
    }
    SpreadsheetApp.flush();
    return ping_();
  } finally {
    lock.releaseLock();
  }
}

function preview_(req) {
  var tab = req.tab === undefined || req.tab === null ? '' : String(req.tab);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var resolved = resolveFormSheet_(ss);
  var sheet = null;
  var resolvedTab = null;

  if (tab === '__FORM__') {
    sheet = resolved.sheet;
    resolvedTab = sheet ? sheet.getName() : null;
  } else if (resolved.sheet && tab === resolved.name) {
    sheet = resolved.sheet;
    resolvedTab = resolved.name;
  } else if (tab === DEFAULT_FORM_TAB) {
    sheet = ss.getSheetByName(DEFAULT_FORM_TAB) || resolved.sheet;
    resolvedTab = sheet ? sheet.getName() : null;
  } else if (isSyncTab_(tab)) {
    sheet = ss.getSheetByName(tab);
    resolvedTab = tab;
  } else if (tab && ss.getSheetByName(tab)) {
    sheet = ss.getSheetByName(tab);
    resolvedTab = sheet.getName();
  } else {
    throw new Error('unknown tab');
  }

  var limit = Math.min(Math.max(Math.floor(Number(req.limit)) || 50, 1), 50);
  if (!sheet || sheet.getLastColumn() < 1) return { ok: true, headers: [], rows: [], resolvedTab: resolvedTab };
  var cols = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, cols).getValues()[0].map(String);
  var count = Math.min(limit, sheet.getLastRow() - 1);
  var rows = count < 1 ? [] : sheet.getRange(sheet.getLastRow() - count + 1, 1, count, cols).getValues();
  return {
    ok: true,
    headers: headers,
    rows: rows.map(function (r) {
      return r.map(function (v) { return v instanceof Date ? v.toISOString() : String(v); });
    }),
    resolvedTab: resolvedTab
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
  var reqAfter = Math.max(1, Math.floor(Number(req.sinceRow)) || 1);
  var minAfter = Math.max(1, getFormStartRow_() - 1);
  return { ok: true, serverTime: serverTime, rows: out, formRows: formRows_(Math.max(reqAfter, minAfter)) };
}

function isBlankCell_(v) {
  if (v === null || v === undefined || v === '') return true;
  if (v instanceof Date) return false;
  return String(v).trim() === '';
}

function formRows_(afterRow) {
  var sheet = resolveFormSheet_().sheet;
  if (!sheet || sheet.getLastRow() <= afterRow || sheet.getLastColumn() < 1) return [];
  var head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  var coreCols = [];
  var allCols = [];
  head.forEach(function (h, i) {
    if (!h) return;
    allCols.push(i);
    if (CORE_FORM_CATS[classifyFormHeader_(h)]) coreCols.push(i);
  });
  var checkCols = coreCols.length ? coreCols : allCols;
  var first = Math.max(2, afterRow + 1);
  if (sheet.getLastRow() < first) return [];
  var data = sheet.getRange(first, 1, sheet.getLastRow() - first + 1, head.length).getValues();
  var out = [];
  data.forEach(function (r, n) {
    var hasValue = false;
    for (var k = 0; k < checkCols.length; k++) {
      if (!isBlankCell_(r[checkCols[k]])) {
        hasValue = true;
        break;
      }
    }
    if (!hasValue) return;
    var o = { _row: first + n };
    head.forEach(function (h, i) {
      if (h) o[h] = r[i] instanceof Date ? r[i].toISOString() : r[i];
    });
    out.push(o);
  });
  return out;
}

function findStudentNoCol_(head) {
  for (var i = 0; i < head.length; i++) {
    if (FORM_STUDENT_NO_KEYS[normHeader_(head[i])]) return i;
  }
  return -1;
}

function formatFormTextCols_(sheet) {
  studentNoCol_(sheet);
  if (sheet.getMaxRows() <= 1 || sheet.getLastColumn() < 1) return;
  var head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  head.forEach(function (h, i) {
    var cat = classifyFormHeader_(h);
    if (cat === 'mobile' || cat === 'studentNo') {
      sheet.getRange(2, i + 1, sheet.getMaxRows() - 1, 1).setNumberFormat('@');
    }
  });
}

function studentNoCol_(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var head = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  var i = findStudentNoCol_(head);
  if (i >= 0) return i + 1;
  var col = head.length + 1;
  if (head.length === 1 && head[0] === '') col = 1;
  sheet.getRange(1, col).setValue(STUDENT_NO_HEADER);
  if (sheet.getMaxRows() > 1) {
    sheet.getRange(2, col, sheet.getMaxRows() - 1, 1).setNumberFormat('@');
  }
  return col;
}

function studentNoFor_(formRow) {
  var fs = resolveFormSheet_().sheet;
  if (fs && typeof formRow === 'number' && formRow >= 2 && formRow === Math.floor(formRow) && formRow <= fs.getLastRow()) {
    var cell = fs.getRange(formRow, studentNoCol_(fs));
    var existing = String(cell.getValue()).trim();
    if (existing) return existing;
    var no = nextStudentNo_();
    cell.setValue(no);
    return no;
  }
  return nextStudentNo_();
}

// Installable trigger: Study Corner menu sets this up automatically, or Triggers > Add Trigger > onFormSubmit > From spreadsheet > On form submit.
function onFormSubmit(e) {
  if (!e || !e.range) return;
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sheet = e.range.getSheet();
    var resolved = resolveFormSheet_();
    if (!resolved.sheet || sheet.getSheetId() !== resolved.sheet.getSheetId()) return;
    if (e.range.getRow() < getFormStartRow_()) return;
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
  var pairs = [
    [ss.getSheetByName('Students'), 'exact_studentNo'],
    [resolveFormSheet_(ss).sheet, 'form_studentNo']
  ];
  pairs.forEach(function (p) {
    var sheet = p[0];
    if (!sheet || sheet.getLastRow() < 2) return;
    var head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
    var c = p[1] === 'exact_studentNo' ? head.indexOf('studentNo') : findStudentNoCol_(head);
    if (c < 0) return;
    sheet.getRange(2, c + 1, sheet.getLastRow() - 1, 1).getValues().forEach(function (r) {
      var m = /^SC-(\d{5,})-/.exec(String(r[0]));
      if (m) max = Math.max(max, Number(m[1]));
    });
  });
  return max;
}
