import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import '../firebase/functions/sync-shared.mjs';
const { parseOrderRequest, priceOrder } = await import('../firebase/functions/order-core.js');

// Local-only dinner-rush load test. Replaces Firebase with an isolated in-memory
// HTTP + multiplexed-SSE simulator and aborts every external/production request.
const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSET_CACHE = process.env.BIGTAC_ADMIN_ASSET_CACHE
  || 'C:/Users/pc/Documents/PROJECT_HUB/SHARED_RESOURCES/AGENT_WORKSPACE/drafts/bigtac-v1-refinement-2026-11-13/public-cache';
const HAS_CACHE = fs.existsSync(path.join(ASSET_CACHE, 'manifest.json'));
const MODE = process.argv.includes('--quick') ? 'quick' : 'full';
const RTT_MS = Number(process.env.RUSH_RTT_MS ?? 120);
const RTT_JITTER_MS = Number(process.env.RUSH_RTT_JITTER_MS ?? 40);
const REPORT_PATH = process.env.RUSH_REPORT_PATH || '';
const SHORT_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SHORT_ID_RE = /^[A-HJ-NP-Z2-9]{6}$/;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = () => Math.max(20, Math.round(RTT_MS + (Math.random() * 2 - 1) * RTT_JITTER_MS));
const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return Number(s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))].toFixed(2));
};
const stats = arr => arr.length
  ? { n: arr.length, min: Number(Math.min(...arr).toFixed(2)), p50: pct(arr, 50), p95: pct(arr, 95), p99: pct(arr, 99), max: Number(Math.max(...arr).toFixed(2)), avg: Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) }
  : { n: 0, min: 0, p50: 0, p95: 0, p99: 0, max: 0, avg: 0 };
const generateShortId = (len = 6) => {
  const bytes = crypto.randomBytes(len);
  return Array.from(bytes, b => SHORT_ID_ALPHABET[b & 31]).join('');
};

function makeTimestamp(ms) { return { __ts: true, seconds: Math.floor(ms / 1000), nanoseconds: (ms % 1000) * 1e6 }; }
function asMillis(v) {
  if (!v) return null;
  if (typeof v === 'object' && v.__ts) return v.seconds * 1000 + Math.floor((v.nanoseconds || 0) / 1e6);
  if (typeof v === 'object' && v.seconds != null) return v.seconds * 1000;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return Date.parse(v);
  return v;
}
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const stableKey = v => JSON.stringify(v);

function createCatalog(itemCount = 30, includePngProbes = false) {
  const categories = [
    { id: 'cat-tacos', name: 'Tacos Français', order: 0, isVisible: true },
    { id: 'cat-gratines', name: 'Gratinés', order: 1, isVisible: true },
    { id: 'cat-burgers', name: 'Burgers', order: 2, isVisible: true },
    { id: 'cat-pizzas', name: 'Pizzas', order: 3, isVisible: true },
    { id: 'cat-sides', name: 'À côté', order: 4, isVisible: true },
    { id: 'cat-hidden', name: 'Archive Cachée', order: 5, isVisible: false }
  ];
  const choices = [
    { id: 'g-size', title: 'Taille', type: 'radio', min: 1, max: 1, options: [{ id: 'o-m', name: 'M', price: 0 }, { id: 'o-l', name: 'L', price: 10 }, { id: 'o-xl', name: 'XL', price: 23 }] },
    { id: 'g-sauce', title: 'Sauces', type: 'checkbox', min: 1, max: 2, options: [{ id: 'o-alg', name: 'Algérienne', price: 0 }, { id: 'o-bbq', name: 'Barbecue', price: 0 }, { id: 'o-frm', name: 'Fromagère', price: 2 }] }
  ];
  const menuItems = [];
  for (let i = 0; i < itemCount; i++) {
    const hidden = i >= itemCount - 4;
    const cat = hidden ? categories[5] : categories[i % 5];
    const imageUrl = includePngProbes && i < 12 ? `/probe-images/dish-${i}.png` : 'assets/tacos-hero.jpg';
    menuItems.push({
      id: `item-${i}`, name: `Plat Démo ${i + 1}`, category: cat.name, categoryId: cat.id, order: i,
      price: 22 + (i % 6) * 5, description: 'Recette gourmande préparée à la commande.', imageUrl,
      isVisible: !hidden, isAvailable: true, isPopular: !hidden && i < 6,
      mandatoryChoices: i % 3 === 0 ? choices : [],
      supplements: i % 2 === 0 ? [{ id: 's-ch', name: 'Cheddar', price: 5 }, { id: 's-fr', name: 'Frites', price: 4 }] : []
    });
  }
  const promotions = [
    { id: 'promo-1', name: 'Menu Duo Tacos', price: 59, description: '2 tacos M, frites et 2 boissons.', imageUrl: 'assets/tacos-campaign.jpg', isVisible: true, isAvailable: true, order: 0, mandatoryChoices: [choices[0]], supplements: [] },
    { id: 'promo-2', name: 'Box Famille', price: 129, description: '4 tacos et maxi frites.', imageUrl: includePngProbes ? '/probe-images/promo-0.png' : 'assets/tacos-campaign.jpg', isVisible: true, isAvailable: true, order: 1, mandatoryChoices: [], supplements: [] }
  ];
  return { categories, menuItems, promotions };
}

function createOrderDoc(id, { createdMs, status = 'pending', type, shortId, tag = 'seed' }) {
  const types = ['livraison', 'emporter', 'sur_place'];
  const svc = type || types[Math.floor(Math.random() * types.length)];
  const total = 45 + Math.floor(Math.random() * 5) * 15;
  return {
    id, shortId: shortId ?? generateShortId(6), idempotencyKey: id,
    createdAt: makeTimestamp(createdMs), status, type: svc, total, tag,
    customer: { name: `Client ${id.slice(-4)}`, phone: '0612345678', address: svc === 'livraison' ? 'Rue Exemple, Fès' : '', note: Math.random() < 0.25 ? 'Sans oignon.' : '' },
    address: svc === 'livraison' ? 'Rue Exemple, Fès' : '',
    tableNumber: svc === 'sur_place' ? String(1 + Math.floor(Math.random() * 12)) : '',
    table: '',
    location: svc === 'livraison' ? 'Livraison: Rue Exemple, Fès' : svc === 'sur_place' ? 'Sur Place' : 'À Emporter (Comptoir BIGTAC)',
    deliveryGuyId: status === 'en_livraison' && svc === 'livraison' && Math.random() < 0.3 ? 'driver-1' : null,
    deliveryGuyName: null,
    items: [
      { name: 'Plat Démo 1', qty: 1 + Math.floor(Math.random() * 2), price: 32, options: ['L', 'Algérienne', 'Cheddar'] },
      { name: 'Frites', qty: 1, price: 15, options: ['Sauce cheddar'] }
    ],
    ...(status === 'delivered' ? { confirmedAt: makeTimestamp(createdMs + 120000), deliveredAt: makeTimestamp(createdMs + 1200000) } : {})
  };
}

