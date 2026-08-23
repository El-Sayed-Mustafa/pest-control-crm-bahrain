/**
 * GREEN API WhatsApp -> CRM Leads
 * Receives webhook notifications and upserts one row per WhatsApp number.
 */

function handleGreenApiWebhook_(e) {
  return withLock_(function () {
    var key = str_(e.parameter && e.parameter.key);
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || key !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return err_('Invalid Green API webhook key.');
    }

    var raw = str_(e.postData && e.postData.contents);
    if (!raw) return err_('Empty Green API payload.');

    var payload;
    try {
      payload = JSON.parse(raw);
    } catch (parseError) {
      return err_('Invalid Green API JSON payload.');
    }

    var parsed = parseGreenApiLeadPayload_(payload);
    if (!parsed.phone) return ok_('Ignored webhook without customer phone.', { ignored: true });
    if (!isValidLeadPhone_(parsed.phone)) return ok_('Ignored webhook with invalid customer phone.', {
      ignored: true,
      phone: parsed.phone
    });
    if (parsed.isGroup) return ok_('Ignored group chat webhook.', { ignored: true, phone: parsed.phone });

    ensureLeadSheet_();

    var existingCustomer = findCustomerByPhoneDigits_(parsed.phoneDigits);
    var lead = supabasePrimaryEnabledForSheet_(SHEETS.LEADS)
      ? findLeadByPhoneFromSupabase_(parsed.phoneDigits)
      : (function () {
          var rows = readTable_(SHEETS.LEADS).rows;
          for (var i = 0; i < rows.length; i++) {
            if (phoneFieldsMatch_([rows[i]['WhatsApp Number']], parsed.phoneDigits)) return rows[i];
          }
          return null;
        })();

    var now = nowStamp_();
    var displayName = parsed.displayName || parsed.customerName || '';
    var customerName = existingCustomer ? str_(existingCustomer['Customer Name']) : displayName;
    var status = existingCustomer ? 'Existing Customer' : 'New';
    var leadType = parsed.direction === 'Outgoing' ? 'Outbound WhatsApp' : 'Inbound WhatsApp';
    var msgCount = 1;

    if (lead) {
      msgCount = Number(lead['Message Count'] || 0) + 1;
      var currentLeadName = str_(lead['Customer Name']);
      var currentDisplayName = str_(lead['Display Name']);
      var nextLeadName = existingCustomer
        ? customerName
        : (!currentLeadName || isGenericGreenApiName_(currentLeadName) ? customerName : currentLeadName);
      var nextDisplayName = !currentDisplayName || isGenericGreenApiName_(currentDisplayName)
        ? displayName
        : currentDisplayName;
      updateRow_(SHEETS.LEADS, lead._row, {
        'Updated At': now,
        'Customer Name': nextLeadName || currentLeadName,
        'Display Name': nextDisplayName || currentDisplayName,
        'Last Message': parsed.message,
        'Message Type': parsed.messageType,
        'Media Link': parsed.mediaLink || str_(lead['Media Link']),
        'Status': str_(lead['Status']) || status,
        'Lead Type': str_(lead['Lead Type']) || leadType,
        'Existing Customer ID': existingCustomer ? str_(existingCustomer['Customer ID']) : str_(lead['Existing Customer ID']),
        'Last Contact Date': now,
        'Message Count': msgCount,
        'Last Message ID': parsed.messageId,
        'Direction': parsed.direction,
        'WhatsApp Sort': 0,
        'Call Done': str_(lead['Call Done']),
        'Lead Result': str_(lead['Lead Result']),
        'Next Follow-up Date': str_(lead['Next Follow-up Date'])
      });
      return ok_('Lead updated from Green API.', {
        leadId: str_(lead['Lead ID']),
        phone: parsed.phone,
        existingCustomerId: existingCustomer ? str_(existingCustomer['Customer ID']) : ''
      });
    }

    var leadId = generateUniqueId(ID_PREFIX[SHEETS.LEADS], SHEETS.LEADS);
    appendRow_(SHEETS.LEADS, {
      'Lead ID': leadId,
      'Created At': now,
      'Updated At': now,
      'Source': 'WhatsApp - Green API',
      'WhatsApp Number': parsed.phone,
      'Customer Name': customerName,
      'Display Name': displayName,
      'Last Message': parsed.message,
      'Message Type': parsed.messageType,
      'Media Link': parsed.mediaLink,
      'Status': status,
      'Lead Type': leadType,
      'Assigned To': '',
      'Notes': existingCustomer ? 'Matched existing customer automatically.' : '',
      'Existing Customer ID': existingCustomer ? str_(existingCustomer['Customer ID']) : '',
      'Converted Customer ID': '',
      'First Contact Date': now,
      'Last Contact Date': now,
      'Message Count': msgCount,
      'Last Message ID': parsed.messageId,
      'Direction': parsed.direction,
      'WhatsApp Sort': 0,
      'Call Done': 'No',
      'Lead Result': existingCustomer ? 'Existing Customer' : 'New',
      'Next Follow-up Date': '',
      'Lead No': nextLeadNo_()
    });

    return ok_('Lead created from Green API.', {
      leadId: leadId,
      phone: parsed.phone,
      existingCustomerId: existingCustomer ? str_(existingCustomer['Customer ID']) : ''
    });
  });
}

function parseGreenApiLeadPayload_(payload) {
  payload = payload || {};
  var senderData = payload.senderData || {};
  var messageData = payload.messageData || {};
  var typeWebhook = str_(payload.typeWebhook);
  var chatId = str_(senderData.chatId || senderData.sender || payload.chatId);
  var isGroup = /@g\.us$/i.test(chatId);
  var phone = normalizeGreenApiChatPhone_(chatId);
  var phoneDigits = phoneDigits_(phone);
  var direction = /^outgoing/i.test(typeWebhook) ? 'Outgoing' : 'Incoming';
  var messageType = str_(messageData.typeMessage || typeWebhook || 'message');
  var text = '';
  var mediaLink = '';

  if (messageData.textMessageData) {
    text = str_(messageData.textMessageData.textMessage);
  }
  if (!text && messageData.extendedTextMessageData) {
    text = str_(messageData.extendedTextMessageData.text || messageData.extendedTextMessageData.description);
  }
  if (messageData.fileMessageData) {
    mediaLink = str_(messageData.fileMessageData.downloadUrl || messageData.fileMessageData.fileUrl);
    text = text || str_(messageData.fileMessageData.caption || messageData.fileMessageData.fileName || 'Media message');
  }
  if (messageData.imageMessageData) {
    mediaLink = str_(messageData.imageMessageData.downloadUrl || messageData.imageMessageData.fileUrl);
    text = text || str_(messageData.imageMessageData.caption || 'Image message');
  }
  if (messageData.videoMessageData) {
    mediaLink = str_(messageData.videoMessageData.downloadUrl || messageData.videoMessageData.fileUrl);
    text = text || str_(messageData.videoMessageData.caption || 'Video message');
  }
  if (messageData.audioMessageData) {
    mediaLink = str_(messageData.audioMessageData.downloadUrl || messageData.audioMessageData.fileUrl);
    text = text || 'Audio message';
  }
  if (!text) text = str_(messageData.message || payload.message || messageType);

  var contactName = greenApiContactName_(senderData);
  return {
    phone: phone,
    phoneDigits: phoneDigits,
    isGroup: isGroup,
    direction: direction,
    messageType: messageType,
    message: text,
    mediaLink: mediaLink,
    messageId: str_(payload.idMessage || messageData.idMessage),
    customerName: contactName,
    displayName: contactName
  };
}

function isGenericGreenApiName_(value) {
  var s = str_(value).trim().toLowerCase();
  if (!s) return true;
  if (s === 'pest control' || s === 'pest controller' || s === 'pestcontrol') return true;
  if (/^\+?\d{7,15}$/.test(s.replace(/\s+/g, ''))) return true;
  return false;
}

function greenApiContactName_(source) {
  source = source || {};
  var candidates = [
    source.profileName, source.pushName, source.senderContactName,
    source.contactName, source.name, source.chatName, source.senderName,
    source.title, source.displayName
  ];
  if (source.contactInfo) {
    candidates.push(source.contactInfo.profileName, source.contactInfo.pushName,
      source.contactInfo.name, source.contactInfo.contactName);
  }
  for (var i = 0; i < candidates.length; i++) {
    var value = str_(candidates[i]).trim();
    if (value && !isGenericGreenApiName_(value)) return value;
  }
  return '';
}

