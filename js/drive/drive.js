// A small Google Drive client: just what sync needs, on the person's own access token.
// With the drive.file permission Nowness sees only the files it made itself, nothing else in their Drive.
const API = 'https://www.googleapis.com/drive/v3', UP = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const SMALL = 4.5e6;   // above this, a resumable upload
import { FOLDERS } from './sync.js';

export class AuthError extends Error {}

export function googleDrive(token) {
  async function call(url, opts = {}) {
    const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token(), ...opts.headers } });
    if (r.status === 401) throw new AuthError('Google asks to connect again');
    if (!r.ok) throw new Error(`Google Drive answered ${r.status}: ${(await r.text()).slice(0, 160)}`);
    return r;
  }
  const json = async (url, opts) => (await call(url, opts)).json();
  const q = s => encodeURIComponent(s);
  async function find(query, fields = 'id,name,appProperties,size,mimeType') {
    const out = [];
    let page = '';
    do {
      const r = await json(`${API}/files?q=${q(query)}&fields=${q(`nextPageToken,files(${fields})`)}&pageSize=1000&spaces=drive${page ? '&pageToken=' + q(page) : ''}`);
      out.push(...r.files);
      page = r.nextPageToken;
    } while (page);
    return out;
  }
  async function upload(method, url, meta, body, type) {
    const blob = body instanceof Blob ? body : new Blob([body], { type });
    if (blob.size <= SMALL) {
      const b = 'nowness' + Math.random().toString(36).slice(2);
      const parts = [`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${type}\r\n\r\n`, blob, `\r\n--${b}--`];
      return json(`${url}?uploadType=multipart&fields=id`, { method, headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body: new Blob(parts) });
    }
    const start = await call(`${url}?uploadType=resumable&fields=id`, { method, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type }, body: JSON.stringify(meta) });
    const to = start.headers.get('Location');
    if (!to) throw new Error('Google Drive did not start the upload');
    const r = await fetch(to, { method: 'PUT', body: blob });
    if (!r.ok) throw new Error(`Google Drive answered ${r.status} to an upload`);
    return r.json();
  }

  // The Nowness folder and its subfolders, found by a mark Nowness puts on them (so renaming the folder is fine).
  let folders = null;
  async function home() {
    if (folders) return folders;
    let [root] = await find(`appProperties has { key='nowness' and value='root' } and trashed=false`);
    if (!root) root = await json(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Nowness', mimeType: FOLDER, appProperties: { nowness: 'root' } }) });
    const have = await find(`'${root.id}' in parents and mimeType='${FOLDER}' and trashed=false`);
    folders = { root: root.id };
    for (const name of FOLDERS) {
      const f = have.find(x => x.appProperties?.nowness === name) || have.find(x => x.name === name)
        || await json(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, mimeType: FOLDER, parents: [root.id], appProperties: { nowness: name } }) });
      folders[name] = f.id;
    }
    return folders;
  }

  return {
    // Whose Drive this is, and how full their Google storage is (bytes; limit is 0 when Google gives none).
    async about() {
      const a = await json(`${API}/about?fields=${q('user(emailAddress),storageQuota(limit,usage)')}`);
      return { email: a.user?.emailAddress || '', used: Number(a.storageQuota?.usage) || 0, limit: Number(a.storageQuota?.limit) || 0 };
    },
    async list() {
      const f = await home(), out = {};
      for (const name of FOLDERS) {
        out[name] = new Map();
        for (const x of await find(`'${f[name]}' in parents and trashed=false`)) {
          if (!out[name].has(x.name)) out[name].set(x.name, { id: x.id, name: x.name, props: x.appProperties || {}, type: x.mimeType, size: x.size });
        }
      }
      return out;
    },
    async create(folder, name, body, type, props) {
      const f = await home();
      return upload('POST', `${UP}/files`, { name, parents: [f[folder]], appProperties: props }, body, type);
    },
    update(id, { name, body, type, props }) { return upload('PATCH', `${UP}/files/${id}`, { name, appProperties: props }, body, type); },
    async read(id) { return (await call(`${API}/files/${id}?alt=media`)).blob(); },
    async trash(id) { await call(`${API}/files/${id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }); },
  };
}
