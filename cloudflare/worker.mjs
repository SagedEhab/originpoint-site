const PAGES = new Set(["home", "services", "process", "about", "contact"]);
const STAGES = new Set(["Just an idea", "Pre-launch", "Launched, first customers", "Growing team", "Scaling"]);
const BOTS = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python/i;
const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'self'; base-uri 'none'"
};
const json = (body, status = 200) => Response.json(body, { status, headers: HEADERS });
const done = () => new Response(null, { status: 204, headers: HEADERS });
const dayOf = (date) => date.toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const digest = async (value) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
const hash = async (value) => Array.from(await digest(value), (b) => b.toString(16).padStart(2, "0")).join("");

async function authorized(request, password) {
  const given = (request.headers.get("authorization") || "").replace(/^Bearer /, "");
  const a = await digest(given);
  const b = await digest(encodeURIComponent(password));
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

async function bodyText(request, maximum) {
  if (Number(request.headers.get("content-length")) > maximum) throw new RangeError("Request too large.");
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maximum) {
      await reader.cancel();
      throw new RangeError("Request too large.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder().decode(bytes);
}

async function rateLimit(db, key, maximum, seconds = 60) {
  const bucket = Math.floor(Date.now() / (seconds * 1000));
  const record = await db.prepare(`INSERT INTO request_limits (key, bucket, count) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
      count = CASE WHEN bucket = excluded.bucket THEN count + 1 ELSE 1 END,
      bucket = excluded.bucket RETURNING count`).bind(key, bucket).first();
  return record.count <= maximum;
}

async function stats(db) {
  const [days, pages, importedDays, importedPages, enquiries, notifications] = await db.batch([
    db.prepare("SELECT day, COUNT(*) AS visitors, SUM(views) AS views FROM visitors GROUP BY day ORDER BY day"),
    db.prepare("SELECT page, SUM(views) AS views FROM page_views GROUP BY page"),
    db.prepare("SELECT day, visitors, views FROM imported_days ORDER BY day"),
    db.prepare("SELECT page, views FROM imported_pages"),
    db.prepare("SELECT id, created_at, name, email, stage, message FROM enquiries ORDER BY created_at DESC LIMIT 100"),
    db.prepare("SELECT enquiry_id, COUNT(*) AS total, SUM(CASE WHEN sent_at IS NOT NULL THEN 1 ELSE 0 END) AS accepted FROM email_notifications WHERE enquiry_id IN (SELECT id FROM enquiries ORDER BY created_at DESC LIMIT 100) GROUP BY enquiry_id")
  ]);
  const byDay = new Map();
  for (const row of [...days.results, ...importedDays.results]) {
    const sum = byDay.get(row.day) || { day: row.day, visitors: 0, views: 0 };
    sum.visitors += row.visitors;
    sum.views += row.views;
    byDay.set(row.day, sum);
  }
  const byPage = {};
  for (const row of [...pages.results, ...importedPages.results]) byPage[row.page] = (byPage[row.page] || 0) + row.views;
  const status = new Map(notifications.results.map((row) => [row.enquiry_id, {accepted: row.accepted, total: row.total}]));
  return { days: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)), pages: byPage,
    enquiries: enquiries.results.map((item) => ({...item, notifications: status.get(item.id)})) };
}