function normalizeGreenApiChatPhone_(chatId) {
  var s = str_(chatId);
  var local = s.split('@')[0];
  var digits = local.replace(/\D/g, '');
  if (digits.indexOf('00') === 0) digits = digits.slice(2);
  if (digits.length < 7) return '';
  try {
    return normalizePhone_('+' + digits);
  } catch (e) {
    return digits.length >= 7 ? '+' + digits : '';
  }
}

function phoneDigits_(value) {
  return str_(value).replace(/\D/g, '');
}

function isValidLeadPhone_(value) {
  var digits = phoneDigits_(value);
  return digits.length >= 7 && digits.length <= 15 && !/^0+$/.test(digits);
}

function findCustomerByPhoneDigits_(digits) {
  digits = str_(digits);
  if (!digits) return null;
  if (supabasePrimaryEnabledForSheet_(SHEETS.CUSTOMERS)) return findCustomerByPhoneFromSupabase_(digits);
  var rows = readTable_(SHEETS.CUSTOMERS).rows;
  for (var i = 0; i < rows.length; i++) {
    if (phoneFieldsMatch_([rows[i]['Phone'], rows[i]['Secondary Phone']], digits)) return rows[i];
  }
  return null;
}

function ensureLeadSheet_() {
  if (supabasePrimaryEnabledForSheet_(SHEETS.LEADS)) return;
  var ss = ss_();
  var sheet = ss.getSheetByName(SHEETS.LEADS) || ss.insertSheet(SHEETS.LEADS);
  applySheetStructure_(sheet, SHEETS.LEADS);
}

function testGreenApiWebhookSample() {
  var sample = {
    parameter: { greenApiWebhook: '1', key: CONFIG.GREEN_API_WEBHOOK_KEY },
    postData: {
      contents: JSON.stringify({
        typeWebhook: 'incomingMessageReceived',
        idMessage: 'TEST-' + new Date().getTime(),
        senderData: {
          chatId: '97334569454@c.us',
          senderName: 'Green API Test Lead',
          senderContactName: 'Green API Test Lead'
        },
        messageData: {
          typeMessage: 'textMessage',
          textMessageData: { textMessage: 'Test lead from Green API webhook' }
        }
      })
    }
  };
  return handleGreenApiWebhook_(sample);
}

function getLeadsDashboard(filters) {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('leads')) {
      return getLeadsDashboardFromSupabase_(filters || {}, true);
    }
    ensureLeadSheet_();
    var all = readTable_(SHEETS.LEADS).rows.map(toLeadDto_);
    return buildLeadsDashboardResult_(all, filters || {}, true);
  });
}

