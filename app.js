import { qrcode } from './vendor/qrcode.js';
import * as store from './store.js';

const main = document.getElementById('main');
const toastBox = document.getElementById('toast');

// ---------- helpers ----------
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

let toastTimer;
function toast(text, actionLabel, action) {
  clearTimeout(toastTimer);
  toastBox.replaceChildren(text);
  if (action) toastBox.append(h('button', { onclick: () => { toastBox.replaceChildren(); action(); } }, actionLabel));
  toastTimer = setTimeout(() => toastBox.replaceChildren(), action ? 8000 : 4000);
}

async function busy(button, label, job) {
  const old = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try { return await job(); } finally { button.disabled = false; button.textContent = old; }
}

const siteUrl = () => location.origin + location.pathname;
const binUrl = (id) => `${siteUrl()}#/b/${id}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const lines = (text) => text.split('\n').map((s) => s.trim()).filter(Boolean);

function makeQr(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr;
}
const QUIET = 4; // blank modules a scanner needs around the code

function qrSvg(text, title) {
  const qr = makeQr(text);
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + QUIET} ${r + QUIET}h1v1h-1z`;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${n + QUIET * 2} ${n + QUIET * 2}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', title);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#000');
  svg.append(path);
  return svg;
}

function downloadLabel(bin) {
  const qr = makeQr(binUrl(bin.id));
  const n = qr.getModuleCount() + QUIET * 2;
  const px = Math.floor(900 / n);
  const size = n * px;
  const canvas = h('canvas', { width: size, height: size + 150 });
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#000';
  for (let r = 0; r < n - QUIET * 2; r++) for (let c = 0; c < n - QUIET * 2; c++) {
    if (qr.isDark(r, c)) g.fillRect((c + QUIET) * px, (r + QUIET) * px, px, px);
  }
  g.textAlign = 'center';
  g.font = 'bold 72px system-ui, sans-serif';
  g.fillText(bin.name, size / 2, size + 40, size - 60);
  g.font = '44px system-ui, sans-serif';
  g.fillText(bin.location, size / 2, size + 110, size - 60);
  canvas.toBlob((blob) => {
    const url = URL.createObjectURL(blob);
    h('a', { href: url, download: `${bin.name.replace(/[^\w -]+/g, '') || bin.id}.png` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
}

// Phone photos are several MB; shrink them, and make a tiny one for the list.
async function preparePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = h('img', { src: url });
    await img.decode();
    const draw = (max) => {
      const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = h('canvas', { width: Math.max(1, Math.round(img.naturalWidth * scale)), height: Math.max(1, Math.round(img.naturalHeight * scale)) });
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas;
    };
    const blob = await new Promise((resolve) => draw(1400).toBlob(resolve, 'image/jpeg', 0.8));
    if (!blob) throw new Error('encode failed');
    return { blob, thumb: draw(128).toDataURL('image/jpeg', 0.6) };
  } finally { URL.revokeObjectURL(url); }
}

// ---------- views: each fills `root`, a fresh element per navigation ----------
function listView(root) {
  const search = h('input', { type: 'search', placeholder: 'Search bins and items', 'aria-label': 'Search bins and items' });
  const status = h('p', { className: 'muted small', role: 'status' }, 'Checking for updates…');
  const list = h('ul', { className: 'bins' });
  let synced = false;

  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const bins = store.cachedBins();
    const found = bins.flatMap((bin) => {
      const hits = q ? bin.items.filter((i) => i.toLowerCase().includes(q)) : [];
      const match = !q || hits.length || [bin.name, bin.location, bin.notes].some((s) => s.toLowerCase().includes(q));
      return match ? [{ bin, hits }] : [];
    });
    list.replaceChildren(...found.map(({ bin, hits }) => h('li', {}, h('a', { href: `#/b/${bin.id}` },
      bin.photos[0] && h('img', { className: 'thumb', src: bin.photos[0].thumb, alt: '' }),
      h('div', {},
        h('strong', {}, bin.name),
        h('div', { className: 'muted small line' }, [bin.location, plural(bin.items.length, 'item')].filter(Boolean).join(' · ')),
        hits.length
          ? h('div', { className: 'small line' }, h('mark', {}, hits.join(', ')))
          : bin.items.length > 0 && h('div', { className: 'small line' }, bin.items.join(', ')))))));
    if (!found.length && (bins.length || synced)) {
      list.append(h('li', { className: 'muted' }, bins.length
        ? `Nothing matches “${search.value.trim()}”.`
        : 'No bins yet. Add your first one to get its QR label.'));
    }
  };
  search.oninput = draw;
  root.append(
    h('h1', { className: 'vh' }, 'Your bins'),
    h('div', { className: 'top' }, search, h('a', { className: 'btn primary', href: '#/new' }, 'Add bin')),
    status, list);
  draw();
  store.syncAll().then(() => { synced = true; status.hidden = true; draw(); }, (e) => {
    status.className = 'note';
    status.textContent = `${e.message} Showing the copy saved on this device.`;
  });
}

function binView(root, id) {
  let shown;
  const draw = (entry) => {
    shown = entry.sha;
    const { bin } = entry;
    const items = h('ul', { className: 'items' });
    const heading = h('h2');
    const drawItems = () => {
      const current = store.cached(id)?.bin.items || [];
      heading.textContent = current.length ? plural(current.length, 'item') : 'Nothing listed yet';
      items.replaceChildren(...current.map((item, index) => h('li', {}, h('span', {}, item),
        h('button', { 'aria-label': `Remove ${item}`, onclick: (e) => change(e.target, 'Removing…', (b) => {
          const at = b.items[index] === item ? index : b.items.indexOf(item);
          if (at >= 0) b.items.splice(at, 1);
        }, () => toast(`Removed ${item}`, 'Undo', () => change(null, '', (b) => b.items.splice(index, 0, item)))) }, 'Remove'))));
    };
    const change = async (button, label, fn, done) => {
      const job = () => store.mutateBin(id, fn);
      try {
        await (button ? busy(button, label, job) : job());
        drawItems();
        done?.();
        return true;
      } catch (e) { toast(e.message); return false; }
    };
    const add = h('input', { placeholder: 'Add an item', 'aria-label': 'Add an item', enterKeyHint: 'done', autocomplete: 'off' });
    const addButton = h('button', { className: 'primary' }, 'Add');
    drawItems();

    root.replaceChildren(
      h('h1', {}, bin.name),
      bin.location && h('p', { className: 'muted' }, bin.location),
      h('div', { className: 'row' },
        h('a', { className: 'btn', href: `#/b/${id}/edit` }, 'Edit bin'),
        h('a', { className: 'btn', href: `#/labels/${id}` }, 'QR label')),
      bin.notes && h('p', { className: 'pre' }, bin.notes),
      heading, items,
      h('form', { className: 'quick', onsubmit: async (e) => {
        e.preventDefault();
        const text = add.value.trim();
        if (!text) return;
        add.value = '';
        if (!await change(addButton, 'Adding…', (b) => b.items.push(text)) && !add.value) add.value = text;
      } }, add, addButton),
      bin.photos.length ? h('h2', {}, 'Photos') : '',
      h('div', { className: 'photos' }, bin.photos.map((p, i) => photoTile(p, `Photo ${i + 1} of ${bin.name}`))));
  };

  const saved = store.cached(id);
  if (saved) draw(saved); else root.append(h('p', { className: 'muted' }, 'Loading bin…'));
  store.fetchBin(id).then((entry) => {
    if (!entry) {
      root.replaceChildren(h('h1', {}, 'Bin not found'),
        h('p', {}, 'It may have been deleted, or its label belongs to a different data repo.'),
        h('a', { className: 'btn', href: '#/' }, 'See all bins'));
    } else if (entry.sha !== shown) draw(entry);
  }, (e) => {
    if (saved) root.prepend(h('p', { className: 'note' }, `${e.message} Showing the copy saved on this device.`));
    else root.replaceChildren(h('p', { className: 'error' }, e.message), h('button', { onclick: route }, 'Try again'));
  });
}

function photoTile(photo, alt) {
  const img = h('img', { src: photo.thumb, alt });
  store.loadPhoto(photo.path).then((blob) => { img.src = URL.createObjectURL(blob); }, () => {});
  return h('button', { className: 'open', onclick: () => {
    const dialog = h('dialog', { onclose: () => dialog.remove() }, h('img', { src: img.src, alt }),
      h('button', { onclick: () => dialog.close() }, 'Close'));
    document.body.append(dialog);
    dialog.showModal();
  } }, img);
}

async function editView(root, id) {
  let entry = null;
  if (id) {
    root.append(h('p', { className: 'muted' }, 'Loading bin…'));
    try { entry = await store.fetchBin(id); } catch (e) {
      root.replaceChildren(h('p', { className: 'error' }, e.message), h('button', { onclick: route }, 'Try again'));
      return;
    }
    if (!entry) { location.replace(`#/b/${id}`); return; }
  }
  const old = entry?.bin || { id: store.newId(), name: '', location: '', notes: '', items: [], photos: [] };
  let sha = entry?.sha;
  let photos = [...old.photos]; // uploaded { path } or not yet uploaded { blob }

  const places = [...new Set(store.cachedBins().map((b) => b.location).filter(Boolean))];
  const name = h('input', { id: 'name', required: true, value: old.name, maxLength: 80, autocomplete: 'off' });
  const place = h('input', { id: 'place', value: old.location, maxLength: 80, list: 'places', autocomplete: 'off' });
  const items = h('textarea', { id: 'items', rows: 8, value: old.items.join('\n') });
  const notes = h('textarea', { id: 'notes', rows: 2, value: old.notes });
  const error = h('p', { className: 'error', role: 'alert' });
  const grid = h('div', { className: 'photos' });
  const drawPhotos = () => grid.replaceChildren(...photos.map((p, i) => h('figure', {},
    h('img', { src: p.thumb, alt: `Photo ${i + 1}` }),
    h('button', { type: 'button', onclick: () => { photos = photos.filter((x) => x !== p); drawPhotos(); } }, 'Remove photo'))));
  drawPhotos();

  const picker = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
    const files = [...picker.files];
    picker.value = '';
    await busy(pick, 'Adding…', async () => {
      for (const file of files) {
        try { photos.push(await preparePhoto(file)); } catch { toast(`Couldn’t read ${file.name}. Try a JPEG or PNG.`); }
        drawPhotos();
      }
    });
  } });
  const pick = h('button', { type: 'button', onclick: () => picker.click() }, 'Add photos');
  const submit = h('button', { className: 'primary' }, id ? 'Save changes' : 'Save and get QR label');

  const save = async () => {
    error.textContent = '';
    for (let i = 0; i < photos.length; i++) {
      if (photos[i].blob) photos[i] = await store.uploadPhoto(old.id, photos[i]);
    }
    const bin = { id: old.id, name: name.value.trim(), location: place.value.trim(), notes: notes.value.trim(),
      items: lines(items.value), photos, updated: new Date().toISOString() };
    try { await store.saveBin(bin, sha); } catch (e) {
      if (!e.conflict || !confirm(`${e.message}\n\nReplace it with your version?`)) throw e;
      await store.saveBin(bin, e.sha);
    }
    store.deletePhotos(old.photos.filter((p) => !photos.some((x) => x.path === p.path)));
    if (root.isConnected) location.replace(id ? `#/b/${id}` : `#/labels/${old.id}`);
    toast('Saved');
  };

  const fields = h('fieldset', { className: 'plain' },
    h('label', { htmlFor: 'name' }, 'Name'), name,
    h('label', { htmlFor: 'place' }, 'Where it’s kept ', h('span', { className: 'muted' }, '(optional)')), place,
    h('datalist', { id: 'places' }, places.map((p) => h('option', { value: p }))),
    h('label', { htmlFor: 'items' }, 'What’s inside ', h('span', { className: 'muted' }, '(one item per line)')), items,
    h('label', { htmlFor: 'notes' }, 'Notes ', h('span', { className: 'muted' }, '(optional)')), notes,
    h('h2', {}, 'Photos'), grid, h('div', { className: 'row' }, pick, picker),
    error,
    h('div', { className: 'row' }, submit, h('a', { className: 'btn', href: id ? `#/b/${id}` : '#/' }, 'Cancel')));

  root.replaceChildren(h('h1', {}, id ? 'Edit bin' : 'Add a bin'),
    h('form', { onsubmit: async (e) => {
      e.preventDefault();
      if (!name.value.trim()) { error.textContent = 'Give the bin a name.'; name.focus(); return; }
      fields.disabled = true;
      try { await busy(submit, 'Saving…', save); } catch (err) { error.textContent = err.message; } finally { fields.disabled = false; }
    } }, fields),
    id ? h('button', { className: 'danger', onclick: async (e) => {
      if (!confirm(`Delete “${old.name}” and its photos? Its QR label will stop working.`)) return;
      try {
        await busy(e.target, 'Deleting…', () => store.deleteBin(id));
        location.replace('#/');
        toast('Bin deleted');
      } catch (err) { toast(err.message); }
    } }, 'Delete bin') : '');
}

