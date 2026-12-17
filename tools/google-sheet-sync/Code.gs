/**
 * YEP egg basket: sync the member list from this Google Sheet to the draw tool.
 *
 * Sheet layout (first tab): column A = full name, column B = company email,
 * column C = team (optional). Rows whose column B has no "@" are skipped, so a
 * header row is fine.
 *
 * The operator PIN is asked once and kept in this user's private script properties
 * (other editors of the sheet cannot read it). Use "Forget saved PIN" to remove it.
 * UI text lives in Strings.gs.
 */

// Public values, the same ones the web app uses. Not secrets.
var YEP_SUPABASE_URL = 'https://oonmnkmcvkryyvjccetd.supabase.co';
var YEP_PUBLISHABLE_KEY = 'sb_publishable_04Kj5ISSvogQ7povI3C76A_mVQ39KAX';
var PIN_PROPERTY = 'YEP_OPERATOR_PIN';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu(YEP_STRINGS.menu)
    .addItem(YEP_STRINGS.menuSync, 'yepSyncMembers')
    .addItem(YEP_STRINGS.menuForgetPin, 'yepForgetPin')
    .addToUi();
}

function yepFormat(template, vars) {
  return template.replace(/\{(\w+)\}/g, function (match, name) {
    return vars && vars[name] !== undefined ? String(vars[name]) : match;
  });
}

// Reads the member rows from the first tab. Returns { members, sheetRows, emptyNames }:
// sheetRows[i] is the sheet row number of members[i].
function yepReadMembers() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  var values = sheet.getDataRange().getDisplayValues();
  var members = [];
  var sheetRows = [];
  var emptyNames = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var email = String(row[1] || '').trim().toLowerCase();
    if (email.indexOf('@') < 0) {
      continue;
    }
    var name = String(row[0] || '').trim();
    if (!name) {
      emptyNames.push(i + 1);
      continue;
    }
    members.push({ name: name, email: email, team: String(row[2] || '').trim() });
    sheetRows.push(i + 1);
  }
  return { members: members, sheetRows: sheetRows, emptyNames: emptyNames };
}

function yepGetPin(ui) {
  var props = PropertiesService.getUserProperties();
  var pin = props.getProperty(PIN_PROPERTY);
  if (pin) {
    return pin;
  }
  var answer = ui.prompt(YEP_STRINGS.pinTitle, YEP_STRINGS.pinPrompt, ui.ButtonSet.OK_CANCEL);
  if (answer.getSelectedButton() !== ui.Button.OK) {
    return null;
  }
  pin = answer.getResponseText().trim();
  if (!pin) {
    return null;
  }
  props.setProperty(PIN_PROPERTY, pin);
  return pin;
}

function yepCallSync(pin, members) {
  var response = UrlFetchApp.fetch(YEP_SUPABASE_URL + '/rest/v1/rpc/yep_admin_sync_members', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: YEP_PUBLISHABLE_KEY },
    payload: JSON.stringify({ p_pin: pin, p_members: members }),
    muteHttpExceptions: true,
  });
  var code = response.getResponseCode();
  if (code < 200 || code >= 300) {
    return { error: 'HTTP', detail: code };
  }
  return JSON.parse(response.getContentText());
}

function yepErrorText(result, sheetRows) {
  var detail = result.detail;
  if (result.error === 'INVALID_MEMBERS' && Array.isArray(detail)) {
    // The server counts positions in the list sent; show sheet row numbers instead.
    detail = detail.map(function (position) {
      return sheetRows[position - 1] || position;
    });
  }
  var template = YEP_STRINGS['err_' + result.error];
  if (!template) {
    return yepFormat(YEP_STRINGS.err_UNKNOWN, { detail: result.error });
  }
  detail = Array.isArray(detail) ? detail.join(', ') : detail;
  return yepFormat(template, { detail: detail === undefined ? '' : detail });
}

function yepSyncMembers() {
  var ui = SpreadsheetApp.getUi();
  var read = yepReadMembers();
  if (read.emptyNames.length) {
    ui.alert(YEP_STRINGS.title, yepFormat(YEP_STRINGS.emptyNames, { rows: read.emptyNames.join(', ') }), ui.ButtonSet.OK);
    return;
  }
  if (!read.members.length) {
    ui.alert(YEP_STRINGS.title, YEP_STRINGS.noRows, ui.ButtonSet.OK);
    return;
  }
  var ok = ui.alert(
    YEP_STRINGS.title,
    yepFormat(YEP_STRINGS.confirm, { n: read.members.length }),
    ui.ButtonSet.OK_CANCEL
  );
  if (ok !== ui.Button.OK) {
    return;
  }
  var pin = yepGetPin(ui);
  if (!pin) {
    return;
  }
  var result;
  try {
    result = yepCallSync(pin, read.members);
  } catch (e) {
    ui.alert(YEP_STRINGS.title, YEP_STRINGS.err_NETWORK, ui.ButtonSet.OK);
    return;
  }
  if (result && result.error) {
    if (result.error === 'BAD_PIN') {
      PropertiesService.getUserProperties().deleteProperty(PIN_PROPERTY);
    }
    ui.alert(YEP_STRINGS.title, yepErrorText(result, read.sheetRows), ui.ButtonSet.OK);
    return;
  }
  ui.alert(
    YEP_STRINGS.title,
    yepFormat(YEP_STRINGS.done, {
      total: result.members,
      added: result.added,
      updated: result.updated,
      removed: result.removed,
    }),
    ui.ButtonSet.OK
  );
}

function yepForgetPin() {
  PropertiesService.getUserProperties().deleteProperty(PIN_PROPERTY);
  SpreadsheetApp.getUi().alert(YEP_STRINGS.title, YEP_STRINGS.pinForgotten, SpreadsheetApp.getUi().ButtonSet.OK);
}
