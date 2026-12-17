# Job Application Tracker

A personal job-search tracker built on **Google Apps Script**. It reads job-related emails from Gmail (read-only), keeps every application in a Google Sheet, and gives you a small web app that shows what needs doing next.

I built it with [Claude Code](https://claude.com/claude-code) while job hunting in Estonia, because keeping track of dozens of applications across LinkedIn, CV.ee, CV Keskus and company career sites by hand wasn't working.

## What it does

- **Finds your applications automatically.** It searches Gmail for application confirmations, interview invitations, test tasks, offers and rejections, in both **English and Estonian**, and also picks up applications you sent yourself with a CV attached.
- **Works out the status.** Rules for each stage (Applied → Test task → Interview → Offer, or Rejected) read the email one sentence at a time. They skip conditional phrases such as "if you are selected we will invite you…" and spot soft rejections ("Thank you for applying. Unfortunately…").
- **Finds the company and role**, even when the email comes from a recruiting system (Teamtailor, Greenhouse, Lever, Workable, CV Keskus and others) instead of the company itself.
- **Merges duplicates.** For example, a CV Keskus confirmation that doesn't name the company is matched with the employer's later reply.
- **Says whose turn it is.** It checks who wrote last in each conversation and sorts jobs into *Your turn*, *Waiting for them*, *Follow up* (no news for 2 weeks), *Gone quiet* (2 months) and *Closed*.
- **Töötukassa diary.** It writes ready-to-copy Estonian entries for the job-search diary required by the Estonian Unemployment Insurance Fund, and remembers which ones you've already entered.
- **Updates every morning** with a time-based trigger, or on demand from the app or the sheet menu.

## Screens

The web app (`Index.html`) is a single, dependency-free page in plain JavaScript:

- **Jobs:** status groups with counts, search, and a detail panel with the latest emails, editable fields, notes and quick actions ("I've answered", "Open in Gmail").
- **Töötukassa diary:** entries to copy, with copy buttons for each field.
- **Add job:** for applications made by phone, in person or on a website that sends no email.

## Tech

- Google Apps Script (V8 JavaScript)
- Gmail API (advanced service, `gmail.readonly` scope only)
- Google Sheets as the database (`SpreadsheetApp`), with `LockService` so the app and the daily update never write at the same time
- `HtmlService` web app; vanilla JS front end that never inserts email content as HTML
- Retries with back-off for Gmail rate limits, and work split into time-limited runs to stay under Apps Script's 6-minute limit

## Privacy and safety

- It can only **read** Gmail. It can't send, change or delete emails.
- Your data stays in your own Google Sheet. This repo contains code only.
- The web app is deployed with access set to **only me** (`"access": "MYSELF"`).
- Text from emails is escaped before it's written to the sheet, so it can't run as a formula.

## Set it up yourself

1. Create a new Google Sheet and open **Extensions → Apps Script**.
2. Copy `Code.gs` and `Index.html` into the project. Turn on "Show appsscript.json" in Project settings and replace its contents with `appsscript.json` from this repo.
3. Run the `setup` function once and allow the requested permissions. This creates the sheets, reads your past emails and schedules a daily update.
4. **Deploy → New deployment → Web app**, set to execute as you with access for only yourself. Open the URL.

You can tune the settings at the top of `Code.gs`: how far back to search, follow-up and "gone quiet" days, and the hour of the daily update.
