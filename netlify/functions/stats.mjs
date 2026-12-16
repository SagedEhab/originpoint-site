// Visit totals for the admin page. Requires the ADMIN_PASSWORD environment
// variable, set in the Netlify dashboard and never committed.
import { createHash, timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";

const digest = (value) => createHash("sha256").update(value).digest();
const reply = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export default async (req) => {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) return reply({ error: "ADMIN_PASSWORD is not set in Netlify." }, 503);

  const given = (req.headers.get("authorization") || "").replace(/^Bearer /, "");
  if (!timingSafeEqual(digest(given), digest(encodeURIComponent(password)))) return reply({ error: "Wrong password." }, 401);

  const { blobs } = await getStore("visits").list();
  const days = {};
  const pages = {};
  for (const { key } of blobs) {
    const [day, page, visitor] = key.split("/");
    days[day] ??= { views: 0, visitors: new Set() };
    days[day].views += 1;
    days[day].visitors.add(visitor);
    pages[page] = (pages[page] || 0) + 1;
  }

  return reply({
    days: Object.keys(days).sort().map((day) => (
      { day, views: days[day].views, visitors: days[day].visitors.size }
    )),
    pages
  });
};

export const config = {
  path: "/api/stats",
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] }
};