function buildLeadsDashboardResult_(all, filters, includeAuxiliary) {
  filters = filters || {};
  var q = str_(filters.query).toLowerCase();
  var status = str_(filters.status);
  var direction = str_(filters.direction);
  var from = normalizeDate_(filters.dateFrom || '');
  var to = normalizeDate_(filters.dateTo || '');
  var qDigits = phoneQueryDigits_(filters.query);
  var actionBy = str_(filters.actionBy);
  var actedFrom = normalizeDate_(filters.actedFrom || '');
  var actedTo = normalizeDate_(filters.actedTo || '');
  var today = todayStr_();
  var everyone = {};
  var workedToday = 0;
  var todayByEmployee = {};
  var untouched = 0;

  all.forEach(function (lead) {
    var who = str_(lead.lastActionBy);
    var when = str_(lead.lastActionAt).slice(0, 10);
    if (who) everyone[who] = true;
    if (!when) { untouched++; return; }
    if (when === today) {
      workedToday++;
      var key = who || '—';
      todayByEmployee[key] = (todayByEmployee[key] || 0) + 1;
    }
  });

  var fromNo = Number(filters.fromNo) || 0;
  var list = all.filter(function (lead) {
    if (fromNo && (Number(lead.leadNo) || 0) < fromNo) return false;
    if (actionBy && !sameText_(lead.lastActionBy, actionBy)) return false;
    if (actedFrom || actedTo) {
      var acted = str_(lead.lastActionAt).slice(0, 10);
      if (!acted) return false;
      if (actedFrom && acted < actedFrom) return false;
      if (actedTo && acted > actedTo) return false;
    }
    return true;
  }).filter(function (lead) {
    if (q) {
      var phoneHit = qDigits && phoneFieldsMatch_([lead.phone], qDigits);
      if (!phoneHit) {
        var hay = [
          lead.leadId, lead.phone, lead.customerName, lead.displayName,
          lead.lastMessage, lead.status, lead.direction, lead.leadResult, lead.notes
        ].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
    }
    if (status && !sameText_(lead.status, status)) return false;
    if (direction && !sameText_(lead.direction, direction)) return false;
    var date = str_(lead.createdAt).slice(0, 10);
    if (from && date && date < from) return false;
    if (to && date && date > to) return false;
    return true;
  });

  if (sameText_(filters.sortBy, 'whatsapp')) {
    list.sort(function (a, b) {
      var ar = a.hasWhatsappSort ? Number(a.whatsappSort || 0) : 999999999;
      var br = b.hasWhatsappSort ? Number(b.whatsappSort || 0) : 999999999;
      if (ar !== br) return ar - br;
      var ad = str_(a.lastContactDate || a.createdAt);
      var bd = str_(b.lastContactDate || b.createdAt);
      if (ad !== bd) return ad < bd ? 1 : -1;
      return Number(b.rowNumber || 0) - Number(a.rowNumber || 0);
    });
  } else {
    list.sort(function (a, b) {
      var an = Number(a.leadNo) || 999999999;
      var bn = Number(b.leadNo) || 999999999;
      if (an !== bn) return an - bn;
      return Number(a.rowNumber || 0) - Number(b.rowNumber || 0);
    });
  }

  var offset = Math.max(0, Number(filters.offset) || 0);
  var limit = Math.min(Math.max(Number(filters.limit) || 200, 1), 500);
  var page = list.slice(offset, offset + limit);
  return ok_('', {
    leads: page,
    totalMatches: list.length,
    offset: offset,
    hasMore: offset + page.length < list.length,
    counts: {
      total: list.length,
      newLeads: list.filter(function (x) { return sameText_(x.status, 'New'); }).length,
      existingCustomers: list.filter(function (x) { return sameText_(x.status, 'Existing Customer'); }).length,
      potential: list.filter(function (x) { return sameText_(x.leadResult, 'Potential') || sameText_(x.status, 'Potential'); }).length,
      inbound: list.filter(function (x) { return sameText_(x.direction, 'Incoming'); }).length,
      outbound: list.filter(function (x) { return sameText_(x.direction, 'Outgoing'); }).length
    },
    progress: {
      today: today,
      allLeads: all.length,
      workedToday: workedToday,
      neverWorked: untouched,
      byEmployeeToday: Object.keys(todayByEmployee).sort().map(function (name) {
        return { name: name, count: todayByEmployee[name] };
      })
    },
    employees: Object.keys(everyone).sort(),
    callEmployees: includeAuxiliary ? leadCallEmployees_() : [],
    stopMarkers: includeAuxiliary ? readLeadStopMarkers_() : [],
    unnumbered: all.filter(function (x) { return !x.leadNo; }).length,
    sortBy: sameText_(filters.sortBy, 'whatsapp') ? 'whatsapp' : 'number'
  });
}

function readLeadsFromSupabase_() {
  return supabaseSelectAll_('crm_leads', {
    select: 'lead_id,created_at,updated_at,source,whatsapp_number,customer_name,display_name,last_message,message_type,media_link,status,lead_type,assigned_to,notes,existing_customer_id,converted_customer_id,first_contact_date,last_contact_date,message_count,last_message_id,direction,whatsapp_sort,call_done,lead_result,next_follow_up_date,call_recording_link,last_action_by,last_action_at,lead_no,source_row',
    order: 'source_row.asc'
  }, 1000).map(toSupabaseLeadDto_);
}

function getLeadsDashboardFromSupabase_(filters, includeAuxiliary) {
  filters = filters || {};
  var result = supabaseRpc_('crm_leads_dashboard', {
    p_query: str_(filters.query),
    p_status: str_(filters.status),
    p_direction: str_(filters.direction),
    p_date_from: normalizeDate_(filters.dateFrom || '') || null,
    p_date_to: normalizeDate_(filters.dateTo || '') || null,
    p_action_by: str_(filters.actionBy),
    p_acted_from: normalizeDate_(filters.actedFrom || '') || null,
    p_acted_to: normalizeDate_(filters.actedTo || '') || null,
    p_from_no: Number(filters.fromNo) || 0,
    p_sort_by: sameText_(filters.sortBy, 'whatsapp') ? 'whatsapp' : 'number',
    p_offset: Math.max(0, Number(filters.offset) || 0),
    p_limit: Math.min(Math.max(Number(filters.limit) || 200, 1), 500)
  }) || {};
  result.leads = (result.leads || []).map(toSupabaseLeadDto_);
  result.callEmployees = includeAuxiliary ? leadCallEmployees_() : [];
  result.stopMarkers = includeAuxiliary ? readLeadStopMarkers_() : [];
  return ok_('', result);
}

function toSupabaseLeadDto_(row) {
  return {
    rowNumber: Number(row.source_row || 0),
    leadId: str_(row.lead_id),
    createdAt: str_(row.created_at),
    updatedAt: str_(row.updated_at),
    source: str_(row.source),
    phone: str_(row.whatsapp_number),
    customerName: str_(row.customer_name),
    displayName: str_(row.display_name),
    lastMessage: str_(row.last_message),
    messageType: str_(row.message_type),
    mediaLink: str_(row.media_link),
    status: str_(row.status),
    leadType: str_(row.lead_type),
    assignedTo: str_(row.assigned_to),
    notes: str_(row.notes),
    existingCustomerId: str_(row.existing_customer_id),
    convertedCustomerId: str_(row.converted_customer_id),
    firstContactDate: str_(row.first_contact_date),
    lastContactDate: str_(row.last_contact_date),
    messageCount: Number(row.message_count || 0),
    lastMessageId: str_(row.last_message_id),
    direction: str_(row.direction),
    whatsappSort: Number(row.whatsapp_sort || 0),
    hasWhatsappSort: row.whatsapp_sort !== null && row.whatsapp_sort !== undefined && row.whatsapp_sort !== '',
    callDone: row.call_done === true ? 'Yes' : 'No',
    leadResult: str_(row.lead_result),
    nextFollowUpDate: str_(row.next_follow_up_date),
    callRecordingLink: str_(row.call_recording_link),
    leadNo: Number(row.lead_no || 0),
    lastActionBy: str_(row.last_action_by),
    lastActionAt: str_(row.last_action_at),
    noteHistory: leadNoteHistory_(row.notes)
  };
}

/** Staging-only parity gate. It returns IDs/counts only, never names or phones. */
function compareLeadsSources() {
  return handle_(function () {
    ensureLeadSheet_();
    var sheetStarted = Date.now();
    var sheetAll = readTable_(SHEETS.LEADS).rows.map(toLeadDto_);
    var sheetMs = Date.now() - sheetStarted;
    var scenarios = [
      { name: 'number', filters: { sortBy: 'number', limit: 500 } },
      { name: 'whatsapp', filters: { sortBy: 'whatsapp', limit: 500 } },
      { name: 'new', filters: { status: 'New', sortBy: 'whatsapp', limit: 500 } },
      { name: 'existing', filters: { status: 'Existing Customer', sortBy: 'whatsapp', limit: 500 } },
      { name: 'incoming', filters: { direction: 'Incoming', sortBy: 'whatsapp', limit: 500 } },
      { name: 'outgoing', filters: { direction: 'Outgoing', sortBy: 'whatsapp', limit: 500 } },
      { name: 'from_5000', filters: { fromNo: 5000, sortBy: 'number', limit: 500 } },
      { name: 'second_page', filters: { sortBy: 'number', offset: 500, limit: 500 } },
      { name: 'id_search', filters: { query: 'LEAD-', sortBy: 'number', limit: 500 } }
    ];
    var rpcMs = 0;
    var results = scenarios.map(function (scenario) {
      var sheets = buildLeadsDashboardResult_(sheetAll, scenario.filters, false).data;
      var rpcStarted = Date.now();
      var supabase = getLeadsDashboardFromSupabase_(scenario.filters, false).data;
      var scenarioMs = Date.now() - rpcStarted;
      rpcMs += scenarioMs;
      var sheetIds = sheets.leads.map(function (lead) { return lead.leadId; });
      var supabaseIds = supabase.leads.map(function (lead) { return lead.leadId; });
      var orderMatch = JSON.stringify(sheetIds) === JSON.stringify(supabaseIds);
      var countKeys = ['total', 'newLeads', 'existingCustomers', 'potential', 'inbound', 'outbound'];
      var countsMatch = countKeys.every(function (key) {
        return Number(sheets.counts[key] || 0) === Number(supabase.counts[key] || 0);
      });
      var progressMatch = ['allLeads', 'workedToday', 'neverWorked'].every(function (key) {
        return Number(sheets.progress[key] || 0) === Number(supabase.progress[key] || 0);
      });
      var firstMismatch = -1;
      if (!orderMatch) {
        var max = Math.max(sheetIds.length, supabaseIds.length);
        for (var i = 0; i < max; i++) {
          if (sheetIds[i] !== supabaseIds[i]) { firstMismatch = i; break; }
        }
      }
      return {
        name: scenario.name,
        ok: orderMatch && countsMatch && progressMatch && sheets.totalMatches === supabase.totalMatches,
        sheetTotal: sheets.totalMatches,
        supabaseTotal: supabase.totalMatches,
        countsMatch: countsMatch,
        progressMatch: progressMatch,
        orderMatch: orderMatch,
        rpcMs: scenarioMs,
        firstMismatch: firstMismatch,
        sheetLeadId: firstMismatch >= 0 ? str_(sheetIds[firstMismatch]) : '',
        supabaseLeadId: firstMismatch >= 0 ? str_(supabaseIds[firstMismatch]) : ''
      };
    });
    return ok_('Lead read parity completed.', {
      ok: results.every(function (item) { return item.ok; }),
      sheetRows: sheetAll.length,
      sheetReadMs: sheetMs,
      rpcTotalMs: rpcMs,
      scenarios: results
    });
  });
}

function updateLeadCheck(input) {
  return handle_(function () {
    input = input || {};
    var leadId = str_(input.leadId);
    if (!leadId) return err_('Lead ID is required.');
    return withLock_(function () {
      ensureLeadSheet_();
      var lead = findLeadById_(leadId);
      if (!lead) return err_('Lead was not found.');
      var now = nowStamp_();
      var result = str_(input.leadResult) || 'New';
      var status = leadStatusFromResult_(result);
      if (!allHttpUrls_(input.callRecordingLink)) return err_('رابط تسجيل المكالمة غير صحيح.');
      var recording = str_(input.callRecordingLink).trim();
      var leadName = str_(input.customerName).trim();
      var changes = {
        'Updated At': now,
        'Status': status,
        'Call Done': str_(input.callDone) || 'No',
        'Lead Result': result,
        'Next Follow-up Date': normalizeDate_(input.nextFollowUpDate || ''),
        'Next Follow-up Time': str_(input.nextFollowUpTime).slice(0, 5),
        'Notes': appendLeadNote_(lead['Notes'], input.notes, input.actionBy),
        // Who worked this number and when — kept in its own columns so the
        // office can filter by employee and by day instead of reading notes.
        // The caller is named explicitly: several employees share one login,
        // so the signed-in account is not who actually made the call.
        'Last Action By': str_(input.actionBy).trim() || currentUserName_(),
        'Last Action At': now
      };
      if (leadName) {
        changes['Customer Name'] = leadName;
        changes['Display Name'] = leadName;
      }
      if (recording) changes['Call Recording Link'] = recording;
      updateRow_(SHEETS.LEADS, lead._row, changes);

      var linkedCustomerId = str_(lead['Converted Customer ID'] || lead['Existing Customer ID']);
      if (leadName && linkedCustomerId) syncLinkedCustomerNameFromLead_(linkedCustomerId, leadName, lead['WhatsApp Number']);

      // Mirror the date into the Follow-ups tab so it shows on that page too.
      var followUpId = '';
      try {
        var refreshed = findLeadById_(leadId) || lead;
        followUpId = syncLeadFollowUp_(refreshed, changes['Next Follow-up Date'], 'متابعة: ' + result);
      } catch (followError) { Logger.log('Lead follow-up sync failed: ' + followError); }

      var message = 'Lead updated.';
      if (followUpId) message += ' تمت إضافة المتابعة إلى صفحة المتابعات.';
      return ok_(message, { leadId: leadId, status: status, leadResult: result, followUpId: followUpId });
    });
  });
}

function syncLinkedCustomerNameFromLead_(customerId, customerName, leadPhone) {
  customerId = str_(customerId);
  customerName = str_(customerName);
  if (!customerId || !customerName) return false;
  var customer = findCustomerRow_(customerId);
  if (!customer) return false;
  // Renaming a customer from a lead is only safe when the two really are the
  // same person. A mismatched phone means the link is wrong, and renaming
  // would silently overwrite an unrelated customer's name.
  var leadVariants = isValidLeadPhone_(leadPhone) ? phoneDigitVariants_(leadPhone) : [];
  if (leadVariants.length && !customerOwnsPhone_(customer, leadVariants)) {
    Logger.log('Refused to rename ' + customerId + ' from a lead with a different phone.');
    return false;
  }
  var phone = str_(customer['Phone']);
  updateRow_(SHEETS.CUSTOMERS, customer._row, {
    'Customer Name': customerName,
    'Last Updated': nowStamp_()
  });
  queueCustomerIdentitySync_(customerId, customerName, phone, [phone, customer['Secondary Phone']]);
  return true;
}

function syncLeadCustomerName_(customerId, customerName, phones) {
  customerId = str_(customerId);
  customerName = str_(customerName);
  var wanted = (phones || []).map(phoneDigits_).filter(function (d) { return d; });
  var now = nowStamp_();
  var changed = 0;
  var candidates = supabasePrimaryEnabledForSheet_(SHEETS.LEADS)
    ? findLeadsForCustomerFromSupabase_(customerId, phones || [])
    : readTable_(SHEETS.LEADS).rows;
  candidates.forEach(function (lead) {
    var linked = sameText_(lead['Existing Customer ID'], customerId) || sameText_(lead['Converted Customer ID'], customerId);
    var digits = phoneDigits_(lead['WhatsApp Number']);
    if (!linked && (!digits || !phoneFieldsMatch_(wanted, digits))) return;
    updateRow_(SHEETS.LEADS, lead._row, {
      'Updated At': now,
      'Customer Name': customerName,
      'Display Name': customerName
    });
    changed++;
  });
  if (changed) clearRuntimeCaches_();
  return changed;
}

function appointmentCustomerIdSet_() {
  var map = {};
  try {
    readTable_(SHEETS.APPOINTMENTS).rows.forEach(function (a) {
      var id = str_(a['Customer ID']);
      if (id) map[id] = true;
    });
  } catch (e) {
    Logger.log('appointmentCustomerIdSet_ failed: ' + e);
  }
  return map;
}

/**
 * True when one of the customer's own numbers is the lead's number. This is
 * the guard that stops a lead being attached to a customer who simply happens
 * to share a name.
 */
function customerOwnsPhone_(customer, leadVariants) {
  if (!customer || !leadVariants || !leadVariants.length) return false;
  var owned = phoneDigitVariants_(customer['Phone'])
    .concat(phoneDigitVariants_(customer['Secondary Phone']));
  for (var i = 0; i < owned.length; i++) {
    if (leadVariants.indexOf(owned[i]) > -1) return true;
  }
  return false;
}

function leadCustomerStatusFor_(customerId, appointmentMap) {
  return appointmentMap && appointmentMap[str_(customerId)] ? 'Booked' : 'Existing Customer';
}

function repairLeadCustomerSync() {
  return handle_(function () {
    return withLock_(function () {
      if (supabasePrimaryEnabledForSheet_(SHEETS.LEADS)) return repairLeadCustomerSyncFromPrimary_();
      ensureLeadSheet_();
      var customers = readTable_(SHEETS.CUSTOMERS).rows;
      var appointmentMap = appointmentCustomerIdSet_();
      var byId = {};
      var byPhone = {};
      customers.forEach(function (c) {
        var id = str_(c['Customer ID']);
        if (id) byId[id] = c;
        phoneDigitVariants_(c['Phone']).forEach(function (p) { if (!byPhone[p]) byPhone[p] = c; });
        phoneDigitVariants_(c['Secondary Phone']).forEach(function (p) { if (!byPhone[p]) byPhone[p] = c; });
      });

      var fixed = 0, linked = 0, invalidPhones = 0, renamed = 0, unlinked = 0;
      var headers = HEADERS[SHEETS.LEADS];
      var sheet = getSheet_(SHEETS.LEADS);
      var rowCount = sheet.getLastRow() - 1;
      if (rowCount < 1) {
        return ok_('Lead/customer sync repaired.', { fixed: 0, linked: 0, renamed: 0, invalidPhones: 0 });
      }
      var range = sheet.getRange(2, 1, rowCount, headers.length);
      var values = range.getValues();
      function col(name) { return headers.indexOf(name); }
      var cPhone = col('WhatsApp Number'), cName = col('Customer Name'), cDisplay = col('Display Name');
      var cStatus = col('Status'), cResult = col('Lead Result'), cExisting = col('Existing Customer ID'), cConverted = col('Converted Customer ID');
      values.forEach(function (row) {
        var existingId = str_(row[cConverted] || row[cExisting]);
        var customer = existingId ? byId[existingId] : null;
        var leadPhone = str_(row[cPhone]);
        var leadVariants = isValidLeadPhone_(leadPhone) ? phoneDigitVariants_(leadPhone) : [];

        // A stored link is only trusted when that customer really owns this
        // number. Without the check one bad link becomes permanent: the
        // customer's name gets copied onto the lead, so the row then LOOKS
        // right — same name — while the phone belongs to someone else.
        if (customer && leadVariants.length && !customerOwnsPhone_(customer, leadVariants)) {
          customer = null;
          row[cExisting] = '';
          row[cConverted] = '';
          row[cStatus] = 'New';
          row[cResult] = 'New';
          unlinked++;
          fixed++;
        }

        if (!customer && leadVariants.length) {
          for (var i = 0; i < leadVariants.length; i++) {
            if (byPhone[leadVariants[i]]) { customer = byPhone[leadVariants[i]]; break; }
          }
        }
        if (!customer) return;

        var customerId = str_(customer['Customer ID']);
        var customerName = str_(customer['Customer Name']);
        var customerPhone = str_(customer['Phone'] || customer['Secondary Phone']);
        var status = leadCustomerStatusFor_(customerId, appointmentMap);
        if (!isValidLeadPhone_(leadPhone) && customerPhone) {
          row[cPhone] = customerPhone;
          invalidPhones++;
        }
        if (!sameText_(row[cExisting], customerId) || !sameText_(row[cConverted], customerId)) linked++;
        if (!sameText_(row[cName], customerName) || !sameText_(row[cDisplay], customerName)) renamed++;
        row[cName] = customerName;
        row[cDisplay] = customerName;
        row[cStatus] = status;
        row[cResult] = status;
        row[cExisting] = customerId;
        row[cConverted] = customerId;
        fixed++;
      });
      if (fixed) range.setValues(values);
      clearRuntimeCaches_();
      var msg = 'تم إصلاح الربط: ' + fixed + ' سجل' +
        (unlinked ? '، وفُصل ' + unlinked + ' ربط خاطئ لرقم لا يخص العميل' : '') + '.';
      toast_(msg);
      return ok_(msg, {
        fixed: fixed,
        linked: linked,
        renamed: renamed,
        unlinked: unlinked,
        invalidPhones: invalidPhones
      });
    });
  });
}

/** Supabase-first equivalent of the historical bulk Sheets repair. */
function repairLeadCustomerSyncFromPrimary_() {
  var customers = readTable_(SHEETS.CUSTOMERS).rows;
  var appointmentMap = appointmentCustomerIdSet_();
  var byId = {}, byPhone = {};
  customers.forEach(function (c) {
    var id = str_(c['Customer ID']);
    if (id) byId[id] = c;
    phoneDigitVariants_(c['Phone']).forEach(function (p) { if (!byPhone[p]) byPhone[p] = c; });
    phoneDigitVariants_(c['Secondary Phone']).forEach(function (p) { if (!byPhone[p]) byPhone[p] = c; });
  });
  var fixed = 0, linked = 0, invalidPhones = 0, renamed = 0, unlinked = 0;
  readTable_(SHEETS.LEADS).rows.forEach(function (lead) {
    var existingId = str_(lead['Converted Customer ID'] || lead['Existing Customer ID']);
    var customer = existingId ? byId[existingId] : null;
    var leadPhone = str_(lead['WhatsApp Number']);
    var variants = isValidLeadPhone_(leadPhone) ? phoneDigitVariants_(leadPhone) : [];
    var changes = {};
    if (customer && variants.length && !customerOwnsPhone_(customer, variants)) {
      customer = null;
      changes['Existing Customer ID'] = '';
      changes['Converted Customer ID'] = '';
      changes['Status'] = 'New';
      changes['Lead Result'] = 'New';
      unlinked++;
    }
    if (!customer && variants.length) {
      for (var i = 0; i < variants.length; i++) if (byPhone[variants[i]]) { customer = byPhone[variants[i]]; break; }
    }
    if (!customer) {
      if (Object.keys(changes).length) { updateRow_(SHEETS.LEADS, lead._row, changes); fixed++; }
      return;
    }
    var customerId = str_(customer['Customer ID']);
    var customerName = str_(customer['Customer Name']);
    var customerPhone = str_(customer['Phone'] || customer['Secondary Phone']);
    var status = leadCustomerStatusFor_(customerId, appointmentMap);
    if (!isValidLeadPhone_(leadPhone) && customerPhone) { changes['WhatsApp Number'] = customerPhone; invalidPhones++; }
    if (!sameText_(lead['Existing Customer ID'], customerId) || !sameText_(lead['Converted Customer ID'], customerId)) linked++;
    if (!sameText_(lead['Customer Name'], customerName) || !sameText_(lead['Display Name'], customerName)) renamed++;
    changes['Customer Name'] = customerName;
    changes['Display Name'] = customerName;
    changes['Status'] = status;
    changes['Lead Result'] = status;
    changes['Existing Customer ID'] = customerId;
    changes['Converted Customer ID'] = customerId;
    updateRow_(SHEETS.LEADS, lead._row, changes);
    fixed++;
  });
  clearRuntimeCaches_();
  var msg = 'تم إصلاح الربط: ' + fixed + ' سجل' +
    (unlinked ? '، وفُصل ' + unlinked + ' ربط خاطئ لرقم لا يخص العميل' : '') + '.';
  return ok_(msg, { fixed: fixed, linked: linked, renamed: renamed, unlinked: unlinked, invalidPhones: invalidPhones });
}

function leadStatusFromResult_(result) {
  result = str_(result);
  if (sameText_(result, 'Potential') || sameText_(result, 'Interested')) return 'Potential';
  if (sameText_(result, 'Follow Up Later') || sameText_(result, 'No Answer')) return 'Follow Up';
  if (sameText_(result, 'Refused') || sameText_(result, 'Too Expensive') || sameText_(result, 'Chose Another Company') || sameText_(result, 'Not Interested')) return 'Lost';
  if (sameText_(result, 'Booked')) return 'Booked';
  if (sameText_(result, 'Existing Customer')) return 'Existing Customer';
  if (sameText_(result, 'Call Done')) return 'Contacted';
  return 'New';
}

function findLeadById_(leadId) {
  return findRowByPrimaryKey_(SHEETS.LEADS, leadId);
}

function convertLeadToCustomer(leadId) {
  return handle_(function () {
    leadId = str_(leadId);
    if (!leadId) return err_('Lead ID is required.');

    return withLock_(function () {
      ensureLeadSheet_();
      var rows = readTable_(SHEETS.LEADS).rows;
      var lead = null;
      for (var i = 0; i < rows.length; i++) {
        if (sameText_(rows[i]['Lead ID'], leadId)) {
          lead = rows[i];
          break;
        }
      }
      if (!lead) return err_('Lead was not found.');

      var phone = normalizePhone_(lead['WhatsApp Number']);
      var existing = findCustomerByPhoneDigits_(phoneDigits_(phone));
      var now = nowStamp_();
      var name = str_(lead['Customer Name'] || lead['Display Name']) || phone;

      if (existing) {
        var existingId = str_(existing['Customer ID']);
        updateRow_(SHEETS.LEADS, lead._row, {
          'Updated At': now,
          'Customer Name': str_(existing['Customer Name']) || name,
          'Status': 'Existing Customer',
          'Lead Result': 'Existing Customer',
          'Existing Customer ID': existingId,
          'Converted Customer ID': existingId,
          'Notes': appendLeadNote_(lead['Notes'], 'Matched to existing customer on ' + now + '.')
        });
        return ok_('Lead is already linked to customer ' + existingId + '.', {
          customerId: existingId,
          customerName: str_(existing['Customer Name']) || name,
          phone: str_(existing['Phone']) || phone,
          area: str_(existing['Area']),
          address: str_(existing['Address']),
          mapsLink: str_(existing['Google Maps Link']),
          created: false
        });
      }

      var customerId = generateUniqueId(ID_PREFIX[SHEETS.CUSTOMERS], SHEETS.CUSTOMERS);
      appendRow_(SHEETS.CUSTOMERS, {
        'Customer ID': customerId,
        'Customer Name': name,
        'Phone': phone,
        'Area': '',
        'Address': '',
        'Google Maps Link': '',
        'Lead Source': 'WhatsApp - Green API',
        'Notes': 'Created from WhatsApp lead ' + leadId + '. Last message: ' + str_(lead['Last Message']),
        'Created By': 'WhatsApp Leads',
        'Created Date': now,
        'Last Updated': now,
        'Building': '',
        'Road': '',
        'Block': '',
        'Apartment': '',
        'Secondary Phone': '',
        'Contact Status': 'Contacted',
        'Customer Type': 'Customer',
        'Governorate': '',
        'Secondary Address': '',
        'Address 3': '',
        'Address 4': '',
        'Address 5': ''
      });

      updateRow_(SHEETS.LEADS, lead._row, {
        'Updated At': now,
        'Customer Name': name,
        'Status': 'Booked',
        'Lead Result': 'Booked',
        'Call Done': str_(lead['Call Done']) || 'Yes',
        'Converted Customer ID': customerId,
        'Existing Customer ID': customerId,
        'Notes': appendLeadNote_(lead['Notes'], 'Converted to customer ' + customerId + ' on ' + now + '.')
      });

      return ok_('Lead converted to customer ' + customerId + '.', {
        customerId: customerId,
        customerName: name,
        phone: phone,
        area: '',
        address: '',
        mapsLink: '',
        created: true
      });
    });
  });
}

/**
 * Appends one note, stamped and attributed, keeping the whole history. Blank
 * notes are ignored so saving a check without a note never pads the cell.
 */
function appendLeadNote_(notes, extra, author) {
  notes = str_(notes);
  extra = str_(extra).trim();
  if (!extra) return notes;
  var who = str_(author).trim() || currentUserName_() || 'CRM';
  var stamped = '[' + nowStamp_() + ' · ' + who + '] ' + extra;
  return notes ? notes + '\n' + stamped : stamped;
}

/**
 * Marks any lead holding one of these phone numbers as a real customer, so a
 * number added through Add Customer stops sitting in the leads list as a
 * new number waiting to be called. Safe when the Leads tab does not exist yet.
 */
function linkLeadToCustomer_(customerId, customerName, phones) {
  var wanted = (phones || []).map(phoneDigits_).filter(function (d) { return d; });
  if (!wanted.length) return 0;

  var now = nowStamp_();
  var linked = 0;
  var candidates = supabasePrimaryEnabledForSheet_(SHEETS.LEADS)
    ? findLeadsForCustomerFromSupabase_(customerId, phones || [])
    : readTable_(SHEETS.LEADS).rows;
  candidates.forEach(function (lead) {
    var digits = phoneDigits_(lead['WhatsApp Number']);
    if (!digits || !phoneFieldsMatch_(wanted, digits)) return;
    updateRow_(SHEETS.LEADS, lead._row, {
      'Updated At': now,
      'Customer Name': str_(customerName) || str_(lead['Customer Name']),
      'Status': 'Existing Customer',
      'Lead Result': 'Existing Customer',
      'Existing Customer ID': str_(customerId),
      'Converted Customer ID': str_(customerId),
      'Notes': appendLeadNote_(lead['Notes'], 'تم إضافته كعميل ' + str_(customerId) + '.')
    });
    linked++;
  });
  if (linked) clearRuntimeCaches_();
  return linked;
}

/**
 * Mirrors a lead's next-follow-up date into the real Follow-ups tab so the
 * office sees it on the follow-ups page. One open row per lead: an existing
 * pending row for the same lead is moved rather than duplicated.
 */
function syncLeadFollowUp_(lead, dueDate, reason) {
  var due = normalizeDate_(dueDate);
  var leadId = str_(lead['Lead ID']);
  var existing = null;
  readTable_(SHEETS.FOLLOW_UPS).rows.some(function (f) {
    if (sameText_(f['Appointment ID'], leadId) && sameText_(f['Follow-up Status'], 'Pending')) { existing = f; return true; }
    return false;
  });

  if (!due || !isValidDateStr_(due)) {
    // Date cleared: retire the open reminder instead of leaving a stale one.
    if (existing) updateRow_(SHEETS.FOLLOW_UPS, existing._row, { 'Follow-up Status': 'Cancelled' });
    return '';
  }

  var name = str_(lead['Customer Name'] || lead['Display Name']) || str_(lead['WhatsApp Number']);
  var fields = {
    'Customer ID': str_(lead['Existing Customer ID'] || lead['Converted Customer ID']),
    'Appointment ID': leadId,
    'Customer Name': name,
    'Phone': str_(lead['WhatsApp Number']),
    'Follow-up Date': due,
    'Follow-up Status': 'Pending',
    'Reason': str_(reason) || 'متابعة عميل محتمل من واتساب',
    'Notes': str_(lead['Last Message'])
  };
  if (existing) {
    updateRow_(SHEETS.FOLLOW_UPS, existing._row, fields);
    return str_(existing['Follow-up ID']);
  }
  var id = generateUniqueId(ID_PREFIX[SHEETS.FOLLOW_UPS], SHEETS.FOLLOW_UPS);
  fields['Follow-up ID'] = id;
  fields['Created By'] = currentUserName_();
  appendRow_(SHEETS.FOLLOW_UPS, fields);
  return id;
}

/**
 * Merges leads that are the same phone number written differently
 * ("+97338347760" and "97338347760" are one person, not two).
 *
 * The oldest lead wins as the survivor because its ID is the one already
 * referenced elsewhere; the newer rows fold their message count, notes and any
 * customer link into it and are then deleted.
 */
function mergeDuplicateLeads() {
  return handle_(function () {
    return withLock_(function () {
      var groups = {};
      readTable_(SHEETS.LEADS).rows.forEach(function (r) {
        var digits = phoneDigits_(r['WhatsApp Number']);
        if (!digits) return;
        if (!groups[digits]) groups[digits] = [];
        groups[digits].push(r);
      });

      var merged = 0;
      var removedRows = [];
      Object.keys(groups).forEach(function (digits) {
        var list = groups[digits];
        if (list.length < 2) return;

        // Oldest first: the earliest Created At, falling back to the row order.
        list.sort(function (a, b) {
          var ac = str_(a['Created At']), bc = str_(b['Created At']);
          if (ac && bc && ac !== bc) return ac < bc ? -1 : 1;
          return str_(a['Lead ID']) < str_(b['Lead ID']) ? -1 : 1;
        });

        var keep = list[0];
        var count = Number(keep['Message Count']) || 0;
        var notes = str_(keep['Notes']);
        var customerId = str_(keep['Existing Customer ID'] || keep['Converted Customer ID']);
        var name = str_(keep['Customer Name'] || keep['Display Name']);
        var lastMsg = str_(keep['Last Message']);
        var lastAt = str_(keep['Last Contact Date'] || keep['Updated At']);
        var recording = str_(keep['Call Recording Link']);
        var result = str_(keep['Lead Result']);
        var callDone = str_(keep['Call Done']);

        for (var i = 1; i < list.length; i++) {
          var dup = list[i];
          count += Number(dup['Message Count']) || 0;
          var dupNotes = str_(dup['Notes']);
          if (dupNotes) notes = notes ? notes + '\n' + dupNotes : dupNotes;
          if (!customerId) customerId = str_(dup['Existing Customer ID'] || dup['Converted Customer ID']);
          if (!name) name = str_(dup['Customer Name'] || dup['Display Name']);
          if (!recording) recording = str_(dup['Call Recording Link']);
          if (sameText_(callDone, 'No') && sameText_(dup['Call Done'], 'Yes')) callDone = 'Yes';
          if (!result || sameText_(result, 'New')) {
            var dupResult = str_(dup['Lead Result']);
            if (dupResult && !sameText_(dupResult, 'New')) result = dupResult;
          }
          // Keep the most recent message of the whole group.
          var dupAt = str_(dup['Last Contact Date'] || dup['Updated At']);
          if (dupAt && (!lastAt || dupAt > lastAt)) {
            lastAt = dupAt;
            lastMsg = str_(dup['Last Message']) || lastMsg;
          }
          removedRows.push(dup);
        }

        updateRow_(SHEETS.LEADS, keep._row, {
          'WhatsApp Number': normalizeGreenApiChatPhone_(digits),
          'Customer Name': name,
          'Last Message': lastMsg,
          'Last Contact Date': lastAt,
          'Updated At': nowStamp_(),
          'Message Count': count,
          'Notes': appendLeadNote_(notes, 'تم دمج ' + (list.length - 1) + ' سجل مكرر لنفس الرقم.'),
          'Existing Customer ID': customerId,
          'Converted Customer ID': str_(keep['Converted Customer ID']) || customerId,
          'Call Done': callDone,
          'Lead Result': result,
          'Status': leadStatusFromResult_(result),
          'Call Recording Link': recording
        });
        merged += list.length - 1;
      });

      if (removedRows.length) {
        if (supabasePrimaryEnabledForSheet_(SHEETS.LEADS)) supabasePrimaryDeleteRows_(SHEETS.LEADS, removedRows);
        else {
          var sheet = getSheet_(SHEETS.LEADS);
          removedRows.map(function (row) { return row._row; }).sort(function (a, b) { return b - a; })
            .forEach(function (rowNumber) { sheet.deleteRow(rowNumber); });
        }
      }

      clearRuntimeCaches_();
      var msg = merged
        ? 'تم دمج ' + merged + ' سجل مكرر في العملاء المحتملين.'
        : 'لا توجد أرقام مكررة في العملاء المحتملين.';
      toast_(msg);
      return ok_(msg, { merged: merged });
    });
  });
}

/* --------------------------------------------------------------------------
 *  Walking the list: a permanent number per lead, and a stop marker per person
 * ------------------------------------------------------------------------ */

/**
 * Gives every lead a permanent number, in the order the list reads today.
 *
 * The number has to be stored, not computed from the row's position: a new
 * WhatsApp message reshuffles the live chat order, and "I stopped at 200"
 * would then point at a different person tomorrow.
 */
function assignLeadNumbers() {
  return handle_(function () {
    var headers = HEADERS[SHEETS.LEADS];
    var noCol = headers.indexOf('Lead No');
    if (noCol === -1) return err_('عمود الترقيم غير موجود. شغّل "Set up the spreadsheet" أولاً.');

    return withLock_(function () {
      var rows = readTable_(SHEETS.LEADS).rows.slice();
      if (!rows.length) return ok_('لا يوجد عملاء محتملون بعد.', { numbered: 0 });
      // Keep any number already given out; order the rest the way the page
      // shows them, so the first unnumbered lead continues the sequence.
      rows.sort(function (a, b) {
        var an = Number(a['Lead No']) || 0, bn = Number(b['Lead No']) || 0;
        if (an && bn) return an - bn;
        if (an) return -1;
        if (bn) return 1;
        var as = Number(a['WhatsApp Sort']), bs = Number(b['WhatsApp Sort']);
        if (as && bs && as !== bs) return as - bs;
        var ad = str_(a['Last Contact Date'] || a['Created At']);
        var bd = str_(b['Last Contact Date'] || b['Created At']);
        if (ad !== bd) return ad < bd ? 1 : -1;
        return str_(a['Lead ID']) < str_(b['Lead ID']) ? -1 : 1;
      });
      var next = 1;
      var assigned = 0;
      rows.forEach(function (r) {
        var current = Number(r['Lead No']) || 0;
        if (current) { next = Math.max(next, current + 1); return; }
        updateRow_(SHEETS.LEADS, r._row, { 'Lead No': next });
        next++;
        assigned++;
      });
      clearRuntimeCaches_();

      var msg = assigned
        ? 'تم ترقيم ' + assigned + ' عميل محتمل جديد.'
        : 'كل العملاء المحتملين مرقّمين بالفعل.';
      toast_(msg);
      return ok_(msg, { numbered: assigned });
    });
  });
}

/** The next free number, for a lead being created right now. */
function nextLeadNo_() {
  if (supabasePrimaryEnabledForSheet_(SHEETS.LEADS)) return nextLeadNoFromSupabase_();
  var max = 0;
  readTable_(SHEETS.LEADS).rows.forEach(function (r) {
    max = Math.max(max, Number(r['Lead No']) || 0);
  });
  return max + 1;
}

var LEAD_STOP_MARKERS_KEY_ = 'crm_lead_stop_markers_v1';

/** Every employee's saved stopping point, as { name: {no, at, leadId} }. */
function readLeadStopMarkers_() {
  try {
    var raw = PropertiesService.getDocumentProperties().getProperty(LEAD_STOP_MARKERS_KEY_);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    Logger.log('Could not read stop markers: ' + e);
    return {};
  }
}

/**
 * Remembers where someone stopped working the list, so tomorrow they can jump
 * straight back. Each person keeps her own marker.
 */
function setLeadStopMarker(input) {
  return handle_(function () {
    input = input || {};
    var who = str_(input.employee).trim();
    var no = Math.floor(Number(input.no || input.leadNo));
    if (!who) return err_('اختر اسم الموظفة.');
    if (!no || no < 1) return err_('رقم الوقوف غير صحيح.');

    var markers = readLeadStopMarkers_();
    markers[who] = { no: no, at: nowStamp_(), leadId: str_(input.leadId) };
    try {
      PropertiesService.getDocumentProperties().setProperty(LEAD_STOP_MARKERS_KEY_, JSON.stringify(markers));
    } catch (e) {
      return err_('تعذّر حفظ علامة الوقوف: ' + e);
    }
    return ok_('تم تسجيل الوقوف عند رقم ' + no + ' لـ ' + who + '.', { employee: who, no: no, markers: markers });
  });
}

/** Clears one employee's marker — used when a pass through the list is done. */
function clearLeadStopMarker(employee) {
  return handle_(function () {
    var who = str_(employee).trim();
    if (!who) return err_('اختر اسم الموظفة.');
    var markers = readLeadStopMarkers_();
    delete markers[who];
    PropertiesService.getDocumentProperties().setProperty(LEAD_STOP_MARKERS_KEY_, JSON.stringify(markers));
    return ok_('تم مسح علامة الوقوف لـ ' + who + '.', { employee: who, markers: markers });
  });
}

/** The office employees who can be credited with a call. */
function leadCallEmployees_() {
  var names = parseEmployees_(readSettingsColumn_('Employees'))
    .map(function (p) { return str_(p.name); })
    .filter(function (n) { return n; });
  var seen = {};
  var out = [];
  names.forEach(function (n) {
    var key = n.toLowerCase();
    if (seen[key]) return;
    seen[key] = true;
    out.push(n);
  });
  return out;
}

/** The saved notes cell split into newest-first entries for the UI. */
function leadNoteHistory_(notes) {
  return str_(notes).split(/\r?\n/)
    .map(function (line) { return line.trim(); })
    .filter(function (line) { return line; })
    .reverse();
}

function extractGreenApiUnknownLeads(limit) {
  return handle_(function () {
    limit = Math.max(1, Math.min(Number(limit || CONFIG.GREEN_API_PULL_LIMIT || 300) || 300, 1000));
    var chats = fetchGreenApiChats_(limit);
    return importGreenApiChats_(chats, limit);
  });
}

function fetchGreenApiChats_(limit) {
  var instanceId = str_(CONFIG.GREEN_API_INSTANCE_ID);
  var token = str_(CONFIG.GREEN_API_TOKEN);
  if (!instanceId || !token) {
    throw new Error('Green API settings are missing. Add instance ID and token in Config.');
  }
  var url = 'https://api.green-api.com/waInstance' + encodeURIComponent(instanceId) + '/getChats/' + encodeURIComponent(token);
  var response = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: '{}',
    muteHttpExceptions: true
  });
  var code = response.getResponseCode();
  var text = response.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('Green API getChats failed (' + code + '): ' + text.slice(0, 200));
  }
  var data;
  try {
    data = JSON.parse(text);
  } catch (parseError) {
    throw new Error('Green API returned invalid JSON.');
  }
  var chats = Array.isArray(data) ? data : (data && Array.isArray(data.chats) ? data.chats : []);
  return chats.slice(0, limit);
}

