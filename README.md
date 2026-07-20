# 🦏 Bighorn Scheduler

A one-button doctor scheduler for **Bighorn Pediatric Dentistry** (Sheridan & Gillette, WY), built for Kristie Williams. Encodes every rule from her notes, generates 3 candidate monthly schedules in under a second, explains every trade-off in plain English, and keeps an audit log as her receipts.

**Stack:** zero-dependency static site (vanilla JS/CSS) + one optional Vercel serverless function for device sync. No build step, no accounts. Works by double-clicking `index.html` or deploying anywhere static files live. Installable as a PWA (offline-capable, home-screen icon).

## Quick start (local)

Open `index.html` in a browser (or `python3 -m http.server`). Starting PIN: **1111**. First run walks through the onboarding wizard.

## Deploy on Vercel

1. Push this repo to GitHub — Vercel auto-deploys `main` on every push. No build settings needed.
2. **Device sync (optional but recommended):** in the Vercel project → Storage → create a **KV** store (Upstash Redis) and connect it. That injects `KV_REST_API_URL` / `KV_REST_API_TOKEN`, which `api/sync.js` uses. Until then, the app's Sync panel shows "not set up yet" and everything else works fine.
3. Text Kristie the URL + PIN. On iPhone: Share → **Add to Home Screen** for the app-like install.

## Files

| File | What it is |
|---|---|
| `index.html` | Shell: PIN gate, header, tabs, trackers, PWA meta |
| `data.js` | Doctors, offices, default config, rule cards, roles, scrub colors, SHMILY eggs |
| `solver.js` | The constraint engine: anchors → blocks → fills, hard/soft rules, scoring, candidates, validation |
| `app.js` | All UI: calendar, year view, reports, team, Kristie's Corner, custom rules & rule sets, onboarding, sync client, celebrations, history, audit, settings, tutorial, SHMILY jar |
| `styles.css` | Brand-warm theme, mobile-first responsive, print stylesheet |
| `manifest.webmanifest` / `sw.js` | PWA install + offline app shell |
| `api/sync.js` | Vercel function: per-code JSON snapshot store on Vercel KV (last-write-wins) |

## Feature map

- **Schedule** — monthly calendar, 3-candidate generator, copy-last-month, day editor with notes & 📌 pins, share (print/PDF/email/text), 🕰 per-month history with restore
- **Year** — 12 mini-months at a glance, per-doctor dots, double-day/holiday highlighting
- **Reports** — milestone progress, annual IV-parity (Bailey vs Sam), days-by-office, doubles-by-month, custom report builder with CSV export
- **Team** — add/edit/pause/remove anyone; weekly patterns for support staff; time off; private birthdays & anniversaries
- **Kristie's Corner** — private reminders, to-dos, notebook, scrub days, celebration heads-ups
- **Rules** — rule book, her own custom rules grouped into on/off **rule sets**, 🤖 AI rule helper (needs `cfg.aiEndpoint`, see below)
- **Settings** — rule dials, tooltips toggle, re-run onboarding, device sync, backup/restore, PIN
- **Gamification** — confetti on every accepted schedule; celebrations every 50/100 hours saved and every 500/1,000 hours scheduled (huge at 500s/1,000s), forever

## AI rule helper (needs setup)

The Rules tab has an AI box where Kristie types a rule in plain English. If `aiEndpoint` in her config is empty, the button emails Dalton a setup request (and queues her rule in `bps_ai_queue`). To turn it on: stand up a private endpoint that accepts `POST {text, people}` and returns `{rules:[{kind:'never'|'always'|'note', personId, weekday, office, text}]}` — a ~20-line Vercel function calling the Claude API — then set `aiEndpoint` in localStorage config. Keep the solver deterministic; the AI only writes config.

## Rules encoded (from Kristie's notes)

- Dr. Sam: 1st full week monthly (GPD); off week of July 4th
- Dr. Cal: 3rd full week monthly (GPD)
- Dr. Landon: 15 GPD + 4 BPD (as 2 consecutive pairs, minimal travel) + 1 SSC day + 1 IV day/month
- Dr. Bailey: ~10 BPD + 5 GPD (split weeks 2 & 4); 1st & 3rd Wednesday in Sheridan (church); 1 SSC Wednesday; quarterly full 3-day IV week at GPD; no Fridays Oct–Nov (+1 Monday); week of July 4th; every-other-year Thanksgiving travel; days off should be Fridays (per Amanda)
- SSC: Bailey + Ledingham each 1 Wednesday/month, a week apart
- IV weeks: 3 days, alternate BPD/GPD; Bailey & Sam IV parity tracked (annual report in Reports tab)
- Doubles: never in Sheridan, ≤2/week in Gillette, ≤4/week total ("no 5 double days"), minimized overall
- Holidays, AAPD (Thu–Sat before Memorial Day), Ledingham Feb 1–5 2027
- Onboarding wizard confirms the ambiguous ones (Cal=Ledingham, max doubles, office assignments) on first run

## Architecture notes for future work (Claude Code friendly)

- **State:** all `localStorage` (`bps_*` keys). `save()` in `app.js` triggers a debounced sync push; `api/sync.js` stores whole-snapshot JSON per sync code (last-write-wins by `ts`).
- **Solver:** `BPS.generateSchedule(y, m, cfg, seed)` is pure/deterministic → easy to unit test. `BPS.validateSchedule` re-checks after manual edits. Custom rules feed it via `cfg.pins` (always-rules) and `cfg.customVacations` (never-rules).
- **Multi-tenant (someday):** `cfg` + rule cards are per-practice data, not code. Extract `data.js` contents to a JSON blob per account and this becomes a product.

## Roadmap / wish list

- v2.2: nicer PDF layouts, per-doctor printable views, .ics calendar feeds doctors can subscribe to
- v3: Supabase accounts + roles (Kristie edits, doctors view), emailed schedule links, real-time sync instead of snapshot sync
- Fun: more SHMILYs, seasonal themes, "fairness meter"

## Easter egg 💛

Seven S.H.M.I.L.Y.s ("See How Much I Love You") are hidden in the app — a gift from Ali to her mom. The jar (♡ in the footer) tracks the ones found. Please don't spoil them in commit messages she might read.
