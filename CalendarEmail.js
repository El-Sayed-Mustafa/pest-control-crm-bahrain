/** Technician email and Google Calendar integration. */
function getTechnicianPortalUrl_(tech) {
  var base = '';
  try { base = ScriptApp.getService().getUrl() || ''; } catch (e) { base = ''; }
  if (!base) return '';
  return base + (base.indexOf('?') === -1 ? '?' : '&') + CONFIG.TECHNICIAN_PORTAL_PARAM;
}

/** Sends the technician the shared login page from the system account. */
function sendTechnicianPortalEmail(technicianId) {
  return handle_(function () {
    var tech = findTechnicianById_(technicianId);
    if (!tech) return err_('Technician not found.');
    if (!str_(tech.email)) return err_('Add the technician email first.');
    if (!isAllowed_(tech.status, BOOKABLE_TECH_STATUSES)) {
      return err_('The technician must be Active before sending the email.');
    }

    var portal = getTechnicianPortalUrl_(tech);
    if (!portal) return err_('Deploy the web app first to create the technician portal link.');

    var subject = 'رابط بوابة الفني - ' + CONFIG.APP_NAME;
    var body = [
      'مرحباً ' + tech.name + '،',
      '',
      'يمكنك فتح بوابة الفني الخاصة بك من الرابط التالي:',
      portal,
      '',
      'استخدم كود الفني وكلمة المرور المسجلين في النظام للدخول.'
    ].join('\n');
    var html = '' +
      '<div dir="rtl" style="font-family:Arial,Tahoma,sans-serif;max-width:620px;color:#17201f;text-align:right">' +
      '<div style="background:#0e4f4a;color:#fff;padding:18px 22px;border-radius:12px 12px 0 0">' +
      '<div style="font-size:22px;font-weight:700">بوابة الفني</div></div>' +
      '<div style="border:1px solid #dce2e1;border-top:0;padding:22px;border-radius:0 0 12px 12px">' +
      '<p>مرحباً <strong>' + escapeHtml_(tech.name) + '</strong>،</p>' +
      '<p>اضغط على الزر التالي لفتح بوابة الفني الخاصة بك:</p>' +
      '<p style="margin:22px 0"><a href="' + escapeHtml_(portal) + '" style="display:inline-block;background:#0e4f4a;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;font-weight:700">فتح بوابة الفني</a></p>' +
      '<p style="color:#66716f;font-size:12px">استخدم كود الفني وكلمة المرور المسجلين في النظام للدخول.</p>' +
      '</div></div>';

    MailApp.sendEmail({
      to: tech.email,
      subject: subject,
      body: body,
      htmlBody: html,
      name: CONFIG.APP_NAME
    });
    return ok_('Email sent successfully to ' + tech.email + '.', { email: tech.email });
  });
}

function appointmentDateTime_(dateStr, timeStr) {
  var d = normalizeDate_(dateStr).split('-');
  var t = normalizeTime_(timeStr).split(':');
  return new Date(Number(d[0]), Number(d[1]) - 1, Number(d[2]), Number(t[0]), Number(t[1]), 0, 0);
}

function getDispatchCalendar_() {
  if (str_(CONFIG.CALENDAR_ID)) {
    var cal = CalendarApp.getCalendarById(str_(CONFIG.CALENDAR_ID));
    if (!cal) throw new Error('The configured Google Calendar could not be opened.');
    return cal;
  }
  return CalendarApp.getDefaultCalendar();
}

function appointmentStatusArabic_(status) {
  var map = {
    'Scheduled': 'مجدول',
    'Confirmed': 'مؤكد',
    'In Progress': 'جاري التنفيذ',
    'Completed': 'مكتمل',
    'Cancelled': 'ملغي',
    'No Show': 'العميل غير متاح'
  };
  return map[str_(status)] || str_(status);
}

