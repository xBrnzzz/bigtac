import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startFixtureServer } from './fixtures/server.mjs';

// Table orders (QR code) and the confirmation screen, against the fixture database only.
const { server, url } = await startFixtureServer();
const browser = await chromium.launch();
let passed = 0;
const check = (value, message) => { assert.ok(value, message); passed++; };
async function visit(query, width = 360) {
    const context = await browser.newContext({ viewport: { width, height: 740 }, isMobile: width < 768, hasTouch: width < 768 });
    await context.route(/(firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|gstatic\.com\/firebasejs)/, route => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => assert.fail(error.message));
    await page.goto(`${url}/?${query}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#menuContent').getByRole('button', { name: 'Choisir Poulet Gratiné', exact: true }).click();
    await page.locator('#btnModalAddToCart').click();
    check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth && innerWidth) === width, `${width}: a filled cart does not widen the page`);
    await page.evaluate(() => openCart());
    return page;
}
try {
    for (const width of [360, 1366]) {
        const page = await visit('table=4', width);
        check(!(await page.locator('#cartFeeNotice').isVisible()), 'No delivery fee is announced at a table');
        await page.locator('#btnGoToCheckout').click();
        check(await page.locator('#summaryModal').isVisible(), 'A table guest goes straight from dishes to sending');
        await page.locator('#btnFinalize').click();
        await page.locator('#confirmationModal').waitFor();
        const order = await page.evaluate(() => window.__fixture.orders[0]);
        check(order.type === 'sur_place' && order.tableNumber === '4' && order.customer.name === 'Table 4' && order.customer.phone === '', 'The table identifies the order');
        check((await page.locator('#confirmationNumber').innerText()) === '#' + order.shortId, 'Confirmation shows the order number');
        check((await page.locator('#confirmationReception').innerText()) === 'Table 4', 'Confirmation shows the table');
        check((await page.locator('#confirmationItems').innerText()).includes('Poulet Gratiné'), 'Confirmation lists the dishes');
        check(!(await page.locator('#confirmationTime').isVisible()), 'No time is shown when none is configured');
        await page.evaluate(() => window.__fixture.setStatus('confirmed'));
        check((await page.locator('#confirmationStatus').innerText()).includes('préparation'), 'Confirmation follows the live status');
        await page.context().close();
    }

    // A table guest who prefers takeaway still gives contact details, once.
    const other = await visit('table=4');
    await other.locator('#btnGoToCheckout').click();
    await other.locator('#summaryModal .summary-detail').nth(1).getByRole('button').click();
    await other.locator('.service-choice').nth(1).click();
    await other.locator('.checkout-form [type=submit]').click();
    check(await other.locator('#phoneError').isVisible(), 'Takeaway keeps the phone number compulsory');
    await other.locator('#customerName').fill('Amine Test');
    await other.locator('#customerPhone').fill('0612345678');
    await other.locator('.checkout-form [type=submit]').click();
    check(await other.locator('#summaryModal').isVisible() && await other.locator('#summaryType').innerText() === 'À emporter', 'The chosen service is kept');
    await other.context().close();

    // Arabic has the widest header: with a filled cart it must still fit every phone.
    for (const width of [320, 360, 375, 390]) {
        const arabic = await visit('', width);
        await arabic.evaluate(() => { closeCart(); setAppLanguage('ar'); });
        check(await arabic.evaluate(() => innerWidth) === width, `${width}: the Arabic page fits with a filled cart`);
        await arabic.context().close();
    }

    // The announced delivery fee is the one charged.
    const delivery = await visit('');
    await delivery.evaluate(() => { __fixture.settings = { ...__fixture.settings, deliveryPrice: 12, preparationTimeMinutes: 25 }; __fixture.emitSettings(); });
    check((await delivery.locator('#cartFeeNotice').innerText()).includes('12,00'), 'Cart announces the configured fee');
    await delivery.locator('#btnGoToCheckout').click();
    await delivery.locator('#customerName').fill('Amine Test');
    await delivery.locator('#customerPhone').fill('0612345678');
    await delivery.locator('.checkout-form [type=submit]').click();
    check((await delivery.locator('#serviceDeliverySubtitle').innerText()).includes('12,00'), 'Service choice announces the configured fee');
    await delivery.locator('.service-choice').first().click();
    await delivery.locator('#customerAddress').fill('12 rue Test');
    await delivery.locator('#btnConfirmZone').click();
    await delivery.locator('#btnFinalize').click();
    await delivery.locator('#confirmationModal').waitFor();
    check((await delivery.locator('#confirmationTotal').innerText()).startsWith('39,00'), 'Confirmation total includes the fee');
    check((await delivery.locator('#confirmationTime').innerText()).includes('25 min'), 'A configured preparation time is shown');
    await delivery.locator('#confirmationModal').getByRole('button', { name: 'Retour à la carte' }).click();
    check(await delivery.locator('#orderTracker').isVisible(), 'The tracker stays after the confirmation closes');
    console.log(`${passed} table order and confirmation checks passed.`);
} finally {
    await browser.close();
    server.close();
}
