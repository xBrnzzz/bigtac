// Security rules and server checkout, on local emulators only. Start with: npm run test:backend
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const project = process.env.GCLOUD_PROJECT;
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(project?.startsWith('demo-') && /^(127\.0\.0\.1|localhost):\d+$/.test(firestoreHost || ''), 'Run through "npm run test:backend": only a local demo project is allowed.');
const require = createRequire(new URL('../firebase/functions/package.json', import.meta.url));
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
initializeApp({ projectId: project });
const admin = getFirestore();

let checks = 0;
const check = (value, message) => { assert.ok(value, message); checks++; };
const equal = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };

// --- Minimal REST client, so each call carries exactly one identity through the real rules engine. ---
const documents = `projects/${project}/databases/(default)/documents`;
const base = `http://${firestoreHost}/v1/${documents}`;
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(uid) {
    if (!uid) return null;
    const iat = Math.floor(Date.now() / 1000);
    return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss: `https://securetoken.google.com/${project}`, aud: project, iat, exp: iat + 3600, auth_time: iat, sub: uid, user_id: uid, firebase: { sign_in_provider: 'password', identities: {} } })}.`;
}
const field = value => value === null ? { nullValue: null } : typeof value === 'string' ? { stringValue: value } : typeof value === 'boolean' ? { booleanValue: value }
    : typeof value === 'number' ? (Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value })
    : Array.isArray(value) ? { arrayValue: { values: value.map(field) } } : { mapValue: { fields: fields(value) } };
const fields = value => Object.fromEntries(Object.entries(value).map(([key, item]) => [key, field(item)]));
async function call(uid, url, method = 'GET', body) {
    const auth = token(uid);
    const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: body && JSON.stringify(body) });
    const json = await response.json().catch(() => ({}));
    const status = Array.isArray(json) && json[0]?.error ? json[0].error.code : response.status;
    assert.ok([200, 403, 404].includes(status), `Unexpected ${status}: ${JSON.stringify(json).slice(0, 300)}`);
    return status === 403 ? 'denied' : 'allowed';
}
const read = (uid, path) => call(uid, `${base}/${path}`);
const list = (uid, collectionId, where) => call(uid, `${base}:runQuery`, 'POST', { structuredQuery: { from: [{ collectionId }], limit: 50, ...(where ? { where } : {}) } });
const equals = (path, value) => ({ fieldFilter: { field: { fieldPath: path }, op: 'EQUAL', value: field(value) } });
const both = (...filters) => ({ compositeFilter: { op: 'AND', filters } });
const inList = (path, values) => ({ fieldFilter: { field: { fieldPath: path }, op: 'IN', value: field(values) } });
const remove = (uid, path) => call(uid, `${base}/${path}`, 'DELETE');
// serverTime: fields set by the server clock, as serverTimestamp() does.
const write = (uid, path, data, { create = false, overwrite = false, serverTime = [] } = {}) => call(uid, `${base}:commit`, 'POST', { writes: [{
    update: { name: `${documents}/${path}`, fields: fields(data) },
    ...(overwrite ? {} : create ? { currentDocument: { exists: false } } : { updateMask: { fieldPaths: Object.keys(data) }, currentDocument: { exists: true } }),
    ...(serverTime.length ? { updateTransforms: serverTime.map(fieldPath => ({ fieldPath, setToServerValue: 'REQUEST_TIME' })) } : {})
}] });

async function loadRules(name) {
    const content = fs.readFileSync(new URL(`../firebase/${name}`, import.meta.url), 'utf8');
    const response = await fetch(`http://${firestoreHost}/emulator/v1/projects/${project}:securityRules`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: { files: [{ name, content }] } }) });
    assert.ok(response.ok, `${name} compiles: ${await response.text()}`);
}
async function clear() {
    await fetch(`http://${firestoreHost}/emulator/v1/${documents}`, { method: 'DELETE' });
}

