// Records one page view. No cookies; the IP address is never stored, only a
// hash that changes every day, so a visitor cannot be followed across days.
import { createHash, randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";

const PAGES = ["home", "services", "process", "about", "contact"];
const BOTS = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python/i;
// Days are counted on Cairo time
const dayOf = (date) => date.toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

export default async (req, context) => {
  const done = new Response(null, { status: 204 });
  if (req.method !== "POST") return new Response(null, { status: 405 });

  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return done;

  const agent = req.headers.get("user-agent") || "";
  const page = (await req.text()).slice(0, 20);
  if (!PAGES.includes(page) || !agent || BOTS.test(agent)) return done;

  const day = dayOf(new Date());
  const visitor = createHash("sha256")
    .update([day, context.ip, agent, process.env.ADMIN_PASSWORD || ""].join("|"))
    .digest("hex")
    .slice(0, 16);

  // One entry per view, so two visits at once cannot overwrite each other
  await getStore("visits").set(`${day}/${page}/${visitor}/${randomUUID()}`, "1");
  return done;
};

export const config = {
  path: "/api/hit",
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] }
};
