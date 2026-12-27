import { execFileSync } from "node:child_process";
import { mkdir, copyFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// An explicit allowlist keeps internal notes, source, secrets and Git metadata off the CDN.
const output = path.resolve("dist-cloudflare");
await mkdir(output, { recursive: true });
const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
const publicFile = (file) => (/^[^/]+\.(html|css|js|ico|png|svg|webmanifest)$/.test(file) && !file.startsWith("_")) ||
  (/^assets\//.test(file) && /\.(svg|png|jpe?g|webp|avif|gif|woff2?|mp4|webm|json|css|js)$/i.test(file));
const files = tracked.filter(publicFile);
for (const file of files) {
  const destination = path.join(output, file);
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(file, destination);
}
await copyFile("cloudflare/worker.mjs", path.join(output, "_worker.js"));
await writeFile(path.join(output, "_routes.json"), JSON.stringify({ version: 1, include: ["/api/*"], exclude: [] }, null, 2));
await writeFile(path.join(output, "404.html"), '<!doctype html><html lang="en"><meta charset="utf-8"><title>Page not found - OriginPoint</title><h1>Page not found</h1><p><a href="/">Return to OriginPoint</a></p></html>\n');
const config = await readFile("netlify.toml", "utf8");
const headers = [...config.matchAll(/^    ([\w-]+) = "(.*)"$/gm)].map((match) => `  ${match[1]}: ${match[2]}`);
await writeFile(path.join(output, "_headers"), `/*\n${headers.join("\n")}\n/admin*\n  Cache-Control: no-store\n  X-Robots-Tag: noindex, nofollow\n`);
console.log(`Prepared ${files.length} public files plus the Cloudflare API and security configuration.`);
