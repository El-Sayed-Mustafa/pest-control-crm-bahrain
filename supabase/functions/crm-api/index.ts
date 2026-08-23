import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-crm-token",
  "access-control-allow-methods": "POST, OPTIONS",
  "cache-control": "no-store",
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "content-type": "application/json; charset=utf-8" },
});
const ok = (data: unknown, message = "") => json({ ok: true, message, data });
const fail = (message: string, status = 400) => json({ ok: false, message, data: null }, status);
const text = (value: unknown) => value == null ? "" : String(value).trim();
const number = (value: unknown) => Number(value) || 0;
const dateOnly = (value: unknown) => text(value).slice(0, 10);
const timeOnly = (value: unknown) => text(value).slice(0, 5);
const boolValue = (value: unknown) => value === true || /^(true|yes|1|نعم)$/i.test(text(value));
const digits = (value: unknown) => text(value).replace(/\D/g, "");
function normalizedPhone(value: unknown) {
  let raw = digits(value);
  if (raw.length === 8) raw = "973" + raw;
  if (raw.length < 7 || raw.length > 15) throw new Error("Enter a valid phone number.");
  return "+" + raw;
}
function phoneDigitVariants(value: unknown) {
  const raw = digits(value);
  const variants = new Set<string>();
  if (raw) variants.add(raw);
  if (raw.startsWith("973") && raw.length === 11) variants.add(raw.slice(3));
  if (raw.length === 8) variants.add("973" + raw);
  return Array.from(variants).filter(Boolean);
}
function phoneOrFilter(columns: string[], variants: string[]) {
  return variants.flatMap(v => columns.map(c => `${c}.eq.${v}`)).join(",");
}
async function findCustomerByPhone(value: unknown) {
  const variants = phoneDigitVariants(value);
  if (!variants.length) return null;
  const { data, error } = await db.from("crm_customers")
    .select("customer_id,customer_name,phone,secondary_phone")
    .or(phoneOrFilter(["phone_digits", "secondary_phone_digits"], variants))
    .limit(1).maybeSingle();
  if (error) throw error;
  return data || null;
}
function bahrainParts(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bahrain", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).formatToParts(date).reduce((acc: Record<string, string>, part) => {
    if (part.type !== "literal") acc[part.type] = part.value;
    return acc;
  }, {});
}
function bahrainDate(date = new Date()) {
  const p = bahrainParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}
