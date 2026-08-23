# Design system

The product is read in Arabic, right to left, by three different people with three
different jobs: an office coordinator booking work all day, a technician on a phone between
visits, and an owner who opens one screen and wants an answer. The system below is what
keeps those three views feeling like one product.

---

## 1. Colour

Colour carries meaning here. It is never decoration.

| Token | Value | Means |
| --- | --- | --- |
| `--petrol` | `#126e82` | The product. Brand, primary actions, figures. |
| `--petrol-2` | `#0b4f60` | Pressed states, emphasis on numbers. |
| `--petrol-bright` | `#1c96ad` | The light end of every chart gradient. |
| `--signal` | `#f5b72f` | **Someone must act.** Nothing else. |
| `--ok` | `#16845b` | Money in, work done. |
| `--danger` | `#c2413d` | Money owed, overdue, cancelled. |
| `--ink` … `--ink-4` | `#0f172a` → `#94a3b8` | Four steps of text weight. |
| `--line`, `--line-2` | `#e4e7ec`, `#cfd6df` | Hairlines and borders. |

The rule that matters most: **amber means action.** The manager dashboard's action rail is
the only amber surface on the page, so the eye finds it before it reads anything.

On the manager screen the ranked bars cycle through six gradients — petrol, green, amber,
blue, violet, red — so a list of fifteen services reads as a chart instead of fifteen copies
of the same stripe. The rank is the colour; the colour is not a category.

---

## 2. Type

| Role | Face | Notes |
| --- | --- | --- |
| Interface | `Archivo`, system fallback | 400 / 500 / 600 / 700 |
| Arabic | `Noto Kufi Arabic` | The primary reading face |
| Numbers | `IBM Plex Mono`, tabular figures | Every figure, everywhere |

Numbers are **always** Western digits in the mono face with `font-variant-numeric:
tabular-nums`, so a column of money lines up on the decimal and can be scanned straight
down. This is also why Arabic text never uses the mono face: IBM Plex Mono has no Arabic
glyphs, and the fallback renders ragged and over-spaced. Anything carrying words uses the
interface face; anything carrying only digits gets `.n` or a mono rule.

---

## 3. RTL

The interface is authored right-to-left, and a few rules keep it honest:

- **Logical properties everywhere.** `padding-inline-start`, `margin-inline-end`, `text-align: start`. No `left` / `right` in layout.
- **Numbers are isolated.** Any run of digits mixed into Arabic is wrapped with `direction: ltr; unicode-bidi: isolate`, or the bidi algorithm reorders `244.7 BHD` into something that reads wrong.
- **No mixed-direction strings.** `25 زيارة · 634 BHD` reorders unpredictably, so the figure and the word are put in separate elements: digits in the LTR column, Arabic underneath.
- **Charts read right to left.** The most recent month sits on the right, where the eye starts.

---

## 4. Components

A small vocabulary, reused everywhere. If something cannot be said with one of these, it
does not go on the screen.

**KPI card** — a headline figure, a label, and one delta chip. The figure and its currency
sit on one line, the currency smaller. Tone classes (`kpi-good`, `kpi-bad`, `kpi-warn`)
colour the figure by what kind of number it is, not by whether it is good news.

**Ranked bar** — a name, an optional second line, a figure in the LTR column, and a track
with a gradient fill. Used by staff performance, service mix, geography and the
not-completed reasons — four different questions, one shape.

**Column chart** — a two-track grid per column so the value label takes its own row and the
bar sizes against what is left. Written as a flex column, tall bars overflow and clip, and
five months with a 400 BHD spread draw as one flat plateau.

**Table** — header hairline, row hairlines, no zebra. Numeric columns are `.num`: mono,
tabular, end-aligned, LTR-isolated.

**Pill** — a status in one word. Five tones: good, warn, bad, info, mute.

**Funnel step** — the bar and its label are separate grid columns, so a long Arabic label
can never sit on top of a bar. When a bar is too narrow to hold its own number, the number
moves outside it rather than being clipped.

**Action rail** — the amber surface. A count, a label, a one-line explanation, and the whole
row is a button that opens the list it is counting. A number on this screen is never a dead
end.

---

## 5. Layout

- Page width caps at **1320px**; the content grid is a **12px gutter**, uniformly.
- Rows use `align-items: stretch` and cards are flex columns, so two cards side by side end
  on the same line — the "everything lines up with a ruler" property.
- Breakpoints: 1180px (six KPIs → three, side rail unstacks), 980px, 820px (pairs → single
  column), 620px, 560px (KPIs → two across).
- The technician portal is authored mobile-first and separately: bottom navigation, 46px
  minimum touch targets, one column.

---

## 6. Motion

Deliberately almost none. A 3px progress bar at the top during a request, a one-breath
entrance on page change (transform and opacity only, so it costs nothing on the office
machines), and 150ms colour transitions on hover. Everything is inside
`prefers-reduced-motion`.

---

## 7. The `[hidden]` rule

This codebase has been bitten by the same bug more than once, so it is written down.

> Any rule that sets `display` outranks the browser's own `[hidden] { display: none }`.
> **Every element with a `display` rule that is ever hidden from script must opt back in**
> with its own `[hidden]` selector.

```css
.mgx-toggle[hidden] { display: none; }
.mgx-toggle { display: inline-flex; … }
```

A checker walks the stylesheet, flattens the cascade, and reports any element the app hides
from JavaScript that would still resolve to a visible `display`. Print rules are excluded —
they are not screen rules.

---

## 8. A note on the layers

`Styles.html` carries several historical skins stacked on top of each other, the last of
which repaints `.card`, `.ops-kpi`, `.table` and `.pill` with `!important`. Rather than
unpick that and risk every screen, the manager dashboard's redesign was added as a final,
scoped layer under `#page-manager` with its own class names. Nothing outside that page can
see it, and it has to fight exactly one `!important` it did not write — the bare `select`
rule.

That is a compromise, and it is documented rather than hidden: the right fix is to
consolidate the layers into one token set, and it is the largest piece of visual debt in the
repository.