function buildAppointmentDetails_(appointment, customer, tech) {
  var portal = getTechnicianPortalUrl_(tech);
  var address = str_(appointment.address) || str_(customer && customer['Address']);
  var maps = str_(appointment.mapsLink) || customerMapsLink_(customer && customer['Google Maps Link'], address, customer && customer['Area']);
  var lines = [
    'رقم الموعد: ' + appointment.appointmentId,
    'العميل: ' + appointment.customerName,
    'الهاتف: ' + appointment.phone,
    'الخدمة: ' + appointment.serviceType,
    'التاريخ: ' + appointment.appointmentDate,
    'الوقت: ' + appointment.startTime + ' - ' + appointment.endTime,
    'الفني: ' + appointment.technician,
    'العنوان: ' + address,
    'رابط الخريطة: ' + maps,
    'ملاحظات المكتب: ' + (appointment.notes || '-')
  ];
  if (portal) lines.push('بوابة الفني: ' + portal);
  return lines.join('\n');
}

function appointmentEmailHtml_(appointment, customer, tech) {
  var portal = getTechnicianPortalUrl_(tech);
  var address = str_(appointment.address) || str_(customer && customer['Address']);
  var maps = str_(appointment.mapsLink) || customerMapsLink_(customer && customer['Google Maps Link'], address, customer && customer['Area']);
  var button = portal
    ? '<a href="' + escapeHtml_(portal) + '" style="display:inline-block;background:#0e4f4a;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;font-weight:700">فتح بوابة الفني</a>'
    : '';
  return '' +
    '<div dir="rtl" style="font-family:Arial,Tahoma,sans-serif;max-width:620px;color:#17201f;text-align:right">' +
    '<div style="background:#0e4f4a;color:#fff;padding:18px 22px;border-radius:12px 12px 0 0">' +
    '<div style="font-size:12px;opacity:.82">موعد جديد</div>' +
    '<div style="font-size:22px;font-weight:700;margin-top:4px">' + escapeHtml_(appointment.serviceType) + '</div></div>' +
    '<div style="border:1px solid #dce2e1;border-top:0;padding:22px;border-radius:0 0 12px 12px">' +
    '<table dir="rtl" style="border-collapse:collapse;width:100%;font-size:14px;text-align:right">' +
    rowHtml_('رقم الموعد', appointment.appointmentId) +
    rowHtml_('العميل', appointment.customerName) +
    rowHtml_('الهاتف', appointment.phone) +
    rowHtml_('التاريخ', appointment.appointmentDate) +
    rowHtml_('الوقت', appointment.startTime + ' - ' + appointment.endTime) +
    rowHtml_('العنوان', address) +
    rowHtml_('ملاحظات المكتب', appointment.notes || '-') +
    '</table>' +
    (maps ? '<p style="margin:18px 0"><a href="' + escapeHtml_(maps) + '">فتح العنوان في خرائط Google</a></p>' : '') +
    button +
    '<p style="margin-top:18px;color:#66716f;font-size:12px">سجل الدخول بكود الفني وكلمة المرور المسجلين في النظام.</p>' +
    '<p style="margin-top:8px;color:#66716f;font-size:12px">جميع المواعيد حسب توقيت البحرين.</p>' +
    '</div></div>';
}

function rowHtml_(label, value) {
  return '<tr><td style="padding:7px 0 7px 10px;color:#66716f;width:125px;vertical-align:top">' +
    escapeHtml_(label) + '</td><td style="padding:7px 0;font-weight:600">' +
    escapeHtml_(value || '-') + '</td></tr>';
}