function labelsView(root, id) {
  const chosen = new Set(id ? [id] : []);
  const size = h('select', { id: 'size' },
    h('option', { value: 'small-size' }, 'Small (2.5 in wide)'),
    h('option', { value: '', selected: true }, 'Medium (3.5 in wide)'),
    h('option', { value: 'large-size' }, 'Large (5 in wide)'));
  const showItems = h('input', { type: 'checkbox' });
  const pick = h('div', { className: 'pick' });
  const sheet = h('div', { className: 'labels' });
  const print = h('button', { className: 'primary', onclick: () => window.print() }, 'Print');
  const save = h('button', { onclick: () => downloadLabel(store.cached([...chosen][0]).bin) }, 'Save as image');

  const drawSheet = () => {
    const bins = store.cachedBins().filter((b) => chosen.has(b.id));
    print.disabled = !bins.length;
    save.hidden = bins.length !== 1;
    sheet.replaceChildren(...bins.map((b) => h('div', { className: `label ${size.value}` },
      qrSvg(binUrl(b.id), `QR code for ${b.name}`),
      h('div', {}, h('b', {}, b.name), b.location && h('small', {}, b.location),
        showItems.checked && b.items.length > 0 && h('small', {}, b.items.join(', '))))));
  };
  const drawPick = () => {
    const bins = store.cachedBins();
    pick.replaceChildren(...bins.map((b) => h('label', { className: 'check' },
      h('input', { type: 'checkbox', checked: chosen.has(b.id), onchange: (e) => {
        if (e.target.checked) chosen.add(b.id); else chosen.delete(b.id);
        drawSheet();
      } }), b.name)));
    if (!bins.length) pick.append(h('p', { className: 'muted' }, 'No bins yet.'));
    drawSheet();
  };
  size.onchange = showItems.onchange = drawSheet;

  root.append(h('div', { className: 'no-print' },
    h('h1', {}, id ? 'QR label' : 'Print labels'),
    h('p', { className: 'muted' }, 'Tape the label to the outside of the bin. Scan it with your phone’s camera to open the bin.'),
    ['localhost', '127.0.0.1'].includes(location.hostname) && h('p', { className: 'note' }, 'You’re on a local copy. Print labels from your published site, or they won’t open on your phone.'),
    h('label', { htmlFor: 'size' }, 'Label size'), size,
    h('label', { className: 'check' }, showItems, 'List the items on the label'),
    h('details', { open: !id }, h('summary', {}, id ? 'Print more bins on the same sheet' : 'Choose bins'),
      h('div', { className: 'row' }, h('button', { onclick: () => { store.cachedBins().forEach((b) => chosen.add(b.id)); drawPick(); } }, 'Select all'),
        h('button', { onclick: () => { chosen.clear(); drawPick(); } }, 'Clear')),
      pick),
    h('div', { className: 'row' }, print, save, id && h('a', { className: 'btn', href: `#/b/${id}` }, 'Open bin'))), sheet);
  drawPick();
  store.syncAll().then(drawPick, (e) => toast(e.message));
}

