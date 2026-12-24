import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startFixtureServer } from './fixtures/server.mjs';
import { startAdminFixtureServer } from './fixtures/admin-server.mjs';
import { openPause } from './fixtures/phone-admin.mjs';

// The "pause for 20 minutes" button in Admin and what customers see meanwhile, against the fixture database only.
const store = await startFixtureServer(), admin = await startAdminFixtureServer();
const browser = await chromium.launch();
let passed = 0;
const check = (value, message) => { assert.ok(value, message); passed++; };
async function visit(address, width) {
    const context = await browser.newContext({ viewport: { width, height: 740 } });
    await context.route(/(firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|gstatic\.com\/firebasejs)/, route => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => assert.fail(error.message));
    await page.goto(address, { waitUntil: 'domcontentloaded' });
    return page;
}
try {
    for (const width of [320, 1366]) {
        const page = await visit(`${admin.url}/admin.html?orders=analysis`, width);
        await page.waitForFunction(() => typeof switchView === 'function' && !document.getElementById('admin-app').hidden);
        await page.evaluate(() => switchView('orders'));
        const before = await page.evaluate(() => JSON.stringify(__adminFixture.data.orders));
        await openPause(page);
        await page.locator('#admin-store-dialog [data-pause="20"]').click();
        await page.locator('#admin-store-dialog [data-pause="0"]').waitFor();
        const config = await page.evaluate(() => __adminFixture.data.settings[0]);
        check(Math.abs(config.pausedUntil - Date.now() - 20 * 60000) < 10000 && config.isOpen === true, `${width}: one tap pauses for 20 minutes and leaves the restaurant open`);
        check(await page.evaluate(() => JSON.stringify(__adminFixture.data.orders)) === before, `${width}: received orders are not touched`);
        check((await page.locator('#admin-store-status').textContent()).includes('Pause'), `${width}: the top bar says it is paused`);
        await page.locator('#admin-store-dialog [data-pause="0"]').click();
        await page.locator('#admin-store-dialog [data-pause="20"]').waitFor();
        check(await page.evaluate(() => __adminFixture.data.settings[0].pausedUntil) === null, `${width}: orders resume at once`);
        await page.context().close();
    }
    const cashier = await visit(`${admin.url}/admin.html?orders=analysis&role=caissier`, 1366);
    await cashier.waitForFunction(() => typeof switchView === 'function' && !document.getElementById('admin-app').hidden);
    await cashier.evaluate(() => switchView('orders'));
    check(!(await cashier.locator('#orders-pause').isVisible()) && await cashier.locator('#admin-store-status').isDisabled(), 'A cashier cannot pause the restaurant');
    await cashier.context().close();

    const signIn = await visit(`${admin.url}/admin.html?signedout=1`, 390);
    const show = signIn.locator('#btn-show-password');
    await show.waitFor();
    check(await show.evaluate(el => getComputedStyle(el).backgroundColor !== getComputedStyle(el).color), 'The "show password" text is readable');
    await signIn.context().close();

    const page = await visit(store.url, 360);
    await page.locator('#menuContent').getByRole('button', { name: 'Choisir Poulet Gratiné', exact: true }).click();
    await page.locator('#btnModalAddToCart').click();
    const setPause = ms => page.evaluate(ms => { const f = window.__fixture; f.settings.pausedUntil = Date.now() + ms; f.settingsListeners.forEach(send => send({ exists: () => true, data: () => f.settings })); }, ms);
    await setPause(20 * 60000);
    check((await page.locator('#closedBanner').innerText()).includes('reprennent à'), 'Customers read when orders resume');
    check(await page.locator('#btnGoToCheckout').isDisabled() && (await page.locator('#btnGoToCheckout').textContent()).includes('pause'), 'The cart explains the pause instead of saying closed');
    await page.evaluate(() => setAppLanguage('en'));
    check((await page.locator('#closedBanner').innerText()).includes('start again at'), 'The pause text follows the language');
    await page.evaluate(() => setAppLanguage('fr'));
    await setPause(1500);
    await page.waitForFunction(() => !document.getElementById('btnGoToCheckout').disabled);
    check(await page.locator('#closedBanner').isHidden() && await page.evaluate(() => window.__fixture.orders.length) === 0, 'The page reopens by itself with the cart kept');
    console.log(`${passed} pause checks passed`);
} finally {
    await browser.close(); store.server.close(); admin.server.close();
}