/** Called after a booking has been committed. */
function notifyTechnicianForAppointment_(appointmentId) {
  var row = findAppointmentRow_(appointmentId);
  if (!row) return { email: false, calendar: false, recipient: '', message: 'Appointment not found.' };
  var appointment = toAppointmentDto_(row);
  var tech = findTechnician_(appointment.technician);
  var customer = findCustomerRow_(appointment.customerId);
  var statuses = [];
  var eventId = str_(row['Calendar Event ID']);
  var emailSent = false;
  var calendarMade = false;

  if (!tech || !tech.email) {
    statuses.push('Technician email missing');
    updateRow_(SHEETS.APPOINTMENTS, row._row, { 'Notification Status': statuses.join(' | ') });
    return { email: false, calendar: false, recipient: '', message: statuses.join(' | ') };
  }

  if (CONFIG.CREATE_CALENDAR_EVENTS && !eventId) {
    try {
      var title = appointment.customerName + ' - ' + appointment.serviceType;
      var event = getDispatchCalendar_().createEvent(
        title,
        appointmentDateTime_(appointment.appointmentDate, appointment.startTime),
        appointmentDateTime_(appointment.appointmentDate, appointment.endTime),
        {
          description: buildAppointmentDetails_(appointment, customer, tech),
          location: appointment.address || str_(customer && customer['Address']),
          guests: tech.email,
          sendInvites: true
        }
      );
      event.addPopupReminder(60);
      eventId = event.getId();
      calendarMade = true;
      statuses.push('Calendar invite sent');
    } catch (e) {
      statuses.push('Calendar failed: ' + String(e && e.message ? e.message : e));
    }
  }

  if (CONFIG.SEND_TECHNICIAN_EMAILS) {
    try {
      MailApp.sendEmail({
        to: tech.email,
        subject: 'موعد جديد ' + appointment.appointmentId + ' - ' + appointment.appointmentDate + ' ' + appointment.startTime,
        body: buildAppointmentDetails_(appointment, customer, tech),
        htmlBody: appointmentEmailHtml_(appointment, customer, tech),
        name: CONFIG.APP_NAME
      });
      emailSent = true;
      statuses.push('Details emailed');
    } catch (e2) {
      statuses.push('Email failed: ' + String(e2 && e2.message ? e2.message : e2));
    }
  }

  updateRow_(SHEETS.APPOINTMENTS, row._row, {
    'Calendar Event ID': eventId,
    'Notification Status': statuses.join(' | ')
  });
  return { email: emailSent, calendar: calendarMade, recipient: tech.email, message: statuses.join(' | ') };
}

function syncAppointmentCalendarStatus_(appointmentId, status) {
  var row = findAppointmentRow_(appointmentId);
  if (!row) return;
  var eventId = str_(row['Calendar Event ID']);
  if (!eventId || !CONFIG.CREATE_CALENDAR_EVENTS) return;
  try {
    var event = getDispatchCalendar_().getEventById(eventId);
    if (!event) return;
    if (sameText_(status, 'Cancelled')) {
      event.deleteEvent();
      updateRow_(SHEETS.APPOINTMENTS, row._row, {
        'Calendar Event ID': '',
        'Notification Status': 'Calendar event cancelled'
      });
      return;
    }
    var a = toAppointmentDto_(row);
    event.setTitle('[' + appointmentStatusArabic_(status) + '] ' + a.customerName + ' - ' + a.serviceType);
  } catch (e) {
    Logger.log('Calendar status sync failed: ' + e);
  }
}

/** Recreates the calendar invite after date, time, customer or crew changes. */
function resyncAppointmentNotification_(appointmentId) {
  var row = findAppointmentRow_(appointmentId);
  if (!row) return { email: false, calendar: false, recipient: '', message: 'Appointment not found.' };
  var eventId = str_(row['Calendar Event ID']);
  if (eventId && CONFIG.CREATE_CALENDAR_EVENTS) {
    try {
      var event = getDispatchCalendar_().getEventById(eventId);
      if (event) event.deleteEvent();
    } catch (e) {
      Logger.log('Old calendar event could not be removed: ' + e);
    }
  }
  updateRow_(SHEETS.APPOINTMENTS, row._row, { 'Calendar Event ID': '' });
  row = findAppointmentRow_(appointmentId);
  if (!row) return { email: false, calendar: false, recipient: '', message: 'Appointment not found after update.' };
  if (!str_(row['Technician/Vehicle'])) {
    updateRow_(SHEETS.APPOINTMENTS, row._row, { 'Notification Status': 'Unassigned appointment' });
    return { email: false, calendar: false, recipient: '', message: 'Appointment saved without a technician.' };
  }
  return notifyTechnicianForAppointment_(appointmentId);
}