function importGreenApiChatsPayload_(e) {
  return handle_(function () {
    var key = str_(e.parameter && e.parameter.key);
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || key !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return err_('Invalid Green API import key.');
    }
    var raw = str_(e.postData && e.postData.contents);
    if (!raw) return err_('Empty import payload.');
    var payload;
    try {
      payload = JSON.parse(raw);
    } catch (parseError) {
      return err_('Invalid import JSON payload.');
    }
    var chats = Array.isArray(payload) ? payload : (payload.chats || []);
    var limit = Math.max(1, Math.min(Number((payload && payload.limit) || 1000) || 1000, 5000));
    return importGreenApiChats_(chats, limit);
  });
}

function importGreenApiChats_(chats, limit) {
  return withLock_(function () {
    ensureLeadSheet_();
    chats = Array.isArray(chats) ? chats : [];
    var now = nowStamp_();
    var customerDigits = {};
    readTable_(SHEETS.CUSTOMERS).rows.forEach(function (c) {
      phoneDigitVariants_(c['Phone']).forEach(function (p) { customerDigits[p] = c; });
      phoneDigitVariants_(c['Secondary Phone']).forEach(function (p) { customerDigits[p] = c; });
    });
    var leadDigits = {};
    var leadRows = readTable_(SHEETS.LEADS).rows;
    var nextLeadNumber = nextLeadNumber_(leadRows);
    // Counted once and incremented locally: nextLeadNo_() re-reads the whole
    // tab, which would be one full read per imported chat.
    var nextNo = 0;
    leadRows.forEach(function (l) { nextNo = Math.max(nextNo, Number(l['Lead No']) || 0); });
    nextNo++;
    leadRows.forEach(function (l) {
      phoneDigitVariants_(l['WhatsApp Number']).forEach(function (p) { leadDigits[p] = l; });
    });

    var added = 0, updated = 0, skippedExisting = 0, skippedLead = 0, skippedGroup = 0, skippedInvalid = 0;
    var rowsToAppend = [];
    for (var i = 0; i < chats.length && (added + updated) < limit; i++) {
      var chat = chats[i] || {};
      var chatId = str_(chat.id || chat.chatId || chat.jid);
      if (!chatId || /@g\.us$/i.test(chatId) || sameText_(chat.type, 'group')) { skippedGroup++; continue; }
      var phone = normalizeGreenApiChatPhone_(chatId);
      var digits = phoneDigits_(phone);
      if (!digits || !isValidLeadPhone_(phone)) { skippedInvalid++; continue; }
      var variants = phoneDigitVariants_(phone);
      var existingLead = null;
      for (var v = 0; v < variants.length; v++) {
        if (leadDigits[variants[v]]) { existingLead = leadDigits[variants[v]]; break; }
      }
      var existingCustomer = null;
      for (var c = 0; c < variants.length; c++) {
        if (customerDigits[variants[c]]) { existingCustomer = customerDigits[variants[c]]; break; }
      }
      var contactName = greenApiContactName_(chat);
      var lastMessage = str_(chat.lastMessage || chat.lastMessageText || '');
      var whatsappSort = i + 1;
      if (existingLead) {
        var leadName = str_(existingLead['Customer Name']);
        var displayName = str_(existingLead['Display Name']);
        var nextName = existingCustomer
          ? str_(existingCustomer['Customer Name'])
          : (!leadName || isGenericGreenApiName_(leadName) ? contactName : leadName);
        updateRow_(SHEETS.LEADS, existingLead._row, {
          'Customer Name': nextName || leadName,
          'Display Name': displayName || contactName,
          'Last Message': lastMessage || str_(existingLead['Last Message']),
          'Status': existingCustomer ? 'Existing Customer' : str_(existingLead['Status'] || 'New'),
          'Existing Customer ID': existingCustomer ? str_(existingCustomer['Customer ID']) : str_(existingLead['Existing Customer ID']),
          'Lead Result': existingCustomer ? 'Existing Customer' : str_(existingLead['Lead Result'] || 'New'),
          'WhatsApp Sort': whatsappSort
        });
        updated++;
        skippedLead++;
        continue;
      }
      var leadId = ID_PREFIX[SHEETS.LEADS] + '-' + String(nextLeadNumber++).padStart(4, '0');
      rowsToAppend.push(HEADERS[SHEETS.LEADS].map(function (h) { return ({
        'Lead ID': leadId,
        'Created At': now,
        'Updated At': now,
        'Source': 'WhatsApp - Green API Extract',
        'WhatsApp Number': phone,
        'Customer Name': existingCustomer ? str_(existingCustomer['Customer Name']) : contactName,
        'Display Name': contactName,
        'Last Message': lastMessage,
        'Message Type': 'chat',
        'Media Link': '',
        'Status': existingCustomer ? 'Existing Customer' : 'New',
        'Lead Type': existingCustomer ? 'Existing Customer WhatsApp' : 'Extracted WhatsApp',
        'Assigned To': '',
        'Notes': existingCustomer ? 'Matched existing customer from Green API chats.' : 'Extracted from Green API chats for follow-up.',
        'Existing Customer ID': existingCustomer ? str_(existingCustomer['Customer ID']) : '',
        'Converted Customer ID': '',
        'First Contact Date': now,
        'Last Contact Date': now,
        'Message Count': '',
        'Last Message ID': '',
        'Direction': '',
        'WhatsApp Sort': whatsappSort,
        'Call Done': 'No',
        'Lead Result': existingCustomer ? 'Existing Customer' : 'New',
        'Next Follow-up Date': '',
        'Lead No': nextNo++
      })[h] || ''; }));
      variants.forEach(function (p) { leadDigits[p] = { 'Lead ID': leadId }; });
      added++;
    }
    if (rowsToAppend.length) {
      appendRowsFast_(SHEETS.LEADS, rowsToAppend);
    }
    return ok_('WhatsApp leads imported.', {
      added: added,
      updated: updated,
      skippedExisting: skippedExisting,
      skippedLead: skippedLead,
      skippedGroup: skippedGroup,
      skippedInvalid: skippedInvalid,
      scanned: chats.length
    });
  });
}

