# Pest Control CRM — Field Operations, Bahrain

A production CRM and field-operations system for a pest-control company in Bahrain.
It runs the whole business: the office books the work, the crew files the visit from a
phone, WhatsApp enquiries land as leads, and the owner reads one screen to see where the
month stands.

Arabic-first and right-to-left, with a full English translation. Two front-ends, one
Postgres database, and no build step anywhere.

---

## What it looks like

### Manager dashboard
One screen answering the questions the owner actually asks: what came in, what is still
owed, who is booking, who is executing, where the work is, and what is waiting for a
decision today.

![Manager dashboard](docs/screenshots/manager.png)

### Settings — the office edits its own dropdowns
Every picklist in the product is data, not code. Services, areas, staff, payment methods,
reasons a visit was missed — all editable here, with the values the code compares against
locked so a rename cannot silently zero the month's figures.

![Settings](docs/screenshots/settings.png)

### Daily operations
![Home](docs/screenshots/home.png)

> Names in these screenshots are replaced with neutral labels. No customer data is in this
> repository — see [`.gitignore`](.gitignore).

---

## What it does

| Area | Capability |
| --- | --- |
| **Customers** | Records with up to five addresses, phone-matching that survives formatting differences, merge-safe identity sync, call log |
| **Appointments** | Booking with conflict detection, per-day ordering, contract-generated visits, Google Calendar events and confirmation emails |
| **Visit reports** | Filed by the crew from a phone: outcome, collected amount, payment method, materials consumed from van stock, photos, voice notes, signature |
| **WhatsApp leads** | Pulls chats through the Green API, de-duplicates against existing customers by phone, tracks call outcome and conversion |
| **Contracts** | Annual agreements that generate their own visit schedule |
| **Warranties** | Derived from visit reports; surfaces what expires inside 30 days as a renewal opportunity |
| **Inventory** | Warehouse stock, van stock per technician, issue/return per visit |
| **Expenses** | Technician-submitted with receipts and an approval flow |
| **Manager dashboard** | Six KPIs against any comparison month, an action rail, six-month revenue history, crew and staff performance, service mix, geography, visit outcomes, the WhatsApp funnel, today's schedule, standing contracts, CSV and PDF export |
| **Settings** | The reference lists, editable by the office, behind the manager code |

Bilingual throughout (Arabic / English), with Western digits in a tabular mono face so a
column of money can be scanned straight down, and every date and clock resolved in
`Asia/Bahrain` regardless of where the reader sits.

---

## Architecture

```mermaid
flowchart TB
    subgraph clients["Clients"]
        office["Office web app<br/>Arabic RTL · desktop"]
        tech["Technician portal<br/>mobile, own login"]
        wa["WhatsApp<br/>customer enquiries"]
    end

    subgraph gas["Google Apps Script"]
        webapp["Webapp.js<br/>routing · HTML service"]
        domain["Domain modules<br/>appointments · reports · leads<br/>contracts · inventory · expenses"]
        google["Google integrations<br/>Calendar · Gmail · Contacts · Drive"]
    end

    subgraph edge["Supabase Edge Function (Deno)"]
        api["crm-api<br/>HMAC-signed requests"]
    end

    subgraph db["Supabase Postgres"]
        tables["18 tables<br/>RLS on all of them"]
        rpcs["31 RPCs<br/>dashboards · aggregates"]
    end

    office -->|"fast path"| api
    office -.->|"fallback"| webapp
    tech -->|"fast path"| api
    tech -.->|"fallback"| webapp
    wa -->|"Green API"| domain

    api --> rpcs
    api --> tables
    webapp --> domain
    domain --> tables
    domain --> rpcs
    domain --> google
```

### The two paths, and why there are two

Apps Script is where the Google integrations live — Calendar invitations, confirmation
mail, Contacts sync, Drive uploads. It is also slow to cold-start, and it serialises
requests per user.

So every **read** takes the short route: the browser calls the Edge Function directly with
a short-lived HMAC token, which queries Postgres and answers in about a second. If that
call fails for any reason, the same request replays through Apps Script and the user never
sees it. Reads are also kept in `localStorage` behind a stale-while-revalidate policy, so
reopening a screen paints instantly while the fresh copy is fetched underneath.

**Writes** are deliberately not retried across paths. A booking that times out on the fast
path is not replayed through Apps Script, because a duplicated appointment is worse than an
error message.

### Manager dashboard: two calls, not one

The headline figures come from a small, fast query and paint immediately. The heavier
analysis — six months of history, crew and staff aggregates, service mix, geography, the
leads funnel, today's schedule, contracts — is a second request fired straight after, built
from **one shared table scan** rather than a scan per card. It lands in about a second and
fills in below the figures that are already on screen.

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
    Note over P: one shared scan feeds<br/>every section below
    P-->>E: trend · staff · crew · mix<br/>geography · outcomes · funnel
    E-->>B: fills in under the figures
