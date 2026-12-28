# Cloudflare deployment

This migration preserves the public pages and `/api/hit` / `/api/stats` interfaces.
Cloudflare Pages serves the static files; a D1 database holds daily visit totals
and contact enquiries. The admin page remains at `/admin` (or `/admin.html`).

## Build and deploy

1. Run `npm run test:cloudflare` and `npm run build:cloudflare`.
2. Create a D1 database named `originpoint-visits` on the Workers Free plan.
3. Execute `cloudflare/schema.sql` and `cloudflare/notifications.sql` in its console.
4. Create a Pages project named `originpoint-site` using Direct Upload. Upload only
   `dist-cloudflare/`, including `_worker.js`, `_routes.json` and `_headers`.
5. Add a production D1 binding named `VISITS` pointing to `originpoint-visits`.
6. Set `ADMIN_PASSWORD` as an encrypted production secret, using the existing
   Netlify value. Never put the password in Git, a public file or an issue.
7. Redeploy the same output after adding the bindings.
8. Check the public pages, authenticated admin statistics, rejected unauthenticated
   requests and contact submissions before changing the custom-domain records.
9. Add `originpointeg.com` and `www.originpointeg.com` as Pages custom domains and
   update only their web records. Preserve all email MX and TXT records.

Preview hosts do not record visits by default. For a temporary pre-cutover test,
set `ENABLE_PREVIEW_COUNTING=true`, verify counts with a dedicated test visitor,
remove that visitor's test rows, remove the setting and redeploy.

The public output uses an allowlist: Git metadata, internal reference material,
server source, SQL, tests, environment files and working notes are excluded.
API responses are never cached. Static pages stay available if the database or
the free function allowance is temporarily unavailable.

## Earlier statistics

Keep the old Netlify site and its `visits` Blob store intact until verified.
Export the old authenticated `/api/stats` JSON, or derive its `days` and `pages`
objects from the stored Blob keys. Sign into the new admin page and use
"Restore earlier visit totals". `/api/import` requires the admin password and
re-importing the same export replaces only the imported baseline, so it is
idempotent and does not erase new Cloudflare visits.

Imported day-level unique counts and new counts are added. If both hosts recorded
visits on the same day, deduplicate that day's visitors from raw keys before
importing if exact same-day unique figures are required. The existing paused
Netlify period and this migration are on different days.

## Contact enquiries

`/api/contact` validates and saves enquiries in D1. The authenticated admin page
shows the latest 100 messages. The downloadable and email brief buttons remain.
The private `originpoint-contact-notifier` Worker sends notifications to the
verified destinations `saged@originpointeg.com` and `shado@originpointeg.com` using
Cloudflare Email Service on the Workers Free plan. Configure the sending domain
first, verify both destinations, then deploy with
`wrangler deploy --config cloudflare/wrangler-notifier.jsonc`. Bind that service to
Pages as `NOTIFIER` and redeploy Pages. This does not change Zoho's inbound MX.

Every new enquiry and its two recipient notifications are saved atomically.
Immediate service-bound delivery is backed by a durable outbox and a five-minute
scheduled retry. A two-minute claim prevents concurrent retry jobs sending the
same pending row. Failed sends back off up to one hour. Successfully accepted
sends are not retried. As with most email queues, a rare database failure after
the mail service accepts a message can cause a duplicate notification.

The admin inbox displays how many recipients have been accepted for delivery.
This status means Cloudflare accepted the send; mailbox arrival is confirmed in
Email Service Activity. Existing Netlify form submissions remain in the old account.

## Cost and rollback

Use Pages and Workers/D1 Free; do not enable paid Workers, paid add-ons or auto
recharge. Free dynamic request and database quotas still apply. Static routes
are excluded from the function using `_routes.json`.

For rollback, the original apex A record is `75.2.60.5`, DNS only; the original
`www` CNAME is `originpoint-site.netlify.app`, DNS only. Netlify must have resumed
before those records can serve the site again. Keep the existing `main` branch
unchanged while reviewing the migration branch.