function createSimStore({ seedHistory = 0, seedActive = 0, includePngProbes = false, rttEnabled = true } = {}) {
  const { categories, menuItems, promotions } = createCatalog(30, includePngProbes);
  const now = Date.now();
  const orders = new Map();
  for (let i = 0; i < seedHistory; i++) {
    const dayOffset = 1 + (i % 6);
    const createdMs = now - dayOffset * 86400000 + (i % 600) * 60000;
    orders.set(`hist-${i}`, createOrderDoc(`hist-${i}`, { createdMs, status: i % 14 === 0 ? 'rejected' : 'delivered', tag: 'seed-history' }));
  }
  for (let i = 0; i < seedActive; i++) {
    const createdMs = now - (seedActive - i) * 45000;
    orders.set(`seed-act-${i}`, createOrderDoc(`seed-act-${i}`, { createdMs, status: ['pending', 'confirmed', 'en_livraison'][i % 3], tag: 'seed-active' }));
  }

  const collections = {
    users: new Map([
      ['staff-admin', { id: 'staff-admin', uid: 'staff-admin', name: 'Admin Rush', email: 'admin@example.test', role: 'admin' }],
      ['staff-manager', { id: 'staff-manager', uid: 'staff-manager', name: 'Manager Rush', email: 'manager@example.test', role: 'manager' }],
      ['staff-cashier', { id: 'staff-cashier', uid: 'staff-cashier', name: 'Caissier Rush', email: 'cashier@example.test', role: 'caissier' }],
      ['driver-1', { id: 'driver-1', uid: 'driver-1', name: 'Livreur 1', email: 'driver1@example.test', role: 'livreur' }]
    ]),
    orders,
    categories: new Map(categories.map(c => [c.id, c])),
    menuItems: new Map(menuItems.map(m => [m.id, m])),
    promotions: new Map(promotions.map(p => [p.id, p])),
    modifierGroups: new Map(),
    settings: new Map([
      ['config', { id: 'config', restaurantName: 'BIGTAC', isOpen: true, whatsappMode: false, deliveryPrice: 4, reportingTimezone: 'Africa/Casablanca', orderingModes: { livraison: true, emporter: true, sur_place: true } }],
      ['menuState', { id: 'menuState', revision: 'init', nextCategoryOrder: 6, nextProductOrder: 30 }]
    ])
  };

  const subs = new Map();
  const muxStreams = new Map();
  const writeHistory = new Map();
  const metrics = {
    reads: { initialSnapshot: 0, incrementalSnapshot: 0, getDoc: 0, getDocs: 0, txGet: 0, byCollection: {} },
    writes: { addDoc: 0, updateDoc: 0, setDoc: 0, deleteDoc: 0, txWrite: 0, byCollection: {} },
    transactions: { started: 0, committed: 0, conflicts: 0 },
    hotSpots: {},
    orderOverwrites: 0,
    droppedAckTriggered: 0,
    callbacksSent: { total: 0, metadataPending: 0, serverConfirmed: 0 },
    activeListenersByClient: {},
    peakListeners: 0
  };
  let seq = 1;
  let dropNextWriteAck = false;
  let mutateStatusAfterDrop = false;
  let writeDelayOverride = null;
  const readDelayEnabled = rttEnabled;

  const bump = (map, key, n = 1) => { map[key] = (map[key] || 0) + n; };
  function recordWrite(docPath) {
    const t = Date.now();
    const recent = (writeHistory.get(docPath) || []).filter(x => t - x <= 1000);
    recent.push(t);
    writeHistory.set(docPath, recent);
    if (recent.length > (metrics.hotSpots[docPath] || 0)) metrics.hotSpots[docPath] = recent.length;
  }
  function docSnapshotFor(ref) {
    const col = collections[ref.name];
    if (!col) return ref.id ? null : [];
    if (ref.id) {
      const row = col.get(ref.id);
      return row ? clone({ ...row, id: row.id || ref.id }) : null;
    }
    let rows = [];
    for (const [id, row] of col.entries()) rows.push({ ...row, id: row.id || id });
    const filters = ref.filters || [];
    for (const f of filters) {
      if (f.field) {
        rows = rows.filter(row => {
          const a = asMillis(row[f.field]), b = asMillis(f.value);
          if (f.op === '==') return a === b;
          if (f.op === 'in') return Array.isArray(b) && b.includes(a);
          if (f.op === '>=') return a >= b;
          if (f.op === '<') return a < b;
          if (f.op === '>') return a > b;
          if (f.op === '<=') return a <= b;
          return true;
        });
      }
    }
    for (const f of filters) {
      if (f.sort) {
        rows.sort((a, b) => {
          const av = asMillis(a[f.sort]), bv = asMillis(b[f.sort]);
          if (av === bv) return 0;
          return (av > bv ? 1 : -1) * (f.direction === 'desc' ? -1 : 1);
        });
      }
    }
    for (const f of filters) {
      if (f.cursor) {
        const idx = rows.findIndex(r => r.id === f.cursor);
        rows = idx < 0 ? [] : rows.slice(idx + 1);
      }
    }
    for (const f of filters) if (f.limit) rows = rows.slice(0, f.limit);
    return clone(rows);
  }
  function sendSse(sub, payload) {
    try {
      sub.res.write(`data: ${JSON.stringify(payload)}\n\n`);
      metrics.callbacksSent.total++;
      if (payload.metadata?.hasPendingWrites) metrics.callbacksSent.metadataPending++;
      else metrics.callbacksSent.serverConfirmed++;
    } catch { removeSub(sub.id); }
  }
  function removeSub(id) {
    const sub = subs.get(id);
    if (!sub) return;
    subs.delete(id);
    metrics.activeListenersByClient[sub.clientId] = Math.max(0, (metrics.activeListenersByClient[sub.clientId] || 1) - 1);
  }
  function notifyCollection(colName, originDocId = null, sourceClientId = null) {
    for (const sub of [...subs.values()]) {
      if (sub.ref.name !== colName) continue;
      if (sub.ref.id && originDocId && sub.ref.id !== originDocId) continue;
      const result = docSnapshotFor(sub.ref);
      if (sub.ref.id) {
        const hash = result ? stableKey(result) : 'MISSING';
        if (sub.lastKeys.get(sub.ref.id) === hash) continue;
        sub.lastKeys.set(sub.ref.id, hash);
        metrics.reads.incrementalSnapshot++;
        bump(metrics.reads.byCollection, `${colName}:snapshot`, 1);
        sendSse(sub, { subId: sub.id, kind: 'doc', doc: result, metadata: { fromCache: false, hasPendingWrites: false } });
      } else {
        const nextMap = new Map(result.map(r => [r.id, stableKey(r)]));
        let billed = 0;
        let changed = nextMap.size !== sub.lastKeys.size;
        for (const [id, hash] of nextMap.entries()) {
          if (sub.lastKeys.get(id) !== hash) { billed++; changed = true; }
        }
        if (!changed) continue;
        sub.lastKeys = nextMap;
        metrics.reads.incrementalSnapshot += billed;
        bump(metrics.reads.byCollection, `${colName}:snapshot`, billed);
        if (sub.includeMetadata && sourceClientId && sourceClientId === sub.clientId) {
          sendSse(sub, { subId: sub.id, kind: 'query', docs: result, metadata: { fromCache: false, hasPendingWrites: true } });
        }
        sendSse(sub, { subId: sub.id, kind: 'query', docs: result, metadata: { fromCache: false, hasPendingWrites: false } });
      }
    }
  }
  function normalizeServerTimestamps(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    if (obj.__serverTs) return makeTimestamp(Date.now());
    if (Array.isArray(obj)) return obj.map(normalizeServerTimestamps);
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = normalizeServerTimestamps(v);
    return out;
  }

  return {
    collections, subs, muxStreams, metrics, docSnapshotFor, notifyCollection,
    resetMetrics() {
      metrics.reads = { initialSnapshot: 0, incrementalSnapshot: 0, getDoc: 0, getDocs: 0, txGet: 0, byCollection: {} };
      metrics.writes = { addDoc: 0, updateDoc: 0, setDoc: 0, deleteDoc: 0, txWrite: 0, byCollection: {} };
      metrics.transactions = { started: 0, committed: 0, conflicts: 0 };
      metrics.hotSpots = {};
      metrics.orderOverwrites = 0;
      metrics.droppedAckTriggered = 0;
      metrics.callbacksSent = { total: 0, metadataPending: 0, serverConfirmed: 0 };
    },
    clearOrders() { orders.clear(); },
    setDropNextWriteAck(v, mutateConfirmed = false) { dropNextWriteAck = v; mutateStatusAfterDrop = mutateConfirmed; },
    setWriteDelayOverride(v) { writeDelayOverride = v; },
    addSub(res, ref, clientId, includeMetadata, explicitId = null) {
      const id = explicitId || `sub-${seq++}`;
      const sub = { id, res, ref, clientId, includeMetadata: Boolean(includeMetadata), lastKeys: new Map() };
      subs.set(id, sub);
      metrics.activeListenersByClient[clientId] = (metrics.activeListenersByClient[clientId] || 0) + 1;
      if (subs.size > metrics.peakListeners) metrics.peakListeners = subs.size;
      const initial = docSnapshotFor(ref);
      const billed = ref.id ? 1 : Math.max(1, initial.length);
      metrics.reads.initialSnapshot += billed;
      bump(metrics.reads.byCollection, `${ref.name}:initial`, billed);
      if (ref.id) {
        sub.lastKeys.set(ref.id, initial ? stableKey(initial) : 'MISSING');
        sendSse(sub, { subId: id, kind: 'doc', doc: initial, metadata: { fromCache: false, hasPendingWrites: false } });
      } else {
        sub.lastKeys = new Map(initial.map(r => [r.id, stableKey(r)]));
        sendSse(sub, { subId: id, kind: 'query', docs: initial, metadata: { fromCache: false, hasPendingWrites: false } });
      }
      return id;
    },
    async handleApi(req, res, body) {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/api/sse-mux') {
        const clientId = url.searchParams.get('clientId') || 'anon';
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(': connected\n\n');
        muxStreams.set(clientId, res);
        req.on('close', () => {
          if (muxStreams.get(clientId) === res) muxStreams.delete(clientId);
          for (const [sid, sub] of [...subs.entries()]) if (sub.clientId === clientId && sub.res === res) removeSub(sid);
        });
        return;
      }
      if (url.pathname === '/api/subscribe') {
        const ref = JSON.parse(url.searchParams.get('ref'));
        const clientId = url.searchParams.get('clientId') || 'anon';
        const includeMetadata = url.searchParams.get('meta') === '1';
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        if (readDelayEnabled) await sleep(Math.min(60, jitter() / 2));
        const subId = this.addSub(res, ref, clientId, includeMetadata);
        req.on('close', () => removeSub(subId));
        return;
      }
      const sendJson = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
      if (url.pathname === '/api/sub') {
        const stream = muxStreams.get(body.clientId);
        if (!stream) return sendJson(503, { code: 'unavailable' });
        if (readDelayEnabled) await sleep(Math.min(60, jitter() / 2));
        if (!muxStreams.has(body.clientId)) return sendJson(499, { code: 'cancelled' });
        this.addSub(stream, body.ref, body.clientId, body.meta, body.subId);
        return sendJson(200, { ok: true });
      }
      if (url.pathname === '/api/unsub') { removeSub(body.subId); return sendJson(200, { ok: true }); }
      if (url.pathname === '/api/getDoc') {
        if (readDelayEnabled) await sleep(jitter());
        metrics.reads.getDoc++; bump(metrics.reads.byCollection, `${body.ref.name}:getDoc`, 1);
        return sendJson(200, { doc: docSnapshotFor(body.ref) });
      }
      if (url.pathname === '/api/getDocs') {
        if (readDelayEnabled) await sleep(jitter());
        const docs = docSnapshotFor(body.ref);
        const billed = Math.max(1, docs.length);
        metrics.reads.getDocs += billed; bump(metrics.reads.byCollection, `${body.ref.name}:getDocs`, billed);
        return sendJson(200, { docs });
      }
      if (url.pathname === '/api/addDoc') {
        const delay = writeDelayOverride != null ? writeDelayOverride : (readDelayEnabled ? jitter() : 0);
        if (delay) await sleep(delay);
        const id = `ord-${Date.now()}-${seq++}`;
        const value = { ...normalizeServerTimestamps(body.data), id };
        collections[body.ref.name] ||= new Map();
        collections[body.ref.name].set(id, value);
        metrics.writes.addDoc++; bump(metrics.writes.byCollection, body.ref.name, 1);
        recordWrite(`${body.ref.name}/${id}`);
        notifyCollection(body.ref.name, id, body.clientId);
        if (dropNextWriteAck) {
          dropNextWriteAck = false;
          metrics.droppedAckTriggered++;
          return sendJson(503, { code: 'unavailable', message: 'Simulated dropped ACK' });
        }
        return sendJson(200, { id });
      }
      // Stands in for the server checkout: real pricing code, simulated database and network.
      if (url.pathname === '/api/placeOrder') {
        const delay = writeDelayOverride != null ? writeDelayOverride : (readDelayEnabled ? jitter() : 0);
        if (delay) await sleep(delay);
        const id = `ord-${body.data.requestKey}`, trackingId = `trk-${body.data.requestKey}`;
        let order = collections.orders.get(id);
        if (!order) {
          order = {
            ...priceOrder(parseOrderRequest(body.data), {
              config: collections.settings.get('config'), categories: [...collections.categories.values()],
              items: collections.menuItems, promotions: collections.promotions, now: Date.now()
            }), id, trackingId, shortId: generateShortId(6), createdAt: makeTimestamp(Date.now())
          };
          collections.orders.set(id, order);
          (collections.orderTracking ||= new Map()).set(trackingId, { id: trackingId, shortId: order.shortId, type: order.type, status: order.status });
          metrics.writes.setDoc++; bump(metrics.writes.byCollection, 'orders', 1);
          recordWrite(`orders/${id}`);
          notifyCollection('orders', id, body.clientId);
        }
        if (dropNextWriteAck) {
          dropNextWriteAck = false;
          metrics.droppedAckTriggered++;
          if (mutateStatusAfterDrop) {
            order.status = 'confirmed';
            notifyCollection('orders', id, 'staff-admin');
            mutateStatusAfterDrop = false;
          }
          return sendJson(503, { code: 'unavailable', message: 'Simulated dropped ACK after commit' });
        }
        return sendJson(200, { shortId: order.shortId, trackingId, total: order.total });
      }
      if (url.pathname === '/api/setDoc') {
        const delay = writeDelayOverride != null ? writeDelayOverride : (readDelayEnabled ? jitter() : 0);
        if (delay) await sleep(delay);
        const col = (collections[body.ref.name] ||= new Map());
        if (body.ref.name === 'orders' && col.has(body.ref.id)) metrics.orderOverwrites++;
        const value = { ...normalizeServerTimestamps(body.data || {}), id: body.ref.id };
        col.set(body.ref.id, value);
        metrics.writes.setDoc++; bump(metrics.writes.byCollection, body.ref.name, 1);
        recordWrite(`${body.ref.name}/${body.ref.id}`);
        notifyCollection(body.ref.name, body.ref.id, body.clientId);
        if (dropNextWriteAck) {
          dropNextWriteAck = false;
          metrics.droppedAckTriggered++;
          if (mutateStatusAfterDrop && body.ref.name === 'orders') {
            value.status = 'confirmed';
            col.set(body.ref.id, value);
            notifyCollection(body.ref.name, body.ref.id, 'staff-admin');
            mutateStatusAfterDrop = false;
          }
          return sendJson(503, { code: 'unavailable', message: 'Simulated dropped ACK after commit' });
        }
        return sendJson(200, { id: body.ref.id, ok: true });
      }
      if (url.pathname === '/api/txBegin') { metrics.transactions.started++; return sendJson(200, { txId: `tx-${seq++}` }); }
      if (url.pathname === '/api/txGet') {
        if (readDelayEnabled) await sleep(Math.round(jitter() * 0.6));
        metrics.reads.txGet++; bump(metrics.reads.byCollection, `${body.ref.name}:txGet`, 1);
        const doc = docSnapshotFor(body.ref);
        return sendJson(200, { doc, version: doc ? stableKey(doc) : 'MISSING' });
      }
      if (url.pathname === '/api/txCommit') {
        if (readDelayEnabled) await sleep(Math.round(jitter() * 0.8));
        for (const r of body.reads || []) {
          const cur = docSnapshotFor(r.ref);
          if ((cur ? stableKey(cur) : 'MISSING') !== r.version) {
            metrics.transactions.conflicts++;
            return sendJson(409, { code: 'aborted', message: 'Transaction conflict' });
          }
        }
        const touched = new Set();
        for (const op of body.ops || []) {
          const col = (collections[op.ref.name] ||= new Map());
          const val = normalizeServerTimestamps(op.value || {});
          if (op.kind === 'delete') col.delete(op.ref.id);
          else if (op.kind === 'set') col.set(op.ref.id, { ...val, id: op.ref.id });
          else if (op.kind === 'update') {
            const cur = col.get(op.ref.id);
            if (!cur) return sendJson(404, { code: 'not-found' });
            col.set(op.ref.id, { ...cur, ...val, id: op.ref.id });
          }
          metrics.writes.txWrite++; bump(metrics.writes.byCollection, op.ref.name, 1);
          recordWrite(`${op.ref.name}/${op.ref.id}`);
          touched.add(`${op.ref.name}|${op.ref.id}`);
        }
        metrics.transactions.committed++;
        for (const item of touched) { const [colName, docId] = item.split('|'); notifyCollection(colName, docId, body.clientId); }
        return sendJson(200, { ok: true });
      }
      if (url.pathname === '/api/updateDoc' || url.pathname === '/api/deleteDoc') {
        if (readDelayEnabled) await sleep(jitter());
        const col = (collections[body.ref.name] ||= new Map());
        if (url.pathname === '/api/updateDoc') {
          const cur = col.get(body.ref.id);
          if (!cur) return sendJson(404, { code: 'not-found' });
          col.set(body.ref.id, { ...cur, ...normalizeServerTimestamps(body.data || {}), id: body.ref.id });
          metrics.writes.updateDoc++;
        } else { col.delete(body.ref.id); metrics.writes.deleteDoc++; }
        bump(metrics.writes.byCollection, body.ref.name, 1);
        recordWrite(`${body.ref.name}/${body.ref.id}`);
        notifyCollection(body.ref.name, body.ref.id, body.clientId);
        return sendJson(200, { ok: true });
      }
      return sendJson(404, { error: 'Unknown api route' });
    }
  };
}

