# Incident Report: Lead Desk

This document lists six reported problems in Lead Desk. For each one: how I found it, what caused it, how I fixed it, and the test that proves the fix.

## Bug 1: Late-night leads missing from the morning summary

**How I found it:** I wrote a test for `digestWindow`, which decides which leads go into the daily summary. For a run at 09:00 IST on 25 December, the window should start at IST midnight on 24 December (`2026-12-23T18:30:00.000Z`). The test failed. The window started at `2026-12-24T00:00:00.000Z`, because my Codespace runs in UTC.

**Cause:** `server/lib/digest.js` built the start of the day with `new Date("YYYY-MM-DDT00:00:00")`. That string is read in the server's local timezone. The end of the day was pinned to IST (`+05:30`). On a UTC server, the window began at 05:30 IST, so leads received between midnight and 05:30 IST were left out of the summary.

**Fix:** I added the `+05:30` offset to the start of the day as well, so both ends of the window are always IST. The result no longer depends on the server's timezone. The README says the production server is in IST, but AWS Lambda defaults to UTC, so the old code only worked on machines set to IST.

**Test:** `daily summary window starts at IST midnight, whatever the server timezone`. It checks the start and end of the window for a fixed time.

## Bug 2: "Leads today" counter drops to zero

**How I found it:** I wrote a test that created a lead, then started a new copy of the app on the same database. This simulates a server restart. The counter returned 0 instead of 1.

**Cause:** The count was stored in a variable inside `createApp`, so it existed only in memory. Lambda runs several copies of the API and freezes or replaces idle ones, so each copy has its own count, and a new copy starts at zero. The day reset also used the server's local date, and `/api/stats` never checked whether the day had changed, so it could show yesterday's count until a new lead arrived.

**Fix:** I removed the in-memory counter. `/api/stats` now counts the leads in the database that were created on the current IST day. I added a shared helper, `istDayRange`, in `server/lib/digest.js` so the summary and the counter use the same day boundaries.

**Test:** `leads today survives a server restart and resets at IST midnight`. It checks the count after a restart, and that the count goes back to 0 on the next IST day.

## Bug 3: Leads list takes several seconds to load

**How I found it:** I seeded 300 leads with notes, then counted how many database calls one `GET /api/leads` request made. It made 602.

**Cause:** The route ran one query to load the leads, then two more queries for each lead, one for the owner's name and one for the notes count. That is an N+1 pattern. The README says each query to the hosted database takes about 10 ms, so 600 queries add up to several seconds. The local SQLite database is fast, so the problem did not show up on the laptop.

**Fix:** I replaced the loop with one query. It uses a `LEFT JOIN` to get the owner's name and a subquery to count notes. I also added migration `006`, which creates indexes on `leads.created_at` (used for sorting) and `notes.lead_id` (used for counting).

**Test:** `lead list uses a fixed number of queries, not one per lead`. It seeds 300 leads and checks that the request makes fewer than 10 queries.

## Bug 4: Sales manager can see Accounts leads

**How I found it:** I wrote a test where Ravi, a sales manager, requests the lead list. He saw 2 leads, one of them from the Accounts team. He should see only the Sales lead.

**Cause:** In `server/lib/access.js`, the manager case returned `1 = 1`, which matches every lead. The comment above the function says managers should see every lead in their own team, so the code did not match its own rule. The detail route (`GET /api/leads/:id`) and the notes route (`POST /api/leads/:id/notes`) did not check the scope at all, so any signed-in user could open any lead by id.

**Fix:** Managers are now limited to leads in their own team. Admins still see everything. The detail and notes routes now use the same scope check as the list, so a lead outside the user's scope returns 404.

**Test:** `manager cannot see accounts leads`. It checks that Ravi's list contains only the Sales lead, and that requesting an Accounts lead by id returns 404.

## Bug 5: Notes are empty after the database migration

**How I found it:** I created a database with only migrations 001 and 002, inserted a note with text in `body`, then ran the migration runner. After that, the `content` column was empty for the note.

**Cause:** Migration `003` added the `content` column and then ran `UPDATE notes SET content = body WHERE content IS NOT NULL`. Right after a column is added, every row is NULL, so the condition never matched and no notes were copied. The notes route reads `content`, so the notes appeared blank.

**Fix:** I added a new migration, `004`, which copies `body` into `content` where `content` is NULL. I did not edit migration `003`, because the README says it has already run in production, and edited migrations are not re-applied. I also updated `seed.js` to write both columns, so seeded notes display correctly.

**Test:** `notes written before migration 003 still show their text`. It runs the old migrations, inserts a note, runs the migration runner, and checks that `content` equals the original text.

## Bug 6: Some people get the thank-you email twice, and their lead appears twice

**How I found it:** I sent the same enquiry twice with the same `submission_id`, as a phone does when the user taps Send twice. The server created two leads and sent two emails.

**Cause:** The enquiry form sends a `submission_id`, but the server stored it without checking it, and the `leads` table had no unique constraint on it. The thank-you email was also sent before the lead was inserted, so every retry sent another email.

**Fix:** I added migration `005`, which creates a unique index on `submission_id` (for rows where it is not NULL). The route now looks for an existing lead with the same `submission_id` first, and returns it without sending a second email. The email is sent only after a successful insert.

**Test:** `the same enquiry submitted twice creates one lead and one email`. It submits the same form twice and checks for one lead and one email.

## Other things noticed

These are outside the six reported problems. I did not fix them, but they matter before production.

- **No real authentication.** The API trusts the `x-user-id` header. Anyone who sends another user's id can act as that user, including an admin. Production needs proper login and session checks.
- **Unique index on existing data.** Migration `005` will fail in production if duplicate `submission_id` values already exist. Those duplicates need to be cleaned up before the migration runs.
- **The `body` column is still present.** The README says it will be dropped in a later release. Until then, every insert has to write both `body` and `content`.