```

---

## Data model

Eighteen tables, row-level security enabled on every one of them, and no anonymous grants:
the published key alone opens nothing. Identifiers are human-readable and allocated through
a locking counter table so two simultaneous bookings can never take the same number.

| Table | Holds |
| --- | --- |
| `crm_customers` | Identity, up to five addresses, generated phone-digit columns for matching |
| `crm_appointments` | The booking: date, window, crew, service, address, price, status |
| `crm_visit_reports` | What actually happened, what was collected, and why a visit was missed |
| `crm_leads` | WhatsApp enquiries, call outcome, conversion |
| `crm_annual_contracts` | Recurring agreements and their cadence |
| `crm_follow_ups` | Callbacks with a date and a reason |
| `crm_technicians`, `crm_technician_stock`, `crm_technician_expenses` | The crew, their van stock, their spending |
| `crm_inventory_items`, `crm_inventory_movements`, `crm_appointment_materials` | Warehouse and per-visit consumption |
| `crm_settings` | Every dropdown in the product |
| `crm_customer_calls` | The office's call log |
| `crm_sync_outbox`, `crm_idempotency_keys`, `crm_migration_runs` | Deferred Google work, replay protection, migration history |

Thirty ordered migrations carry the schema from the original Google Sheets shape to the
current one, including the cutover that made Postgres primary and left Sheets as a frozen
backup.

---

## Engineering notes

**No framework, no bundler.** The office client is roughly ten thousand lines of plain
HTML, CSS and JavaScript served by Apps Script's HTML service. That is a constraint of the
platform, not a preference — but it does mean the whole client is readable end to end and
ships with zero build tooling.

**Timezone discipline.** Bahrain is UTC+03:00 and the database stores `timestamptz`. Every
filter and every label resolves through `at time zone 'Asia/Bahrain'`; a class of bug where
a filter selected in local time and a label rendered in UTC disagreed by one day was traced
and closed this way. Even "is this job in progress right now" is answered with the server's
Bahrain clock rather than the reader's.

**Money rules live in one place.** Completion, collection and the average-visit denominator
are computed once inside a single SQL scan and reused by every section, so two cards on the
same screen cannot drift apart.

**Protected reference values.** A handful of literals — `Completed`, `Cancelled`,
`Not Completed` — are compared by the code itself. They are marked in the settings editor
and refused for rename, hide and delete on the server, because a dropdown edit that quietly
zeroes a month is worse than an error.

**Recovery over deletion.** The pre-cutover Google Sheet is kept frozen and is used as the
forensic source when a record is damaged: two production incidents were diagnosed and
repaired from it, with guarded one-shot endpoints that refuse to run twice.

---

## Repository layout

```
├── *.js                        Apps Script server — 28 modules, ~13,800 lines
│   ├── Webapp.js               routing, HTML service, key-gated diagnostics
│   ├── Config.js               schema, flags, headers — the source of truth
│   ├── Supabase.js             REST/RPC client
│   ├── SupabasePrimary.js      sheet-shaped writes mapped onto Postgres
│   ├── ManagerDashboard.js     KPIs, action rail, insights relay
│   ├── SettingsEditor.js       the office's control panel over crm_settings
│   └── …                       appointments, reports, leads, contracts, inventory
│
├── Index.html                  office shell
├── Script.html                 office client — ~5,750 lines
├── Styles.html                 the design system
├── Localization.html           parallel Arabic / English dictionaries
├── Technician*.html            the crew's mobile portal
│
├── supabase/
│   ├── functions/crm-api/      Deno Edge Function — the fast path
│   └── migrations/             30 ordered SQL migrations
│
└── docs/                       architecture, design system, screenshots
```

---

## Running it

The system is deployed, not installed: an Apps Script project bound to a Google account,
and a Supabase project holding the database and the Edge Function.

```bash
# Apps Script source
npx @google/clasp@2.4.2 push -f
npx @google/clasp@2.4.2 deploy -i <deployment-id> -d "…"

# Database
# apply supabase/migrations/*.sql in order

# Edge Function
# deploy supabase/functions/crm-api
```

Every secret is read at runtime from Apps Script **Script Properties** (`SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `GREEN_API_TOKEN`, `GREEN_API_WEBHOOK_KEY`,
`GREEN_API_INSTANCE_ID`) and from the Edge Function's environment. Nothing is committed, and
a deployment whose properties are unset refuses its own gated endpoints rather than opening
them — see [`docs/SECURITY-NOTES.md`](docs/SECURITY-NOTES.md).

---

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — request paths, caching, sync, failure modes
- [Design system](docs/DESIGN-SYSTEM.md) — palette, type, components, the RTL rules
- [Security notes](docs/SECURITY-NOTES.md) — what is exposed and what must move
- [نظرة عامة بالعربية](README.ar.md)
