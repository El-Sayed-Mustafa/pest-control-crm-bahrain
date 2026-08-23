/**
 * Run this function once from the Apps Script editor as the project owner.
 * It does not send email or create calendar events. It only touches every
 * Google service used by the CRM so Google can show the complete OAuth screen.
 */
function authorizeCrmServices() {
  var result = {
    spreadsheetId: SpreadsheetApp.getActiveSpreadsheet().getId(),
    driveRootId: DriveApp.getRootFolder().getId(),
    calendarName: CalendarApp.getDefaultCalendar().getName(),
    remainingMailQuota: MailApp.getRemainingDailyQuota(),
    effectiveUser: Session.getEffectiveUser().getEmail(),
    timezone: Session.getScriptTimeZone()
  };

  console.log(JSON.stringify(result));
  return result;
}

/**
 * Run this once from the Apps Script editor after enabling WhatsApp Leads sync.
 * It calls an external URL directly, so Google shows the required
 * script.external_request permission screen.
 */
function authorizeGreenApiAccess() {
  var response = UrlFetchApp.fetch('https://api.green-api.com', {
    method: 'get',
    muteHttpExceptions: true
  });
  var message = 'External request permission is active. Response code: ' + response.getResponseCode();
  console.log(message);
  return message;
}
