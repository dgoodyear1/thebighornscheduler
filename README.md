# 🐏 Bighorn Scheduler

A one-button doctor scheduler for **Bighorn Pediatric Dentistry** (Sheridan & Gillette, WY), built for Kristie Williams. Encodes every rule from her notes, generates 3 candidate monthly schedules in under a second, explains every trade-off in plain English, and keeps an audit log as her receipts.

**Stack:** zero-dependency static site (vanilla JS/CSS). No build step, no server, no accounts. Works by double-clicking `index.html` or deploying anywhere static files live.

## Quick start (local)

Open `index.html` in a browser. Starting PIN: **1111**.

## Deploy (free, ~5 minutes)

1. Push this folder to a GitHub repo (`git init && git add -A && git commit -m "v1" && gh repo create bighorn-scheduler --public --push`)
2. Go to [vercel.com](https://vercel.com) → Add New Project → import the repo → Deploy (no settings needed; it's static)
3. You'll get `bighorn-scheduler.vercel.app` — text that link to Kristie with the PIN

Netlify or GitHub Pages work identically.

## Files

| File | What it is |
|---|---|
| `index.html` | Shell: PIN gate, header, tabs, trackers |
| `data.js` | Doctors, offices, default config, rule cards, verify flags, SHMILY eggs |
| `solver.js` | The constraint engine: anchors → blocks → fills, hard/soft rules, scoring, candidates, validation |
| `app.js` | All UI: calendar, filters, candidate picker, day editor, audit log, settings, tutorial, tooltips, trackers, SHMILY jar |
| `styles.css` | Brand-warm theme, big type/targets, print stylesheet |

## Rules encoded (from Kristie's notes)

- Dr. Sam: 1st full week monthly (GPD); off week of July 4th
- Dr. Cal: 3rd full week monthly (GPD)
- Dr. Landon: 15 GPD + 4 BPD (as 2 consecutive pairs, minimal travel) + 1 SSC day + 1 IV day/month
- Dr. Bailey: ~10 BPD + 5 GPD (split weeks 2 & 4); 1st & 3rd Wednesday in Sheridan (church); 1 SSC Wednesday; quarterly full 3-day IV week at GPD; no Fridays Oct–Nov (+1 Monday); week of July 4th; every-other-year Thanksgiving travel; days off should be Fridays (per Amanda)
- SSC: Bailey + Ledingham each 1 Wednesday/month, a week apart
- IV weeks: 3 days, alternate BPD/GPD; Bailey & Sam IV parity tracked
- Doubles: never in Sheridan, ≤2/week in Gillette, ≤4/week total ("no 5 double days"), minimized overall
- Holidays, AAPD (Thu–Sat before Memorial Day), Ledingham Feb 1–5 2027

### Onboarding items for Kristie to verify (Settings tab)
1. Dr. Cal = Dr. Ledingham? (toggle; OFF splits them into 5 providers)
2. "No 5 double-doctor days per week" = max 4/week? (number dial)
3. BPD = Sheridan main office? (dropdown)
4. Sam's & Cal's weeks are at Gillette? (dropdowns)

## Architecture notes for future work (Claude Code friendly)

- **State:** all `localStorage` (`bps_*` keys). Swap `load()`/`save()` in `app.js` for Supabase calls to go multi-user — the data shapes are already JSON-clean.
- **Solver:** `BPS.generateSchedule(y, m, cfg, seed)` is pure/deterministic → easy to unit test (`node -e "global.window=undefined; require('./data.js'); require('./solver.js'); ..."`). `BPS.validateSchedule` re-checks after manual edits.
- **AI layer (planned v2):** plain-English rule entry → Claude API → config patch; conflict-report rewriting. Keep the solver deterministic.
- **Multi-tenant (someday):** `cfg` + rule cards are per-practice data, not code. Extract `data.js` contents to a JSON blob per account and this becomes a product.

## Roadmap / wish list

- v1.1: PDF export with nicer layout, per-doctor printable views
- v2: rule editor UI (add/edit vacations & custom events, school-calendar dates), Supabase accounts + roles (Kristie edits, doctors view), emailed schedule links
- v2.1: plain-English rule entry via Claude API, annual IV-parity dashboard (Bailey vs Sam), year-at-a-glance
- Fun: more SHMILYs, seasonal themes, "fairness meter"

## Easter egg 💛

Seven S.H.M.I.L.Y.s ("See How Much I Love You") are hidden in the app — a gift from Ali to her mom. The jar (♡ in the footer) tracks the ones found. Please don't spoil them in commit messages she might read.
