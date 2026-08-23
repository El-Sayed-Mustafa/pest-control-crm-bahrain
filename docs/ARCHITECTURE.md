# Architecture

How a request actually travels, what is cached where, and what happens when a piece of it
fails.

---

## 1. The shape of the system

```mermaid
flowchart TB
    subgraph people[" "]
        direction LR
        coord["👩‍💼 Office coordinator<br/><i>books the work</i>"]
        crew["🔧 Technician<br/><i>files the visit</i>"]
        owner["📊 Owner<br/><i>reads the month</i>"]
    end

    subgraph surfaces["Interfaces"]
        direction LR
        office["<b>Office web app</b><br/>Arabic RTL · desktop<br/>17 screens"]
        portal["<b>Technician portal</b><br/>mobile-first · own login"]
    end

    subgraph runtime["Runtime"]
        direction LR
        gas["<b>Google Apps Script</b><br/>routing · writes<br/>Calendar · Gmail · Contacts"]
        edge["<b>Edge Function</b> (Deno)<br/>the read fast path"]
    end

    store[("<b>Supabase Postgres</b><br/>18 tables · RLS everywhere<br/>31 RPCs")]
    wa(["WhatsApp<br/>Green API"])

    coord --> office
    owner --> office
    crew --> portal

    office ==>|"reads · ~1s"| edge
    office -.->|"writes, and any read that fails"| gas
    portal ==> edge
    portal -.-> gas

    edge ==> store
    gas ==> store
    wa -->|"chats pulled in"| gas

    classDef store fill:#0b4f60,stroke:#0b4f60,color:#fff
    classDef edge fill:#126e82,stroke:#126e82,color:#fff
    class store store
```

Three runtimes, each doing the thing it is genuinely good at.

| Runtime | Responsibility | Why it is there |
| --- | --- | --- |
| **Google Apps Script** | Routing, HTML delivery, all Google-side work, and every write | The only place with authenticated access to the owner's Google account |
| **Supabase Edge Function** (Deno) | The read fast path | Removes an Apps Script cold start from the user's critical path |
| **Supabase Postgres** | The data, and every aggregate that would be slow in JavaScript | Aggregation belongs next to the rows |

The office client is served by Apps Script as one HTML document with the CSS and JavaScript
inlined. There is no bundler and no framework — Apps Script's HTML service does not offer a
module graph, so the client is plain script the platform can serve in a single response.

---

## 2. The two paths, and why there are two

```mermaid
flowchart LR
    call["call('getCustomers')"] --> gate{"declared as a<br/>fast-path read?"}
    gate -->|yes| direct["Edge Function<br/><i>~1s</i>"]
    gate -->|no| live["Apps Script<br/><i>~3-8s cold</i>"]
    direct -->|"error · timeout · expired token"| live
    direct -->|ok| paint["render"]
    live --> paint
    paint --> cache[("localStorage<br/>6h, stale-while-revalidate")]
    cache -.->|"next visit paints instantly"| paint

    style direct fill:#e7f4f6,stroke:#126e82
    style cache fill:#fff6df,stroke:#f5b72f
```

A read declared in `DIRECT_SUPABASE_FUNCTIONS` goes straight to the Edge Function. Anything
else, and anything that fails, replays through Apps Script. The user is never told which
path answered.

**Writes are deliberately asymmetric.** A mutation that fails on the fast path is reported
as an error and **never** replayed through Apps Script. A booking that timed out may or may
not have been written; retrying it risks a duplicate appointment, which is materially worse
than an error message a human can act on.

### Authenticating the fast path

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant A as Apps Script
    participant E as Edge Function
    participant P as Postgres

    B->>A: page load
    Note over A: HMAC over { scope, iat, exp }<br/>signed with the shared secret
    A-->>B: HTML + bootstrap { url, publishable key, token }

    B->>E: POST { fn, args } + x-crm-token
    E->>E: verify signature · check expiry
    alt valid
        E->>P: query with the service-role key
        P-->>E: rows
        E-->>B: { ok: true, data }
    else expired
        E-->>B: { ok: false, "expired" }
        B->>A: fetch a fresh bootstrap
        A-->>B: new token
        B->>E: retry, transparently
    end
