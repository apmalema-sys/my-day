# My Day

A field companion for a mining superintendent: daily production dashboard, pit inspection, breakdown and cycle logging, and shift handover. It is an installable web app — open the GitHub Pages URL in Safari and choose **Add to Home Screen**.

Everything you enter (inspections, events, cycles, handovers, settings) is stored only on your device. The dashboards read the JSON feeds that the sync tasks publish into this repo.

## What's in it

| Tab | What it does |
| --- | --- |
| **Today** | Month-to-date BCM against plan, latest day, fleet availability, units down, week to date, live event timers, follow-ups, actions due, and the day's toolbox talk and lesson. |
| **Dashboard** | *Production* (daily actual vs target, cumulative burn-up, run-rate to month end, follow-ups, compile summary), *Fleet* (availability, status, fault patterns, searchable unit list), *Planning* (weekly bridge, mining/drilling/blasting, ore/waste, equipment vs plan, meetings, action tracker) and *Safety* (days since last recordable, toolbox talks, Life Saving Rules, SOPs). |
| **Inspect** | Operation inspection and LSR & SOP checks with Yes / No / N/A, comments, hazards and a live compliance score. Filed inspections are kept under *Filed inspections*. |
| **Log** | Breakdown and delay timers, a haul cycle log and excavator loading studies. **Time a cycle** opens a full-screen stopwatch (Spot → Load → Haul → Tip → Return, with hold for queuing) that saves each cycle and works out trucks needed. **Time loading** records load time, passes, swing cycle and truck exchange at the face. Browse earlier days with the arrows. |
| **More** | Pre-start attendance (added to the handover), weekly summary, reminders (while the app is open), shift handover, lessons, knowledge, backup. Today also shows a shift target with the BCM per hour needed. Photos can be attached to inspection "No" answers and to events; they are stored on the device. |
| **Blast overspill** (under More) | Open-edge blast estimator: enter blast volume, crest length, machines and blast time to forecast overspill (BCM, tonnes), edge cleaning hours, clean-up shifts, how long the ramp stays closed and when it reopens, trucks and output below target. The study factors can be adjusted on the device after a new study. |
| **Focus** (under More) | Countdown focus sessions (25 / 50 / 15 min or custom) with breaks and a seven-day tally. |
| **More** | Shift handover (with one-tap pulls from the dashboard, events, inspection and action tracker), daily lesson and lesson library, knowledge articles, light/dark appearance, sync email, and backup/restore. |

## Send to CoWork

Set a sync email under **More**. "Send to CoWork" then opens a pre-addressed email whose subject and body the CoWork inbox task reads. The subjects (`[Pit Inspection]`, `[LSR & SOPs]`, `[Events Log]`, `[Cycle Log]`, `[Shift Handover]`, `[Blast Estimate]`) and the report text are a contract with that task — keep them stable. The inspection report is too long for an email link, so it is copied to the clipboard for pasting.

## Offline

A service worker (`sw.js`) caches the app and the last synced feeds, so the dashboards still open with no signal. The chip in the header shows the date of the data and says *Offline* when the feeds can't be reached; tap it to retry.

## Data feeds

Published into the repo root by the sync tasks; the app only reads them.

- `insights.json` — daily KPIs, production trend, plan, fleet and follow-ups
- `planning.json` — weekly plan vs actual, meetings and the action tracker
- `lesson.json` — the day's lesson
- `knowledge.json` — MSHEM and training articles

## Files

- `index.html` — page shell and sheets
- `app.css` — design tokens (light and dark) and components
- `js/content.js` — checklists, Life Saving Rules, toolbox talks, built-in lessons
- `js/app.js` — storage, feeds, routing, Today, More, lesson, knowledge
- `js/dash.js` — dashboard tabs and charts (the fallback monthly plan `PLAN_MONTHLY_BCM` lives here)
- `js/timers.js` — cycle stopwatch, loading study, focus timer
- `js/extras.js` — photos, cycle targets, truck match, shift target, reminders, pre-start attendance, weekly summary
- `js/blast.js` — blast overspill calculator (open-edge blast estimator and its study factors)
- `js/field.js` — inspection, logs, handover, start-up
- `sw.js` — offline cache. Bump `CACHE` and the `?v=` numbers in `index.html` when shipping changes.
- `finance/` — a separate finance app with its own README

No build step: edit the files and push.
