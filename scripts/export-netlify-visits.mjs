import { readFile, writeFile } from 'node:fs/promises';
import { getStore } from '@netlify/blobs';
import { homedir } from 'node:os';
import path from 'node:path';
const credentials = JSON.parse(await readFile(path.join(process.env.APPDATA || path.join(homedir(),'AppData','Roaming'),'netlify','Config','config.json'),'utf8'));
const token=process.env.NETLIFY_AUTH_TOKEN || credentials.users[credentials.userId]?.auth?.token;
if(!token) throw new Error('Provide NETLIFY_AUTH_TOKEN from the official CLI credential resolver.');
const store = getStore({ name:'visits', siteID:'45d87a12-430b-4acd-b9cd-7fad9808cbef', token, region:'us-east-2' });
const days = new Map(), pages = {}, seen = new Set();
let objects=0;
for await (const batch of store.list({paginate:true})) {
 for(const {key} of batch.blobs) {
  if(seen.has(key)) throw new Error('Duplicate storage key; export stopped');
  seen.add(key);
  const match=key.match(/^(\d{4}-\d{2}-\d{2})\/(home|services|process|about|contact)\/([a-f0-9]{16})\/[^/]+$/);
  if(!match) throw new Error('Unexpected visit key format; export stopped');
  const [,day,page,visitor]=match;
  const item=days.get(day)||{views:0,visitors:new Set()};
  item.views++; item.visitors.add(visitor); days.set(day,item);
  pages[page]=(pages[page]||0)+1; objects++;
 }
}
const data={days:[...days].sort(([a],[b])=>a.localeCompare(b)).map(([day,v])=>({day,views:v.views,visitors:v.visitors.size})),pages};
if(!objects) throw new Error('No old visits returned; not importing an empty baseline');
await writeFile('../outputs/netlify-visit-totals.json',JSON.stringify(data,null,2));
const sql=data.days.map(d=>`INSERT INTO imported_days (day, visitors, views) VALUES ('${d.day}', ${d.visitors}, ${d.views}) ON CONFLICT(day) DO UPDATE SET visitors=excluded.visitors, views=excluded.views;`);
for(const [page,views] of Object.entries(pages)) sql.push(`INSERT INTO imported_pages (page, views) VALUES ('${page}', ${views}) ON CONFLICT(page) DO UPDATE SET views=excluded.views;`);
await writeFile('../outputs/import-netlify-totals.sql',sql.join('\n')+'\n');
console.log(JSON.stringify({objects,...data}));