```

The service-role key never leaves the server. The browser only ever holds a one-hour token
scoped to `office` or `technician`.

---

## 3. Caching

Three layers, each with a different lifetime and a different reason to exist.

| Layer | Where | Lifetime | Purpose |
| --- | --- | --- | --- |
| Read cache | Browser `localStorage` | 6 h, stale-while-revalidate | A reopened screen paints from the last copy while the fresh one is fetched |
| Reference cache | Apps Script `CacheService` | 5 min | Settings and technician lists are read by nearly every request |
| Table cache | Apps Script, per execution | one request | Stops a complex save from reading the same table four times |

Every mutation clears the browser read caches and the affected in-memory state. Settings
edits additionally clear the reference caches on the server, so a new service appears in the
booking form without a page reload.

---

## 4. The life of one job

```mermaid
flowchart TD
    lead(["WhatsApp enquiry"]) --> pull["pulled via Green API<br/>into crm_leads"]
    pull --> match{"phone already<br/>a customer?"}
    match -->|yes| link["linked to the existing record"]
    match -->|no| convert["converted to a customer"]

    link --> book
    convert --> book["<b>Appointment booked</b><br/>conflict-checked · day-ordered"]

    book --> cal["Calendar event<br/>+ confirmation email"]
    book --> portal["appears in the crew's portal"]

    portal --> report["<b>Visit report filed</b><br/>outcome · payment · materials<br/>photos · signature"]

    report --> stock["van stock decremented"]
    report --> warranty["warranty derived"]
    report --> follow["follow-up task created"]
    report --> contacts["payer saved to Google Contacts"]
    report --> dash["<b>manager dashboard</b>"]

    style book fill:#e7f4f6,stroke:#126e82
    style report fill:#e7f4f6,stroke:#126e82
    style dash fill:#fff6df,stroke:#f5b72f
```

Google-side work that does not need to block the technician — Calendar, Contacts, mail — is
queued in `crm_sync_outbox` and drained by a deferred worker, so filing a report from a
phone on a weak connection stays fast.

---

## 5. The manager dashboard

The heaviest read in the product, so it is built as two requests rather than one.

```mermaid
sequenceDiagram
    participant B as Browser
    participant E as Edge Function
    participant P as Postgres

    B->>E: getManagerDashboard(month)
    E->>P: crm_manager_dashboard_kpis
    P-->>E: six KPIs + action counts
    E-->>B: paints immediately

    B->>E: getManagerDashboardInsights(month)
    E->>P: crm_manager_dashboard_insights
    Note over P: ONE shared scan feeds<br/>every section below
    P-->>E: history · staff · crew · mix<br/>geography · outcomes · funnel · today
    E-->>B: fills in under the figures
```

The second query is a single statement built on one shared scan:

```
base_appts    ── ONE ranged read of appointments covering both windows
     │
base_reports  ── ONE read of the reports belonging to exactly those appointments
     │
base_visits   ── the join every section reads
     │
scored        ── the money rules applied ONCE
     │
     ├── staff performance      ├── service mix       ├── visit outcomes
     ├── crew performance       ├── geography         ├── reasons not completed
     └── daily trend            └── leads funnel      └── today's schedule
```

Written card by card that would have been four separate scans of two large tables in one
statement. Written this way the whole thing answers in about a second, and no two cards can
disagree about what "completed" means.

---

## 6. Failure modes

| Failure | Behaviour |
| --- | --- |
| Edge Function down or slow | Reads replay through Apps Script — a slower page, not an error |
| HMAC token expired | One silent bootstrap refresh, then the original request is retried |
| Mutation times out on the fast path | Reported as an error. Never replayed — a duplicate booking is worse |
| Credentials missing from Script Properties | Every key-gated endpoint **denies**. A misconfiguration locks the system rather than opening it |
| Postgres unavailable | Apps Script surfaces the error; the frozen Sheet still holds the pre-cutover history |
| A dashboard section has no data | That card renders an honest empty state; the rest of the screen is unaffected |
| Settings list empty | Built-in fallback lists keep every dropdown usable |

---

## 7. Identifiers

Every record carries a human-readable id — `CUST-2749`, `APPT-4177`, `RPT-4052` — allocated
through `crm_id_counters` under a row lock. Two simultaneous bookings cannot take the same
number, and a number spoken over the phone is short enough to read aloud.

---

## 8. The Sheets legacy

The system began on Google Sheets. Postgres is now primary and the Sheet is frozen, but it
is deliberately kept, for two reasons:

1. It is the **forensic record** of the pre-cutover state. Two production incidents were
   diagnosed against it — a booking that overwrote an earlier visit, and a logbook visit
   missed by the import — and both were repaired from its values.
2. `source_payload` on every migrated row holds the original sheet record as JSON, so any
   row can be compared with what it was built from.

The write layer still speaks in sheet-shaped objects (`{'Customer ID': …}`) which
`SupabasePrimary.js` maps onto real columns. It reads oddly at first, and it is the reason
the cutover could be done without rewriting every domain module.

---

## 9. Where the code lives

```mermaid
flowchart LR
    subgraph entry["Entry"]
        w["Webapp.js<br/><i>routing · diagnostics</i>"]
        c["Config.js<br/><i>schema · flags</i>"]
    end
    subgraph domain["Domain"]
        d1["Appointments · Customers<br/>Visitreports · Contracts"]
        d2["GreenApiLeads · Followups<br/>Inventory · Expenses"]
        d3["ManagerDashboard<br/>SettingsEditor"]
    end
    subgraph data["Data access"]
        s1["Supabase.js<br/><i>REST · RPC client</i>"]
        s2["SupabasePrimary.js<br/><i>sheet-shape → columns</i>"]
        u["Utils.js<br/><i>rows · ids · cache</i>"]
    end
    subgraph google["Google"]
        g["CalendarEmail · ContactsSync<br/>DeferredMaintenance"]
    end

    w --> domain
    domain --> data
    domain --> google
    data --> u
```
