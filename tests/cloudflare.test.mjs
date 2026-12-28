import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../cloudflare/worker.mjs";
import { dispatch } from "../cloudflare/notifier.mjs";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../cloudflare/schema.sql", import.meta.url), "utf8"));
  sqlite.exec(readFileSync(new URL("../cloudflare/notifications.sql", import.meta.url), "utf8"));
  function prepare(sql) {
    let args = [];
    const statement = {
      bind(...values) { args = values; return statement; },
      async first() { return sqlite.prepare(sql).get(...args) || null; },
      async run() { sqlite.prepare(sql).run(...args); return { success: true }; },
      async all() { return { results: sqlite.prepare(sql).all(...args) }; },
      execute() { return { results: sqlite.prepare(sql).all(...args) }; }
    };
    return statement;
  }
  const env = {
    ADMIN_PASSWORD: "local-test-password-with-spaces & accents",
    VISITS: { prepare, async batch(queries) {
      sqlite.exec("BEGIN");
      try { const result = queries.map((q) => q.execute()); sqlite.exec("COMMIT"); return result; }
      catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    } },
    ASSETS: { fetch: async () => new Response("Static asset") }
  };
  const request = (path, options = {}) => worker.fetch(new Request("https://originpointeg.com" + path, {
    ...options, headers: { "cf-connecting-ip": "192.0.2.1", "user-agent": "Mozilla/5.0", ...options.headers }
  }), env);
  const auth = { authorization: "Bearer " + encodeURIComponent(env.ADMIN_PASSWORD) };
  return { env, request, auth, sqlite };
}

test("views persist, visitors deduplicate across pages and the stats endpoint requires the existing password", async () => {
  const { request, auth, sqlite } = setup();
  for (const page of ["home", "about", "home"]) assert.equal((await request("/api/hit", { method: "POST", body: page })).status, 204);
  assert.equal((await request("/api/stats")).status, 401);
  const response = await request("/api/stats", { headers: auth });
  assert.equal(response.headers.get("cache-control"), "no-store");
  const data = await response.json();
  assert.equal(data.days[0].visitors, 1);
  assert.equal(data.days[0].views, 3);
  assert.deepEqual(data.pages, { about: 1, home: 2 });
  assert.equal(sqlite.prepare("SELECT visitor FROM visitors").get().visitor.length, 16);
});

test("bots, cross-site requests, unsupported methods, oversize bodies and staging visits do not count", async () => {
  const { request, env, auth } = setup();
  assert.equal((await request("/api/hit", { method: "POST", body: "home", headers: { "user-agent": "Googlebot" } })).status, 204);
  assert.equal((await request("/api/hit", { method: "POST", body: "home", headers: { origin: "https://attacker.example" } })).status, 403);
  assert.equal((await request("/api/hit")).status, 405);
  assert.equal((await request("/api/hit", { method: "POST", body: "x".repeat(65) })).status, 413);
  assert.equal((await worker.fetch(new Request("https://preview.pages.dev/api/hit", { method: "POST", headers: { "cf-connecting-ip": "192.0.2.1", "user-agent": "Mozilla/5.0" }, body: "home" }), env)).status, 204);
  assert.deepEqual((await (await request("/api/stats", { headers: auth })).json()).days, []);
});

test("the counter enforces its per-IP rate limit and concurrent updates keep every accepted view", async () => {
  const { request, auth } = setup();
  await Promise.all(Array.from({ length: 65 }, () => request("/api/hit", { method: "POST", body: "home" })));
  assert.equal((await (await request("/api/stats", { headers: auth })).json()).days[0].views, 60);
});

test("failed admin logins are rate-limited", async () => {
  const { request } = setup();
  for (let i = 0; i < 10; i++) assert.equal((await request("/api/stats")).status, 401);
  assert.equal((await request("/api/stats")).status, 429);
});

test("contact enquiries validate, persist privately and ignore honeypot spam", async () => {
  const { request, auth } = setup();
  const fields = { name: "Test Founder", email: "founder@example.com", stage: "Pre-launch", message: "A new website" };
  assert.equal((await request("/api/contact", { method: "POST", body: new URLSearchParams({ ...fields, email: "invalid" }) })).status, 400);
  assert.equal((await request("/api/contact", { method: "POST", body: new URLSearchParams({ ...fields, "bot-field": "spam" }) })).status, 200);
  assert.equal((await request("/api/contact", { method: "POST", body: new URLSearchParams(fields) })).status, 200);
  const data = await (await request("/api/stats", { headers: auth })).json();
  assert.equal(data.enquiries.length, 1);
  assert.equal(data.enquiries[0].message, fields.message);
});

test("legacy totals import is authenticated and idempotent without erasing new visits", async () => {
  const { request, auth } = setup();
  const legacy = { days: [{ day: "2026-12-16", visitors: 12, views: 40 }], pages: { home: 40 } };
  assert.equal((await request("/api/import", { method: "POST", body: JSON.stringify(legacy) })).status, 401);
  for (let i = 0; i < 2; i++) assert.equal((await request("/api/import", { method: "POST", headers: auth, body: JSON.stringify(legacy) })).status, 200);
  await request("/api/hit", { method: "POST", body: "home" });
  const data = await (await request("/api/stats", { headers: auth })).json();
  assert.equal(data.days.reduce((sum, day) => sum + day.views, 0), 41);
  assert.equal(data.pages.home, 41);
});

test("static assets remain available when the database is unavailable", async () => {
  const { env } = setup();
  delete env.VISITS;
  assert.equal(await (await worker.fetch(new Request("https://originpointeg.com/"), env)).text(), "Static asset");
  assert.equal((await worker.fetch(new Request("https://originpointeg.com/api/stats"), env)).status, 503);
});

test("enquiries queue both notifications; accepted sends are not resent and failed recipients retry", async () => {
  const { request, env, sqlite } = setup();
  await request("/api/contact", {method:"POST",body:new URLSearchParams({name:"Test Founder",email:"founder@example.com",stage:"Pre-launch",message:"Notification test"})});
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM email_notifications').get().n,2);
  const sent=[];
  env.EMAIL={async send(message){
    assert.equal(message.replyTo,'founder@example.com');
    if(message.to==='shado@originpointeg.com') throw Object.assign(new Error('Unverified'),{code:'E_RECIPIENT_PLAN_RESTRICTED'});
    sent.push(message.to);return {messageId:'test-message'};
  }};
  assert.equal((await dispatch(env)).accepted,1);
  assert.equal((await dispatch(env)).accepted,0);
  assert.deepEqual(sent,['saged@originpointeg.com']);
  assert.equal(sqlite.prepare("SELECT last_error FROM email_notifications WHERE recipient='shado@originpointeg.com'").get().last_error,'E_RECIPIENT_PLAN_RESTRICTED');
  sqlite.exec("UPDATE email_notifications SET next_attempt_at=0 WHERE sent_at IS NULL");
  env.EMAIL.send=async(message)=>{sent.push(message.to);return {messageId:'retry-message'};};
  assert.equal((await dispatch(env)).accepted,1);
  assert.deepEqual(sent,['saged@originpointeg.com','shado@originpointeg.com']);
  assert.equal((await dispatch(env)).accepted,0);
});
