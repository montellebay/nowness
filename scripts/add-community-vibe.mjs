#!/usr/bin/env node
// Approve a shared vibe: check the file, then add it to community/ so the app's "find more" lists it.
// Usage: node scripts/add-community-vibe.mjs path/to/name.nowness-vibe.json
// Then open a pull request; merging it is the approval (GitHub Pages publishes it).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2];
if (!file) { console.error('usage: node scripts/add-community-vibe.mjs <vibe file>'); process.exit(1); }
const o = JSON.parse(readFileSync(file, 'utf8'));
const fail = m => { console.error('not added: ' + m); process.exit(1); };

// The same checks the app makes when it reads a vibe (js/vibes.js unpackVibe), plus a few for the list.
if (o.format !== 'nowness-vibe/1') fail('not a Nowness vibe file');
const IMG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const im = o.images || {};
if (!IMG.test(im.cover || '')) fail('no cover picture');
for (const k of ['card', 'thumb']) if (im[k] && !IMG.test(im[k])) fail(`the ${k} picture is not an image`);
const size = ['cover', 'card', 'thumb'].reduce((s, k) => s + (im[k] || '').length, 0);
if (size > 6e6) fail('pictures too large');
const text = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').slice(0, n).trim() : '';
const name = text(o.name, 40);
if (!name) fail('the vibe has no name');

const id = (name.toLowerCase().normalize('NFKD').replace(/[^\w\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'vibe')
  + '-' + Date.now().toString(36).slice(-5);
mkdirSync(join(root, 'community/vibes'), { recursive: true });
const out = { ...o, id, name, blurb: text(o.blurb, 80), by: text(o.by, 40) };
writeFileSync(join(root, `community/vibes/${id}.json`), JSON.stringify(out));
const thumb = im.thumb || im.cover;
writeFileSync(join(root, `community/vibes/${id}-thumb.jpg`), Buffer.from(thumb.split(',')[1], 'base64'));

const indexPath = join(root, 'community/index.json');
const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : { format: 'nowness-community/1', vibes: [] };
index.vibes.push({ id, name, blurb: out.blurb, by: out.by, file: `community/vibes/${id}.json`, thumb: `community/vibes/${id}-thumb.jpg`, added: new Date().toISOString().slice(0, 10) });
writeFileSync(indexPath, JSON.stringify(index, null, 1) + '\n');
console.log(`added "${name}" as ${id}. Look at it, then open a pull request: merging it publishes the vibe.`);