const validRepo = (s) => /^[\w-]+\/[\w.-]+$/.test(s);

async function tryConnect(repo, token) {
  return store.connect(repo, token, () =>
    confirm(`${repo} is a PUBLIC repo. Anyone could see your bins and photos.\n\nUse it anyway?`));
}

function setupView(root) {
  const owner = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : '';
  // Username + password fields, so the phone's password manager offers to keep the token.
  const repo = h('input', { id: 'repo', name: 'username', autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: false,
    placeholder: 'your-name/storage-buddy-data', value: store.config?.repo || (owner && `${owner}/storage-buddy-data`) });
  const token = h('input', { id: 'token', name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const error = h('p', { className: 'error', role: 'alert' });
  const submit = h('button', { className: 'primary' }, 'Connect');
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
  root.append(
    h('h1', {}, 'Connect this device'),
    h('p', {}, 'Your bins are kept in a private GitHub repo that only you can open. Already using Storage Buddy on another device? Open Settings there and scan its “Connect another device” code.'),
    h('ol', {},
      h('li', {}, link('https://github.com/new?name=storage-buddy-data&visibility=private', 'Create a private repo'), ' named storage-buddy-data.'),
      h('li', {}, link('https://github.com/settings/personal-access-tokens/new?name=Storage+Buddy&contents=write', 'Create an access token'),
        '. Under Repository access choose “Only select repositories” and pick storage-buddy-data. Under Permissions, set Contents to “Read and write”. Pick a long expiration.'),
      h('li', {}, 'Paste the token here. If your phone offers to save it as a password, say yes.')),
    h('form', { onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      const name = repo.value.trim();
      if (!validRepo(name)) { error.textContent = 'Write the repo as your-name/repo-name.'; return; }
      try { if (await busy(submit, 'Connecting…', () => tryConnect(name, token.value.trim()))) afterConnect(); } catch (err) { error.textContent = err.message; }
    } }, h('label', { htmlFor: 'repo' }, 'Data repo'), repo, h('label', { htmlFor: 'token' }, 'Access token'), token, error,
    h('div', { className: 'row' }, submit)));
}

function afterConnect() {
  toast('Connected');
  // A scanned bin label stays in the address while setting up, so go on to it.
  if (/^#\/(settings|connect)/.test(location.hash)) location.replace('#/'); else route();
}

function pairView(root, params) {
  const repo = params.get('repo') || '';
  const token = params.get('token') || '';
  history.replaceState(null, '', '#/connect'); // keep the token out of history
  if (!validRepo(repo) || !token) {
    if (store.config) location.replace('#/'); else setupView(root);
    return;
  }
  const error = h('p', { className: 'error', role: 'alert' });
  root.append(h('h1', {}, 'Connect this device'),
    h('p', {}, 'This will show and edit the bins kept in ', h('strong', {}, repo), '.'), error,
    h('button', { className: 'primary', onclick: async (e) => {
      try { if (await busy(e.target, 'Connecting…', () => tryConnect(repo, token))) afterConnect(); } catch (err) { error.textContent = err.message; }
    } }, 'Connect'));
}

function settingsView(root) {
  const { repo, token } = store.config;
  const pair = h('div', { className: 'pair' });
  root.append(h('h1', {}, 'Settings'),
    h('p', {}, 'Connected to ', h('a', { href: `https://github.com/${repo}`, target: '_blank', rel: 'noopener' }, repo), '.'),
    h('h2', {}, 'Connect another device'),
    h('p', {}, 'Show a code here, then scan it with the other phone’s camera. The code contains your access token, so only let people scan it if they should be able to see and edit your bins.'),
    h('div', { className: 'row' }, h('button', { onclick: (e) => {
      const showing = pair.childElementCount > 0;
      pair.replaceChildren(...(showing ? [] : [qrSvg(`${siteUrl()}#/connect?${new URLSearchParams({ repo, token })}`, 'Code to connect another device')]));
      e.target.textContent = showing ? 'Show code' : 'Hide code';
    } }, 'Show code')), pair,
    h('h2', {}, 'This device'),
    h('p', {}, 'Token expired? Create a new one and connect again. Disconnecting only signs out this device; your bins stay on GitHub.'),
    h('div', { className: 'row' },
      h('button', { onclick: () => { root.replaceChildren(); setupView(root); } }, 'Use a new token'),
      h('button', { className: 'danger', onclick: async () => {
        if (!confirm('Disconnect this device? Your bins stay on GitHub.')) return;
        await store.disconnect();
        location.replace('#/');
        route();
      } }, 'Disconnect')));
}

// ---------- router ----------
function route() {
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
  const [page, id, sub] = path.split('/');
  const okId = /^[a-z0-9]+$/.test(id || '');
  const root = h('div');
  main.replaceChildren(root);
  scrollTo(0, 0);
  if (page === 'connect') pairView(root, new URLSearchParams(query));
  else if (!store.config) setupView(root);
  else if (page === 'new') editView(root);
  else if (page === 'b' && okId) sub === 'edit' ? editView(root, id) : binView(root, id);
  else if (page === 'labels') labelsView(root, okId ? id : null);
  else if (page === 'settings') settingsView(root);
  else listView(root);
  document.getElementById('nav').hidden = !store.config;
}
addEventListener('hashchange', route);
route();