const BROWSER_FIREBASE_SHIM = `
export const firebaseConfig = {};
export const app = {};
export const db = {};
export const auth = {};
export const messaging = {};
export const initializeApp = () => ({});
export const getAuth = () => auth;
export const getFirestore = () => db;
export const getMessaging = () => messaging;
export const getToken = async () => null;
export const onMessage = () => () => {};

const params = new URLSearchParams(location.search);
const role = params.get('role') || 'admin';
const clientId = (params.get('cid') || ('c-' + Math.random().toString(36).slice(2, 8)));
const uidMap = { admin: 'staff-admin', manager: 'staff-manager', caissier: 'staff-cashier', livreur: 'driver-1' };
let user = params.get('signedout') ? null : { uid: uidMap[role] || 'staff-admin', email: role + '@example.test' };
Object.defineProperty(auth, 'currentUser', { get: () => user });

const rev = v => {
  if (!v || typeof v !== 'object') return v;
  if (v.__ts) return { seconds: v.seconds, nanoseconds: v.nanoseconds || 0, toDate() { return new Date(this.seconds * 1000); } };
  if (Array.isArray(v)) return v.map(rev);
  const o = {}; for (const [k, val] of Object.entries(v)) o[k] = rev(val); return o;
};
const enc = v => {
  if (v instanceof Date) return { __ts: true, seconds: Math.floor(v.getTime() / 1000), nanoseconds: (v.getTime() % 1000) * 1e6 };
  if (!v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(enc);
  const o = {}; for (const [k, val] of Object.entries(v)) o[k] = enc(val); return o;
};
const makeSnapDoc = (ref, row, meta = { fromCache: false, hasPendingWrites: false }) => ({
  id: row?.id || ref.id, ref: { name: ref.name, id: row?.id || ref.id }, exists: () => Boolean(row), data: () => rev(row), metadata: meta
});
const makeSnapQuery = (ref, rows, meta = { fromCache: false, hasPendingWrites: false }) => {
  const docs = rows.map(r => makeSnapDoc({ name: ref.name, id: r.id }, r, meta));
  return { docs, size: docs.length, empty: !docs.length, forEach: fn => docs.forEach(fn), metadata: meta };
};
async function post(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(json.message || 'API error'), { code: json.code || 'unavailable' });
  return json;
}
export const collection = (_db, name) => ({ name });
export const doc = (_db, name, id) => ({ name, id });
export const where = (field, op, value) => ({ field, op, value: enc(value) });
export const orderBy = (field, direction = 'asc') => ({ sort: field, direction });
export const limit = n => ({ limit: n });
export const startAfter = cursor => ({ cursor: cursor?.id || cursor });
export const query = (ref, ...filters) => ({ ...ref, filters });
export const serverTimestamp = () => ({ __serverTs: true });
export async function getDoc(ref) { const { doc } = await post('/api/getDoc', { ref, clientId }); return makeSnapDoc(ref, doc); }
export async function getDocs(ref) { const { docs } = await post('/api/getDocs', { ref, clientId }); return makeSnapQuery(ref, docs); }
export async function addDoc(ref, data) { return post('/api/addDoc', { ref, data: enc(data), clientId }); }
export async function setDoc(ref, data) { return post('/api/setDoc', { ref, data: enc(data), clientId }); }
export async function placeOrder(data) { return post('/api/placeOrder', { data, clientId }); }
export async function updateDoc(ref, data) { return post('/api/updateDoc', { ref, data: enc(data), clientId }); }
export async function deleteDoc(ref) { return post('/api/deleteDoc', { ref, clientId }); }
export const writeBatch = () => { const ops = []; return { update: (r, d) => ops.push(() => updateDoc(r, d)), set: (r, d) => ops.push(() => setDoc(r, d)), delete: r => ops.push(() => deleteDoc(r)), commit: () => Promise.all(ops.map(fn => fn())) }; };
export async function runTransaction(_db, fn) {
  await post('/api/txBegin', { clientId });
  for (let attempt = 0; attempt < 5; attempt++) {
    const reads = [], ops = [];
    const tx = {
      async get(ref) { const res = await post('/api/txGet', { ref, clientId }); reads.push({ ref, version: res.version }); return makeSnapDoc(ref, res.doc); },
      update(ref, value) { ops.push({ kind: 'update', ref, value: enc(value) }); },
      set(ref, value) { ops.push({ kind: 'set', ref, value: enc(value) }); },
      delete(ref) { ops.push({ kind: 'delete', ref, value: {} }); }
    };
    const result = await fn(tx);
    try { await post('/api/txCommit', { reads, ops, clientId }); return result; }
    catch (err) { if (err.code === 'aborted' && attempt < 4) { if (window.__rush) window.__rush.txRetries++; continue; } throw err; }
  }
  throw Object.assign(new Error('Transaction aborted'), { code: 'aborted' });
}
const authListeners = new Set();
export function onAuthStateChanged(_auth, cb) { authListeners.add(cb); queueMicrotask(() => cb(user)); return () => authListeners.delete(cb); }
export async function signInWithEmailAndPassword() { user = { uid: uidMap[role] || 'staff-admin', email: role + '@example.test' }; for (const cb of authListeners) cb(user); return { user }; }
export async function signOut() { user = null; for (const cb of authListeners) cb(null); }

window.__rush ||= { listenersOpen: 0, listenerEvents: 0, byCol: {}, cbTimesMs: [], txRetries: 0, maxCards: 0, timeline: [], longTasks: [], intlDateFormats: 0, intlNumberFormats: 0, featherCalls: 0, featherMs: 0, detailRebuilds: 0 };
window.__rush.clientId = clientId;
window.__rush.role = role;

const muxHandlers = new Map();
let muxEs = null, muxReady = null, subSeq = 1;
function ensureMux() {
  if (muxReady) return muxReady;
  muxReady = new Promise(resolve => {
    muxEs = new EventSource('/api/sse-mux?clientId=' + encodeURIComponent(clientId));
    muxEs.onopen = () => resolve();
    muxEs.onmessage = ev => { const msg = JSON.parse(ev.data); const entry = muxHandlers.get(msg.subId); if (entry) entry.onMsg(msg); };
    muxEs.onerror = () => { if (muxEs.readyState === EventSource.CLOSED) for (const entry of muxHandlers.values()) entry.onErr?.(); };
  });
  return muxReady;
}
export function onSnapshot(ref, optionsOrNext, nextOrError, errorCb) {
  const isObserver = optionsOrNext && typeof optionsOrNext === 'object' && typeof optionsOrNext.next === 'function';
  const opts = (typeof optionsOrNext === 'function' || isObserver) ? {} : (optionsOrNext || {});
  const next = isObserver ? optionsOrNext.next : (typeof optionsOrNext === 'function' ? optionsOrNext : nextOrError);
  const error = isObserver ? optionsOrNext.error : (typeof optionsOrNext === 'function' ? nextOrError : errorCb);
  const subId = clientId + '-s' + (subSeq++);
  window.__rush.listenersOpen++;
  let closed = false;
  muxHandlers.set(subId, {
    onMsg: msg => {
      if (closed) return;
      window.__rush.listenerEvents++;
      window.__rush.byCol[ref.name] = (window.__rush.byCol[ref.name] || 0) + 1;
      const t0 = performance.now();
      try {
        if (msg.kind === 'doc') next(makeSnapDoc(ref, msg.doc, msg.metadata));
        else next(makeSnapQuery(ref, msg.docs, msg.metadata));
      } finally {
        const dt = performance.now() - t0;
        window.__rush.cbTimesMs.push(dt);
        const cards = document.querySelectorAll('.order-card').length;
        if (cards > window.__rush.maxCards) window.__rush.maxCards = cards;
        if (ref.name === 'orders' && window.__rush.timeline.length < 4000) {
          window.__rush.timeline.push({ t: Date.now(), cbMs: Number(dt.toFixed(2)), cards, docs: msg.docs ? msg.docs.length : 1 });
        }
      }
    },
    onErr: () => { if (!closed && error) error(Object.assign(new Error('SSE closed'), { code: 'unavailable' })); }
  });
  ensureMux().then(() => {
    if (closed) return;
    post('/api/sub', { clientId, subId, ref, meta: Boolean(opts.includeMetadataChanges) }).catch(() => { if (!closed && error) error(Object.assign(new Error('Subscribe failed'), { code: 'unavailable' })); });
  });
  return () => {
    if (closed) return;
    closed = true; muxHandlers.delete(subId); window.__rush.listenersOpen--;
    fetch('/api/unsub', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subId }) }).catch(() => {});
  };
}
`;

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function startStressServer(store) {
  const cachedAssets = HAS_CACHE ? JSON.parse(fs.readFileSync(path.join(ASSET_CACHE, 'manifest.json'), 'utf8').replace(/^\uFEFF/, '')) : {};
  const probeHits = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname;
    if (pathname.startsWith('/api/')) {
      const chunks = [];
      if (req.method === 'POST') for await (const ch of req) chunks.push(ch);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      return store.handleApi(req, res, body);
    }
    res.setHeader('Cache-Control', 'no-store');
    if (pathname.startsWith('/probe-images/')) {
      probeHits.push({ path: pathname, t: Date.now() });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Access-Control-Allow-Origin', '*');
      return res.end(PNG_1X1);
    }
    if (HAS_CACHE && pathname.startsWith('/fixture-assets/')) {
      const name = pathname.slice('/fixture-assets/'.length);
      if (!Object.values(cachedAssets).includes(name) || path.basename(name) !== name) { res.writeHead(404); return res.end(); }
      res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.ttf': 'font/ttf' })[path.extname(name)] || 'application/octet-stream');
      return res.end(fs.readFileSync(path.join(ASSET_CACHE, name)));
    }
    if (pathname === '/firebase-config.js' || pathname === '/fixture-sdk.js') {
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      return res.end(pathname === '/fixture-sdk.js' ? "export * from '/firebase-config.js';" : BROWSER_FIREBASE_SHIM);
    }
    const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (!['index.html', 'admin.html'].includes(relative) && !relative.startsWith('assets/')) { res.writeHead(404); return res.end(); }
    const file = path.resolve(APP_ROOT, relative);
    if (!file.startsWith(APP_ROOT + path.sep)) { res.writeHead(403); return res.end(); }
    try {
      let content = fs.readFileSync(file);
      if (['index.html', 'admin.html'].includes(relative) || relative.endsWith('.js')) {
        let text = content.toString().replace(/https:\/\/www\.gstatic\.com\/firebasejs\/[^"'\s]+/g, '/fixture-sdk.js');
        if (HAS_CACHE && ['index.html', 'admin.html'].includes(relative)) {
          for (const [source, name] of Object.entries(cachedAssets)) text = text.replaceAll(source, `/fixture-assets/${name}`);
          text = text.replace(/https:\/\/fonts\.googleapis\.com\/css2\?family=Barlow\+Condensed[^"']+/g, '/fixture-assets/storefront.css');
          text = text.replace(/https:\/\/fonts\.googleapis\.com\/css2\?family=Manrope[^"']+/g, '/fixture-assets/manrope.css');
        }
        content = text;
      }
      res.setHeader('Content-Type', ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg' })[path.extname(file)] || 'application/octet-stream');
      res.end(content);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, url: `http://127.0.0.1:${server.address().port}`, probeHits };
}

async function closeStressServer(store, srv) {
  for (const res of [...store.muxStreams.values()]) { try { res.end(); res.destroy(); } catch {} }
  store.muxStreams.clear();
  for (const sub of [...store.subs.values()]) { try { sub.res.end(); sub.res.destroy(); } catch {} }
  store.subs.clear();
  srv.server.closeAllConnections?.();
  await new Promise(r => srv.server.close(r));
}

function attachInstrumentation(page) {
  return page.addInitScript(() => {
    window.__rush ||= { listenersOpen: 0, listenerEvents: 0, byCol: {}, cbTimesMs: [], txRetries: 0, maxCards: 0, timeline: [], longTasks: [], intlDateFormats: 0, intlNumberFormats: 0, featherCalls: 0, featherMs: 0, detailRebuilds: 0 };
    const OrigDTF = Intl.DateTimeFormat;
    Intl.DateTimeFormat = new Proxy(OrigDTF, {
      construct(t, a, nt) { window.__rush.intlDateFormats++; return Reflect.construct(t, a, nt); },
      apply(t, ta, a) { window.__rush.intlDateFormats++; return Reflect.apply(t, ta, a); }
    });
    const OrigNF = Intl.NumberFormat;
    Intl.NumberFormat = new Proxy(OrigNF, {
      construct(t, a, nt) { window.__rush.intlNumberFormats++; return Reflect.construct(t, a, nt); },
      apply(t, ta, a) { window.__rush.intlNumberFormats++; return Reflect.apply(t, ta, a); }
    });
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__rush.longTasks.push(Number(e.duration.toFixed(2))); }).observe({ type: 'longtask', buffered: true }); } catch {}
    const origDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
    if (origDesc?.set) Object.defineProperty(Element.prototype, 'innerHTML', { get: origDesc.get, set(v) { if (this.id === 'order-detail-body') window.__rush.detailRebuilds++; return origDesc.set.call(this, v); }, configurable: true });
    let wrapped = false;
    const wrap = () => {
      if (wrapped || !window.feather?.replace) return;
      wrapped = true;
      const orig = window.feather.replace.bind(window.feather);
      window.feather.replace = (...args) => { const t0 = performance.now(); try { return orig(...args); } finally { window.__rush.featherCalls++; window.__rush.featherMs += performance.now() - t0; } };
    };
    document.addEventListener('DOMContentLoaded', wrap);
    setInterval(wrap, 50);
  });
}

async function blockExternal(context, counter) {
  await context.route(/^https?:\/\//, route => {
    const u = route.request().url();
    if (u.startsWith('http://127.0.0.1:') || u.startsWith('http://localhost:')) return route.continue();
    if (/firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|gstatic\.com\/firebasejs|bigtac-294c9/.test(u)) counter.firebase++;
    else counter.otherExternal.push(u);
    return route.abort();
  });
}

async function prepCustomer(page, addItem = true) {
  await page.waitForFunction(() => document.querySelectorAll('#menuContent .product-card').length > 0 && !document.documentElement.hasAttribute('data-storefront-loading'));
  await page.evaluate(doAdd => {
    if (doAdd) {
      openItemModal('item-0');
      document.querySelector('#choice-group-0 input')?.click();
      document.querySelector('#choice-group-1 input')?.click();
      addToCartFromModal();
    }
    openCheckoutModal();
    document.getElementById('customerName').value = 'Rush Customer';
    document.getElementById('customerPhone').value = '0612345678';
    nextCheckoutStep();
    selectService('emporter');
  }, addItem);
  await page.locator('#summaryModal').waitFor({ state: 'visible' });
}

function spawnVirtualBrowser(baseUrl, id, vStats) {
  const cols = [
    { name: 'settings', id: 'config' },
    { name: 'categories', filters: [{ sort: 'order', direction: 'asc' }] },
    { name: 'menuItems', filters: [{ sort: 'order', direction: 'asc' }] },
    { name: 'promotions' }
  ];
  const aborts = [];
  for (const ref of cols) {
    const req = http.get(`${baseUrl}/api/subscribe?clientId=v-${id}&meta=1&ref=${encodeURIComponent(JSON.stringify(ref))}`, res => {
      res.on('data', chunk => { const m = chunk.toString().match(/data: /g); if (m) vStats.virtualEvents += m.length; });
    });
    req.on('error', () => {});
    aborts.push(() => req.destroy());
  }
  return () => aborts.forEach(fn => fn());
}

const report = { mode: MODE, rttMs: RTT_MS, rttJitterMs: RTT_JITTER_MS, startedAt: new Date().toISOString() };
const extCounter = { firebase: 0, otherExternal: [] };
console.log(`=== BIGTAC Rush-Hour Load Test (${MODE}, RTT ${RTT_MS}±${RTT_JITTER_MS}ms, assetCache=${HAS_CACHE}) ===`);

// 1. Micro-benchmarks
{
  const adminModel = await import(pathToFileURL(path.join(APP_ROOT, 'assets/admin-model.js')).href);
  const now = new Date();
  const makeOrders = n => Array.from({ length: n }, (_, i) => {
    const created = new Date(now.getTime() - (i % 7) * 86400000 + (i % 120) * 60000);
    const o = createOrderDoc(`b-${i}`, { createdMs: created.getTime(), status: i % 10 === 0 ? 'pending' : i % 10 === 1 ? 'confirmed' : i % 10 === 2 ? 'en_livraison' : 'delivered' });
    o.createdAt = { seconds: Math.floor(created.getTime() / 1000), toDate: () => created };
    return o;
  });
  const micro = { summarizeOrders: {} };
  for (const n of [50, 200, 500, 1000, 5000]) {
    const orders = makeOrders(n);
    const active = orders.filter(o => ['pending', 'confirmed', 'en_livraison'].includes(o.status)).slice(0, 200);
    const runs = [];
    for (let k = 0; k < 5; k++) { const t0 = performance.now(); adminModel.summarizeOrders(orders, active, now, 'Africa/Casablanca'); runs.push(performance.now() - t0); }
    micro.summarizeOrders[n] = stats(runs);
  }
  report.microBenchmarks = micro;
  console.log('Micro-benchmarks:', JSON.stringify(micro));
}

const browser = await chromium.launch();
try {
  // 2. Cold Load, hidden-item filtering, lazy dish-images probing & incremental stock patch
  {
    const store = createSimStore({ seedHistory: 400, seedActive: 40, includePngProbes: true, rttEnabled: true });
    const srv = await startStressServer(store);
    try {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await blockExternal(ctx, extCounter);
      const page = await ctx.newPage();
      await attachInstrumentation(page);
      const t0 = performance.now();
      await page.goto(`${srv.url}/index.html?theme=charbon&cid=cold-store`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !document.documentElement.hasAttribute('data-storefront-loading') && document.querySelectorAll('#menuContent .product-card').length === 26);
      const readyMs = Number((performance.now() - t0).toFixed(1));
      await sleep(900);
      const storeCold = await page.evaluate(() => ({
        cards: document.querySelectorAll('#menuContent .product-card').length,
        offscreenLazyPngs: [...document.querySelectorAll('#menuContent img[loading="lazy"]')].filter(img => img.getAttribute('src')?.includes('/probe-images/') && img.getBoundingClientRect().top > window.innerHeight + 200).length,
        listenersOpen: window.__rush.listenersOpen,
        featherCalls: window.__rush.featherCalls,
        intlNumberFormats: window.__rush.intlNumberFormats,
        longTasks: window.__rush.longTasks
      }));
      const storeColdReads = clone(store.metrics.reads);
      const uniqueProbeHits = new Set(srv.probeHits.map(h => h.path)).size;

      // Hidden menu items are read and filtered client-side: a server-side isVisible filter needs a composite index production lacks. Categories remain intact so legacy items without categoryId still hide when their category is hidden.
      assert.equal(storeColdReads.byCollection['menuItems:initial'], 30, 'All menu items read; hidden ones filtered client-side');
      assert.equal(storeColdReads.byCollection['categories:initial'], 6, 'Categories retained for legacy hidden-category checks');
      assert.equal(storeCold.cards, 26, 'Hidden menu items and categories excluded from rendered cards');
      // Verify offscreen lazy PNGs were NOT eagerly CORS-probed
      assert.ok(uniqueProbeHits < 12, `Expected offscreen lazy PNGs deferred, got ${uniqueProbeHits} unique probes`);

      // Verify live stock toggle patches ONLY the affected card and triggers 0 feather.replace() calls
      await page.evaluate(() => {
        window.__cardsBefore = {};
        document.querySelectorAll('#menuContent .product-card[data-item-id]').forEach(el => { window.__cardsBefore[el.dataset.itemId] = el; });
        window.__rush.featherCalls = 0;
      });
      store.resetMetrics();
      const vStats = { virtualEvents: 0 };
      const stops = Array.from({ length: 50 }, (_, i) => spawnVirtualBrowser(srv.url, `bcast-${i}`, vStats));
      await sleep(500);
      store.resetMetrics();
      await fetch(`${srv.url}/api/updateDoc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: { name: 'menuItems', id: 'item-1' }, data: { isAvailable: false } }) });
      await sleep(500);
      const patchCheck = await page.evaluate(() => {
        let same = 0, replaced = 0;
        document.querySelectorAll('#menuContent .product-card[data-item-id]').forEach(el => {
          if (window.__cardsBefore[el.dataset.itemId] === el) same++; else replaced++;
        });
        const btnDisabled = document.querySelector('#menuContent .product-card[data-item-id="item-1"] button')?.disabled;
        return { same, replaced, btnDisabled, featherCallsAfterToggle: window.__rush.featherCalls };
      });
      assert.equal(patchCheck.replaced, 1, 'Only the toggled item card should be replaced');
      assert.equal(patchCheck.same, 25, 'All 25 unchanged cards should remain the exact same DOM node');
      assert.equal(patchCheck.btnDisabled, true, 'Live stock-out updates button immediately');
      assert.equal(patchCheck.featherCallsAfterToggle, 0, 'Stock toggle must not run feather.replace()');
      const stockBroadcastReads = clone(store.metrics.reads);
      stops.forEach(fn => fn());

      // Cold-load Admin directly on #orders (Overview must stay paused!)
      store.resetMetrics();
      const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await blockExternal(adminCtx, extCounter);
      const ap = await adminCtx.newPage();
      await attachInstrumentation(ap);
      const at0 = performance.now();
      await ap.goto(`${srv.url}/admin.html?role=admin&cid=cold-admin#orders`, { waitUntil: 'domcontentloaded' });
      await ap.waitForFunction(() => document.querySelectorAll('.order-card').length >= 40);
      const adminReadyMs = Number((performance.now() - at0).toFixed(1));
      await sleep(600);
      const adminCold = await ap.evaluate(() => ({
        cards: document.querySelectorAll('.order-card').length,
        listenersOpen: window.__rush.listenersOpen,
        byCol: window.__rush.byCol,
        cbTimesMs: window.__rush.cbTimesMs.map(x => Number(x.toFixed(2))),
        intlDateFormats: window.__rush.intlDateFormats,
        intlNumberFormats: window.__rush.intlNumberFormats,
        longTasks: window.__rush.longTasks
      }));
      const adminColdReads = clone(store.metrics.reads);
      assert.equal(adminCold.listenersOpen, 3, 'Only users, settings, and active orders listeners should be open on #orders');
      assert.equal(adminColdReads.byCollection['orders:initial'], 40, 'No duplicate active or 7-day history reads on #orders cold load');

      report.coldLoad = {
        storefront: { readyMs, ...storeCold, uniqueProbeHitsTotal: uniqueProbeHits, probeHitsRaw: srv.probeHits.length, firestoreReads: storeColdReads, patchCheck, stockBroadcastReads50: stockBroadcastReads },
        admin: { readyMs: adminReadyMs, ...adminCold, firestoreReads: adminColdReads }
      };
      console.log('Cold load:', JSON.stringify(report.coldLoad));
      await ctx.close();
      await adminCtx.close();
    } finally { await closeStressServer(store, srv); }
  }

  // 3. Idempotency, shortId, store-close, and menuState hot-spot probes
  {
    const store = createSimStore({ seedHistory: 10, seedActive: 2, rttEnabled: true });
    const srv = await startStressServer(store);
    const probes = {};
    try {
      // Probe 1: Rapid 10x clicks same tab
      store.clearOrders();
      store.setWriteDelayOverride(400);
      const c1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await blockExternal(c1, extCounter);
      const p1 = await c1.newPage();
      await p1.goto(`${srv.url}/index.html?cid=p1`, { waitUntil: 'domcontentloaded' });
      await prepCustomer(p1);
      await p1.evaluate(() => { const b = document.getElementById('btnFinalize'); for (let i = 0; i < 10; i++) b.click(); });
      await sleep(900);
      const firstDoc = [...store.collections.orders.values()][0];
      assert.equal(store.collections.orders.size, 1, 'Rapid 10x clicks create 1 order');
      assert.match(String(firstDoc.shortId), SHORT_ID_RE, 'shortId must be 6-char unambiguous alphanumeric');
      probes.rapidClick10xSameTab = { ordersCreated: store.collections.orders.size, shortIdSample: firstDoc.shortId };
      await c1.close();

      // Probe 2: Two tabs sharing the same localStorage cart clicking finalize simultaneously
      store.clearOrders();
      store.resetMetrics();
      const c2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await blockExternal(c2, extCounter);
      const p2a = await c2.newPage();
      const p2b = await c2.newPage();
      await p2a.goto(`${srv.url}/index.html?cid=p2a`, { waitUntil: 'domcontentloaded' });
      await prepCustomer(p2a, true);
      await p2b.goto(`${srv.url}/index.html?cid=p2b`, { waitUntil: 'domcontentloaded' });
      await prepCustomer(p2b, false);
      await Promise.all([p2a.evaluate(() => window.finalizeOrder()), p2b.evaluate(() => window.finalizeOrder())]);
      await sleep(600);
      assert.equal(store.collections.orders.size, 1, 'Double-tab same cart must create only 1 order');
      assert.equal(store.metrics.orderOverwrites, 0, 'Double-tab must not overwrite existing order');
      probes.doubleTabSameCart = { ordersCreated: store.collections.orders.size, orderOverwrites: store.metrics.orderOverwrites };
      await c2.close();

      // Probe 3: Dropped ACK AFTER server commit + staff already moved order to 'confirmed' + customer retries
      store.clearOrders();
      store.resetMetrics();
      store.setWriteDelayOverride(150);
      store.setDropNextWriteAck(true, true);
      const c3 = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await blockExternal(c3, extCounter);
      const p3 = await c3.newPage();
      await p3.goto(`${srv.url}/index.html?cid=p3`, { waitUntil: 'domcontentloaded' });
      await prepCustomer(p3);
      await p3.evaluate(() => window.finalizeOrder());
      const errVisible = await p3.locator('#orderSubmissionError').isVisible();
      await p3.evaluate(() => window.finalizeOrder());
      const recovered = [...store.collections.orders.values()][0];
      assert.equal(store.collections.orders.size, 1, 'Dropped ACK retry must not duplicate order');
      assert.equal(store.metrics.orderOverwrites, 0, 'Retry must NEVER overwrite an existing order');
      assert.equal(recovered.status, 'confirmed', 'Staff transition to confirmed must remain intact');
      probes.droppedAckThenRetry = { errShownAfterCommit: errVisible, ordersCreated: store.collections.orders.size, orderOverwrites: store.metrics.orderOverwrites, preservedStatus: recovered.status };
      await c3.close();

      // Probe 4: localStorage QuotaExceededError right after commit + retry
      store.clearOrders();
      store.resetMetrics();
      const c4 = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await blockExternal(c4, extCounter);
      const p4 = await c4.newPage();
      await p4.goto(`${srv.url}/index.html?cid=p4`, { waitUntil: 'domcontentloaded' });
      await prepCustomer(p4);
      await p4.evaluate(() => {
        const orig = Storage.prototype.setItem;
        Storage.prototype.setItem = function(k, v) { if (k === 'activeOrderId') throw new DOMException('Quota exceeded', 'QuotaExceededError'); return orig.call(this, k, v); };
      });
      await p4.evaluate(() => window.finalizeOrder());
      const errQuota = await p4.locator('#orderSubmissionError').isVisible();
      assert.equal(errQuota, false, 'Post-commit storage failure must not show fake order error');
      assert.equal(store.collections.orders.size, 1, 'Quota error must create exactly 1 order');
      probes.localStorageThrowAfterCommit = { errShownAfterCommit: errQuota, ordersCreated: store.collections.orders.size, orderOverwrites: store.metrics.orderOverwrites };
      await c4.close();

      // Probe 5: Two Admin tabs accepting the exact same order
      store.clearOrders();
      store.setWriteDelayOverride(null);
      store.resetMetrics();
      store.collections.orders.set('race-ord', createOrderDoc('race-ord', { createdMs: Date.now(), status: 'pending' }));
      const ca5 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await blockExternal(ca5, extCounter);
      const a1 = await ca5.newPage(), a2 = await ca5.newPage();
      await Promise.all([
        a1.goto(`${srv.url}/admin.html?role=admin&cid=a1#orders`, { waitUntil: 'domcontentloaded' }),
        a2.goto(`${srv.url}/admin.html?role=manager&cid=a2#orders`, { waitUntil: 'domcontentloaded' })
      ]);
      await Promise.all([
        a1.waitForSelector('.order-card[data-order-id="race-ord"] [data-transition="confirmed"]'),
        a2.waitForSelector('.order-card[data-order-id="race-ord"] [data-transition="confirmed"]')
      ]);
      const [r1, r2] = await Promise.all([a1.evaluate(() => window.setStatus('race-ord', 'confirmed')), a2.evaluate(() => window.setStatus('race-ord', 'confirmed'))]);
      assert.equal(Number(r1) + Number(r2), 1, 'Exactly one concurrent acceptance should succeed');
      probes.concurrentAdminAcceptSameOrder = { tab1Succeeded: r1, tab2Succeeded: r2, txConflicts: store.metrics.transactions.conflicts };
      await ca5.close();

      // Probe 6: Closing restaurant with 40 pending orders (bounded parallel pool)
      store.clearOrders();
      for (let i = 0; i < 40; i++) store.collections.orders.set(`close-${i}`, createOrderDoc(`close-${i}`, { createdMs: Date.now() - i * 1000, status: 'pending' }));
      store.resetMetrics();
      const c6 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await blockExternal(c6, extCounter);
      const p6 = await c6.newPage();
      p6.on('dialog', d => d.accept());
      await p6.goto(`${srv.url}/admin.html?role=admin&cid=close-admin#settings`, { waitUntil: 'domcontentloaded' });
      await p6.waitForFunction(() => !document.getElementById('toggle-store').disabled);
      const tClose0 = performance.now();
      await p6.locator('#toggle-store').click();
      await p6.waitForFunction(() => document.getElementById('admin-settings-feedback').textContent.includes('enregistrée'), null, { timeout: 60000 });
      const closeMs = Number((performance.now() - tClose0).toFixed(1));
      const remainingPending = [...store.collections.orders.values()].filter(o => o.status === 'pending').length;
      assert.equal(remainingPending, 0, 'All 40 pending orders must be rejected');
      probes.closeStore40Pending = { durationMs: closeMs, remainingPending, txCommitted: store.metrics.transactions.committed };
      await c6.close();

      // Probe 7: Two managers toggling stock simultaneously -> ZERO writes to settings/menuState!
      store.resetMetrics();
      const c7 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await blockExternal(c7, extCounter);
      const m1 = await c7.newPage(), m2 = await c7.newPage();
      await Promise.all([
        m1.goto(`${srv.url}/admin.html?role=admin&cid=m1#menu`, { waitUntil: 'domcontentloaded' }),
        m2.goto(`${srv.url}/admin.html?role=manager&cid=m2#menu`, { waitUntil: 'domcontentloaded' })
      ]);
      await Promise.all([m1.waitForSelector('.menu-stock[data-id="item-0"]:not([disabled])'), m2.waitForSelector('.menu-stock[data-id="item-1"]:not([disabled])')]);
      const tMenu0 = performance.now();
      await Promise.all([m1.locator('.menu-stock[data-id="item-0"]').click(), m2.locator('.menu-stock[data-id="item-1"]').click()]);
      await sleep(1000);
      assert.equal(store.metrics.hotSpots['settings/menuState'] || 0, 0, 'Pure stock toggles must not write settings/menuState');
      assert.equal(store.metrics.transactions.conflicts, 0, 'Simultaneous stock toggles on distinct items must not conflict');
      probes.menuStateHotSpot2Managers = { elapsedMs: Number((performance.now() - tMenu0).toFixed(1)), menuStateWrites: store.metrics.hotSpots['settings/menuState'] || 0, txConflicts: store.metrics.transactions.conflicts };
      await c7.close();

      // Probe 8: Tracker auto-unsubscribes when order reaches delivered
      store.clearOrders();
      (store.collections.orderTracking ||= new Map()).set('trk-end', { id: 'trk-end', shortId: 'ABC234', type: 'emporter', status: 'pending' });
      const c8 = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await blockExternal(c8, extCounter);
      const p8 = await c8.newPage();
      await attachInstrumentation(p8);
      await p8.addInitScript(() => localStorage.setItem('activeOrderId', 'trk-end'));
      await p8.goto(`${srv.url}/index.html?cid=p8`, { waitUntil: 'domcontentloaded' });
      await p8.locator('#orderTracker').waitFor({ state: 'visible' });
      const beforeDone = await p8.evaluate(() => window.__rush.listenersOpen);
      await fetch(`${srv.url}/api/updateDoc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: { name: 'orderTracking', id: 'trk-end' }, data: { status: 'delivered' } }) });
      await sleep(400);
      const afterDone = await p8.evaluate(() => window.__rush.listenersOpen);
      assert.equal(afterDone, beforeDone - 1, 'Tracker listener should unsubscribe once delivered');
      probes.trackerUnsubOnDelivered = { beforeDone, afterDone };
      await c8.close();

      report.probes = probes;
      console.log('Probes:', JSON.stringify(probes));
    } finally { await closeStressServer(store, srv); }
  }

  // 4. Scenario A: Burst (30 orders in 5 seconds)
  {
    const store = createSimStore({ seedHistory: 400, seedActive: 20, rttEnabled: true });
    const srv = await startStressServer(store);
    const vStats = { virtualEvents: 0 };
    const virtualStops = [];
    try {
      const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await blockExternal(adminCtx, extCounter);
      const adminTabs = [];
      for (const [role, cid] of [['admin', 'burst-a1'], ['manager', 'burst-a2'], ['caissier', 'burst-a3']]) {
        const p = await adminCtx.newPage();
        await attachInstrumentation(p);
        await p.goto(`${srv.url}/admin.html?role=${role}&cid=${cid}#orders`, { waitUntil: 'domcontentloaded' });
        await p.waitForFunction(() => document.querySelectorAll('.order-card').length >= 20);
        adminTabs.push({ role, cid, page: p });
      }
      await adminTabs[1].page.locator('.order-card [data-open]').first().click();
      await adminTabs[1].page.locator('#order-detail[open]').waitFor();

      const browseCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await blockExternal(browseCtx, extCounter);
      const customerPages = [];
      for (let i = 0; i < 4; i++) {
        const p = await browseCtx.newPage();
        await attachInstrumentation(p);
        await p.goto(`${srv.url}/index.html?cid=burst-c${i}`, { waitUntil: 'domcontentloaded' });
        await prepCustomer(p);
        customerPages.push(p);
      }
      for (let i = 0; i < 20; i++) virtualStops.push(spawnVirtualBrowser(srv.url, `burst-v${i}`, vStats));
      await sleep(400);
      store.resetMetrics();
      for (const t of adminTabs) await t.page.evaluate(() => { window.__rush.listenerEvents = 0; window.__rush.cbTimesMs = []; window.__rush.longTasks = []; window.__rush.detailRebuilds = 0; window.__rush.intlDateFormats = 0; window.__rush.intlNumberFormats = 0; });

      const latencies = [];
      let ok = 0, fail = 0;
      const startBurst = performance.now();
      await Promise.all(Array.from({ length: 30 }, async (_, i) => {
        await sleep(Math.floor((i / 30) * 4800));
        const t0 = performance.now();
        try {
          if (i < customerPages.length) {
            const res = await customerPages[i].evaluate(async () => {
              const r = performance.now();
              await window.finalizeOrder();
              return { ok: document.getElementById('orderSubmissionError').classList.contains('hidden'), ms: performance.now() - r };
            });
            latencies.push(res.ms); if (res.ok) ok++; else fail++;
          } else {
            const id = `ord-burst-${crypto.randomUUID()}`;
            const data = createOrderDoc(id, { createdMs: Date.now(), status: 'pending', tag: 'burst' });
            delete data.id;
            const res = await fetch(`${srv.url}/api/setDoc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: { name: 'orders', id }, clientId: `burst-api-${i}`, data }) });
            latencies.push(performance.now() - t0); if (res.ok) ok++; else fail++;
          }
        } catch { latencies.push(performance.now() - t0); fail++; }
      }));
      const burstElapsedMs = Number((performance.now() - startBurst).toFixed(1));
      await sleep(1000);

      const newOrders = [...store.collections.orders.values()].filter(o => o.tag === 'burst' || !String(o.tag || '').startsWith('seed'));
      const shortIds = newOrders.map(o => String(o.shortId));
      const shortIdDupes = shortIds.length - new Set(shortIds).size;
      assert.equal(ok, 30, 'All 30 burst orders must succeed');
      assert.equal(shortIdDupes, 0, 'Burst shortIds must be unique');
      const adminStats = [];
      for (const t of adminTabs) {
        const s = await t.page.evaluate(() => ({
          role: window.__rush.role, cards: document.querySelectorAll('.order-card').length,
          listenerEvents: window.__rush.listenerEvents, detailRebuilds: window.__rush.detailRebuilds,
          intlDateFormats: window.__rush.intlDateFormats, intlNumberFormats: window.__rush.intlNumberFormats,
          cbTimesMs: window.__rush.cbTimesMs, longTasks: window.__rush.longTasks
        }));
        adminStats.push({ ...s, cbStats: stats(s.cbTimesMs), longTaskStats: stats(s.longTasks), cbTimesMs: undefined, longTasks: undefined });
        assert.equal(s.cards, 50, `${s.role} must be completely caught up at 50 cards`);
      }
      assert.equal(adminStats[1].detailRebuilds, 0, 'Open order detail drawer must not rebuild on unrelated orders');

      report.scenarioA_burst = {
        submitted: 30, elapsedMs: burstElapsedMs, effectiveOrdersPerMin: Number(((30 / burstElapsedMs) * 60000).toFixed(1)),
        ok, fail, actualOrdersCreated: newOrders.length, shortIdCollisions: shortIdDupes,
        orderCreateLatencyMs: stats(latencies), reads: clone(store.metrics.reads), writes: clone(store.metrics.writes),
        readsPerOrder: Number(((store.metrics.reads.incrementalSnapshot + store.metrics.reads.initialSnapshot) / ok).toFixed(1)),
        adminTabs: adminStats
      };
      console.log('Scenario A (Burst):', JSON.stringify(report.scenarioA_burst));
      virtualStops.forEach(fn => fn());
      await browseCtx.close();
      await adminCtx.close();
    } finally { await closeStressServer(store, srv); }
  }

  // 5. Scenario B: Sustained Rush (150 orders over 3 min, or 25s in --quick)
  {
    const durationMs = MODE === 'quick' ? 25000 : 180000;
    const totalOrders = 150;
    const store = createSimStore({ seedHistory: 880, seedActive: 15, rttEnabled: true });
    const srv = await startStressServer(store);
    const vStats = { virtualEvents: 0 };
    const virtualStops = [];
    try {
      const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await blockExternal(adminCtx, extCounter);
      const adminTabs = [];
      for (const [role, cid] of [['admin', 'rush-a1'], ['manager', 'rush-a2'], ['caissier', 'rush-a3']]) {
        const p = await adminCtx.newPage();
        await attachInstrumentation(p);
        await p.goto(`${srv.url}/admin.html?role=${role}&cid=${cid}#orders`, { waitUntil: 'domcontentloaded' });
        await p.waitForFunction(() => document.querySelectorAll('.order-card').length >= 15);
        adminTabs.push({ role, cid, page: p });
      }
      await adminTabs[1].page.locator('.order-card [data-open]').first().click();
      await adminTabs[1].page.locator('#order-detail[open]').waitFor();

      const browseCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await blockExternal(browseCtx, extCounter);
      const browsePages = [];
      for (let i = 0; i < 4; i++) {
        const p = await browseCtx.newPage();
        await attachInstrumentation(p);
        await p.goto(`${srv.url}/index.html?cid=rush-b${i}`, { waitUntil: 'domcontentloaded' });
        await p.waitForFunction(() => document.querySelectorAll('#menuContent .product-card').length > 0 && !document.documentElement.hasAttribute('data-storefront-loading'));
        browsePages.push(p);
      }
      for (let i = 0; i < 46; i++) virtualStops.push(spawnVirtualBrowser(srv.url, `rush-v${i}`, vStats));
      await sleep(600);
      store.resetMetrics();
      for (const t of adminTabs) await t.page.evaluate(() => { window.__rush.listenerEvents = 0; window.__rush.cbTimesMs = []; window.__rush.longTasks = []; window.__rush.timeline = []; window.__rush.detailRebuilds = 0; window.__rush.intlDateFormats = 0; window.__rush.intlNumberFormats = 0; window.__rush.txRetries = 0; });

      const latencies = [], staffLatencies = [];
      let ok = 0, fail = 0, staffTransitions = 0, staffErrors = 0, stopped = false;
      const startRush = performance.now();

      const browseLoop = (async () => {
        let step = 0;
        while (!stopped) {
          await browsePages[step % browsePages.length].evaluate(term => {
            const input = document.getElementById('menuSearch');
            if (input) { input.value = term; input.dispatchEvent(new Event('input', { bubbles: true })); }
          }, step % 2 === 0 ? 'Plat' : '').catch(() => {});
          step++;
          await sleep(MODE === 'quick' ? 1200 : 4000);
        }
      })();
      const menuStockLoop = (async () => {
        await sleep(Math.floor(durationMs * 0.35));
        if (!stopped) await fetch(`${srv.url}/api/updateDoc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: { name: 'menuItems', id: 'item-2' }, data: { isAvailable: false } }) });
        await sleep(Math.floor(durationMs * 0.35));
        if (!stopped) await fetch(`${srv.url}/api/updateDoc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: { name: 'menuItems', id: 'item-2' }, data: { isAvailable: true } }) });
      })();
      const staffLoop = (async () => {
        let idx = 0;
        while (!stopped) {
          const active = [...store.collections.orders.values()].filter(o => ['pending', 'confirmed', 'en_livraison'].includes(o.status));
          const target = active.find(o => o.status === 'pending') || active.find(o => o.status === 'confirmed') || active.find(o => o.status === 'en_livraison');
          if (target) {
            const next = target.status === 'pending' ? 'confirmed' : target.status === 'confirmed' ? 'en_livraison' : 'delivered';
            const tab = adminTabs[idx++ % adminTabs.length];
            const t0 = performance.now();
            try { const res = await tab.page.evaluate(({ id, next }) => window.setStatus(id, next), { id: target.id, next }); staffLatencies.push(performance.now() - t0); if (res) staffTransitions++; else staffErrors++; }
            catch { staffErrors++; }
          }
          await sleep(MODE === 'quick' ? 200 : 1200);
        }
      })();

      await Promise.all(Array.from({ length: totalOrders }, async (_, i) => {
        await sleep(Math.floor((i / totalOrders) * durationMs));
        const t0 = performance.now();
        try {
          const id = `ord-rush-${crypto.randomUUID()}`;
          const data = createOrderDoc(id, { createdMs: Date.now(), status: 'pending', tag: 'rush' });
          delete data.id;
          const res = await fetch(`${srv.url}/api/setDoc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: { name: 'orders', id }, clientId: `rush-cust-${i}`, data }) });
          latencies.push(performance.now() - t0); if (res.ok) ok++; else fail++;
        } catch { latencies.push(performance.now() - t0); fail++; }
      }));
      const rushElapsedMs = Number((performance.now() - startRush).toFixed(1));
      await sleep(1000);
      stopped = true;
      await Promise.allSettled([browseLoop, menuStockLoop, staffLoop]);

      const rushOrders = [...store.collections.orders.values()].filter(o => o.tag === 'rush');
      const shortIds = rushOrders.map(o => String(o.shortId));
      const shortIdDupes = shortIds.length - new Set(shortIds).size;
      assert.equal(ok, totalOrders, 'All 150 sustained orders must succeed');
      assert.equal(shortIdDupes, 0, 'Zero shortId collisions expected with 6-char unambiguous codes');
      assert.ok(shortIds.every(s => SHORT_ID_RE.test(s)), 'All rush shortIds match unambiguous 6-char format');

      const activeAtEnd = [...store.collections.orders.values()].filter(o => ['pending', 'confirmed', 'en_livraison'].includes(o.status)).length;
      const rushReadsSnapshot = clone(store.metrics.reads);
      const rushWritesSnapshot = clone(store.metrics.writes);

      const adminStats = [];
      for (const t of adminTabs) {
        const s = await t.page.evaluate(() => {
          const bins = { '0-49': [], '50-99': [], '100-149': [], '150-200': [], '201+': [] };
          for (const e of window.__rush.timeline) {
            const b = e.cards < 50 ? '0-49' : e.cards < 100 ? '50-99' : e.cards < 150 ? '100-149' : e.cards <= 200 ? '150-200' : '201+';
            bins[b].push(e.cbMs);
          }
          return {
            role: window.__rush.role, cards: document.querySelectorAll('.order-card').length, maxCards: window.__rush.maxCards,
            listenerEvents: window.__rush.listenerEvents, detailRebuilds: window.__rush.detailRebuilds,
            intlDateFormats: window.__rush.intlDateFormats, intlNumberFormats: window.__rush.intlNumberFormats,
            txRetries: window.__rush.txRetries, cbTimesMs: window.__rush.cbTimesMs, longTasks: window.__rush.longTasks, bins
          };
        });
        adminStats.push({ ...s, cbStats: stats(s.cbTimesMs), longTaskStats: stats(s.longTasks), binStats: Object.fromEntries(Object.entries(s.bins).map(([k, v]) => [k, stats(v)])), cbTimesMs: undefined, longTasks: undefined, bins: undefined });
        assert.equal(s.intlDateFormats, 0, `${s.role} must not allocate Intl.DateTimeFormat while on #orders`);
        assert.equal(s.cards, activeAtEnd, `${s.role} must stay caught up with active orders`);
      }

      // Fresh Overview tab after >1,000 weekly orders: today's KPIs must STAY VISIBLE!
      const ovPage = await adminCtx.newPage();
      await attachInstrumentation(ovPage);
      const ovT0 = performance.now();
      await ovPage.goto(`${srv.url}/admin.html?role=admin&cid=ov-check#overview`, { waitUntil: 'domcontentloaded' });
      await ovPage.waitForFunction(() => document.getElementById('overview-orders')?.textContent !== '—', null, { timeout: 10000 });
      const overviewAfter1000 = await ovPage.evaluate(elapsed => ({
        loadMs: elapsed,
        ordersKpi: document.getElementById('overview-orders')?.textContent,
        pendingKpi: document.getElementById('overview-pending')?.textContent,
        valueKpi: document.getElementById('overview-value')?.textContent,
        noticeHidden: document.getElementById('overview-notice')?.hidden,
        intlDateFormats: window.__rush.intlDateFormats,
        longTasks: window.__rush.longTasks
      }), Number((performance.now() - ovT0).toFixed(1)));
      assert.notEqual(overviewAfter1000.ordersKpi, '—', 'Overview today KPIs must remain visible past 1,000 weekly orders');
      await ovPage.close();

      // Push active queue past ORDER_LIMIT=200 to confirm warning
      const needed = Math.max(0, 205 - activeAtEnd);
      for (let i = 0; i < needed; i++) store.collections.orders.set(`cliff-${i}`, createOrderDoc(`cliff-${i}`, { createdMs: Date.now(), status: 'pending', tag: 'cliff' }));
      store.notifyCollection('orders');
      await sleep(900);
      const cliff205 = await adminTabs[2].page.evaluate(() => ({
        role: window.__rush.role, cards: document.querySelectorAll('.order-card').length,
        ordersErrorHidden: document.getElementById('orders-error')?.hidden,
        ordersErrorText: document.getElementById('orders-error')?.textContent
      }));
      assert.equal(cliff205.cards, 200, 'Queue stays bounded at ORDER_LIMIT=200');
      assert.equal(cliff205.ordersErrorHidden, false, 'Partial queue warning must be visible above 200 active orders');

      const totalRushReads = rushReadsSnapshot.incrementalSnapshot + rushReadsSnapshot.txGet + rushReadsSnapshot.getDoc + rushReadsSnapshot.getDocs;
      report.scenarioB_sustained = {
        durationMs: rushElapsedMs, targetOrders: totalOrders, effectiveOrdersPerMin: Number(((totalOrders / rushElapsedMs) * 60000).toFixed(1)),
        ok, fail, shortIdCollisions: shortIdDupes, staffTransitions, staffErrors, staffLatencyMs: stats(staffLatencies),
        activeAtEnd, totalOrdersInDb: store.collections.orders.size, orderCreateLatencyMs: stats(latencies),
        rushReads: rushReadsSnapshot, rushWrites: rushWritesSnapshot,
        readsPerOrderOverall: Number((totalRushReads / ok).toFixed(1)),
        adminTabs: adminStats, overviewAfter1000, cliff205Active: cliff205
      };
      console.log('Scenario B (Sustained):', JSON.stringify(report.scenarioB_sustained));
      virtualStops.forEach(fn => fn());
      await browseCtx.close();
      await adminCtx.close();
    } finally { await closeStressServer(store, srv); }
  }
} finally {
  await browser.close();
}

assert.equal(extCounter.firebase, 0, 'Zero production Firebase requests permitted');
report.externalRequestsBlocked = extCounter;
report.finishedAt = new Date().toISOString();
if (REPORT_PATH) fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
console.log(`PASS: rush-load (${MODE}) completed; production Firebase requests blocked: ${extCounter.firebase}`);