const people = {
    admin: { role: 'admin', name: 'A' }, manager: { role: 'manager', name: 'M' }, cashier: { role: 'caissier', name: 'C' },
    driver: { role: 'livreur', name: 'D' }, driver2: { role: 'delivery', name: 'D2' },
    stranger: null, disabledAdmin: { role: 'admin', disabled: true }, inactiveManager: { role: 'manager', isActive: false },
    suspended: { role: 'caissier', status: 'inactive' }, unknownRole: { role: 'owner' }, noRole: { name: 'X' }
};
const order = (extra = {}) => ({ shortId: 'ABC234', status: 'pending', type: 'livraison', total: 50, customer: { name: 'Test', phone: '0612345678', address: 'Rue', note: '' }, items: [{ name: 'Plat', qty: 1, price: 50, options: [] }], ...extra });
async function seedStaff() {
    const batch = admin.batch();
    for (const [uid, profile] of Object.entries(people)) if (profile) batch.set(admin.doc(`users/${uid}`), profile);
    batch.set(admin.doc('settings/config'), { isOpen: true, restaurantName: 'BIGTAC', deliveryPrice: 7 });
    batch.set(admin.doc('settings/menuState'), { revision: 1 });
    for (const name of ['menuItems', 'categories', 'promotions', 'modifierGroups']) batch.set(admin.doc(`${name}/one`), { name: 'One', price: 10, order: 0 });
    batch.set(admin.doc('orderTracking/trk-one'), { status: 'pending' });
    batch.set(admin.doc('orderLimits/one'), { at: [] });
    await batch.commit();
}
const setOrder = (id, extra) => admin.doc(`orders/${id}`).set(order(extra));