function bahrainTime(date = new Date()) {
  const p = bahrainParts(date);
  return `${p.hour}:${p.minute}:${p.second}`;
}
function bahrainDay(value: unknown) {
  const raw = text(value);
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dt = new Date(raw);
  return Number.isNaN(dt.getTime()) ? raw.slice(0, 10) : bahrainDate(dt);
}
function bahrainStamp(value: unknown) {
  const raw = text(value);
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return raw;
  const p = bahrainParts(dt);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
function isoNow() {
  const p = bahrainParts();
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}+03:00`;
}
function addDays(value: string, days: number) {
  const d = new Date(value + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function contractDates(start: string, end: string, months: number, days: number) {
  const out: string[] = [], cursor = new Date(start + "T12:00:00Z"), limit = new Date(end + "T12:00:00Z");
  while (cursor <= limit && out.length < 500) {
    out.push(cursor.toISOString().slice(0, 10));
    if (days) cursor.setUTCDate(cursor.getUTCDate() + days);
    else cursor.setUTCMonth(cursor.getUTCMonth() + months);
  }
  return out;
}
function pageArgs(input: any, fallback = 100, maximum = 250) {
  const offset = Math.max(0, Math.floor(number(input?.offset)));
  const limit = Math.min(Math.max(Math.floor(number(input?.limit)) || fallback, 1), maximum);
  return { offset, limit, end: offset + limit - 1 };
}
const b64urlFromBytes = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.slice(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};
const b64urlFromString = (value: string) => b64urlFromBytes(new TextEncoder().encode(value));
const b64urlBytes = (value: string) => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  return Uint8Array.from(atob(normalized), c => c.charCodeAt(0));
};

async function signCrmToken(payload: Record<string, unknown>) {
  const secret = Deno.env.get("CRM_EDGE_SECRET") || "";
  if (!secret) throw new Error("CRM Edge secret is not configured.");
  const payloadPart = b64urlFromString(JSON.stringify(payload));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadPart)));
  const signaturePart = b64urlFromBytes(signed);
  return payloadPart + "." + signaturePart;
}

async function verifyCrmToken(req: Request): Promise<any | null> {
  const secret = Deno.env.get("CRM_EDGE_SECRET") || "";
  const token = req.headers.get("x-crm-token") || "";
  const [payloadPart, signaturePart] = token.split(".");
  if (!secret || !payloadPart || !signaturePart) return null;
  try {
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]
    );
    const valid = await crypto.subtle.verify(
      "HMAC", key, b64urlBytes(signaturePart), new TextEncoder().encode(payloadPart)
    );
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlBytes(payloadPart)));
    return payload && ["office", "technician"].includes(text(payload.scope)) && Number(payload.exp || 0) > Math.floor(Date.now() / 1000) ? payload : null;
  } catch (_) { return null; }
}

function camelKey(key: string) { return key.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()); }
function camel(value: any): any {
  if (Array.isArray(value)) return value.map(camel);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) out[camelKey(key)] = camel(item);
  return out;
}
function minutes(value: unknown) {
  const match = timeOnly(value).match(/^(\d{1,2}):(\d{2})$/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}
function dayName(value: unknown) {
  const raw = dateOnly(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return "";
  return new Intl.DateTimeFormat("ar-EG", { weekday: "long", timeZone: "UTC" }).format(new Date(raw + "T12:00:00Z"));
}
function warrantyFrom(report: any, appointment: any) {
  const months = Number(report.warrantyMonths);
  const start = dateOnly(report.createdDate);
  if (!months || !start || !/^completed$/i.test(text(report.visitStatus))) return null;
  const expiry = new Date(start + "T12:00:00Z");
  if (Number.isNaN(expiry.getTime())) return null;
  expiry.setUTCMonth(expiry.getUTCMonth() + months);
  const expiryDate = expiry.toISOString().slice(0, 10);
  const today = new Date(bahrainDate() + "T12:00:00Z");
  const remainingDays = Math.ceil((expiry.getTime() - today.getTime()) / 86400000);
  return { reportId: text(report.reportId), appointmentId: text(report.appointmentId),
    serviceType: text(appointment?.serviceType), startDate: start, warrantyMonths: String(months),
    expiryDate, remainingDays, expired: remainingDays < 0 };
}
function mapsLink(stored: unknown, address: unknown, area = "") {
  if (text(stored)) return text(stored);
  const query = [text(address), text(area), "Bahrain"].filter(Boolean).join(", ");
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : "";
}
function parseBlock(address: unknown) {
  const value = text(address);
  const match = value.match(/(?:block|مجمع)\s*[:#-]?\s*([^،,]+)/i);
  return match ? text(match[1]) : "";
}
function appointmentDto(row: any) {
  const a = camel(row || {});
  const start = timeOnly(a.startTime), end = timeOnly(a.endTime);
  const visitAddress = text(a.visitAddress || a.address);
  return {
    ...a,
    appointmentId: text(a.appointmentId), customerId: text(a.customerId), customerName: text(a.customerName),
    phone: text(a.phone), serviceType: text(a.serviceType), appointmentDate: dateOnly(a.appointmentDate),
    startTime: start, endTime: end, technician: text(a.technicianVehicle), price: number(a.price),
    finalPrice: a.finalPrice === null || a.finalPrice === undefined || a.finalPrice === "" ? "" : number(a.finalPrice),
    paymentStatus: text(a.paymentStatus), appointmentStatus: text(a.appointmentStatus), notes: text(a.notes),
    reportStatus: text(a.reportStatus), contractId: text(a.contractId), visitType: text(a.visitType),
    address: visitAddress, mapsLink: mapsLink(a.visitGoogleMapsLink, visitAddress), block: parseBlock(visitAddress),
    hasTime: minutes(start) !== null && minutes(end) !== null, startMinutes: minutes(start), endMinutes: minutes(end),
    dayOrder: number(a.dayOrder), bookingEmployees: text(a.bookingEmployees), paymentMethod: text(a.paymentMethod),
  };
}
function customerDto(row: any) {
  const c = camel(row || {});
  const address = text(c.address);
  const slots = [
    ["primary", "Main address", address, c.googleMapsLink],
    ["secondary", "Second address", c.secondaryAddress, c.secondaryGoogleMapsLink],
    ["third", "Third address", c.address3, c.googleMapsLink3],
    ["fourth", "Fourth address", c.address4, c.googleMapsLink4],
    ["fifth", "Fifth address", c.address5, c.googleMapsLink5],
  ];
  const options = slots.map(([value, label, a, m], i) => ({
    index: i + 1, key: value, value, label, address: text(a), mapsLink: mapsLink(m, a, c.area)
  }));
  return {
    ...c,
    customerId: text(c.customerId), customerName: text(c.customerName), phone: text(c.phone),
    secondaryPhone: text(c.secondaryPhone), area: text(c.area), governorate: text(c.governorate), address,
    secondaryAddress: text(c.secondaryAddress), address3: text(c.address3), address4: text(c.address4), address5: text(c.address5),
    building: text(c.building), road: text(c.road), block: text(c.block), apartment: text(c.apartment),
    mapsLink: mapsLink(c.googleMapsLink, address, c.area), addressOptions: options,
    leadSource: text(c.leadSource), contactStatus: text(c.contactStatus) || "Not Contacted",
    customerType: text(c.computedCustomerType || c.customerType) || (c.hasAppointment ? "Customer" : "Potential"),
    notes: text(c.notes), createdDate: bahrainDay(c.createdDate), lastUpdated: text(c.lastUpdated),
    appointmentCount: number(c.appointmentCount), paymentState: text(c.paymentState), totalBilled: number(c.totalBilled),
  };
}
function leadDto(row: any) {
  const l = camel(row || {});
  return {
    ...l, rowNumber: number(l.sourceRow), leadId: text(l.leadId), createdAt: text(l.createdAt), updatedAt: text(l.updatedAt),
    source: text(l.source), phone: text(l.whatsappNumber), customerName: text(l.customerName), displayName: text(l.displayName),
    lastMessage: text(l.lastMessage), messageType: text(l.messageType), mediaLink: text(l.mediaLink), status: text(l.status),
    leadType: text(l.leadType), assignedTo: text(l.assignedTo), notes: text(l.notes), existingCustomerId: text(l.existingCustomerId),
    convertedCustomerId: text(l.convertedCustomerId), firstContactDate: text(l.firstContactDate), lastContactDate: text(l.lastContactDate),
    messageCount: number(l.messageCount), lastMessageId: text(l.lastMessageId), direction: text(l.direction),
    whatsappSort: number(l.whatsappSort), hasWhatsappSort: l.whatsappSort !== null && l.whatsappSort !== undefined && l.whatsappSort !== "",
    callDone: l.callDone === true ? "Yes" : "No", leadResult: text(l.leadResult), nextFollowUpDate: text(l.nextFollowUpDate), nextFollowUpTime: timeOnly(l.nextFollowUpTime),
    callRecordingLink: text(l.callRecordingLink), leadNo: number(l.leadNo), lastActionBy: text(l.lastActionBy), lastActionAt: text(l.lastActionAt),
    noteHistory: text(l.notes).split(/\r?\n/).map((line: string) => line.trim()).filter(Boolean).reverse(),
  };
}
// Mirrors DEFAULT_NOT_COMPLETED_REASONS in Config.js. Only a fallback: once the
// settings table carries the category, that is what the app shows.
const DEFAULT_NOT_COMPLETED_REASONS = [
  "العميل غير متواجد", "مؤجل بطلب العميل", "نقص مواد",
  "يحتاج زيارة ثانية", "لم يُسمح بالدخول", "سبب آخر",
];

function reportDto(row: any) {
  const r = camel(row || {});
  return {
    ...r, reportId: text(r.reportId), appointmentId: text(r.appointmentId), customerId: text(r.customerId),
    customerName: text(r.customerName), phone: text(r.phone), visitStatus: text(r.visitStatus),
    serviceCompleted: r.serviceCompleted === true ? "Yes" : r.serviceCompleted === false ? "No" : text(r.serviceCompleted),
    paymentReceived: r.paymentReceived === true ? "Yes" : r.paymentReceived === false ? "No" : text(r.paymentReceived),
    technicianNotes: text(r.technicianNotes), photoLink: text(r.photoFileLinks || r.photoLink),
    voiceLink: text(r.voiceNoteLinks || r.voiceLink), createdBy: text(r.createdBy), createdDate: bahrainStamp(r.createdDate),
    technicianId: text(r.technicianId), technicianName: text(r.technicianName), collectedAmount: number(r.collectedAmount),
    paymentMethod: text(r.paymentMethod), materialsSummary: text(r.materialsSummary), warrantyMonths: text(r.warrantyMonths),
    notCompletedReason: text(r.notCompletedReason),
    appointmentDate: dateOnly(r.appointmentDate || r.reportDate), serviceType: text(r.serviceType), block: parseBlock(r.visitAddress),
  };
}

const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

async function rpc(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
}


/* --- Manager dashboard on the fast path -----------------------------------
   The KPIs are already computed inside Postgres (crm_manager_dashboard_kpis);
   what made the manager tab slow was the Apps Script hop and its cold start.
   The code gate lives in crm_settings, so the whole flow can run here. */
async function managerPassword(): Promise<string> {
  const { data, error } = await db.from("crm_settings").select("value")
    .eq("category", "Manager Password").eq("active", true)
    .order("sort_order").limit(1);
  if (error) throw error;
  return text(data?.[0]?.value) || "3047";
}
async function assertManagerPassword(pass: unknown) {
  if (text(pass) !== await managerPassword()) throw new Error("كلمة مرور صفحة المدير غير صحيحة.");
}
function managerRange(month: string, compare: string) {
  const now = bahrainDate();
  const m = /^\d{4}-\d{2}$/.test(month) ? month : now.slice(0, 7);
  const year = Number(m.slice(0, 4)), mon = Number(m.slice(5, 7));
  const lastDay = new Date(year, mon, 0).getDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  const start = m + "-01", fullEnd = m + "-" + pad(lastDay);
  const inProgress = m === now.slice(0, 7);
  const end = inProgress ? now : fullEnd;
  const throughDay = Number(end.slice(8, 10)) || lastDay;
  let prevKey = compare;
  const chosen = /^\d{4}-\d{2}$/.test(prevKey) && prevKey !== m;
  if (!chosen) {
    let pm = mon - 1, py = year;
    if (pm < 1) { pm = 12; py -= 1; }
    prevKey = py + "-" + pad(pm);
  }
  const prevLast = new Date(Number(prevKey.slice(0, 4)), Number(prevKey.slice(5, 7)), 0).getDate();
  const prevThrough = inProgress ? Math.min(throughDay, prevLast) : prevLast;
  return { month: m, start, end, fullEnd, inProgress, throughDay, monthDays: lastDay,
    prevMonth: prevKey, prevStart: prevKey + "-01", prevEnd: prevKey + "-" + pad(prevThrough),
    prevChosen: chosen, prevThroughDay: prevThrough };
}

async function reserveId(prefix: string) {
  const ids = await rpc("crm_reserve_ids", { p_prefix: prefix, p_count: 1 });
  const id = Array.isArray(ids) ? text(ids[0]) : "";
  if (!id) throw new Error(`Could not reserve ${prefix} ID.`);
  return id;
}

async function oneCustomer(customerId: unknown) {
  const { data, error } = await db.from("crm_customers").select("*").eq("customer_id", text(customerId)).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Customer not found.");
  return data;
}

async function enqueueGoogleJob(eventType: string, entityType: string, entityId: string, payload: any = {}) {
  const stamp = crypto.randomUUID();
  const { error } = await db.from("crm_sync_outbox").insert({
    event_key: `google:${eventType}:${entityId}:${stamp}`, event_type: eventType,
    entity_type: entityType, entity_id: entityId, payload, status: "pending", attempts: 0,
  });
  if (error) console.error("Google side-effect queue warning", error);
}

async function applyMaterialUsageDirect(appointmentId: string, technicianId: string, entries: any[], createdBy: string) {
  if (!technicianId || !Array.isArray(entries) || !entries.length) return [];
  const summaries: string[] = [];
  for (const entry of entries) {
    const allocationId = text(entry.allocationId), used = number(entry.used), returned = number(entry.returned);
    if (!allocationId || !Number.isInteger(used) || !Number.isInteger(returned) || used < 0 || returned < 0) throw new Error("Material quantities must be whole numbers of zero or more.");
    const { data: allocation, error } = await db.from("crm_appointment_materials").select("*").eq("allocation_id", allocationId).maybeSingle();
    if (error) throw error;
    if (!allocation || text(allocation.appointment_id) !== appointmentId || text(allocation.technician_id) !== technicianId) throw new Error("A material line does not belong to this visit.");
    const available = number(allocation.quantity_remaining);
    if (used + returned > available) throw new Error(`${text(allocation.item_name)}: used plus returned exceeds remaining quantity.`);
    const remaining = available - used - returned, totalUsed = number(allocation.quantity_used) + used, totalReturned = number(allocation.quantity_returned) + returned;
    const { error: allocationError } = await db.from("crm_appointment_materials").update({ quantity_used: totalUsed,
      quantity_returned: totalReturned, quantity_remaining: remaining, status: remaining === 0 ? "Closed" : "Partially Used", updated_date: isoNow() }).eq("allocation_id", allocationId);
    if (allocationError) throw allocationError;
    const { data: stock, error: stockError } = await db.from("crm_technician_stock").select("quantity_with_technician").eq("technician_id", technicianId).eq("item_id", allocation.item_id).maybeSingle();
    if (stockError) throw stockError;
    const newStock = Math.max(0, number(stock?.quantity_with_technician) - used - returned);
    const { error: stockUpdateError } = await db.from("crm_technician_stock").update({ quantity_with_technician: newStock, last_updated: isoNow() }).eq("technician_id", technicianId).eq("item_id", allocation.item_id);
    if (stockUpdateError) throw stockUpdateError;
    if (returned > 0) {
      const { data: item, error: itemError } = await db.from("crm_inventory_items").select("quantity_on_hand").eq("item_id", allocation.item_id).maybeSingle();
      if (itemError) throw itemError;
      const { error: returnError } = await db.from("crm_inventory_items").update({ quantity_on_hand: number(item?.quantity_on_hand) + returned, last_updated: isoNow() }).eq("item_id", allocation.item_id);
      if (returnError) throw returnError;
    }
    for (const movement of [{ qty: used, type: "Used on Visit" }, { qty: returned, type: "Returned to Store" }]) {
      if (!movement.qty) continue;
      const movementId = await reserveId("MOV");
      const { error: movementError } = await db.from("crm_inventory_movements").insert({ movement_id: movementId,
        movement_date: bahrainDate(), technician_id: technicianId, technician_name: allocation.technician_name,
        appointment_id: appointmentId, item_id: allocation.item_id, item_name: allocation.item_name, movement_type: movement.type,
        quantity: movement.qty, unit: allocation.unit, notes: "Recorded in visit report", created_by: createdBy, created_date: isoNow(), source_system: "supabase_primary" });
      if (movementError) throw movementError;
    }
    summaries.push(`${text(allocation.item_name)}: used ${used}, returned ${returned}, remaining ${remaining} ${text(allocation.unit)}`);
  }
  return summaries;
}

const APPOINTMENT_COLUMNS = "appointment_id,customer_id,customer_name,phone,service_type,appointment_date,start_time,end_time,technician_vehicle,price,payment_status,appointment_status,notes,created_by,created_date,calendar_event_id,notification_status,report_status,contract_id,visit_type,visit_address,visit_google_maps_link,final_price,payment_method,visit_address_2,visit_google_maps_link_2,day_order,booking_employees,source_row";

async function dispatch(fn: string, args: any[], auth: any = { scope: "office" }) {
  const input = args[0] || {};
  if (text(auth?.scope) === "technician") {
    const technicianId = text(auth.technicianId), technicianName = text(auth.technicianName);
    if (!technicianId || !technicianName) throw new Error("Invalid technician session.");
    if (fn === "getTechnicianBootstrapData") {
      const today = bahrainDate(), now = bahrainTime();
      const [summary, settingsQ, techQ] = await Promise.all([
        rpc("crm_technician_portal_bootstrap", { p_technician_id: technicianId, p_technician_name: technicianName, p_today: today, p_now: now }),
        db.from("crm_settings").select("category,value,code,sort_order").eq("active", true).order("sort_order"),
        db.from("crm_technicians").select("technician_id,name,type,phone,status,notes,email,vehicle").eq("technician_id", technicianId).maybeSingle(),
      ]);
      if (settingsQ.error) throw settingsQ.error; if (techQ.error) throw techQ.error; if (!techQ.data) throw new Error("Technician account not found.");
      const byCategory: Record<string, string[]> = {};
      (settingsQ.data || []).forEach((r: any) => { const key = text(r.category); (byCategory[key] ||= []).push(text(r.value)); });
      return { appName: "Pest Control CRM - Bahrain", technician: camel(techQ.data), settings: { today, currency: "BHD", currencyDecimals: 3,
        locale: "ar-BH-u-nu-latn", visitStatuses: byCategory["Visit Statuses"] || [], yesNo: ["Yes", "No"],
        notCompletedReasons: (byCategory["Not Completed Reasons"] || []).length
          ? byCategory["Not Completed Reasons"] : DEFAULT_NOT_COMPLETED_REASONS,
        paymentMethods: byCategory["Payment Methods"] || ["Cash", "BenefitPay", "Cheque", "Card"],
        expenseCategories: byCategory["Expense Categories"] || [], maxUploadMb: 10 },
        summary: { todayAppointments: number(summary?.todayAppointments), pendingReports: number(summary?.pendingReports),
          stockLines: number(summary?.stockLines), monthExpenses: number(summary?.monthExpenses) },
        nextAppointment: summary?.nextAppointment ? appointmentDto(summary.nextAppointment) : null };
    }
    if (fn === "getMyAppointments" || fn === "getMyReportAppointments") {
      const filters = fn === "getMyAppointments" ? input : {};
      const rows = await rpc("crm_technician_appointments", { p_technician_name: technicianName,
        p_date_from: dateOnly(filters.dateFrom) || null,
        p_date_to: fn === "getMyReportAppointments" ? bahrainDate() : dateOnly(filters.dateTo) || null,
        p_status: text(filters.status), p_unreported_only: fn === "getMyReportAppointments", p_limit: 500 });
      const appointments = (rows || []).map((raw: any) => { const a: any = appointmentDto(raw); const c = camel(raw);
        return { ...a, area: text(c.customerArea), secondaryPhone: text(c.secondaryPhone), address: text(c.resolvedAddress || a.address),
          mapsLink: mapsLink(c.resolvedMapsLink || a.mapsLink, c.resolvedAddress || a.address), hasReport: c.hasReport === true };
      });
      if (fn === "getMyReportAppointments" && appointments.length) {
        const ids = appointments.map((a: any) => a.appointmentId);
        const { data: materials, error } = await db.from("crm_appointment_materials").select("*").in("appointment_id", ids).eq("technician_id", technicianId);
        if (error) throw error;
        appointments.forEach((a: any) => a.materials = (materials || []).filter((m: any) => m.appointment_id === a.appointmentId).map((m: any) => {
          const x = camel(m); return { ...x, remaining: number(x.quantityRemaining), issued: number(x.quantityIssued), used: number(x.quantityUsed), returned: number(x.quantityReturned) };
        }));
      }
      return appointments;
    }
    if (fn === "getMyAppointmentById") {
      const id = text(args[0]);
      const { data: appointment, error } = await db.from("crm_appointments").select("*").eq("appointment_id", id).eq("technician_vehicle", technicianName).maybeSingle();
      if (error) throw error; if (!appointment) throw new Error("Appointment not found or not assigned to you.");
      const [customerQ, materialsQ, reportQ] = await Promise.all([
        db.from("crm_customers").select("*").eq("customer_id", appointment.customer_id).maybeSingle(),
        db.from("crm_appointment_materials").select("*").eq("appointment_id", id).eq("technician_id", technicianId),
        db.from("crm_visit_reports").select("*").eq("appointment_id", id).order("created_date", { ascending: false }).limit(1),
      ]);
      const firstError = customerQ.error || materialsQ.error || reportQ.error; if (firstError) throw firstError;
      const a: any = appointmentDto(appointment), customer = customerQ.data ? customerDto(customerQ.data) : null;
      return { ...a, secondaryPhone: customer?.secondaryPhone || "", area: customer?.area || "", address: a.address || customer?.address || "",
        mapsLink: a.mapsLink || customer?.mapsLink || "", materials: camel(materialsQ.data || []).map((m: any) => ({ ...m, remaining: number(m.quantityRemaining) })),
        report: reportQ.data?.length ? reportDto(reportQ.data[0]) : null };
    }
    if (fn === "getMyVisitReports") {
      const rows = await rpc("crm_technician_reports", { p_technician_id: technicianId, p_technician_name: technicianName, p_limit: 250 });
      return (rows || []).map(reportDto);
    }
    if (fn === "getMyExpenses") {
      const { data, error } = await db.from("crm_technician_expenses").select("*").eq("technician_id", technicianId).order("expense_date", { ascending: false }).limit(100);
      if (error) throw error; return camel(data || []);
    }
    if (fn === "getMyInventory") {
      const { data, error } = await db.from("crm_technician_stock").select("*").eq("technician_id", technicianId).gt("quantity_with_technician", 0).order("item_name");
      if (error) throw error; return camel(data || []).map((s: any) => ({ ...s, quantity: number(s.quantityWithTechnician) }));
    }
    if (fn === "updateMyAppointmentStatus") {
      const id = text(args[0]), status = text(args[1]);
      if (!["Confirmed", "In Progress"].includes(status)) throw new Error("Use the visit report to complete or close an appointment.");
      const { data, error } = await db.from("crm_appointments").update({ appointment_status: status }).eq("appointment_id", id)
        .eq("technician_vehicle", technicianName).select("appointment_id").maybeSingle();
      if (error) throw error; if (!data) throw new Error("Appointment not found or not assigned to you.");
      await enqueueGoogleJob("appointment_status", "appointment", id, { appointmentId: id, status });
      return { appointmentId: id, status };
    }
    if (fn === "addTechnicianExpense") {
      const expense = input;
      const amount = number(expense.amount); if (!dateOnly(expense.expenseDate) || !text(expense.category) || amount <= 0) throw new Error("Date, category and a positive amount are required.");
      const id = await reserveId("EXP");
      const { data: tech } = await db.from("crm_technicians").select("vehicle").eq("technician_id", technicianId).maybeSingle();
      const { error } = await db.from("crm_technician_expenses").insert({ expense_id: id, technician_id: technicianId, technician_name: technicianName,
        expense_date: dateOnly(expense.expenseDate), category: text(expense.category), amount, vehicle: text(tech?.vehicle), appointment_id: text(expense.appointmentId) || null,
        description: text(expense.description), receipt_link: text(expense.receiptLink), status: "Submitted", created_date: isoNow(), source_system: "supabase_primary" });
      if (error) throw error; return { expenseId: id };
    }
    if (fn === "submitTechnicianVisitReport") {
      const form = { ...input, technicianId, createdBy: technicianName };
      const { data: mine, error } = await db.from("crm_appointments").select("appointment_id").eq("appointment_id", text(form.appointmentId)).eq("technician_vehicle", technicianName).maybeSingle();
      if (error) throw error; if (!mine) throw new Error("Appointment not found or not assigned to you.");
      return dispatch("addVisitReport", [form], { scope: "office" });
    }
    if (fn === "updateMyVisitReport" || fn === "deleteMyVisitReport") {
      const reportId = fn === "updateMyVisitReport" ? text(input.reportId) : text(args[0]);
      const { data: mine, error } = await db.from("crm_visit_reports").select("report_id").eq("report_id", reportId).eq("technician_id", technicianId).maybeSingle();
      if (error) throw error; if (!mine) throw new Error("Report not found or does not belong to you.");
      return dispatch(fn === "updateMyVisitReport" ? "updateVisitReport" : "deleteVisitReport", fn === "updateMyVisitReport" ? [input] : [reportId], { scope: "office" });
    }
    throw new Error(`Unsupported technician operation: ${fn}`);
  }
  if (fn === "addCustomer" || fn === "updateCustomer") {
    const updating = fn === "updateCustomer";
    const customerId = updating ? text(input.customerId) : await reserveId("CUST");
    const customerName = text(input.customerName);
    if (!customerName) throw new Error("Customer name is required.");
    const phone = normalizedPhone(input.phone);
    const secondaryPhone = text(input.secondaryPhone) ? normalizedPhone(input.secondaryPhone) : "";
    if (digits(phone) === digits(secondaryPhone) && secondaryPhone) throw new Error("The second phone number must be different.");
    const matchingDigits = Array.from(new Set([digits(phone), digits(secondaryPhone)]
      .flatMap(phoneDigitVariants))).filter(Boolean);
    const { data: duplicates, error: duplicateError } = await db.from("crm_customers")
      .select("customer_id,customer_name,phone,secondary_phone")
      .or(matchingDigits.map(d => `phone_digits.eq.${d},secondary_phone_digits.eq.${d}`).join(","));
    if (duplicateError) throw duplicateError;
    const duplicate = (duplicates || []).find((r: any) => text(r.customer_id) !== customerId);
    if (duplicate) throw new Error(`That phone number already belongs to ${text(duplicate.customer_name)} (${text(duplicate.customer_id)}).`);
    const parts = [
      text(input.apartment) ? `شقة ${text(input.apartment)}` : "",
      text(input.building) ? `مبنى ${text(input.building)}` : "",
      text(input.road) ? `طريق ${text(input.road)}` : "",
      text(input.block) ? `مجمع ${text(input.block)}` : "",
    ].filter(Boolean);
    const address = parts.join("، ") || text(input.address);
    const stamp = isoNow();
    const row: any = {
      customer_id: customerId, customer_name: customerName, phone,
      secondary_phone: secondaryPhone || null, area: text(input.area), governorate: text(input.governorate),
      address, building: text(input.building), road: text(input.road), block: text(input.block), apartment: text(input.apartment),
      google_maps_link: text(input.googleMapsLink), secondary_address: text(input.secondaryAddress),
      secondary_google_maps_link: text(input.secondaryMapsLink), address_3: text(input.address3),
      google_maps_link_3: text(input.mapsLink3), address_4: text(input.address4), google_maps_link_4: text(input.mapsLink4),
      address_5: text(input.address5), google_maps_link_5: text(input.mapsLink5), lead_source: text(input.leadSource),
      contact_status: text(input.contactStatus) || "Contacted", customer_type: text(input.customerType) || "Potential",
      notes: text(input.notes), last_updated: stamp, source_system: "supabase_primary",
    };
    if (!updating) Object.assign(row, { created_by: "CRM Web App", created_date: stamp });
    const query = updating
      ? db.from("crm_customers").update(row).eq("customer_id", customerId).select("*").maybeSingle()
      : db.from("crm_customers").insert(row).select("*").single();
    const { data: saved, error } = await query;
    if (error) throw error;
    if (!saved) throw new Error("Customer could not be saved.");
    await Promise.all([
      db.from("crm_leads").update({ customer_name: customerName, existing_customer_id: customerId,
        converted_customer_id: customerId, status: "Existing Customer", lead_type: "Existing Customer", updated_at: stamp })
        .in("whatsapp_digits", matchingDigits),
      updating ? rpc("crm_sync_customer_identity", { p_customer_id: customerId, p_customer_name: customerName, p_phone: phone }) : Promise.resolve(null),
    ]);
    return customerDto(saved);
  }
  if (fn === "getCustomerDeleteImpact") {
    const id = text(args[0]);
    await oneCustomer(id);
    const tables = ["crm_appointments", "crm_visit_reports", "crm_follow_ups", "crm_customer_calls", "crm_annual_contracts"];
    const results = await Promise.all(tables.map(table => db.from(table).select("*", { count: "exact", head: true }).eq("customer_id", id)));
    const counts = results.map(r => { if (r.error) throw r.error; return r.count || 0; });
    return { appointments: counts[0], reports: counts[1], followUps: counts[2], calls: counts[3], contracts: counts[4], totalLinked: counts.reduce((a, b) => a + b, 0) };
  }
  if (fn === "deleteCustomer") {
    const id = text(args[0]), allowLinked = args[1] === true;
    const impact: any = await dispatch("getCustomerDeleteImpact", [id]);
    if (impact.totalLinked && !allowLinked) throw new Error("Customer has linked records. Confirm linked-data deletion first.");
    const { error } = await db.from("crm_customers").delete().eq("customer_id", id);
    if (error) throw error;
    await db.from("crm_leads").update({ existing_customer_id: null, converted_customer_id: null, status: "New", lead_type: "New" })
      .or(`existing_customer_id.eq.${id},converted_customer_id.eq.${id}`);
    return { customerId: id, ...impact };
  }
  if (fn === "addCustomerFollowUp") {
    const customer = await oneCustomer(input.customerId);
    let due = dateOnly(input.followUpDate);
    const afterDays = Math.floor(number(input.afterDays));
    if (!due && afterDays > 0) due = addDays(bahrainDate(), afterDays);
    if (!due) throw new Error("Follow-up date or number of days is required.");
    const id = await reserveId("FU");
    const row = { follow_up_id: id, customer_id: customer.customer_id, customer_name: customer.customer_name,
      phone: customer.phone, follow_up_date: due, follow_up_status: "Pending", reason: text(input.reason) || "Customer follow-up",
      notes: text(input.notes), created_by: "CRM Web App", source_system: "supabase_primary" };
    const { error } = await db.from("crm_follow_ups").insert(row);
    if (error) throw error;
    return { followUpId: id, followUpDate: due };
  }
  if (fn === "addCustomerCall") {
    const customer = await oneCustomer(input.customerId);
    const direction = text(input.direction), channel = text(input.channel);
    if (!direction || !channel) throw new Error("Call direction and channel are required.");
    const id = await reserveId("CALL"), stamp = isoNow();
    const { error } = await db.from("crm_customer_calls").insert({ call_id: id, customer_id: customer.customer_id,
      customer_name: customer.customer_name, phone: customer.phone, call_date: text(input.callDate) || stamp,
      direction, channel, duration: text(input.duration), recording_link: text(input.recordingLink), file_name: text(input.fileName),
      notes: text(input.notes), call_result: text(input.callResult),
      created_by: text(input.createdBy) || "CRM Web App", created_date: stamp,
      source_system: "supabase_primary" });
    if (error) throw error;
    return { callId: id, customerId: customer.customer_id };
  }
  if (fn === "createLeadManually") {
    const phone = normalizedPhone(input.phone), phoneDigits = digits(phone), stamp = isoNow();
    const { data: existing, error: existingError } = await db.from("crm_leads").select("lead_id").eq("whatsapp_digits", phoneDigits).maybeSingle();
    if (existingError) throw existingError;
    if (existing) throw new Error("This phone number already exists in leads.");
    const id = await reserveId("LEAD");
    const customer = await findCustomerByPhone(phoneDigits);
    const row = { lead_id: id, created_at: stamp, updated_at: stamp, source: text(input.source) || "Manual",
      whatsapp_number: phone, customer_name: text(input.customerName), display_name: text(input.customerName), last_message: "",
      status: customer ? "Existing Customer" : "New", lead_type: customer ? "Existing Customer" : "New", notes: text(input.notes),
      existing_customer_id: customer?.customer_id || null, converted_customer_id: customer?.customer_id || null,
      first_contact_date: stamp, last_contact_date: stamp, message_count: 0, direction: "Manual", source_system: "supabase_primary" };
    const { data: saved, error } = await db.from("crm_leads").insert(row).select("*").single();
    if (error) throw error;
    return leadDto(saved);
  }
  if (fn === "updateLeadCheck") {
    const id = text(input.leadId), result = text(input.leadResult), stamp = isoNow();
    if (!id) throw new Error("Lead is required.");
    const resultStatus: Record<string, string> = {
      "Potential":"Potential", "Interested":"Potential", "Follow Up Later":"Follow Up", "No Answer":"Follow Up",
      "Refused":"Lost", "Too Expensive":"Lost", "Chose Another Company":"Lost", "Not Interested":"Lost",
      "Booked":"Booked", "Existing Customer":"Existing Customer", "Call Done":"Contacted",
    };
    // Notes are an append-only history, exactly like the Apps Script path: a
    // new note is stamped and added below the old ones, and a blank note box
    // must never erase what previous calls recorded.
    const { data: current, error: currentError } = await db.from("crm_leads").select("notes").eq("lead_id", id).maybeSingle();
    if (currentError) throw currentError;
    if (!current) throw new Error("Lead not found.");
    let notes = text(current.notes);
    const newNote = text(input.notes);
    if (newNote) {
      const who = text(input.actionBy) || "CRM";
      const stamped = `[${bahrainDate()} ${bahrainTime().slice(0, 5)} · ${who}] ${newNote}`;
      notes = notes ? notes + "\n" + stamped : stamped;
    }
    const followDate = dateOnly(input.nextFollowUpDate) || null;
    const followTime = timeOnly(input.nextFollowUpTime) || null;
    const patch: any = { customer_name: text(input.customerName), call_done: boolValue(input.callDone), lead_result: result,
      next_follow_up_date: followDate, next_follow_up_time: followTime, notes, call_recording_link: text(input.callRecordingLink),
      last_action_by: text(input.actionBy), last_action_at: stamp, updated_at: stamp };
    if (result) patch.status = resultStatus[result] || result;
    const { data: saved, error } = await db.from("crm_leads").update(patch).eq("lead_id", id).select("*").maybeSingle();
    if (error) throw error;
    if (!saved) throw new Error("Lead not found.");
    // The follow-ups page is where the team chases calls, so a lead follow-up
    // must live there too - one open row per lead, moved on every evaluation.
    const { data: openFu } = await db.from("crm_follow_ups").select("follow_up_id")
      .eq("lead_id", id).eq("follow_up_status", "Pending").limit(1).maybeSingle();
    if (followDate) {
      const fuRow = { customer_name: text(saved.customer_name || saved.display_name), phone: text(saved.whatsapp_number),
        follow_up_date: followDate, follow_up_time: followTime,
        reason: "Lead call follow-up", notes: text(input.notes) || undefined,
        created_by: text(input.actionBy) || "CRM Web App" };
      if (openFu) {
        const { error: fuError } = await db.from("crm_follow_ups").update(fuRow).eq("follow_up_id", openFu.follow_up_id);
        if (fuError) throw fuError;
      } else {
        const fuId = await reserveId("FU");
        const { error: fuError } = await db.from("crm_follow_ups").insert({ follow_up_id: fuId, lead_id: id,
          follow_up_status: "Pending", source_system: "supabase_primary", ...fuRow, notes: text(input.notes) });
        if (fuError) throw fuError;
      }
    } else if (openFu) {
      // The follow-up date was cleared - the chase is over.
      const { error: fuError } = await db.from("crm_follow_ups").update({ follow_up_status: "Completed" }).eq("follow_up_id", openFu.follow_up_id);
      if (fuError) throw fuError;
    }
    const linkedId = text(saved.converted_customer_id || saved.existing_customer_id);
    if (linkedId && text(input.customerName)) await db.from("crm_customers").update({ customer_name: text(input.customerName), last_updated: stamp }).eq("customer_id", linkedId);
    return leadDto(saved);
  }
  if (fn === "convertLeadToCustomer") {
    const leadId = text(args[0]);
    const { data: lead, error: leadError } = await db.from("crm_leads").select("*").eq("lead_id", leadId).maybeSingle();
    if (leadError) throw leadError;
    if (!lead) throw new Error("Lead not found.");
    const phone = normalizedPhone(lead.whatsapp_number), phoneDigits = digits(phone);
    const existing = await findCustomerByPhone(phoneDigits);
    let customer: any = existing;
    if (!customer) {
      const result: any = await dispatch("addCustomer", [{ customerName: text(lead.customer_name || lead.display_name || phone), phone,
        leadSource: text(lead.source) || "WhatsApp", contactStatus: "Contacted", customerType: "Potential", notes: text(lead.notes) }]);
      customer = await oneCustomer(result.customerId);
    }
    await db.from("crm_leads").update({ customer_name: customer.customer_name, status: "Existing Customer", lead_type: "Existing Customer",
      existing_customer_id: customer.customer_id, converted_customer_id: customer.customer_id, updated_at: isoNow() }).eq("lead_id", leadId);
    return { leadId, customerId: customer.customer_id, customerName: customer.customer_name, phone: customer.phone };
  }
  if (fn === "assignLeadNumbers") {
    const { data: rows, error } = await db.from("crm_leads").select("lead_id,lead_no").is("lead_no", null).order("whatsapp_sort", { ascending: true, nullsFirst: false }).limit(5000);
    if (error) throw error;
    const { data: maxRows } = await db.from("crm_leads").select("lead_no").not("lead_no", "is", null).order("lead_no", { ascending: false }).limit(1);
    let next = number(maxRows?.[0]?.lead_no) + 1;
    for (const row of rows || []) { const { error: updateError } = await db.from("crm_leads").update({ lead_no: next++ }).eq("lead_id", row.lead_id); if (updateError) throw updateError; }
    return { assigned: (rows || []).length, nextNumber: next };
  }
  if (fn === "deleteAppointment") {
    const id = text(args[0]);
    const { data: existing, error: findError } = await db.from("crm_appointments").select("appointment_id,calendar_event_id").eq("appointment_id", id).maybeSingle();
    if (findError) throw findError;
    if (!existing) throw new Error("Appointment not found.");
    const { error } = await db.from("crm_appointments").delete().eq("appointment_id", id);
    if (error) throw error;
    await enqueueGoogleJob("appointment_deleted", "appointment", id, { calendarEventId: text(existing.calendar_event_id) });
    return { appointmentId: id };
  }
  if (fn === "createAppointment" || fn === "updateAppointment") {
    const updating = fn === "updateAppointment";
    const appointmentId = updating ? text(args[0]) : await reserveId("APPT");
    const form = updating ? (args[1] || {}) : input;
    const customer = await oneCustomer(form.customerId);
    const appointmentDate = dateOnly(form.appointmentDate), startTime = timeOnly(form.startTime) || null, endTime = timeOnly(form.endTime) || null;
    const technician = text(form.technician), serviceType = text(form.serviceType);
    if (!appointmentDate || !serviceType) throw new Error("Customer, service and date are required.");
    if (Boolean(startTime) !== Boolean(endTime)) throw new Error("Enter both start and end time, or leave both empty.");
    if (startTime && endTime && endTime <= startTime) throw new Error("End time must be after start time.");
    const sameDayQuery = db.from("crm_appointments").select("appointment_id,start_time").eq("customer_id", customer.customer_id)
      .eq("appointment_date", appointmentDate).neq("appointment_status", "Cancelled");
    if (updating) sameDayQuery.neq("appointment_id", appointmentId);
    const { data: sameDay, error: sameDayError } = await sameDayQuery.limit(1);
    if (sameDayError) throw sameDayError;
    if (sameDay?.length) throw new Error(`This customer already has an appointment on the same day (${sameDay[0].appointment_id}).`);
    if (technician && startTime && endTime) {
      let conflictQuery = db.from("crm_appointments").select("appointment_id,start_time,end_time,customer_name")
        .eq("technician_vehicle", technician).eq("appointment_date", appointmentDate)
        .neq("appointment_status", "Cancelled").lt("start_time", endTime).gt("end_time", startTime);
      if (updating) conflictQuery = conflictQuery.neq("appointment_id", appointmentId);
      const { data: conflicts, error: conflictError } = await conflictQuery.limit(5);
      if (conflictError) throw conflictError;
      if (conflicts?.length) throw new Error(`${technician} already has ${conflicts[0].appointment_id} at this time.`);
    }
    /* Booking addresses -----------------------------------------------------
       Each address is either a SAVED slot on the customer, or a NEW one typed
       on the form. A new address is filed into the first EMPTY slot; a slot
       that already holds an address is never overwritten from here. That rule
       is what stops a booking from rewriting the customer's main address. */
    const ADDRESS_SLOTS: [string, string, string][] = [
      ["primary", "address", "google_maps_link"],
      ["secondary", "secondary_address", "secondary_google_maps_link"],
      ["third", "address_3", "google_maps_link_3"],
      ["fourth", "address_4", "google_maps_link_4"],
      ["fifth", "address_5", "google_maps_link_5"],
    ];
    const slotAddress = (key: string) => {
      const slot = ADDRESS_SLOTS.find(sl => sl[0] === key);
      return slot ? { address: text((customer as any)[slot[1]]), maps: text((customer as any)[slot[2]]) } : null;
    };
    const composeAddress = (apartment: unknown, building: unknown, road: unknown, block: unknown) =>
      [text(apartment) ? `شقة ${text(apartment)}` : "", text(building) ? `مبنى ${text(building)}` : "",
       text(road) ? `طريق ${text(road)}` : "", text(block) ? `مجمع ${text(block)}` : ""].filter(Boolean).join("، ");

    // The slots already spoken for, so two new addresses on one booking cannot
    // both claim the same one.
    const claimed: string[] = [];
    const freeSlot = () => {
      const slot = ADDRESS_SLOTS.find(sl => !text((customer as any)[sl[1]]) && claimed.indexOf(sl[0]) < 0);
      if (slot) claimed.push(slot[0]);
      return slot || null;
    };

    function resolveAddress(target: string, parts: any, typed: string, maps: string) {
      if (target && target !== "new") {
        const saved = slotAddress(target);
        // A saved address is used as it stands; nothing is written back.
        if (saved && saved.address) return { address: saved.address, maps: saved.maps, slot: null as any };
      }
      const address = composeAddress(parts.apartment, parts.building, parts.road, parts.block) || text(typed);
      if (!address) return { address: "", maps: text(maps), slot: null as any };
      return { address, maps: text(maps), slot: freeSlot() };
    }

    const main = resolveAddress(text(form.addressTarget), form, text(form.typedAddress), text(form.googleMapsLink));
    const wantsSecond = form.hasSecondAddress === true || !!text(form.secondAddressTarget) || !!text(form.secondVisitAddress);
    const second = wantsSecond
      ? resolveAddress(text(form.secondAddressTarget),
          { apartment: form.secondApartment, building: form.secondBuilding, road: form.secondRoad, block: form.secondBlock },
          text(form.secondVisitAddress), text(form.secondVisitMapsLink))
      : { address: "", maps: "", slot: null as any };

    const fallbackAddress = slotAddress("primary");
    const visitAddress = main.address || (fallbackAddress ? fallbackAddress.address : "");
    const visitMaps = main.maps || (main.address ? "" : (fallbackAddress ? fallbackAddress.maps : ""));
    const secondAddress = second.address, secondMaps = second.maps;

    const amount = text(form.price) === "" ? 0 : number(form.price);
    if (amount < 0) throw new Error("Price must be zero or more.");
    const stamp = isoNow();
    const common: any = { customer_id: customer.customer_id, customer_name: customer.customer_name, phone: customer.phone,
      service_type: serviceType, appointment_date: appointmentDate, start_time: startTime, end_time: endTime,
      technician_vehicle: technician || null, price: amount, payment_status: text(form.paymentStatus) || "Unpaid",
      appointment_status: text(form.appointmentStatus) || "Scheduled", notes: text(form.notes), contract_id: text(form.contractId) || null,
      visit_type: text(form.visitType) || "Appointment", visit_address: visitAddress, visit_google_maps_link: visitMaps,
      visit_address_2: secondAddress, visit_google_maps_link_2: secondMaps, booking_employees: Array.isArray(form.bookingEmployee) ? form.bookingEmployee.join(", ") : text(form.bookingEmployee),
      notification_status: "Pending", source_system: "supabase_primary" };
    let saved: any;
    if (updating) {
      const { data, error } = await db.from("crm_appointments").update(common).eq("appointment_id", appointmentId).select("*").maybeSingle();
      if (error) throw error; if (!data) throw new Error("Appointment not found."); saved = data;
    } else {
      const { count, error: countError } = await db.from("crm_appointments").select("*", { count: "exact", head: true }).eq("appointment_date", appointmentDate);
      if (countError) throw countError;
      Object.assign(common, { appointment_id: appointmentId, created_by: text(common.booking_employees).split(",")[0] || "CRM Web App",
        created_date: stamp, report_status: "Required", day_order: (count || 0) + 1 });
      const { data, error } = await db.from("crm_appointments").insert(common).select("*").single();
      if (error) throw error; saved = data;
    }
    // File any newly typed address into the empty slot it claimed. Existing
    // addresses are left exactly as they are.
    const addressPatch: any = {};
    [main, second].forEach(part => {
      if (!part.slot || !part.address) return;
      addressPatch[part.slot[1]] = part.address;
      if (part.maps) addressPatch[part.slot[2]] = part.maps;
      if (part.slot[0] === "primary") {
        Object.assign(addressPatch, { building: text(form.building), road: text(form.road),
          block: text(form.block), apartment: text(form.apartment) });
      }
    });
    if (Object.keys(addressPatch).length) {
      addressPatch.last_updated = stamp;
      await db.from("crm_customers").update(addressPatch).eq("customer_id", customer.customer_id);
    }
    await enqueueGoogleJob(updating ? "appointment_updated" : "appointment_created", "appointment", appointmentId, { appointmentId });
    return { ...appointmentDto(saved), notification: { queued: true, email: false, calendar: false, message: "Google sync queued." } };
  }
  if (fn === "updateAppointmentStatus") {
    const id = text(args[0]), status = text(args[1]);
    if (!id || !status) throw new Error("Appointment and status are required.");
    const { data, error } = await db.from("crm_appointments").update({ appointment_status: status }).eq("appointment_id", id).select("appointment_id").maybeSingle();
    if (error) throw error; if (!data) throw new Error("Appointment not found.");
    await enqueueGoogleJob("appointment_status", "appointment", id, { appointmentId: id, status });
    return { appointmentId: id, status };
  }
  if (fn === "addVisitReport") {
    const appointmentId = text(input.appointmentId), notes = text(input.technicianNotes);
    if (!appointmentId || !text(input.visitStatus) || notes.length < 5) throw new Error("Appointment, visit status and clear notes are required.");
    const paid = /^(yes|نعم)$/i.test(text(input.paymentReceived)), amount = number(input.collectedAmount), method = paid ? text(input.paymentMethod) : "";
    if (paid && amount > 0 && !method) throw new Error("Choose a payment method.");
    const { data: appointment, error: appointmentFindError } = await db.from("crm_appointments").select("*").eq("appointment_id", appointmentId).maybeSingle();
    if (appointmentFindError) throw appointmentFindError; if (!appointment) throw new Error("Appointment not found.");
    const { count: existingCount, error: existingError } = await db.from("crm_visit_reports").select("*", { count: "exact", head: true }).eq("appointment_id", appointmentId);
    if (existingError) throw existingError; if (existingCount) throw new Error(`A visit report has already been filed for ${appointmentId}.`);
    const { data: technician } = await db.from("crm_technicians").select("technician_id,name").eq("name", appointment.technician_vehicle || "").maybeSingle();
    const reportId = await reserveId("RPT"), stamp = isoNow();
    const materialSummary = await applyMaterialUsageDirect(appointmentId, technician?.technician_id || "", input.materials || [], text(input.createdBy) || "CRM Web App");
    const row = { report_id: reportId, appointment_id: appointmentId, customer_id: appointment.customer_id,
      visit_status: text(input.visitStatus), service_completed: boolValue(input.serviceCompleted), payment_received: paid,
      technician_notes: notes, photo_file_links: text(input.photoLink), voice_note_links: text(input.voiceLink), created_by: text(input.createdBy) || "CRM Web App",
      created_date: stamp, technician_id: technician?.technician_id || null, technician_name: technician?.name || text(appointment.technician_vehicle),
      collected_amount: amount, materials_summary: materialSummary.join("\n"), customer_signature_link: text(input.customerSignatureLink),
      warranty_months: text(input.warrantyMonths) ? number(input.warrantyMonths) : null, payment_method: method,
      not_completed_reason: text(input.visitStatus) === "Completed" ? null : (text(input.notCompletedReason) || null),
      source_system: "supabase_primary" };
    const { error: insertError } = await db.from("crm_visit_reports").insert(row); if (insertError) throw insertError;
    const statusMap: Record<string, string> = { "Completed": "Completed", "Not Completed": "Not Completed", "Customer Not Available": "No Show", "Postponed": "Postponed" };
    const appointmentStatus = statusMap[text(input.visitStatus)] || text(input.visitStatus);
    const { error: apptUpdateError } = await db.from("crm_appointments").update({ report_status: "Filed", appointment_status: appointmentStatus,
      payment_status: paid ? "Paid" : appointment.payment_status, final_price: amount, payment_method: method }).eq("appointment_id", appointmentId);
    if (apptUpdateError) throw apptUpdateError;
    let followUpId = "";
    if (input.createFollowUpTask !== false) {
      followUpId = await reserveId("FU");
      const days = Math.min(Math.max(Math.floor(number(input.followUpDays)) || 7, 1), 365), due = dateOnly(input.followUpDate) || addDays(bahrainDate(), days);
      const { error: followError } = await db.from("crm_follow_ups").insert({ follow_up_id: followUpId, customer_id: appointment.customer_id,
        appointment_id: appointmentId, customer_name: appointment.customer_name, phone: appointment.phone, follow_up_date: due,
        follow_up_status: "Pending", reason: text(input.followUpReason) || "Visit follow-up", notes, created_by: text(input.createdBy) || "CRM Web App",
        source_system: "supabase_primary" });
      if (followError) throw followError;
    }
    await enqueueGoogleJob("report_saved", "visit_report", reportId, { appointmentId, customerId: appointment.customer_id });
    return { reportId, appointmentId, appointmentStatus, followUpId };
  }
  if (fn === "updateVisitReport") {
    const id = text(input.reportId), paid = /^(yes|نعم)$/i.test(text(input.paymentReceived));
    const amount = number(input.collectedAmount), method = paid ? text(input.paymentMethod) : "";
    if (!id || text(input.technicianNotes).length < 5) throw new Error("Write clear technician notes using at least 5 characters.");
    if (paid && amount > 0 && !method) throw new Error("Choose a payment method.");
    const { data: report, error: reportError } = await db.from("crm_visit_reports").update({ visit_status: text(input.visitStatus),
      service_completed: boolValue(input.serviceCompleted), payment_received: paid, technician_notes: text(input.technicianNotes),
      photo_file_links: text(input.photoLink), voice_note_links: text(input.voiceLink), collected_amount: amount,
      warranty_months: text(input.warrantyMonths) ? number(input.warrantyMonths) : null, payment_method: method,
      // Only touched when the caller actually sent it. An older client, or a
      // form that never loaded the picklist, must not be able to wipe a reason
      // it does not know about.
      ...(text(input.visitStatus) === "Completed" ? { not_completed_reason: null }
        : input.notCompletedReason === undefined ? {}
        : { not_completed_reason: text(input.notCompletedReason) || null }),
      last_updated: isoNow(), updated_by: "CRM Web App" }).eq("report_id", id).select("appointment_id,customer_id").maybeSingle();
    if (reportError) throw reportError;
    if (!report) throw new Error("Visit report not found.");
    const statusMap: Record<string, string> = { "Completed": "Completed", "Not Completed": "Not Completed", "Customer Not Available": "No Show", "Postponed": "Postponed" };
    const apptStatus = statusMap[text(input.visitStatus)] || text(input.visitStatus);
    const { error: appointmentError } = await db.from("crm_appointments").update({ report_status: "Filed", appointment_status: apptStatus,
      payment_status: paid ? "Paid" : "Unpaid", final_price: amount, payment_method: method }).eq("appointment_id", report.appointment_id);
    if (appointmentError) throw appointmentError;
    await enqueueGoogleJob("report_saved", "visit_report", id, { appointmentId: report.appointment_id, customerId: report.customer_id });
    return { reportId: id, appointmentId: report.appointment_id, appointmentStatus: apptStatus };
  }
  if (fn === "deleteVisitReport") {
    const id = text(args[0]);
    const { data: report, error: findError } = await db.from("crm_visit_reports").select("appointment_id").eq("report_id", id).maybeSingle();
    if (findError) throw findError;
    if (!report) throw new Error("Visit report not found.");
    const { error } = await db.from("crm_visit_reports").delete().eq("report_id", id);
    if (error) throw error;
    await db.from("crm_appointments").update({ report_status: null, appointment_status: "Scheduled", final_price: null, payment_method: null }).eq("appointment_id", report.appointment_id);
    await enqueueGoogleJob("report_deleted", "visit_report", id, { appointmentId: report.appointment_id });
    return { reportId: id, appointmentId: report.appointment_id };
  }
  if (fn === "addInventoryItem") {
    const quantity = number(input.quantity), minimum = number(input.minimumLevel);
    if (!text(input.itemName) || !text(input.unit)) throw new Error("Item name and unit are required.");
    if (!Number.isInteger(quantity) || !Number.isInteger(minimum) || quantity < 0 || minimum < 0) throw new Error("Quantities must be whole numbers.");
    const id = await reserveId("ITEM"), stamp = isoNow();
    const { error } = await db.from("crm_inventory_items").insert({ item_id: id, item_name: text(input.itemName), category: text(input.category),
      unit: text(input.unit), quantity_on_hand: quantity, minimum_level: minimum, status: "Active", notes: text(input.notes),
      last_updated: stamp, source_system: "supabase_primary" });
    if (error) throw error;
    return { itemId: id };
  }
  if (fn === "issueInventory") {
    const quantity = number(input.quantity);
    if (!text(input.technicianId) || !text(input.itemId) || !Number.isInteger(quantity) || quantity <= 0) throw new Error("Technician, item and a whole positive quantity are required.");
    const [techQ, itemQ] = await Promise.all([
      db.from("crm_technicians").select("technician_id,name").eq("technician_id", text(input.technicianId)).maybeSingle(),
      db.from("crm_inventory_items").select("*").eq("item_id", text(input.itemId)).maybeSingle(),
    ]);
    if (techQ.error) throw techQ.error; if (itemQ.error) throw itemQ.error;
    if (!techQ.data || !itemQ.data) throw new Error("Technician or inventory item not found.");
    if (quantity > number(itemQ.data.quantity_on_hand)) throw new Error(`Only ${number(itemQ.data.quantity_on_hand)} ${text(itemQ.data.unit)} are available.`);
    if (text(input.appointmentId)) {
      const { data: appointment, error } = await db.from("crm_appointments").select("technician_vehicle").eq("appointment_id", text(input.appointmentId)).maybeSingle();
      if (error) throw error; if (!appointment) throw new Error("Appointment not found.");
      if (text(appointment.technician_vehicle).toLowerCase() !== text(techQ.data.name).toLowerCase()) throw new Error("The appointment is assigned to another technician.");
    }
    const stamp = isoNow();
    const { error: itemError } = await db.from("crm_inventory_items").update({ quantity_on_hand: number(itemQ.data.quantity_on_hand) - quantity, last_updated: stamp }).eq("item_id", itemQ.data.item_id);
    if (itemError) throw itemError;
    const { data: stock, error: stockReadError } = await db.from("crm_technician_stock").select("quantity_with_technician").eq("technician_id", techQ.data.technician_id).eq("item_id", itemQ.data.item_id).maybeSingle();
    if (stockReadError) throw stockReadError;
    const { error: stockError } = await db.from("crm_technician_stock").upsert({ technician_id: techQ.data.technician_id, technician_name: techQ.data.name,
      item_id: itemQ.data.item_id, item_name: itemQ.data.item_name, quantity_with_technician: number(stock?.quantity_with_technician) + quantity,
      unit: itemQ.data.unit, last_updated: stamp, source_system: "supabase_primary" }, { onConflict: "technician_id,item_id" });
    if (stockError) throw stockError;
    let allocationId = "";
    if (text(input.appointmentId)) {
      allocationId = await reserveId("ALLOC");
      const { error } = await db.from("crm_appointment_materials").insert({ allocation_id: allocationId, appointment_id: text(input.appointmentId),
        technician_id: techQ.data.technician_id, technician_name: techQ.data.name, item_id: itemQ.data.item_id, item_name: itemQ.data.item_name,
        quantity_issued: quantity, quantity_used: 0, quantity_returned: 0, quantity_remaining: quantity, unit: itemQ.data.unit,
        status: "Issued", created_by: "CRM Web App", created_date: stamp, updated_date: stamp, source_system: "supabase_primary" });
      if (error) throw error;
    }
    const movementId = await reserveId("MOV");
    const { error: movementError } = await db.from("crm_inventory_movements").insert({ movement_id: movementId,
      movement_date: bahrainDate(), technician_id: techQ.data.technician_id, technician_name: techQ.data.name,
      appointment_id: text(input.appointmentId) || null, item_id: itemQ.data.item_id, item_name: itemQ.data.item_name,
      movement_type: "Issued to Technician", quantity, unit: itemQ.data.unit, notes: text(input.notes), created_by: "CRM Web App",
      created_date: stamp, source_system: "supabase_primary" });
    if (movementError) throw movementError;
    return { allocationId, movementId, itemId: itemQ.data.item_id, technicianId: techQ.data.technician_id };
  }
  if (fn === "createAnnualContract") {
    const customer = await oneCustomer(input.customerId), startDate = dateOnly(input.startDate), endDate = dateOnly(input.endDate);
    const frequencyDays = Math.floor(number(input.frequencyDays)), frequencyMonths = frequencyDays ? 0 : Math.floor(number(input.frequencyMonths));
    if (!startDate || !endDate || endDate < startDate || !text(input.serviceType)) throw new Error("Customer, service and valid contract dates are required.");
    if (!frequencyDays && ![1, 2, 3, 4, 6].includes(frequencyMonths)) throw new Error("Choose a valid visit frequency.");
    const contractId = await reserveId("CONT"), stamp = isoNow();
    const contractRow = { contract_id: contractId, customer_id: customer.customer_id, customer_name: customer.customer_name,
      service_type: text(input.serviceType), start_date: startDate, end_date: endDate, frequency_months: frequencyMonths,
      frequency_days: frequencyDays || null, visit_start_time: timeOnly(input.startTime) || null, visit_end_time: timeOnly(input.endTime) || null,
      technician_vehicle: text(input.technician) || null, price_per_visit: number(input.pricePerVisit), payment_status: text(input.paymentStatus) || "Unpaid",
      contract_status: "Active", next_visit_date: null, notes: text(input.notes), created_by: "CRM Web App", created_date: stamp,
      last_updated: stamp, source_system: "supabase_primary" };
    const { error } = await db.from("crm_annual_contracts").insert(contractRow); if (error) throw error;
    const generated: any = await dispatch("generateContractAppointments", [contractId]);
    return { contractId, createdAppointments: generated.created, skippedVisits: generated.skipped, unassignedVisits: generated.unassigned.length, nextVisitDate: generated.nextVisitDate };
  }
  if (fn === "generateContractAppointments") {
    const contractId = text(args[0]);
    const { data: contract, error } = await db.from("crm_annual_contracts").select("*,crm_customers(*)").eq("contract_id", contractId).maybeSingle();
    if (error) throw error; if (!contract) throw new Error("Contract not found.");
    if (text(contract.contract_status).toLowerCase() !== "active") throw new Error("Contract must be active.");
    const today = bahrainDate(), dates = contractDates(dateOnly(contract.start_date), dateOnly(contract.end_date), number(contract.frequency_months), number(contract.frequency_days)).filter(d => d >= today);
    const { data: existing, error: existingError } = await db.from("crm_appointments").select("appointment_date").eq("contract_id", contractId);
    if (existingError) throw existingError;
    const existingDates = new Set((existing || []).map((r: any) => dateOnly(r.appointment_date))), missing = dates.filter(d => !existingDates.has(d));
    const reserved = missing.length ? await rpc("crm_reserve_ids", { p_prefix: "APPT", p_count: missing.length }) : [];
    const customer: any = contract.crm_customers || {}, created: any[] = [], unassigned: any[] = [], skipped: any[] = [];
    const rows = missing.map((date, index) => {
      const appointmentId = text(reserved[index]), tech = text(contract.technician_vehicle);
      if (!tech) unassigned.push({ date, appointmentId, reason: "No technician selected for the contract." });
      created.push({ appointmentId, date, technician: tech });
      return { appointment_id: appointmentId, customer_id: contract.customer_id, customer_name: contract.customer_name, phone: customer.phone,
        service_type: contract.service_type, appointment_date: date, start_time: contract.visit_start_time, end_time: contract.visit_end_time,
        technician_vehicle: tech || null, price: number(contract.price_per_visit), payment_status: text(contract.payment_status) || "Unpaid",
        appointment_status: "Scheduled", notes: `زيارة دورية من العقد ${contractId}${text(contract.notes) ? " - " + text(contract.notes) : ""}`,
        created_by: "CRM Web App", created_date: isoNow(), notification_status: tech ? "Contract schedule - notification deferred." : "Unassigned contract visit",
        report_status: "Required", contract_id: contractId, visit_type: "Appointment", visit_address: text(customer.address),
        visit_google_maps_link: text(customer.google_maps_link), day_order: 0, source_system: "supabase_primary" };
    });
    if (rows.length) { const { error: insertError } = await db.from("crm_appointments").insert(rows); if (insertError) throw insertError; }
    const nextVisitDate = dates.find(d => d >= today) || null;
    await db.from("crm_annual_contracts").update({ next_visit_date: nextVisitDate, last_updated: isoNow() }).eq("contract_id", contractId);
    if (rows.length) await enqueueGoogleJob("contract_appointments_created", "contract", contractId, { contractId, appointmentIds: created.map(x => x.appointmentId) });
    return { contractId, created, skipped, unassigned, nextVisitDate };
  }
  if (fn === "updateContractStatus") {
    const id = text(args[0]), status = text(args[1]);
    if (!id || !["Active", "Paused", "Cancelled"].includes(status)) throw new Error("Invalid contract status.");
    const { data, error } = await db.from("crm_annual_contracts").update({ contract_status: status, last_updated: isoNow() }).eq("contract_id", id).select("contract_id").maybeSingle();
    if (error) throw error; if (!data) throw new Error("Contract not found.");
    if (status === "Cancelled") await db.from("crm_appointments").update({ appointment_status: "Cancelled", notification_status: "Pending" }).eq("contract_id", id).gte("appointment_date", bahrainDate());
    await enqueueGoogleJob("contract_status", "contract", id, { contractId: id, status });
    return { contractId: id, status };
  }
  if (fn === "updateFollowUpStatus") {
    const id = text(args[0]), status = text(args[1]), note = text(args[2]);
    if (!id || !["Pending", "Completed", "Cancelled"].includes(status)) throw new Error("Invalid follow-up status.");
    const { data: current } = await db.from("crm_follow_ups").select("notes").eq("follow_up_id", id).maybeSingle();
    const changes: any = { follow_up_status: status };
    if (note) changes.notes = [text(current?.notes), `[${new Date().toISOString()}] ${note}`].filter(Boolean).join("\n");
    const { data: updated, error } = await db.from("crm_follow_ups").update(changes).eq("follow_up_id", id).select("follow_up_id").maybeSingle();
    if (error) throw error;
    if (!updated) throw new Error("Follow-up not found.");
    return { followUpId: id, status };
  }
  if (fn === "rescheduleFollowUp") {
    const id = text(args[0]), days = number(args[1]), note = text(args[2]);
    if (!id || !Number.isInteger(days) || days < 1 || days > 365) throw new Error("Invalid follow-up days.");
    const due = new Date(); due.setUTCDate(due.getUTCDate() + days);
    const { data: current } = await db.from("crm_follow_ups").select("notes").eq("follow_up_id", id).maybeSingle();
    const line = `[${new Date().toISOString()}] Rescheduled after ${days} days.${note ? ` ${note}` : ""}`;
    const { data: updated, error } = await db.from("crm_follow_ups").update({ follow_up_date: due.toISOString().slice(0, 10), follow_up_status: "Pending", notes: [text(current?.notes), line].filter(Boolean).join("\n") }).eq("follow_up_id", id).select("follow_up_id").maybeSingle();
    if (error) throw error;
    if (!updated) throw new Error("Follow-up not found.");
    return { followUpId: id, followUpDate: due.toISOString().slice(0, 10), days, status: "Pending" };
  }
  if (fn === "updateExpenseStatus") {
    const id = text(args[0]), status = text(args[1]);
    if (!id || !["Submitted", "Approved", "Rejected", "Paid"].includes(status)) throw new Error("Invalid expense status.");
    const { data: updated, error } = await db.from("crm_technician_expenses").update({ status }).eq("expense_id", id).select("expense_id").maybeSingle();
    if (error) throw error;
    if (!updated) throw new Error("Expense not found.");
    return { expenseId: id, status };
  }
  if (fn === "setAppointmentDayOrder") {
    const data = await rpc("crm_set_appointment_day_order", { p_appointment_id: text(args[0]), p_target: Math.max(1, number(args[1])) });
    if (!data) throw new Error("Appointment not found.");
    return data;
  }
  if (fn === "updateWarrantyMonths") {
    const reportId = text(input.reportId), raw = text(input.warrantyMonths);
    if (!reportId || (raw && !["1", "2", "3", "4", "6"].includes(raw))) throw new Error("Invalid warranty duration.");
    const { data: updated, error } = await db.from("crm_visit_reports").update({ warranty_months: raw ? Number(raw) : null, last_updated: new Date().toISOString() }).eq("report_id", reportId).select("report_id").maybeSingle();
    if (error) throw error;
    if (!updated) throw new Error("Report not found.");
    return { reportId, warrantyMonths: raw };
  }
  if (fn === "getHomeSummary") {
    const data = await rpc("crm_bootstrap_data");
    return data?.summary || {};
  }
  if (fn === "getBootstrapData") {
    const data = await rpc("crm_bootstrap_data"), reference = data?.reference || {}, technicianDetails = reference.technicianDetails || [];
    return { appName: "Pest Control CRM - Bahrain", environment: "staging", environmentLabel: "Supabase staging",
      supabase: { enabled: true, readsEnabled: true, writesEnabled: true }, user: {},
      settings: { ...reference, technicians: technicianDetails.map((t: any) => text(t.name)),
        // The office reason dropdown lives or dies on this key. Without it the
        // select renders empty and an edited report would silently overwrite the
        // reason the technician recorded.
        notCompletedReasons: (reference.notCompletedReasons || []).length
          ? reference.notCompletedReasons : DEFAULT_NOT_COMPLETED_REASONS,
        // Apps Script sends employees as {name, email}; the settings table keeps
        // them as "Name <email>" text. The browser reads .name, so returning raw
        // strings here emptied every employee dropdown in the app.
        employees: (reference.employees || []).map((v: any) => {
          const raw = text(v), m = raw.match(/^(.*?)\s*<([^>]+)>\s*$/);
          return m ? { name: m[1].trim() || m[2].trim(), email: m[2].trim() }
                   : { name: raw, email: raw.includes("@") ? raw : "" };
        }).filter((e: any) => e.name),
        currency: "BHD", currencyDecimals: 3, locale: "ar-BH-u-nu-latn", country: "Bahrain",
        weekStartDay: 6, weekendDays: [5], dayStartHour: 8, dayEndHour: 20, maxUploadMb: 10,
        yesNo: ["Yes", "No"], expenseStatuses: ["Submitted", "Approved", "Rejected", "Paid"],
        contractStatuses: ["Active", "Paused", "Cancelled"], today: data?.summary?.today || bahrainDate() },
      summary: data?.summary || {}, role: "office", technicianPortalUrl: "", sheetUrl: "" };
  }
  if (fn === "searchCustomers") {
    const rows = await rpc("crm_customer_search", { p_query: text(args[0]), p_limit: Math.min(Math.max(number(args[1]) || 25, 1), 100) });
    return (rows || []).map(customerDto);
  }
  if (fn === "getCustomersDashboard") {
    const data = await rpc("crm_customers_dashboard", {
      p_query: text(input.query), p_date_from: dateOnly(input.dateFrom) || null, p_date_to: dateOnly(input.dateTo) || null,
      p_area: text(input.area), p_payment_state: text(input.paymentState), p_contact_status: text(input.contactStatus),
      p_customer_type: text(input.customerType), p_offset: Math.max(number(input.offset), 0),
      p_limit: Math.min(Math.max(number(input.limit) || 120, 1), 500),
    });
    data.customers = (data.customers || []).map(customerDto);
    return data;
  }
  if (fn === "getLeadsDashboard") {
    const data = await rpc("crm_leads_dashboard", {
      p_query: text(input.query), p_status: text(input.status), p_direction: text(input.direction),
      p_date_from: dateOnly(input.dateFrom) || null, p_date_to: dateOnly(input.dateTo) || null,
      p_action_by: text(input.actionBy), p_acted_from: dateOnly(input.actedFrom) || null, p_acted_to: dateOnly(input.actedTo) || null,
      p_from_no: number(input.fromNo), p_sort_by: text(input.sortBy).toLowerCase() === "whatsapp" ? "whatsapp" : "number",
      p_offset: Math.max(number(input.offset), 0), p_limit: Math.min(Math.max(number(input.limit) || 200, 1), 500),
    });
    data.leads = (data.leads || []).map(leadDto);
    // Who can be credited with a call: the office employees list from
    // Settings (names), NOT the distinct last_action_by values, which are
    // historical login emails and read terribly in a dropdown.
    const { data: employeeRows } = await db.from("crm_settings")
      .select("value").eq("category", "Employees").eq("active", true).order("sort_order");
    const employeeNames = (employeeRows || []).map((r: any) => {
      const raw = text(r.value);
      const m = raw.match(/^(.*?)\s*<[^>]*>\s*$/);
      return m ? m[1].trim() : raw;
    }).filter((n: string) => n && !n.includes("@"));
    data.callEmployees = employeeNames.length ? employeeNames : (data.employees || []);
    // Stop markers live in Apps Script user properties. Omitting the field lets
    // the browser preserve its already loaded marker state.
    return data;
  }
  if (fn === "getAppointments") {
    const paging = pageArgs(input, 100, 250);
    const sortAsc = text(input.sortDir || input.sortOrder).toLowerCase() === "asc";
    const defaultToToday = !input.dateFrom && !input.dateTo && !sortAsc && input.includeFuture !== true && text(input.includeFuture).toLowerCase() !== "true";
    let query = db.from("crm_appointments").select(APPOINTMENT_COLUMNS, input.paged ? { count: "exact" } : undefined)
      .order("appointment_date", { ascending: sortAsc }).order("day_order", { ascending: true }).order("start_time", { ascending: true }).order("appointment_id", { ascending: true });
    if (input.dateFrom) query = query.gte("appointment_date", dateOnly(input.dateFrom));
    if (input.dateTo) query = query.lte("appointment_date", dateOnly(input.dateTo));
    else if (defaultToToday) query = query.lte("appointment_date", bahrainDate());
    if (input.technician && !/^(all|all crews|كل الفرق)$/i.test(text(input.technician))) query = query.eq("technician_vehicle", text(input.technician));
    if (input.status && !/^(all|all statuses|كل الحالات)$/i.test(text(input.status))) query = query.eq("appointment_status", text(input.status));
    if (input.customerId) query = query.eq("customer_id", text(input.customerId));
    if (input.noTimeOnly === true || text(input.noTimeOnly).toLowerCase() === "true") query = query.is("start_time", null);
    if (input.query) {
      const q = text(input.query).replace(/[,*()]/g, " ");
      query = query.or(`appointment_id.ilike.%${q}%,customer_name.ilike.%${q}%,phone.ilike.%${q}%,service_type.ilike.%${q}%,notes.ilike.%${q}%,technician_vehicle.ilike.%${q}%,visit_address.ilike.%${q}%`);
    }
    query = input.paged ? query.range(paging.offset, paging.end) : query.limit(500);
    const { data, error, count } = await query;
    if (error) throw error;
    const items = (data || []).map(appointmentDto);
    return input.paged ? { appointments: items, total: count || 0, offset: paging.offset, limit: paging.limit,
      hasMore: paging.offset + items.length < (count || 0) } : items;
  }
  if (fn === "getCalendarAppointments") {
    const view = text(input.view) === "week" ? "week" : "day";
    const anchor = dateOnly(input.date) || bahrainDate();
    const anchorDate = new Date(anchor + "T12:00:00Z");
    const start = new Date(anchorDate);
    if (view === "week") start.setUTCDate(start.getUTCDate() - start.getUTCDay());
    const days = Array.from({ length: view === "week" ? 7 : 1 }, (_, index) => {
      const d = new Date(start); d.setUTCDate(d.getUTCDate() + index); return d.toISOString().slice(0, 10);
    });
    let query = db.from("crm_appointments").select(APPOINTMENT_COLUMNS)
      .gte("appointment_date", days[0]).lte("appointment_date", days[days.length - 1])
      .order("appointment_date").order("start_time").limit(1000);
    if (input.technician) query = query.eq("technician_vehicle", text(input.technician));
    const { data, error } = await query;
    if (error) throw error;
    const ref = await rpc("crm_bootstrap_data");
    const technicians = (ref?.reference?.technicianDetails || []).map((t: any) => text(t.name));
    const today = bahrainDate();
    const now = new Date();
    return { view, anchor, days: days.map(date => ({ date, dayName: "", isToday: date === today })),
      rangeStart: days[0], rangeEnd: days[days.length - 1], technician: text(input.technician), technicians,
      appointments: (data || []).map(appointmentDto), today, nowMinutes: now.getHours() * 60 + now.getMinutes() };
  }
  if (fn === "getAppointmentsForReport") {
    const today = bahrainDate();
    const { data, error } = await db.from("crm_appointments").select(APPOINTMENT_COLUMNS)
      .lte("appointment_date", today).neq("appointment_status", "Cancelled")
      .or("report_status.is.null,report_status.neq.Filed")
      .order("appointment_date", { ascending: false }).order("start_time", { ascending: false }).limit(1000);
    if (error) throw error;
    return (data || []).map(appointmentDto).map((a: any) => ({ ...a, hasReport: false }));
  }
  if (fn === "getAppointmentById") {
    const data = await rpc("crm_appointment_details", { p_appointment_id: text(args[0]) });
    if (!data?.appointment) throw new Error(`No appointment found with ID ${text(args[0])}.`);
    const dto: any = appointmentDto(data.appointment);
    if (data.customer) {
      const c = customerDto(data.customer);
      dto.secondaryPhone = c.secondaryPhone; dto.area = c.area; dto.building = c.building;
      dto.road = c.road; dto.block = c.block || dto.block; dto.apartment = c.apartment;
      dto.addressOptions = c.addressOptions;
    }
    return dto;
  }
  if (fn === "getVisitReportsDashboard") {
    const paging = pageArgs(input, 100, 250);
    const data = await rpc("crm_visit_reports_dashboard", {
      p_query: text(input.query), p_date_from: dateOnly(input.dateFrom) || null, p_date_to: dateOnly(input.dateTo) || null,
      p_technician_id: text(input.technicianId), p_visit_status: text(input.visitStatus),
      p_offset: paging.offset, p_limit: paging.limit,
    });
    data.reports = (data.reports || []).map(reportDto);
    data.totalCollected = number(data.totalCollected);
    return data;
  }
  if (fn === "getVisitReports") {
    let query = db.from("crm_visit_reports").select("*").order("source_row", { ascending: false }).limit(1000);
    if (args[0]) query = query.eq("appointment_id", text(args[0]));
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map(reportDto);
  }
  if (fn === "getWarrantyDashboard") {
    const paging = pageArgs(input, 100, 250);
    const data = camel(await rpc("crm_warranties_dashboard", { p_offset: paging.offset, p_limit: paging.limit }));
    data.warranties = (data.warranties || []).map((r: any) => ({ ...r, startDate: dateOnly(r.startDate), expiryDate: dateOnly(r.expiryDate), remainingDays: number(r.remainingDays), expired: r.expired === true }));
    return data;
  }
  if (fn === "getCustomerProfile") {
    const raw = await rpc("crm_customer_profile", { p_customer_id: text(args[0]) });
    if (!raw?.customer) throw new Error("Customer not found.");
    const customer = customerDto(raw.customer);
    const reports = (raw.reports || []).map(reportDto);
    const reportsByAppointment: Record<string, any> = {};
    reports.forEach((r: any) => reportsByAppointment[text(r.appointmentId).toLowerCase()] = r);
    const appointments = (raw.appointments || []).map(appointmentDto).map((a: any) => ({ ...a, report: reportsByAppointment[text(a.appointmentId).toLowerCase()] || null })).reverse();
    const followUps = (raw.followups || []).map((r: any) => { const f = camel(r); return { ...f, followUpDate: dateOnly(f.followUpDate), status: text(f.followUpStatus || f.status) }; }).reverse();
    const calls = (raw.calls || []).map(camel).reverse();
    const contracts = (raw.contracts || []).map(camel).reverse();
    const completed = appointments.filter((a: any) => /^(completed|no show)$/i.test(text(a.appointmentStatus))).length;
    const totalBilled = appointments.reduce((sum: number, a: any) => sum + number(a.price), 0);
    const totalCollected = reports.reduce((sum: number, r: any) => sum + number(r.collectedAmount), 0);
    const appointmentsById: Record<string, any> = {};
    appointments.forEach((a: any) => appointmentsById[text(a.appointmentId).toLowerCase()] = a);
    // crm_visit_reports stores the visit only. The customer and the appointment
    // details live elsewhere, so the report detail view had nothing to show for
    // date, service or address - fill them in from the rows already loaded.
    reports.forEach((r: any) => {
      const a = appointmentsById[text(r.appointmentId).toLowerCase()];
      if (a) {
        r.appointmentDate = r.appointmentDate || a.appointmentDate;
        r.startTime = a.startTime; r.serviceType = r.serviceType || a.serviceType;
        r.block = r.block || a.block; r.visitAddress = a.visitAddress || a.address;
        r.visitType = a.visitType; r.price = a.price; r.finalPrice = a.finalPrice;
        r.appointmentStatus = a.appointmentStatus; r.paymentStatus = a.paymentStatus;
      }
      r.customerName = r.customerName || customer.customerName;
      r.phone = r.phone || customer.phone;
    });
    const warranties = reports.map((r: any) => warrantyFrom(r, appointmentsById[text(r.appointmentId).toLowerCase()])).filter(Boolean)
      .sort((a: any, b: any) => text(a.expiryDate).localeCompare(text(b.expiryDate)));
    return {
      customer, summary: { appointments: appointments.length, completed, calls: calls.length,
        openFollowUps: followUps.filter((f: any) => /^pending$/i.test(text(f.status))).length,
        contracts: contracts.length, activeContracts: contracts.filter((c: any) => /^active$/i.test(text(c.status))).length,
        totalBilled, totalCollected },
      lead: raw.lead ? leadDto(raw.lead) : null, appointments: appointments.slice(0, 100), reports: reports.slice(0, 100),
      followUps: followUps.slice(0, 100), calls: calls.slice(0, 200), contracts: contracts.slice(0, 100), warranties: warranties.slice(0, 100),
    };
  }
  if (fn === "getContracts") {
    const paging = pageArgs(input, 100, 250);
    const data = await rpc("crm_contracts_dashboard", { p_status: text(input.status), p_query: text(input.query),
      p_today: bahrainDate(), p_offset: paging.offset, p_limit: paging.limit });
    return camel(data || { contracts: [], counts: {} });
  }
  if (fn === "getContractDetails") {
    const data = camel(await rpc("crm_contract_details", { p_contract_id: text(args[0]) }));
    if (!data?.contract) throw new Error("Contract not found.");
    data.appointments = (data.appointments || []).map(appointmentDto);
    data.missingVisits = [];
    return data;
  }
  if (fn === "checkManagerPassword") {
    await assertManagerPassword(args[0]);
    return { unlocked: true };
  }
  if (fn === "getManagerDashboardMonths") {
    await assertManagerPassword(args[0]);
    const all: string[] = (await rpc("crm_appointment_months", {})) || [];
    const current = bahrainDate().slice(0, 7);
    if (!all.includes(current)) all.push(current);
    const sorted = all.slice().sort();
    const past = sorted.filter((m: string) => m <= current).slice(-18);
    const future = sorted.filter((m: string) => m > current).slice(0, 6);
    return past.concat(future).sort().reverse();
  }
  if (fn === "getManagerDashboard") {
    await assertManagerPassword(input.password);
    const range = managerRange(text(input.month), text(input.compareMonth));
    const data = await rpc("crm_manager_dashboard_kpis", {
      p_start: range.start, p_end: range.end, p_full_end: range.fullEnd,
      p_prev_start: range.prevStart, p_prev_end: range.prevEnd, p_today: bahrainDate(),
    });
    data.kpis = data.kpis || {};
    data.actions = data.actions || {};
    data.actions.overdueFollowUps = number(await rpc("crm_overdue_followup_count", { p_today: bahrainDate() }));
    Object.assign(data, {
      month: range.month, monthStart: range.start, monthEnd: range.end, monthFullEnd: range.fullEnd,
      inProgress: range.inProgress, throughDay: range.throughDay, monthDays: range.monthDays,
      prevMonth: range.prevMonth, prevStart: range.prevStart, prevEnd: range.prevEnd,
      prevChosen: range.prevChosen, prevThroughDay: range.prevThroughDay,
      generatedAt: isoNow(), cached: false,
    });
    return data;
  }
  if (fn === "getManagerDashboardInsights") {
    await assertManagerPassword(input.password);
    const range = managerRange(text(input.month), text(input.compareMonth));
    const data = await rpc("crm_manager_dashboard_insights", {
      p_start: range.start, p_end: range.end,
      p_prev_start: range.prevStart, p_prev_end: range.prevEnd, p_today: bahrainDate(),
    });
    return { ...data, month: range.month, prevMonth: range.prevMonth, generatedAt: isoNow() };
  }
  if (fn === "getFollowUps") {
    const today = bahrainDate();
    const paging = pageArgs(input, 100, 250);
    const status = input.status === undefined ? "Pending" : text(input.status);
    const data = await rpc("crm_followups_dashboard", {
      p_query: text(input.query), p_status: status, p_date_from: dateOnly(input.dateFrom) || null,
      p_date_to: dateOnly(input.dateTo) || null, p_customer_id: text(input.customerId),
      p_overdue_only: input.overdueOnly === true, p_offset: paging.offset, p_limit: paging.limit,
    });
    const dto = camel(data || {});
    const followUps = (dto.followUps || []).map((r: any) => {
      const f = camel(r), due = dateOnly(f.followUpDate), st = text(f.followUpStatus);
      const fuTime = timeOnly(f.followUpTime), nowT = bahrainTime().slice(0, 5), pending = /^pending$/i.test(st);
      const overdue = pending && (due < today || (due === today && !!fuTime && fuTime < nowT));
      return { ...f, followUpDate: due, followUpTime: fuTime, dayName: dayName(due), overdue, dueToday: pending && due === today };
    });
    return { ...dto, followUps, today: dto.today || today, total: number(dto.total),
      offset: number(dto.offset), limit: number(dto.limit), hasMore: dto.hasMore === true };
  }
  if (fn === "getExpenses") {
    const paging = pageArgs(input, 100, 250);
    let query = db.from("crm_technician_expenses").select("*", input.paged ? { count: "exact" } : undefined).order("expense_date", { ascending: false });
    if (input.dateFrom) query = query.gte("expense_date", dateOnly(input.dateFrom));
    if (input.dateTo) query = query.lte("expense_date", dateOnly(input.dateTo));
    if (input.technicianId) query = query.eq("technician_id", text(input.technicianId));
    if (input.status) query = query.eq("status", text(input.status));
    query = input.paged ? query.range(paging.offset, paging.end) : query.limit(2000);
    const { data, error, count } = await query;
    if (error) throw error;
    const expenses = camel(data || []);
    const totalAmount = await rpc("crm_expenses_total", { p_date_from: dateOnly(input.dateFrom) || null,
      p_date_to: dateOnly(input.dateTo) || null, p_technician_id: text(input.technicianId), p_status: text(input.status) });
    return { expenses, total: number(totalAmount), totalCount: input.paged ? count || 0 : expenses.length,
      offset: paging.offset, limit: paging.limit, hasMore: input.paged ? paging.offset + expenses.length < (count || 0) : false };
  }
  if (fn === "getInventoryDashboard") {
    const [itemsQ, stockQ, allocationsQ, movementsQ] = await Promise.all([
      db.from("crm_inventory_items").select("*").order("source_row"),
      db.from("crm_technician_stock").select("*").gt("quantity_with_technician", 0).order("source_row"),
      db.from("crm_appointment_materials").select("*").order("created_date", { ascending: false }).limit(1000),
      db.from("crm_inventory_movements").select("*").order("created_date", { ascending: false }).limit(100),
    ]);
    const firstError = itemsQ.error || stockQ.error || allocationsQ.error || movementsQ.error;
    if (firstError) throw firstError;
    const items = camel(itemsQ.data || []);
    const technicianStock = (stockQ.data || []).map((r: any) => { const s = camel(r); return { ...s, quantity: number(s.quantityWithTechnician) }; });
    const allocations = (allocationsQ.data || []).map((r: any) => { const a = camel(r); return { ...a,
      issued: number(a.quantityIssued), used: number(a.quantityUsed), returned: number(a.quantityReturned), remaining: number(a.quantityRemaining) }; });
    const movements = camel(movementsQ.data || []);
    const lowStock = items.filter((i: any) => /^active$/i.test(text(i.status)) && number(i.quantityOnHand) <= number(i.minimumLevel));
    return { items, technicianStock, allocations, movements, lowStock, counts: {
      activeItems: items.filter((i: any) => /^active$/i.test(text(i.status))).length,
      lowStock: lowStock.length, issuedLines: allocations.filter((a: any) => !/^closed$/i.test(text(a.status))).length,
    } };
  }
  if (fn === "getTechniciansOverview") {
    const rows = await rpc("crm_technicians_overview", { p_today: bahrainDate() });
    return camel(rows || []);
  }
  if (fn === "getTechnicianProfile") {
    const id = text(args[0]), today = bahrainDate(), now = bahrainTime();
    const raw = camel(await rpc("crm_technician_office_profile", { p_technician_id: id, p_today: today, p_now: now }));
    if (!raw?.technician) throw new Error("Technician not found.");
    const appointments = (raw.appointments || []).map(appointmentDto);
    const reports = (raw.reports || []).map(reportDto);
    const followUps = (raw.followUps || []).map((f: any) => ({ ...f, followUpDate: dateOnly(f.followUpDate),
      overdue: /^pending$/i.test(text(f.followUpStatus)) && dateOnly(f.followUpDate) < today,
      dueToday: /^pending$/i.test(text(f.followUpStatus)) && dateOnly(f.followUpDate) === today }));
    return { technician: camel(raw.technician), portalUrl: "", today, summary: raw.summary || {}, appointments,
      reports, followUps, expenses: camel(raw.expenses || []), stock: camel(raw.stock || []).map((s: any) => ({ ...s, quantity: number(s.quantityWithTechnician) })),
      allocations: camel(raw.allocations || []).map((a: any) => ({ ...a, remaining: number(a.quantityRemaining), issued: number(a.quantityIssued) })) };
  }
  if (fn === "getInventoryAppointments") {
    return dispatch("getAppointments", [{ dateFrom: bahrainDate(), paged: false }], auth);
  }
  if (fn === "checkAppointmentConflict") {
    const form = input;
    const start = timeOnly(form.startTime), end = timeOnly(form.endTime), date = dateOnly(form.appointmentDate), technician = text(form.technician);
    if (!technician || !date || !start || !end) return { available: true, conflicts: [] };
    let query = db.from("crm_appointments").select("appointment_id,customer_name,start_time,end_time")
      .eq("technician_vehicle", technician).eq("appointment_date", date).neq("appointment_status", "Cancelled").lt("start_time", end).gt("end_time", start);
    if (text(form.excludeAppointmentId)) query = query.neq("appointment_id", text(form.excludeAppointmentId));
    const { data, error } = await query.limit(10); if (error) throw error;
    return { available: !(data || []).length, conflicts: camel(data || []) };
  }
  throw new Error(`Unsupported fast operation: ${fn}`);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("POST required.", 405);
  try {
    const body = await req.json();
    const fn = text(body?.fn);
    const args = Array.isArray(body?.args) ? body.args : [];
    if (fn === "getTechnicianLoginOptionsFast") {
      const { data, error } = await db.from("crm_technicians").select("technician_id,name,vehicle,type").eq("status", "Active").order("name");
      if (error) throw error;
      return ok(camel(data || []));
    }
    if (fn === "technicianLoginFast") {
      const technicianId = text(args[0]), password = String(args[1] || "");
      if (!technicianId || !password) return fail("Technician and password are required.");
      const valid = await rpc("crm_verify_technician_password", { p_technician_id: technicianId, p_password: password });
      if (valid !== true) return fail("بيانات الدخول غير صحيحة.", 401);
      const { data: technician, error } = await db.from("crm_technicians").select("technician_id,name,status,vehicle,type").eq("technician_id", technicianId).maybeSingle();
      if (error) throw error;
      if (!technician || text(technician.status).toLowerCase() !== "active") return fail("حساب الفني غير نشط.", 403);
      const now = Math.floor(Date.now() / 1000);
      const token = await signCrmToken({ scope: "technician", technicianId, technicianName: technician.name, iat: now, exp: now + 21600 });
      return ok({ sessionToken: token, technician: camel(technician), expiresAt: now + 21600 });
    }
    const auth = await verifyCrmToken(req);
    if (!auth) return fail("Invalid or expired CRM token.", 401);
    const allowed = new Set([
      "getBootstrapData", "getHomeSummary", "searchCustomers", "getCustomersDashboard", "getLeadsDashboard", "getAppointments",
      "getAppointmentById", "getVisitReportsDashboard", "getWarrantyDashboard", "getCustomerProfile", "getTechniciansOverview",
      "getCalendarAppointments", "getAppointmentsForReport", "getVisitReports", "getContracts", "getContractDetails",
      "getFollowUps", "getExpenses", "getInventoryDashboard",
      "getManagerDashboard", "getManagerDashboardMonths", "checkManagerPassword",
      "getManagerDashboardInsights",
      "getTechnicianProfile", "getInventoryAppointments", "checkAppointmentConflict",
      "updateFollowUpStatus", "rescheduleFollowUp", "updateExpenseStatus", "setAppointmentDayOrder", "updateWarrantyMonths",
      "addCustomer", "updateCustomer", "getCustomerDeleteImpact", "deleteCustomer", "addCustomerFollowUp", "addCustomerCall",
      "createLeadManually", "updateLeadCheck", "convertLeadToCustomer", "assignLeadNumbers",
      "createAppointment", "updateAppointment", "updateAppointmentStatus", "deleteAppointment",
      "addVisitReport", "updateVisitReport", "deleteVisitReport", "addInventoryItem", "issueInventory",
      "createAnnualContract", "generateContractAppointments", "updateContractStatus",
    ]);
    const technicianAllowed = new Set([
      "getTechnicianBootstrapData", "getMyAppointments", "getMyAppointmentById", "getMyReportAppointments",
      "getMyVisitReports", "getMyExpenses", "getMyInventory", "updateMyAppointmentStatus",
      "submitTechnicianVisitReport", "updateMyVisitReport", "deleteMyVisitReport", "addTechnicianExpense",
    ]);
    const enabled = auth.scope === "technician" ? technicianAllowed.has(fn) : allowed.has(fn);
    if (!enabled) return fail("Operation is not enabled on the fast API.", 404);
    return ok(await dispatch(fn, args, auth));
  } catch (error) {
    console.error(error);
    return fail(error instanceof Error ? error.message : "Fast API request failed.", 500);
  }
});
