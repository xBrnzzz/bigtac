// One order from the customer's phone to the driver, with the real pages, Firebase SDK,
// final rules and functions, on local emulators only. Start with: npm run test:backend
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const project = process.env.GCLOUD_PROJECT;
assert.ok(project?.startsWith('demo-') && process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST, 'Run through "npm run test:backend".');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sdk = path.join(root, 'firebase/node_modules/firebase');
const require = createRequire(path.join(root, 'firebase/functions/package.json'));
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
initializeApp({ projectId: project });
const db = getFirestore();
let checks = 0;
const check = (value, message) => { assert.ok(value, message); checks++; };

const cache = process.env.BIGTAC_ADMIN_ASSET_CACHE;
const cached = cache ? JSON.parse(fs.readFileSync(path.join(cache, 'manifest.json'), 'utf8').replace(/^\uFEFF/, '')) : {};
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' };
const localSdk = source => source.replace(/https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\//g, '/sdk/');
const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const send = (content, type) => { response.setHeader('Content-Type', types[type] || 'application/octet-stream'); response.end(content); };
    try {
        if (/^\/sdk\/firebase-[a-z-]+\.js$/.test(pathname)) return send(localSdk(fs.readFileSync(path.join(sdk, path.basename(pathname)), 'utf8')), '.js');
        if (/^\/cached\/[\w.-]+$/.test(pathname)) return send(fs.readFileSync(path.join(cache, path.basename(pathname))), path.extname(pathname));
        if (pathname === '/firebase-config.js') {
            // The production file, pointed at the emulators.
            const source = localSdk(fs.readFileSync(path.join(root, 'firebase-config.js'), 'utf8')).replaceAll('bigtac-294c9', project);
            const connected = source.replace('// EXPORT the tools', `(await import('/sdk/firebase-firestore.js')).connectFirestoreEmulator(db, '127.0.0.1', 8080);
(await import('/sdk/firebase-auth.js')).connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
(await import('/sdk/firebase-functions.js')).connectFunctionsEmulator(functions, '127.0.0.1', 5001);
// EXPORT the tools`);
            assert.notEqual(connected, source);
            return send(connected, '.js');
        }
        const file = path.resolve(root, `.${pathname}`);
        if (!['/index.html', '/admin.html'].includes(pathname) && !file.startsWith(path.join(root, 'assets') + path.sep)) throw Error('Not served');
        let content = fs.readFileSync(file);
        if (/\.(html|js)$/.test(file)) {
            content = localSdk(content.toString());
            for (const [source, name] of Object.entries(cached)) content = content.replaceAll(source, `/cached/${name}`);
        }
        send(content, path.extname(file));
    } catch { response.writeHead(404); response.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}`;

// Start from an empty database with the final rules.
const firestore = `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${project}`;
await fetch(`${firestore}/databases/(default)/documents`, { method: 'DELETE' });
const rules = fs.readFileSync(path.join(root, 'firebase/firestore.rules'), 'utf8');
check((await fetch(`${firestore}:securityRules`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }) })).ok, 'Final rules loaded');
await db.doc('settings/config').set({ isOpen: true, restaurantName: 'BIGTAC', deliveryPrice: 7, reportingTimezone: 'Africa/Casablanca' });
await db.doc('categories/c').set({ name: 'Tacos', order: 0, isVisible: true });
await db.doc('menuItems/tacos').set({ name: 'Tacos', price: 22, category: 'Tacos', order: 0, isVisible: true, description: '', imageUrl: 'assets/tacos-hero.jpg', supplements: [{ name: 'Cheddar', price: 5 }],
    mandatoryChoices: [{ title: 'Taille', type: 'radio', min: 1, max: 1, options: [{ name: 'M', price: 0 }, { name: 'L', price: 10 }] }] });
const staff = { manager: 'manager', cashier: 'caissier', driver: 'livreur' };
for (const [uid, role] of Object.entries(staff)) {
    await db.doc(`users/${uid}`).set({ role, name: `Test ${uid}`, email: `${uid}@example.test` });
    await getAuth().createUser({ uid, email: `${uid}@example.test`, password: 'emulator-only' }).catch(error => { if (!/already-exists/.test(error.code)) throw error; });
}

const browser = await chromium.launch();
const errors = [], production = [];
async function open(address) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 850 } });
    await context.route(target => /(^|\.)(googleapis\.com|cloudfunctions\.net|run\.app)$/.test(target.hostname) && target.hostname !== 'fonts.googleapis.com', route => {
        production.push(route.request().url());
        return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url + address, { waitUntil: 'domcontentloaded' });
    return page;
}
async function signIn(uid, view = '') {
    const page = await open(`/admin.html${view}`);
    await page.locator('#email').fill(`${uid}@example.test`);
    await page.locator('#password').fill('emulator-only');
    await page.locator('#btn-login-submit').click();
    await page.locator('#login-section').waitFor({ state: 'hidden' });
    return page;
}
const soleOrder = async () => { const rows = (await db.collection('orders').get()).docs; assert.equal(rows.length, 1); return rows[0]; };
const tracked = (page, text) => page.waitForFunction(value => document.getElementById('trackerStatus').textContent.includes(value), text);

try {
    const customer = await open('/index.html');
    await customer.locator('#menuContent .product-card__choose').first().click();
    await customer.locator('#choice-0-1').check();
    await customer.locator('#choice-1-0').check();
    await customer.locator('#btnModalAddToCart').click();
    await customer.locator('#btnNavCart').click();
    await customer.locator('#btnGoToCheckout').click();
    await customer.locator('#customerName').fill('Client Test');
    await customer.locator('#customerPhone').fill('0612345678');
    await customer.evaluate(() => { nextCheckoutStep(); selectService('livraison'); });
    await customer.locator('#customerAddress').fill('12 rue Test, Fès');
    await customer.locator('#btnConfirmZone').click();
    const total = async () => Number((await customer.locator('#summaryTotal').innerText()).replace(',', '.').match(/[\d.]+/)[0]);
    check(await total() === 44, 'Customer sees 22 + 10 + 5 + 7');

    // The fee changes while the customer is on the last screen: nothing is ordered until they accept the new total.
    await db.doc('settings/config').update({ deliveryPrice: 9 });
    await customer.locator('#btnFinalize').click();
    await customer.locator('#orderSubmissionError').waitFor({ state: 'visible' });
    check((await customer.locator('#orderSubmissionError').innerText()).includes('prix a changé'), 'Price change is explained');
    check(await total() === 46 && (await db.collection('orders').get()).empty, 'New total shown and nothing ordered');
    await customer.locator('#btnFinalize').click();
    await customer.locator('#confirmationModal').waitFor({ state: 'visible' });
    await tracked(customer, 'va confirmer');
    const order = await soleOrder();
    check(order.data().total === 46 && order.data().pricedBy === 'server', 'Server total saved');
    const confirmation = await customer.locator('#confirmationModal').innerText();
    check(confirmation.includes(order.data().shortId) && /\b46\b/.test(confirmation), 'Confirmation shows the saved number and total');

    // The customer's own browser cannot reach the order behind the tracking bar.
    const access = await customer.evaluate(async id => {
        const { db, doc, getDoc, getDocs, collection, setDoc } = await import('/firebase-config.js');
        const attempt = promise => promise.then(() => 'allowed', error => error.code);
        return [await attempt(getDoc(doc(db, 'orders', id))), await attempt(getDocs(collection(db, 'orders'))), await attempt(setDoc(doc(db, 'orders', 'forged'), { status: 'pending', total: 1 })), await attempt(setDoc(doc(db, 'menuItems', 'tacos'), { price: 1 }))];
    }, order.id);
    assert.deepEqual(access, Array(4).fill('permission-denied')); checks++;

    const cashier = await signIn('cashier');
    await cashier.locator(`.order-card[data-order-id="${order.id}"] [data-transition="confirmed"]`).first().click();
    await tracked(customer, 'en préparation');
    checks++;

    const manager = await signIn('manager', '#orders');
    await manager.locator(`.order-card[data-order-id="${order.id}"]`).first().waitFor();
    check(await manager.evaluate(id => setStatus(id, 'en_livraison'), order.id), 'Manager sends the order out');
    await tracked(customer, 'en route');
    await manager.locator(`[data-open="${order.id}"]`).first().click();
    await manager.waitForFunction(() => document.getElementById('delivery-assign')?.disabled === false);
    await manager.locator('#delivery-assignee').selectOption('driver');
    await manager.locator('#delivery-assign').click();

    const driver = await signIn('driver');
    await driver.locator(`[data-driver-order="${order.id}"]`).waitFor();
    check(/\b9\b/.test(await driver.locator('.driver-sheet dl').innerText()), 'Driver sees the delivery fee');
    driver.on('dialog', dialog => dialog.accept());
    await driver.locator(`[data-driver-order="${order.id}"]`).click();
    await tracked(customer, 'terminée');
    check((await soleOrder()).data().status === 'delivered', 'Driver completed the order');

    // Someone whose order predates private tracking gets a clear message.
    await customer.evaluate(() => localStorage.setItem('activeOrderId', 'old-order'));
    await customer.reload({ waitUntil: 'domcontentloaded' });
    await tracked(customer, 'Contactez le restaurant');
    checks++;
    assert.deepEqual(errors, []);
    assert.deepEqual(production, []);
    console.log(`PASS full order: ${checks} checks in the real pages on local emulators; no production requests.`);
} finally {
    await browser.close();
    server.close();
}
process.exit(0);
