/**
 * ============================================================================
 *  SERVICE CRM — CalendarView.gs
 * ----------------------------------------------------------------------------
 *  Rebuilds the Calendar_View tab: a printable snapshot of the schedule,
 *  grouped by date and then by crew.
 *
 *  This tab is generated, never edited — anything typed into it is wiped the
 *  next time an appointment is saved, so the sheet carries a warning-only
 *  protection that says exactly that when someone starts typing.
 *
 *  The live board lives in the web app. This tab exists so the office can
 *  print tomorrow's run sheet, or hand a crew a paper copy for the basement
 *  where the phone signal gives up.
 *
 *  It covers a window around today (CONFIG.CALENDAR_VIEW_PAST_DAYS and
 *  CALENDAR_VIEW_FUTURE_DAYS) rather than all history, so it is still
 *  readable in year three.
 * ============================================================================
 */

/** Colours used only by this tab. */
var CV_COLORS_ = {
  BAND_BG: '#12181c',
  BAND_TEXT: '#ffffff',
  TODAY_BG: '#0e4f4a',
  SHADE_BG: '#f1f4f3',
  CANCELLED_TEXT: '#8a9099',
  EMPTY_TEXT: '#5b6470'
};

var CV_PROTECTION_NAME_ = 'Calendar_View is generated automatically';

/**
 * Regenerates the whole Calendar_View tab.
 * Runs automatically after every booking, status change and visit report,
 * and is also on the CRM menu if the tab ever looks stale.
 */
function rebuildCalendarView() {
  return handle_(function () {
    var sheet = ss_().getSheetByName(SHEETS.CALENDAR_VIEW);
    if (!sheet) return err_('The Calendar_View tab is missing. Run CRM > Set up the spreadsheet.');

    var headers = HEADERS[SHEETS.CALENDAR_VIEW];
    var width = headers.length;

    var today = todayStr_();
    var from = addDaysStr_(today, -CONFIG.CALENDAR_VIEW_PAST_DAYS);
    var to = addDaysStr_(today, CONFIG.CALENDAR_VIEW_FUTURE_DAYS);

    var appointments = readTable_(SHEETS.APPOINTMENTS).rows
      .map(toAppointmentDto_)
      .filter(function (a) { return a.appointmentDate >= from && a.appointmentDate <= to; });

    /* ---- Group: date -> crew -> time ------------------------------------ */
    var byDate = {};
    var dates = [];
    appointments.forEach(function (a) {
      if (!byDate[a.appointmentDate]) { byDate[a.appointmentDate] = []; dates.push(a.appointmentDate); }
      byDate[a.appointmentDate].push(a);
    });
    dates.sort();
    dates.forEach(function (d) {
      byDate[d].sort(function (x, y) {
        if (!sameText_(x.technician, y.technician)) return x.technician < y.technician ? -1 : 1;
        return x.startMinutes - y.startMinutes;
      });
    });

    /* ---- Build every row in memory, then write once ---------------------- */
    var FIRST_DATA_ROW = 2;
    var rows = [];
    var bandRanges = [];      // date separator rows
    var todayBandRanges = []; // the one band for today, picked out in green
    var shadeRanges = [];     // every second crew block within a day
    var cancelledRanges = []; // struck through

    var r = FIRST_DATA_ROW;

    dates.forEach(function (date) {
      var jobs = byDate[date];

      // The band label sits in column A and overflows across the row. No merged
      // cells: merges make a sheet miserable to sort, filter or copy out of.
      rows.push(prefixRow_(
        dayNameOf_(date) + ', ' + date +
        (date === today ? '   \u2190  TODAY' : '') +
        '        ' + jobs.length + (jobs.length === 1 ? ' job' : ' jobs'),
        width
      ));
      (date === today ? todayBandRanges : bandRanges).push(rowA1_(r, width));
      r++;

      var lastTech = null, shade = false;
      jobs.forEach(function (a) {
        if (!sameText_(a.technician, lastTech)) { shade = !shade; lastTech = a.technician; }

        rows.push([
          a.appointmentDate,
          dayNameOf_(a.appointmentDate),
          a.technician,
          a.startTime + ' \u2013 ' + a.endTime,
          a.customerName,
          a.phone,
          a.serviceType,
          a.price,
          a.paymentStatus,
          a.appointmentStatus,
          a.appointmentId
        ]);

        if (shade) shadeRanges.push(rowA1_(r, width));
        if (isAllowed_(a.appointmentStatus, NON_BLOCKING_STATUSES)) cancelledRanges.push(rowA1_(r, width));
        r++;
      });
    });

    /* ---- Wipe the old snapshot ------------------------------------------ */
    var maxRows = sheet.getMaxRows();
    if (maxRows >= FIRST_DATA_ROW) {
      sheet.getRange(FIRST_DATA_ROW, 1, maxRows - FIRST_DATA_ROW + 1, width)
        .clearContent()
        .setBackground(null)
        .setFontColor(null)
        .setFontWeight('normal')
        .setFontLine('none');
    }

    stampCalendarView_(sheet, from, to, appointments.length);

    if (!rows.length) {
      sheet.getRange(FIRST_DATA_ROW, 1)
        .setValue('No appointments between ' + from + ' and ' + to + '. Book one in the web app.')
        .setFontColor(CV_COLORS_.EMPTY_TEXT);
      return ok_('Calendar_View rebuilt. No appointments in the window.');
    }

    /* ---- Write ----------------------------------------------------------- */
    var needed = FIRST_DATA_ROW + rows.length - 1;
    if (sheet.getMaxRows() < needed) {
      sheet.insertRowsAfter(sheet.getMaxRows(), needed - sheet.getMaxRows());
    }
    sheet.getRange(FIRST_DATA_ROW, 1, rows.length, width).setValues(rows);

    /* ---- Formatting. Range lists keep this to a handful of API calls. ----- */
    if (shadeRanges.length) sheet.getRangeList(shadeRanges).setBackground(CV_COLORS_.SHADE_BG);

    if (bandRanges.length) {
      sheet.getRangeList(bandRanges)
        .setBackground(CV_COLORS_.BAND_BG)
        .setFontColor(CV_COLORS_.BAND_TEXT)
        .setFontWeight('bold');
    }
    if (todayBandRanges.length) {
      sheet.getRangeList(todayBandRanges)
        .setBackground(CV_COLORS_.TODAY_BG)
        .setFontColor(CV_COLORS_.BAND_TEXT)
        .setFontWeight('bold');
    }
    if (cancelledRanges.length) {
      sheet.getRangeList(cancelledRanges)
        .setFontColor(CV_COLORS_.CANCELLED_TEXT)
        .setFontLine('line-through');
    }

    // Reassert the column formats over the rows we just wrote.
    var priceCol = headers.indexOf('Price') + 1;
    if (priceCol > 0) {
      sheet.getRange(FIRST_DATA_ROW, priceCol, rows.length, 1).setNumberFormat(CONFIG.PRICE_FORMAT);
    }
    (TEXT_COLUMNS[SHEETS.CALENDAR_VIEW] || []).forEach(function (h) {
      var c = headers.indexOf(h) + 1;
      if (c > 0) sheet.getRange(FIRST_DATA_ROW, c, rows.length, 1).setNumberFormat('@');
    });

    return ok_('Calendar_View rebuilt: ' + appointments.length + ' appointments across ' +
               dates.length + ' days.');
  });
}

