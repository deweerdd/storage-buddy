// Data layer: every bin is a JSON file, and every photo a JPEG, in the user's
// own (private) GitHub repo. A copy of the bins is cached on the device.
const CONFIG_KEY = 'storage-buddy:config';
const CACHE_KEY = 'storage-buddy:bins';
const PHOTO_CACHE = 'storage-buddy-photos';
const SETTLE_MS = 30000; // GitHub reads can briefly lag behind our own writes

const readJSON = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };

export let config = readJSON(CONFIG_KEY);
let cache = readJSON(CACHE_KEY) || {}; // id -> { sha, bin }
const recent = new Map(); // id -> time of our last write (or delete)

function saveCache() {
  // Only an offline convenience, so a full localStorage isn't fatal.
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { localStorage.removeItem(CACHE_KEY); }
}
const isRecent = (id) => Date.now() - (recent.get(id) || 0) < SETTLE_MS;

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function api(path, { method = 'GET', body, raw, cfg = config } = {}) {
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${cfg.repo}${path}`, {
      method,
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Couldn't reach GitHub. Check your connection and try again.");
  }
  if (res.ok) return raw ? res.blob() : res.json();
  const detail = await res.json().then((j) => j.message, () => '');
  if (/rate limit/i.test(detail)) throw new ApiError(res.status, 'GitHub is limiting requests. Wait a few minutes and try again.');
  throw new ApiError(res.status, {
    401: 'Your GitHub token has expired or is wrong. Reconnect in Settings with a new one.',
    403: 'Your GitHub token isn’t allowed to do that. It needs “Contents: Read and write” on your data repo.',
    404: 'Not found on GitHub.',
  }[res.status] || `GitHub error ${res.status}: ${detail}`);
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
const parseContent = (b64) =>
  JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0))));

// GitHub rejects simultaneous commits to a branch, so writes go one at a time.
let queue = Promise.resolve();
function enqueue(job) {
  const run = queue.then(job);
  queue = run.catch(() => {});
  return run;
}

const binPath = (id) => `/contents/bins/${id}.json`;

export async function connect(repo, token, confirmPublic) {
  const cfg = { repo, token };
  let info;
  try { info = await api('', { cfg }); } catch (e) {
    if (e.status === 401) throw new ApiError(401, 'GitHub didn’t accept that token. Check that you copied all of it.');
    if (e.status === 404) throw new ApiError(404, `Can’t find ${repo}. Check the name, and that the token has access to it.`);
    throw e;
  }
  if (!info.private && !confirmPublic()) return false;
  cfg.branch = info.default_branch;
  // The marker file proves the token can write, and initialises an empty repo.
  try { await api('/contents/storage-buddy.json', { cfg }); } catch (e) {
    if (e.status !== 404) throw e;
    const content = await toBase64(new Blob([JSON.stringify({ version: 1 }) + '\n']));
    try {
      await api('/contents/storage-buddy.json', { cfg, method: 'PUT', body: { message: 'Set up Storage Buddy', content } });
    } catch (err) {
      // GitHub reports a missing write permission as 403 or 404.
      throw [403, 404].includes(err.status)
        ? new ApiError(403, 'That token can’t save to the repo. Give it “Contents: Read and write” permission.') : err;
    }
  }
  if (config?.repo !== repo) { cache = {}; recent.clear(); saveCache(); }
  config = cfg;
  localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  navigator.storage?.persist?.().catch(() => {});
  return true;
}

export async function disconnect() {
  config = null;
  cache = {};
  recent.clear();
  localStorage.removeItem(CONFIG_KEY);
  localStorage.removeItem(CACHE_KEY);
  await globalThis.caches?.delete(PHOTO_CACHE);
}

export const cachedBins = () => Object.values(cache).map((e) => e.bin)
  .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
export const cached = (id) => cache[id];

export async function syncAll() {
  const { tree } = await api(`/git/trees/${encodeURIComponent(config.branch)}?recursive=1`);
  const remote = tree.flatMap((f) => {
    const m = /^bins\/([a-z0-9]+)\.json$/.exec(f.path);
    return m ? [{ id: m[1], sha: f.sha }] : [];
  });
  const stale = remote.filter(({ id, sha }) => cache[id]?.sha !== sha);
  const fetched = {};
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let f; (f = stale.pop());) {
      const blob = await api(`/git/blobs/${f.sha}`);
      fetched[f.id] = { sha: f.sha, bin: parseContent(blob.content) };
    }
  }));
  // Read the cache only now: a write may have landed while we were fetching.
  const next = {};
  for (const { id } of remote) {
    const entry = isRecent(id) ? cache[id] : fetched[id] || cache[id];
    if (entry) next[id] = entry;
  }
  for (const id in cache) if (isRecent(id)) next[id] = cache[id];
  cache = next;
  saveCache();
}

export async function fetchBin(id, force) {
  if (!force && isRecent(id) && cache[id]) return cache[id];
  try {
    const file = await api(binPath(id));
    if (!force && isRecent(id) && cache[id]) return cache[id]; // written while we were reading
    cache[id] = { sha: file.sha, bin: parseContent(file.content) };
  } catch (e) {
    if (e.status !== 404) throw e;
    delete cache[id];
  }
  saveCache();
  return cache[id] || null;
}

async function putBin(bin, sha) {
  const content = await toBase64(new Blob([JSON.stringify(bin, null, 2) + '\n']));
  const res = await api(binPath(bin.id), {
    method: 'PUT',
    body: { message: `${sha ? 'Update' : 'Add'} ${bin.name}`, content, sha },
  });
  cache[bin.id] = { sha: res.content.sha, bin };
  recent.set(bin.id, Date.now());
  saveCache();
}

// Saves a whole bin. `sha` is the version being edited (undefined for new bins).
// Throws an ApiError with .conflict if another device changed it meanwhile.
export const saveBin = (bin, sha) => enqueue(async () => {
  try { await putBin(bin, sha); } catch (e) {
    if (e.status !== 409 && e.status !== 422) throw e;
    const latest = await fetchBin(bin.id, true);
    if (latest?.sha === sha) return putBin(bin, sha); // only the branch had moved
    if (latest && JSON.stringify(latest.bin) === JSON.stringify(bin)) return; // an earlier try did get through
    const err = new ApiError(409, 'This bin was changed on another device while you were editing.');
    err.conflict = true;
    err.sha = latest?.sha;
    throw err;
  }
});

// Applies a small change on top of whatever the latest version is.
export const mutateBin = (id, change) => enqueue(async () => {
  for (let attempt = 0; ; attempt++) {
    const entry = attempt || !cache[id] ? await fetchBin(id, true) : cache[id];
    if (!entry) throw new ApiError(404, 'This bin has been deleted.');
    const bin = structuredClone(entry.bin);
    change(bin);
    bin.updated = new Date().toISOString();
    try { return await putBin(bin, entry.sha); } catch (e) {
      if (![409, 422].includes(e.status) || attempt === 2) throw e;
    }
  }
});

const deleteFile = (path, sha, message) => api(`/contents/${path}`, { method: 'DELETE', body: { message, sha } });

export const deleteBin = (id) => enqueue(async () => {
  const entry = await fetchBin(id, true);
  if (entry) {
    await deleteFile(`bins/${id}.json`, entry.sha, `Delete ${entry.bin.name}`);
    delete cache[id];
    recent.set(id, Date.now());
    saveCache();
    deletePhotos(entry.bin.photos);
  }
});

// Best effort: a leftover photo file is harmless.
export function deletePhotos(photos) {
  for (const p of photos) enqueue(() => deleteFile(p.path, p.sha, 'Delete photo')).catch(() => {});
}

export const uploadPhoto = (binId, { blob, thumb }) => enqueue(async () => {
  const path = `photos/${binId}-${newId()}.jpg`;
  const res = await api(`/contents/${path}`, { method: 'PUT', body: { message: 'Add photo', content: await toBase64(blob) } });
  return { path, sha: res.content.sha, thumb };
});

export async function loadPhoto(path) {
  const store = await globalThis.caches?.open(PHOTO_CACHE).catch(() => null);
  const key = `/${config.repo}/${path}`;
  const hit = await store?.match(key);
  if (hit) return hit.blob();
  const raw = await api(`/contents/${path}`, { raw: true });
  const blob = new Blob([raw], { type: 'image/jpeg' });
  await store?.put(key, new Response(blob)).catch(() => {});
  return blob;
}

export function newId() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint32Array(8)), (n) => abc[n % abc.length]).join('');
}