function nextLeadNumber_(rows) {
  var max = 0;
  (rows || []).forEach(function (row) {
    var m = str_(row['Lead ID']).match(/(\d+)$/);
    if (m) max = Math.max(max, Number(m[1]) || 0);
  });
  return max + 1;
}

function appendRowsFast_(sheetName, rows) {
  if (!rows || !rows.length) return;
  if (typeof supabasePrimaryEnabledForSheet_ === 'function' && supabasePrimaryEnabledForSheet_(sheetName)) {
    var primaryObjects = rows.map(function (values) {
      var obj = {};
      HEADERS[sheetName].forEach(function (header, column) { obj[header] = values[column]; });
      return obj;
    });
    supabasePrimaryAppendRows_(sheetName, primaryObjects);
    return;
  }
  var sheet = getSheet_(sheetName);
  var startRow = sheet.getLastRow() + 1;
  var neededLastRow = startRow + rows.length - 1;
  if (neededLastRow > sheet.getMaxRows()) {
    sheet.insertRowsAfter(sheet.getMaxRows(), neededLastRow - sheet.getMaxRows());
  }
  sheet.getRange(startRow, 1, rows.length, HEADERS[sheetName].length).setValues(rows);
  clearRuntimeCaches_();
  if (sheetName === SHEETS.LEADS && supabaseDomainWriteEnabled_('leads')) {
    var objects = rows.map(function (values, index) {
      var row = { _row: startRow + index };
      HEADERS[sheetName].forEach(function (header, column) { row[header] = values[column]; });
      return row;
    });
    mirrorSupabaseLeadRows_(objects);
  }
}