async function accessMatrix(final) {
    const label = final ? 'final' : 'lock-down';
    const everyone = [null, ...Object.keys(people)];
    const expect = async (title, action, allowed) => {
        for (const uid of everyone) equal(await action(uid), allowed.includes(uid) ? 'allowed' : 'denied', `${label}: ${title} as ${uid || 'visitor'}`);
    };
    const managers = ['admin', 'manager'], staff = [...managers, 'cashier'];
    for (const name of ['menuItems', 'categories', 'promotions']) {
        await expect(`read ${name}`, uid => list(uid, name), everyone);
        await expect(`change ${name}`, uid => write(uid, `${name}/one`, { price: 11 }), managers);
        await expect(`create ${name}`, uid => write(uid, `${name}/new-${uid}`, { name: 'n' }, { create: true }), managers);
    }
    await expect('delete a dish', async uid => { await admin.doc('menuItems/bye').set({ a: 1 }); return remove(uid, 'menuItems/bye'); }, managers);
    await expect('read option groups', uid => list(uid, 'modifierGroups'), managers);
    await expect('change option groups', uid => write(uid, 'modifierGroups/one', { price: 1 }), managers);
    await expect('read public settings', uid => read(uid, 'settings/config'), everyone);
    await expect('read private settings', uid => read(uid, 'settings/menuState'), managers);
    await expect('list settings', uid => list(uid, 'settings'), managers);
    await expect('change settings', uid => write(uid, 'settings/config', { isOpen: true }), managers);
    await expect('delete settings', uid => remove(uid, 'settings/config'), []);

    await setOrder('open', {});
    await expect('list orders', uid => list(uid, 'orders'), staff);
    await expect('live queue', uid => list(uid, 'orders', inList('status', ['pending', 'confirmed', 'en_livraison'])), staff);
    await expect('read one order', uid => read(uid, 'orders/open'), final ? staff : everyone);
    for (const [from, to] of [['pending', 'confirmed'], ['pending', 'rejected'], ['confirmed', 'en_livraison'], ['en_livraison', 'delivered']])
        await expect(`${from} to ${to}`, async uid => { await setOrder('move', { status: from }); return write(uid, 'orders/move', { status: to }); }, staff);
    for (const [from, to] of [['pending', 'delivered'], ['delivered', 'pending'], ['rejected', 'confirmed'], ['confirmed', 'ready']])
        await expect(`${from} to ${to}`, async uid => { await setOrder('move', { status: from }); return write(uid, 'orders/move', { status: to }); }, []);
    await expect('change a total', uid => write(uid, 'orders/open', { total: 1 }), []);
    await expect('change status and total', async uid => { await setOrder('move', {}); return write(uid, 'orders/move', { status: 'confirmed', total: 1 }); }, []);
    await expect('delete an order', uid => remove(uid, 'orders/open'), []);

    const ready = { status: 'en_livraison', deliveryGuyId: null };
    await expect('assign a driver', async uid => { await setOrder('go', ready); return write(uid, 'orders/go', { deliveryGuyId: 'driver', deliveryGuyName: 'D' }); }, managers);
    await expect('unassign a driver', async uid => { await setOrder('go', { ...ready, deliveryGuyId: 'driver2' }); return write(uid, 'orders/go', { deliveryGuyId: null, deliveryGuyName: null }); }, managers);
    await expect('assign someone who is not a driver', async uid => { await setOrder('go', ready); return write(uid, 'orders/go', { deliveryGuyId: 'cashier', deliveryGuyName: 'C' }); }, []);
    await expect('assign a takeaway order', async uid => { await setOrder('go', { ...ready, type: 'emporter' }); return write(uid, 'orders/go', { deliveryGuyId: 'driver', deliveryGuyName: 'D' }); }, []);
    await expect('take an unassigned order', async uid => { await setOrder('go', ready); return write(uid, 'orders/go', { deliveryGuyId: uid || 'x', deliveryGuyName: 'me' }, { serverTime: ['claimedAt'] }); }, []);
    await expect('complete the driver’s delivery', async uid => { await setOrder('mine', { ...ready, deliveryGuyId: 'driver' }); return write(uid, 'orders/mine', { status: 'delivered' }, { serverTime: ['deliveredAt'] }); }, ['driver']);
    await setOrder('mine', { ...ready, deliveryGuyId: 'driver' });
    await expect('driver delivery list', uid => list(uid, 'orders', both(equals('deliveryGuyId', 'driver'), equals('status', 'en_livraison'))), [...staff, 'driver']);
    await setOrder('past', { status: 'delivered', deliveryGuyId: 'driver' });
    if (final) {
        await expect('read the driver’s active order', uid => read(uid, 'orders/mine'), [...staff, 'driver']);
        await expect('read the driver’s finished order', uid => read(uid, 'orders/past'), staff);
    }

    await expect('list all staff', uid => list(uid, 'users'), ['admin']);
    await expect('list drivers', uid => list(uid, 'users', inList('role', ['livreur', 'delivery'])), managers);
    for (const uid of Object.keys(people)) equal(await read(uid, `users/${uid}`), 'allowed', `${label}: ${uid} reads their own profile`);
    await expect('read another profile', uid => read(uid, 'users/noRole'), ['admin', 'noRole']);
    await expect('promote themselves', uid => write(uid, `users/${uid || 'x'}`, { role: 'admin' }), []);
    await expect('create a profile', uid => write(uid, `users/new-${uid}`, { role: 'admin' }, { create: true }), []);

    await expect('list tracking', uid => list(uid, 'orderTracking'), []);
    await expect('read tracking', uid => read(uid, 'orderTracking/trk-one'), everyone);
    await expect('change tracking', uid => write(uid, 'orderTracking/trk-one', { status: 'delivered' }), []);
    await expect('read order limits', uid => read(uid, 'orderLimits/one'), []);
    await expect('use an unknown collection', uid => write(uid, `other/${uid}`, { a: 1 }, { create: true }), []);

    const browserOrder = { ...order(), shortId: 1234, address: 'Rue', tableNumber: '', table: '', location: 'Livraison: Rue' };
    const place = (uid, id, data = browserOrder, time = ['createdAt']) => write(uid, `orders/${id}`, data, { create: true, serverTime: time });
    await expect('create an order from the browser', uid => place(uid, `b-${uid}`), final ? [] : everyone);
    await expect('create an order with extra fields', uid => place(uid, `c-${uid}`, { ...browserOrder, deliveryGuyId: 'driver' }), []);
    await expect('create an accepted order', uid => place(uid, `d-${uid}`, { ...browserOrder, status: 'confirmed' }), []);
    if (!final) {
        equal(await place(null, 'pr11', { ...browserOrder, shortId: 'K7M9P2', idempotencyKey: 'pr11' }), 'allowed', 'lock-down: pull request 11 format');
        equal(await place(null, 'negative', { ...browserOrder, total: -1 }), 'denied', 'lock-down: negative total');
        equal(await place(null, 'past-time', { ...browserOrder, createdAt: 'yesterday' }, []), 'denied', 'lock-down: invented time');
        equal(await write(null, 'orders/open', browserOrder, { overwrite: true, serverTime: ['createdAt'] }), 'denied', 'lock-down: customers cannot overwrite an order');
        equal(await read(null, 'orders/not-there'), 'allowed', 'lock-down: retry check on a missing order');
    }
}

