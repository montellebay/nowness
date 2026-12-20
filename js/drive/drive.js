// A small Google Drive client: just what sync needs, on the person's own access token.
// With the drive.file permission Nowness sees only the files it made itself, nothing else in their Drive.
// With the drive.appdata permission it keeps its own data files in Drive's hidden app folder ("appDataFolder"):
// only Nowness can see them, so they never show in the person's Drive, its activity or its suggested files.
// Google does not let files there go to the trash, so they are deleted (remove), never trashed.
// (developers.google.com/workspace/drive/api/guides/appdata, read 2026-12-20.)
//
// Every file and folder Nowness makes carries a mark in Drive's appProperties (`nowness`: what it is), and files carry the
// card they belong to. Nowness finds its files by these marks, never by name or place, so renaming or moving them breaks nothing.
const API = 'https://www.googleapis.com/drive/v3', UP = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const SMALL = 4.5e6;   // above this, a resumable upload
const FIELDS = 'id,name,appProperties,size,mimeType,md5Checksum,createdTime';
export const SHOWN = ['print', 'edited', 'media'];      // in the person's Drive, under Nowness/
export const HIDDEN = ['card', 'deleted', 'removed'];   // in Drive's hidden app folder
export const KINDS = [...SHOWN, ...HIDDEN];
// Before 2026.12.20.4 data files were kept in the person's Drive, in this folder (marked path "data"). Sync moves them.
export const DATA = 'app data (please leave as is)';
export const OLD_DATA = 'old app data (moved, safe to delete)';

export class AuthError extends Error {}

const byAge = (a, b) => (a.created || '').localeCompare(b.created || '') || a.id.localeCompare(b.id);
const shape = x => ({ id: x.id, name: x.name, props: x.appProperties || {}, type: x.mimeType, size: x.size, md5: x.md5Checksum, created: x.createdTime });

export function googleDrive(token) {
  async function call(url, opts = {}) {
    const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token(), ...opts.headers } });
    if (r.status === 401) throw new AuthError('Google asks to connect again');
    if (!r.ok) throw new Error(`Google Drive answered ${r.status}: ${(await r.text()).slice(0, 160)}`);
    return r;
  }
  const json = async (url, opts) => (await call(url, opts)).json();
  const q = s => encodeURIComponent(s);
  async function find(query, space = 'drive') {
    const out = [];
    let page = '';
    do {
      const r = await json(`${API}/files?q=${q(query)}&fields=${q(`nextPageToken,files(${FIELDS})`)}&pageSize=1000&spaces=${space}${page ? '&pageToken=' + q(page) : ''}`);
      out.push(...r.files.map(shape));
      page = r.nextPageToken;
    } while (page);
    return out.sort(byAge);
  }
  const marked = (key, value) => `appProperties has { key='${key}' and value='${value}' } and trashed=false`;
  async function upload(method, url, meta, body, type) {
    const blob = body instanceof Blob ? body : new Blob([body], { type });
    const fields = 'fields=' + q(FIELDS);
    if (blob.size <= SMALL) {
      const b = 'nowness' + Math.random().toString(36).slice(2);
      const parts = [`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${type}\r\n\r\n`, blob, `\r\n--${b}--`];
      return shape(await json(`${url}?uploadType=multipart&${fields}`, { method, headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body: new Blob(parts) }));
    }
    const start = await call(`${url}?uploadType=resumable&${fields}`, { method, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type }, body: JSON.stringify(meta) });
    const to = start.headers.get('Location');
    if (!to) throw new Error('Google Drive did not start the upload');
    const r = await fetch(to, { method: 'PUT', body: blob });
    if (!r.ok) throw new Error(`Google Drive answered ${r.status} to an upload`);
    return shape(await r.json());
  }
  const newFolder = (name, parent, props) => json(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}), appProperties: props }) });

  // Folders: Nowness/ (marked root, the same folder the test version made), then folders by path: "2026-12", "2026-12/media".
  // Each is found by its mark; if two phones made the same folder at once, the older one is used (files in either are still found).
  let root = null, folders = null;
  async function folder(path) {
    if (!root) {
      [root] = await find(`${marked('nowness', 'root')} and mimeType='${FOLDER}'`);
      if (!root) root = await newFolder('Nowness', null, { nowness: 'root' });
    }
    if (!folders) {
      folders = new Map();
      for (const f of await find(`${marked('nowness', 'folder')} and mimeType='${FOLDER}'`)) if (!folders.has(f.props.path)) folders.set(f.props.path, f.id);
    }
    if (!path) return root.id;
    if (folders.has(path)) return folders.get(path);
    const cut = path.lastIndexOf('/'), name = path.slice(cut + 1);
    const parent = cut < 0 ? root.id : await folder(path.slice(0, cut));
    const f = await newFolder(name, parent, { nowness: 'folder', path });
    folders.set(path, f.id);
    return f.id;
  }

  return {
    // Whose Drive this is, and how full their Google storage is (bytes; limit is 0 when Google gives none).
    async about() {
      const a = await json(`${API}/about?fields=${q('user(emailAddress),storageQuota(limit,usage)')}`);
      return { email: a.user?.emailAddress || '', used: Number(a.storageQuota?.usage) || 0, limit: Number(a.storageQuota?.limit) || 0 };
    },
    // Every Nowness file, by kind: { card: [...], print: [...], edited, media, deleted, removed }, oldest first.
    // Each is { id, name, props, type, size, md5, created }. card, deleted and removed are the hidden ones; `old` holds
    // the same kinds still in the person's Drive from before (moved by sync).
    async list() {
      const out = { old: {} };
      for (const k of SHOWN) out[k] = await find(marked('nowness', k));
      for (const k of HIDDEN) out[k] = await find(marked('nowness', k), 'appDataFolder');
      for (const k of HIDDEN) out.old[k] = await find(marked('nowness', k));
      return out;
    },
    // A new file in a folder path (see folder()). Resolves with the file as list() gives it.
    async create(path, name, body, type, props) {
      return upload('POST', `${UP}/files`, { name, parents: [await folder(path)], appProperties: props }, body, type);
    },
    // A new file in the hidden app folder.
    createHidden(name, body, type, props) { return upload('POST', `${UP}/files`, { name, parents: ['appDataFolder'], appProperties: props }, body, type); },
    // New content (and name and marks) for a file, wherever it is now.
    update(id, { name, body, type, props }) { return upload('PATCH', `${UP}/files/${id}`, { ...(name ? { name } : {}), ...(props ? { appProperties: props } : {}) }, body, type); },
    // New name or marks only; the content stays.
    async rename(id, { name, props }) {
      return shape(await json(`${API}/files/${id}?fields=${q(FIELDS)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(name ? { name } : {}), ...(props ? { appProperties: props } : {}) }) }));
    },
    async read(id) { return (await call(`${API}/files/${id}?alt=media`)).blob(); },
    // For files in the hidden app folder, which cannot be trashed: deleted for good.
    async remove(id) { await call(`${API}/files/${id}`, { method: 'DELETE' }); },
    // The folder the old data files were kept in, once they have all moved: renamed so the person knows it can go.
    // It is never trashed by the app: a file the person put there is invisible to Nowness (drive.file) and would go with it.
    async markOldFolder() {
      const [f] = (await find(`${marked('nowness', 'folder')} and mimeType='${FOLDER}'`)).filter(f => f.props.path === 'data');
      if (!f || f.props.moved) return false;
      await this.rename(f.id, { name: OLD_DATA, props: { moved: '1' } });
      return true;
    },
    async trash(id) { await call(`${API}/files/${id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }); },
  };
}