function toLeadDto_(row) {
  return {
    rowNumber: Number(row._row || 0),
    leadId: str_(row['Lead ID']),
    createdAt: str_(row['Created At']),
    updatedAt: str_(row['Updated At']),
    source: str_(row['Source']),
    phone: str_(row['WhatsApp Number']),
    customerName: str_(row['Customer Name']),
    displayName: str_(row['Display Name']),
    lastMessage: str_(row['Last Message']),
    messageType: str_(row['Message Type']),
    mediaLink: str_(row['Media Link']),
    status: str_(row['Status']),
    leadType: str_(row['Lead Type']),
    assignedTo: str_(row['Assigned To']),
    notes: str_(row['Notes']),
    existingCustomerId: str_(row['Existing Customer ID']),
    convertedCustomerId: str_(row['Converted Customer ID']),
    firstContactDate: str_(row['First Contact Date']),
    lastContactDate: str_(row['Last Contact Date']),
    messageCount: Number(row['Message Count'] || 0),
    lastMessageId: str_(row['Last Message ID']),
    direction: str_(row['Direction']),
    whatsappSort: Number(row['WhatsApp Sort'] || 0),
    hasWhatsappSort: str_(row['WhatsApp Sort']) !== '',
    callDone: str_(row['Call Done']),
    leadResult: str_(row['Lead Result']),
    nextFollowUpDate: str_(row['Next Follow-up Date']),
    nextFollowUpTime: str_(row['Next Follow-up Time']).slice(0, 5),
    callRecordingLink: str_(row['Call Recording Link']),
    leadNo: Number(row['Lead No']) || 0,
    lastActionBy: str_(row['Last Action By']),
    lastActionAt: str_(row['Last Action At']),
    noteHistory: leadNoteHistory_(row['Notes'])
  };
}