// --- Server checkout ---
const endpoint = `http://127.0.0.1:5001/${project}/europe-west1/placeOrder`;
const options = (...names) => names.map(([name, price, extra]) => ({ name, price, ...extra }));
async function seedCatalogue() {
    const batch = admin.batch();
    const put = (path, data) => batch.set(admin.doc(path), data);
    put('settings/config', { isOpen: true, restaurantName: 'BIGTAC', deliveryPrice: 7 });
    put('categories/c1', { name: 'Tacos', order: 0, isVisible: true });
    put('categories/c2', { name: 'Cachés', order: 1, isVisible: false });
    put('menuItems/tacos', { name: 'Tacos', price: 22.5, category: 'Tacos', isVisible: true,
        mandatoryChoices: [{ title: 'Taille', type: 'radio', min: 1, max: 1, options: options(['M', 0], ['L', 10]) }, { id: 'g2', title: 'Sauces', type: 'checkbox', min: 1, max: 2, options: options(['BBQ', 0, { id: 'o1' }], ['Fromage', 2, { id: 'o2' }], ['Harissa', 0, { id: 'o3', isAvailable: false }], ['Mayo', 1, { id: 'o4' }]) }],
        supplements: options(['Cheddar', 5], ['Double', 1], ['Double', 9]) });
    put('menuItems/simple', { name: 'Gratin', price: 27, category: 'Tacos', isVisible: true });
    put('menuItems/hidden', { name: 'Caché', price: 27, category: 'Tacos', isVisible: false });
    put('menuItems/hiddenCategory', { name: 'Caché 2', price: 27, category: 'Cachés', isVisible: true });
    put('menuItems/soldout', { name: 'Épuisé', price: 27, category: 'Tacos', isAvailable: false });
    put('menuItems/broken', { name: 'Cassé', price: -5, category: 'Tacos' });
    put('promotions/live', { name: 'Offre', price: 35, isVisible: true });
    put('promotions/ended', { name: 'Finie', price: 35, isVisible: true, endsAt: '2020-01-01T00:00:00.000Z' });
    put('promotions/future', { name: 'Bientôt', price: 35, isVisible: true, startsAt: '2090-01-01T00:00:00.000Z' });
    await batch.commit();
}
let phoneSeed = 10000000;
const newPhone = () => `06${phoneSeed++}`;
const choice = (index, title, ...names) => ({ index, title, options: names.map(name => typeof name === 'string' ? { name } : name) });
const simple = (extra = {}) => ({ id: 'simple', isPromo: false, qty: 1, choices: [], extras: [], ...extra });
const tacos = (extra = {}) => ({ id: 'tacos', isPromo: false, qty: 1, choices: [choice(0, 'Taille', 'L'), choice(1, 'Sauces', { name: 'Fromage', id: 'o2' })], extras: [{ name: 'Cheddar' }], ...extra });
const request = (lines, expectedTotalCents, extra = {}) => ({ requestKey: crypto.randomUUID(), type: 'emporter', customer: { name: 'Client Test', phone: newPhone(), address: '', note: '' }, tableNumber: '', lines, expectedTotalCents, ...extra });
async function place(data, headers = {}) {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ data }) });
    const json = await response.json();
    return json.result ? { ok: true, ...json.result } : { ok: false, code: json.error?.status, reason: json.error?.details?.reason, details: json.error?.details };
}
const orderCount = async () => (await admin.collection('orders').count().get()).data().count;
const settings = patch => admin.doc('settings/config').update(patch);
async function refused(title, data, reason) {
    const before = await orderCount();
    const result = await place(data);
    equal([result.ok, result.reason], [false, reason], title);
    equal(await orderCount(), before, `${title}: nothing saved`);
    return result;
}
async function until(read, wanted, title) {
    for (let attempt = 0; attempt < 60; attempt++) {
        if (await read() === wanted) { checks++; return; }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.fail(`${title}: expected ${wanted}, got ${await read()}`);
}

async function serverCheckout() {
    // (22.50 + 10 + 2 + 5) x 2 = 79, plus 7 delivery.
    const delivery = request([tacos({ qty: 2 })], 8600, { type: 'livraison' });
    delivery.customer.address = 'Rue Test, Fès';
    const first = await place(delivery);
    check(first.ok && /^[A-HJ-NP-Z2-9]{6}$/.test(first.shortId) && /^trk-[\w-]{43}$/.test(first.trackingId) && first.total === 86, `Correct order accepted: ${JSON.stringify(first)}`);
    const saved = (await admin.collection('orders').where('trackingId', '==', first.trackingId).get()).docs[0];
    const data = saved.data();
    equal({ ...data, createdAt: data.createdAt instanceof Timestamp }, {
        customer: delivery.customer, address: 'Rue Test, Fès', tableNumber: '', table: '',
        items: [{ productId: 'tacos', name: 'Tacos', qty: 2, price: 79, unitPrice: 39.5, options: ['L', 'Fromage', 'Cheddar'] }],
        subtotal: 79, deliveryFee: 7, total: 86, type: 'livraison', location: 'Livraison: Rue Test, Fès', status: 'pending', pricedBy: 'server',
        shortId: first.shortId, trackingId: first.trackingId, createdAt: true
    }, 'Saved order');
    check(!saved.id.includes(delivery.requestKey), 'The secret request key is not stored in the order ID');
    const tracking = async () => (await admin.doc(`orderTracking/${first.trackingId}`).get()).data();
    const { updatedAt, ...publicFields } = await tracking();
    equal(publicFields, { shortId: first.shortId, type: 'livraison', status: 'pending' }, 'Tracking has no personal details');

    // Retries and simultaneous submissions.
    const count = await orderCount();
    equal(await place(delivery), first, 'Retry returns the first order');
    const twin = request([simple()], 2700);
    const twins = await Promise.all(Array.from({ length: 4 }, () => place(twin)));
    check(twins.every(result => result.ok && result.trackingId === twins[0].trackingId), 'Simultaneous retries share one order');
    equal(await orderCount(), count + 1, 'Four simultaneous submissions create one order');
    const crowd = await Promise.all(Array.from({ length: 8 }, () => place(request([simple()], 2700))));
    check(crowd.every(result => result.ok) && new Set(crowd.map(result => result.trackingId)).size === 8, 'Different customers order at the same time');

    // Prices.
    const cheap = await refused('Invented total', request([simple()], 100), 'price-changed');
    equal([cheap.details.totalCents, cheap.details.lines], [2700, [{ totalCents: 2700, basePrice: 27 }]], 'Real price returned');
    check((await place(request([{ ...simple(), price: 1, unitBasePrice: 1, totalPrice: 1 }], 2700))).ok, 'Prices sent by the browser are ignored');
    await admin.doc('menuItems/simple').update({ price: 30 });
    await refused('Price changed during checkout', request([simple()], 2700), 'price-changed');
    await admin.doc('menuItems/simple').update({ price: 27 });
    const noFee = request([simple()], 2700, { type: 'livraison' });
    noFee.customer.address = 'Rue';
    await refused('Delivery fee left out', noFee, 'price-changed');
    check((await place(request([simple(), { ...simple(), id: 'live', isPromo: true }], 6200))).ok, 'Dish and offer together');

    // Options.
    const badLine = (title, line, reason = 'item-changed') => refused(title, request([line], 3950), reason);
    await badLine('Unknown option', tacos({ choices: [choice(0, 'Taille', 'XXL'), choice(1, 'Sauces', 'BBQ')] }));
    await badLine('Option ID and name disagree', tacos({ choices: [choice(0, 'Taille', 'L'), choice(1, 'Sauces', { name: 'Fromage', id: 'o1' })] }));
    await badLine('Sold-out option', tacos({ choices: [choice(0, 'Taille', 'L'), choice(1, 'Sauces', 'Harissa')] }));
    await badLine('Required choice missing', tacos({ choices: [choice(0, 'Taille'), choice(1, 'Sauces', 'BBQ')] }));
    await badLine('Too many choices', tacos({ choices: [choice(0, 'Taille', 'L'), choice(1, 'Sauces', 'BBQ', 'Fromage', 'Mayo')] }));
    await badLine('Same option twice', tacos({ choices: [choice(0, 'Taille', 'L'), choice(1, 'Sauces', 'BBQ', 'BBQ')] }));
    await badLine('Group left out', tacos({ choices: [choice(0, 'Taille', 'L')] }));
    await badLine('Group sent twice', tacos({ choices: [choice(0, 'Taille', 'L'), choice(0, 'Taille', 'M')] }));
    await badLine('Ambiguous extra', tacos({ extras: [{ name: 'Double' }] }));
    await badLine('Extra on a plain dish', simple({ extras: [{ name: 'Cheddar' }] }));

    // Availability.
    for (const id of ['hidden', 'hiddenCategory', 'soldout', 'broken', 'missing']) await badLine(`Dish: ${id}`, simple({ id }), 'item-unavailable');
    for (const id of ['ended', 'future', 'simple']) await badLine(`Offer: ${id}`, simple({ id, isPromo: true }), 'item-unavailable');
    await settings({ isOpen: false });
    await refused('Closed restaurant', request([simple()], 2700), 'closed');
    equal(await place(delivery), first, 'A retry after closing still finds the saved order');
    await settings({ isOpen: true, orderingModes: { emporter: false } });
    await refused('Service turned off', request([simple()], 2700), 'closed');
    await settings({ orderingModes: {}, pausedUntil: Date.now() + 20 * 60000 });
    await refused('Paused restaurant', request([simple()], 2700), 'closed');
    await settings({ pausedUntil: Date.now() - 1000 });
    check((await place(request([simple()], 2700))).ok, 'Orders resume when the pause ends');
    await settings({ pausedUntil: null });
    const closedAllWeek = Array.from({ length: 7 }, () => ({ closed: true, start: '10:00', end: '22:00' }));
    await settings({ orderingModes: {}, openingHours: closedAllWeek });
    await refused('Outside opening hours', request([simple()], 2700), 'closed');
    await settings({ openingHours: null, whatsappMode: true });
    await refused('WhatsApp mode', request([simple()], 2700), 'closed');
    await settings({ whatsappMode: false });

    // Malformed requests.
    const customer = extra => ({ customer: { name: 'Client', phone: newPhone(), address: '', note: '', ...extra } });
    for (const [title, extra, lines = [simple()]] of [
        ['zero quantity', {}, [simple({ qty: 0 })]], ['negative quantity', {}, [simple({ qty: -1 })]], ['fraction', {}, [simple({ qty: 1.5 })]], ['huge quantity', {}, [simple({ qty: 51 })]],
        ['empty cart', {}, []], ['41 lines', {}, Array.from({ length: 41 }, () => simple())], ['path as ID', {}, [simple({ id: 'a/b/c' })]], ['reserved ID', {}, [simple({ id: '__a__' })]],
        ['bad phone', customer({ phone: '123' })], ['no name', customer({ name: '' })], ['long note', customer({ note: 'x'.repeat(1001) })], ['object as name', customer({ name: {} })],
        ['short key', { requestKey: 'abc' }], ['unknown service', { type: 'drone' }], ['delivery without address', { type: 'livraison' }], ['text total', { expectedTotalCents: '2700' }]
    ]) await refused(`Invalid: ${title}`, request(lines, 2700, extra), 'invalid');
    equal((await place(null)).reason, 'invalid', 'Empty request');

    // Per-phone limit, whichever way the number is written.
    const phone = newPhone(), same = value => ({ customer: { name: 'Client', phone: value, address: '', note: '' } });
    for (let index = 0; index < 5; index++) check((await place(request([simple()], 2700, same(index % 2 ? phone : phone.replace(/^0/, '+212'))))).ok, `Order ${index + 1} from one phone`);
    await refused('Sixth order in ten minutes', request([simple()], 2700, same(phone)), 'too-many-orders');

    // A guest at a numbered table may leave the name and phone empty; nobody else may.
    const guest = (type, tableNumber, extra = {}) => ({ type, tableNumber, customer: { name: '', phone: '', address: 'Rue', note: '', ...extra } });
    const atTable = await place(request([simple()], 2700, guest('sur_place', '4')));
    check(atTable.ok, 'Table order without a phone');
    const tableOrders = (await admin.collection('orders').where('tableNumber', '==', '4').get()).docs.map(row => row.data());
    equal(tableOrders.map(row => [row.customer.name, row.customer.phone, row.location]), [['Table 4', '', 'Sur Place (Table 4)']], 'Table order names its table');
    await refused('Table order with a wrong phone', request([simple()], 2700, guest('sur_place', '4', { phone: '123' })), 'invalid');
    await refused('Eat in without a table or phone', request([simple()], 2700, guest('sur_place', ' ', { name: 'Client' })), 'invalid');
    for (const type of ['emporter', 'livraison']) await refused(`${type} cannot use a table to skip the phone`, request([simple()], 2700, guest(type, '4', { name: 'Client' })), 'invalid');
    for (let index = 2; index <= 10; index++) check((await place(request([simple()], 2700, guest('sur_place', '4')))).ok, `Order ${index} from one table`);
    await refused('Eleventh order from one table in ten minutes', request([simple()], 2700, guest('sur_place', '4')), 'too-many-orders');
    check((await place(request([simple()], 2700, guest('sur_place', '5')))).ok, 'Another table still orders');
    check((await place(request([simple()], 2700, guest('sur_place', '4', { phone: newPhone() })))).ok, 'A guest with a phone has their own limit');

    // Tracking follows staff.
    for (const status of ['confirmed', 'en_livraison', 'delivered']) {
        await saved.ref.update({ status });
        await until(async () => (await tracking()).status, status, `Tracking shows ${status}`);
    }
    // The Functions emulator accepts every origin, so the list itself is checked.
    const { ALLOWED_ORIGINS } = await import('../firebase/functions/config.js');
    const accepts = origin => ALLOWED_ORIGINS.some(entry => entry instanceof RegExp ? entry.test(origin) : entry === origin);
    for (const origin of ['https://bigtac.netlify.app', 'https://deploy-preview-11--bigtac.netlify.app']) check(accepts(origin), `${origin} may call the checkout`);
    for (const origin of ['https://evil.example', 'https://bigtac.netlify.app.evil.example', 'https://deploy-preview-1--other.netlify.app', 'http://bigtac.netlify.app']) check(!accepts(origin), `${origin} may not`);
}

const started = Date.now();
for (const [name, final] of [['firestore.lockdown.rules', false], ['firestore.rules', true]]) {
    await clear();
    await loadRules(name);
    await seedStaff();
    await accessMatrix(final);
    console.log(`PASS ${name}`);
}
await clear();
await seedCatalogue();
await serverCheckout();
console.log(`PASS server checkout\n${checks} backend checks passed on local emulators in ${Math.round((Date.now() - started) / 1000)}s; no production access.`);
process.exit(0);