// An idempotent bridge for the old Netlify totals; it never replaces new visits.
async function importStats(request, db) {
  let data;
  try { data = JSON.parse(await bodyText(request, 100000)); }
  catch (error) { if (error instanceof RangeError) throw error; return json({ error: "Invalid statistics file." }, 400); }
  const count = (n) => Number.isSafeInteger(n) && n >= 0;
  if (!data || !Array.isArray(data.days) || !data.pages || typeof data.pages !== "object" || Array.isArray(data.pages) ||
      data.days.length > 900 || Object.keys(data.pages).some((p) => !PAGES.has(p)) ||
      data.days.some((d) => !d || !/^\d{4}-\d{2}-\d{2}$/.test(d.day) || !count(d.views) || !count(d.visitors) || d.visitors > d.views) ||
      Object.values(data.pages).some((n) => !count(n))) return json({ error: "Invalid statistics file." }, 400);
  const queries = data.days.map((d) => db.prepare(`INSERT INTO imported_days (day, visitors, views) VALUES (?, ?, ?)
    ON CONFLICT(day) DO UPDATE SET visitors = excluded.visitors, views = excluded.views`).bind(d.day, d.visitors, d.views));
  for (const [page, views] of Object.entries(data.pages)) queries.push(db.prepare(`INSERT INTO imported_pages (page, views)
    VALUES (?, ?) ON CONFLICT(page) DO UPDATE SET views = excluded.views`).bind(page, views));
  if (queries.length) await db.batch(queries);
  return json({ imported: true });
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    const path = url.pathname;
    const method = path === "/api/stats" ? "GET" : "POST";
    if (!["/api/hit", "/api/stats", "/api/contact", "/api/import"].includes(path)) return json({ error: "Not found." }, 404);
    if (request.method !== method) return new Response(null, { status: 405, headers: { ...HEADERS, Allow: method } });
    const origin = request.headers.get("origin");
    if ((origin && origin !== url.origin) || request.headers.get("sec-fetch-site") === "cross-site") return json({ error: "Forbidden." }, 403);
    if (!env.VISITS || !env.ADMIN_PASSWORD) return json({ error: "Service is temporarily unavailable." }, 503);
    try {
      const ip = request.headers.get("cf-connecting-ip");
      if (!ip) return json({ error: "Client address unavailable." }, 400);
      const today = dayOf(new Date());
      // Only a daily hash is persisted. No raw IP address or user agent is stored.
      const client = (await hash([today, ip, env.ADMIN_PASSWORD].join("|"))).slice(0, 32);
      if (path === "/api/stats" || path === "/api/import") {
        if (!await rateLimit(env.VISITS, `admin:${client}`, 10)) return json({ error: "Please wait a minute before trying again." }, 429);
        if (!await authorized(request, env.ADMIN_PASSWORD)) return json({ error: "Wrong password." }, 401);
        return path === "/api/import" ? await importStats(request, env.VISITS) : json(await stats(env.VISITS));
      }
      if (path === "/api/hit") {
        // Staging/preview visits do not inflate the live site's figures.
        if (!/^(www\.)?originpointeg\.com$/.test(url.hostname) && env.ENABLE_PREVIEW_COUNTING !== "true") return done();
        const agent = request.headers.get("user-agent") || "";
        const page = (await bodyText(request, 64)).trim();
        if (!PAGES.has(page) || !agent || BOTS.test(agent)) return done();
        if (!await rateLimit(env.VISITS, `hit:${client}`, 60)) return done();
        const visitor = (await hash([today, ip, agent, env.ADMIN_PASSWORD].join("|"))).slice(0, 16);
        await env.VISITS.batch([
          env.VISITS.prepare(`INSERT INTO visitors (day, visitor, views) VALUES (?, ?, 1)
            ON CONFLICT(day, visitor) DO UPDATE SET views = views + 1`).bind(today, visitor),
          env.VISITS.prepare(`INSERT INTO page_views (day, page, views) VALUES (?, ?, 1)
            ON CONFLICT(day, page) DO UPDATE SET views = views + 1`).bind(today, page)
        ]);
        return done();
      }
      const form = new URLSearchParams(await bodyText(request, 20000));
      if (form.get("bot-field")) return json({ saved: true });
      const values = ["name", "email", "stage", "message"].map((key) => (form.get(key) || "").trim());
      const [name, email, stage, message] = values;
      if (!name || name.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
          !STAGES.has(stage) || !message || message.length > 10000) return json({ error: "Please check your name, email, stage and message." }, 400);
      if (!await rateLimit(env.VISITS, `contact:${client}`, 5, 3600)) return json({ error: "Please email us directly or try again later." }, 429);
      const id = crypto.randomUUID();
      await env.VISITS.batch([
        env.VISITS.prepare("INSERT INTO enquiries (id, created_at, name, email, stage, message) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(id, new Date().toISOString(), ...values),
        ...["saged@originpointeg.com", "shado@originpointeg.com"].map((recipient) =>
          env.VISITS.prepare("INSERT INTO email_notifications (enquiry_id, recipient) VALUES (?, ?)").bind(id, recipient))
      ]);
      // The durable outbox survives notification failures. Scheduled retries run
      // independently, so a delivery outage never loses a submitted enquiry.
      if (env.NOTIFIER && context) context.waitUntil(env.NOTIFIER.fetch(new Request("https://notifier/dispatch", {
        method: "POST", body: JSON.stringify({ id })
      })).catch(() => {}));
      return json({ saved: true });
    } catch (error) {
      return json({ error: error instanceof RangeError ? "Request too large." : "Service is temporarily unavailable." }, error instanceof RangeError ? 413 : 503);
    }
  }
};