/**
 * Adds a potential customer by hand, for numbers that reached the office
 * outside WhatsApp. Refuses a duplicate so one number is never two leads.
 */
function createLeadManually(input) {
  return handle_(function () {
    input = input || {};
    var name = str_(input.customerName).trim();
    var phone = str_(input.phone).trim();
    if (!name && !phone) return err_('أدخل اسم العميل أو رقمه على الأقل.');
    if (!phone) return err_('أدخل رقم الواتساب أو الهاتف.');

    var normalized;
    try { normalized = normalizePhone_(phone); }
    catch (phoneError) { return err_('رقم الهاتف غير صحيح.'); }
    var digits = phoneDigits_(normalized);
    if (digits.length < 6) return err_('رقم الهاتف غير صحيح.');
    if (!allHttpUrls_(input.callRecordingLink)) return err_('رابط تسجيل المكالمة غير صحيح.');

    return withLock_(function () {
      ensureLeadSheet_();
      var rows = readTable_(SHEETS.LEADS).rows;
      for (var i = 0; i < rows.length; i++) {
        if (phoneFieldsMatch_([rows[i]['WhatsApp Number']], digits)) {
          return err_('الرقم ده مسجّل بالفعل كعميل محتمل (' + str_(rows[i]['Lead ID']) + ').',
            { leadId: str_(rows[i]['Lead ID']) });
        }
      }

      var existingCustomer = findCustomerByPhoneDigits_(digits);
      var now = nowStamp_();
      var leadId = generateUniqueId(ID_PREFIX[SHEETS.LEADS], SHEETS.LEADS);
      var result = str_(input.leadResult) || (existingCustomer ? 'Existing Customer' : 'New');

      appendRow_(SHEETS.LEADS, {
        'Lead ID': leadId,
        'Created At': now,
        'Updated At': now,
        'Source': str_(input.source) || 'Added by office',
        'WhatsApp Number': normalized,
        'Customer Name': existingCustomer ? str_(existingCustomer['Customer Name']) : name,
        'Display Name': name,
        'Last Message': str_(input.lastMessage),
        'Message Type': 'manual',
        'Media Link': '',
        'Status': leadStatusFromResult_(result),
        'Lead Type': 'Manual',
        'Assigned To': '',
        'Notes': appendLeadNote_('', input.notes, input.actionBy),
        'Existing Customer ID': existingCustomer ? str_(existingCustomer['Customer ID']) : '',
        'Converted Customer ID': '',
        'First Contact Date': now,
        'Last Contact Date': now,
        'Message Count': 0,
        'Last Message ID': '',
        'Direction': 'Incoming',
        'Call Done': str_(input.callDone) || 'No',
        'Lead Result': result,
        'Next Follow-up Date': normalizeDate_(input.nextFollowUpDate || ''),
        'Next Follow-up Time': str_(input.nextFollowUpTime).slice(0, 5),
        'Call Recording Link': str_(input.callRecordingLink).trim(),
        'Last Action By': str_(input.actionBy).trim() || currentUserName_(),
        'Last Action At': now,
        'Lead No': nextLeadNo_()
      });

      return ok_('تم إضافة العميل المحتمل ' + leadId + '.', { leadId: leadId, phone: normalized });
    });
  });
}
