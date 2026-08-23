# Security notes

Written plainly, because the next person to touch this repository needs to know exactly
where it stands.

---

## 1. No credentials in this repository

Every secret the system uses is read at runtime from **Apps Script Script Properties** or
from the Edge Function's environment. Nothing is committed.

| Secret | Where it lives |
| --- | --- |
| `GREEN_API_TOKEN` | Script Properties |
| `GREEN_API_WEBHOOK_KEY` — also the HMAC signing secret for the Edge Function | Script Properties |
| `GREEN_API_INSTANCE_ID` | Script Properties |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Script Properties, and the Edge Function environment |

`Config.js` declares these fields empty and fills them from Script Properties as the file
loads. Set them under **Project Settings → Script Properties**; nothing else needs changing.

**A missing credential denies rather than allows.** Every key-gated endpoint checks
`!CONFIG.GREEN_API_WEBHOOK_KEY || provided !== CONFIG.GREEN_API_WEBHOOK_KEY`. The earlier
form — `KEY && provided !== KEY` — skipped the comparison entirely when the key was unset,
which would have turned a misconfigured deployment into an open one. A deployment without
its properties now locks itself.

### The publishable key is committed, on purpose

The Supabase project URL and its **anon / publishable** key appear in `FastApi.js` and
`TechnicianIndex.html`. That is by design: both are served to every browser that opens the
app, so they are public already. They open nothing on their own — see §2.

---

## 2. Database access

- **Row-level security** is enabled on all 18 `crm_*` tables, with **no grants** to `anon`
  or `authenticated`. The publishable key by itself reads nothing and writes nothing.
- Every RPC is `security definer`, `set search_path = public`, and granted to `service_role`
  only.
- **The service-role key never reaches a browser.** It lives on the server side of both
  runtimes.
- The browser holds only a **one-hour HMAC token** scoped to `office` or `technician`,
  minted by Apps Script and verified by the Edge Function on every call.

---

## 3. Client data is not in this repository

The working folder this repository is built from also holds the client's real customer
spreadsheets, WhatsApp chat exports and import snapshots. All of them are excluded — see
[`.gitignore`](../.gitignore).

**Screenshots are redacted.** Customer, staff and crew names in `docs/screenshots/` are
replaced with neutral labels before capture.

---

## 4. The open door, knowingly left open

The web app is deployed with access set to **anyone with the link**. The owner is aware and
has accepted this for now.

Concretely: the application URL *is* the perimeter. Anyone with the link can open the office
interface and, through it, obtain a valid one-hour fast-path token.

Two things narrow it today:

- The **manager dashboard and the settings editor** sit behind a server-checked code, so the
  figures and the reference lists are not open to a casual visitor.
- The publishable key is useless on its own, because of §2.

The real fix is restricting the deployment to the staff Google accounts
(`RESTRICT_TO_EMPLOYEES`, already present in `Config.js` and currently `false`), or adding a
real sign-in. That is a decision for the owner, not a defect in the code.

---

## 5. Diagnostic endpoints

`Webapp.js` exposes several read-only probes — phone history, record scan, frozen-sheet
search — and two one-shot repair endpoints written for specific production incidents. All of
them:

- require the shared key as a query parameter, and **deny when that key is unset**,
- are read-only, except the two repairs,
- and the repairs are **guarded against running twice**: each verifies the exact damage it
  was written for is still present, and refuses otherwise.

They are kept because they are how the last two data incidents were diagnosed. If that is
not wanted, they are self-contained and can be removed in one pass.