/* --------------------------------------------------------------------------
 *  Private
 * ------------------------------------------------------------------------ */

/**
 * Records when the snapshot was taken, and makes the sheet warn anyone who
 * starts typing in it. Warning-only protection is the right tool here: it does
 * not lock the client out of their own spreadsheet, it just tells them the
 * truth before they waste an afternoon typing into a tab that regenerates.
 */
function stampCalendarView_(sheet, from, to, count) {
  sheet.getRange(1, 1).setNote(
    'Generated automatically — do not edit.\n\n' +
    'Rebuilt: ' + nowStamp_() + '\n' +
    'Window:  ' + from + ' to ' + to + '\n' +
    'Jobs:    ' + count + '\n\n' +
    'Anything typed here is erased the next time an appointment is saved.\n' +
    'Change appointments in the web app, or on the Appointments tab.'
  );
  try { sheet.setTabColor('#5b6470'); } catch (e) { /* older sheets, harmless */ }

  var existing = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].getDescription() === CV_PROTECTION_NAME_) return; // already protected
  }
  sheet.protect().setDescription(CV_PROTECTION_NAME_).setWarningOnly(true);
}

/** A full-width row whose first cell holds `text` and the rest are blank. */
function prefixRow_(text, width) {
  var row = [text];
  for (var i = 1; i < width; i++) row.push('');
  return row;
}

/** "A5:K5" for one full-width row. */
function rowA1_(row, width) {
  return colLetter_(1) + row + ':' + colLetter_(width) + row;
}

/** 1 -> "A", 11 -> "K". */
function colLetter_(n) {
  var s = '';
  while (n > 0) {
    var m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - m) / 26);
  }
  return s;
}
