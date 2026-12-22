import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startFixtureServer } from './fixtures/server.mjs';

const { server, url } = await startFixtureServer();
const browser = await chromium.launch();
const screenshots = process.env.BIGTAC_CUSTOMIZATION_SCREENSHOTS;
if (screenshots) fs.mkdirSync(screenshots, { recursive: true });
const fixture = fs.readFileSync(new URL('./fixtures/firebase.js', import.meta.url), 'utf8');
let checks = 0, productionRequests = 0;
const errors = [];
const check = (value, label) => { assert.ok(value, label); checks++; };
async function capture(page, name) {
    if (screenshots) await page.screenshot({ path: path.join(screenshots, name + '.png'), animations: 'disabled' });
}
async function choose(page, name = 'Tacos Poulet') {
    await page.locator('#menuContent').getByRole('button', { name: `Choisir ${name}`, exact: true }).click();
}
async function visibleTitle(page, index) {
    return page.locator(`#choice-group-${index} legend`).evaluate(el => {
        const box = el.getBoundingClientRect(), viewport = document.getElementById('modalContent').getBoundingClientRect();
        return box.top >= viewport.top - 1 && box.bottom <= viewport.bottom + 1;
    });
}
async function open(width, dark, reduced, unbounded = false) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: reduced ? 'reduce' : 'no-preference', colorScheme: dark ? 'dark' : 'light' });
    await context.route(/firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|gstatic\.com\/firebasejs/, route => { productionRequests++; return route.abort(); });
    let source = fixture.replaceAll("imageUrl:'assets/tacos-hero.jpg'", "imageUrl:'assets/tacos-campaign.jpg'");
    if (unbounded) source = source.replace('const categories=', 'choices[1].max = 0;\nconst categories=');
    await context.route('**/firebase-config.js', route => route.fulfill({ contentType: 'text/javascript', body: source }));
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.locator('#menuContent .product-card').first().waitFor();
    if (await page.evaluate(() => document.documentElement.classList.contains('dark')) !== dark) await page.locator('#btnDarkMode').click();
    return { context, page };
}
try {
    for (const [width, dark, reduced] of [[390, false, true], [390, true, false], [1440, false, false], [1440, true, true]]) {
        const { context, page } = await open(width, dark, reduced);
        const prefix = `${width}-${dark ? 'dark' : 'light'}`;
        const settle = () => page.waitForTimeout(reduced ? 320 : 800);
        check((await page.locator('#promotions-title').textContent()).trim() === 'Promotions', 'Promotion label is updated');
        check((await page.locator('#popular-title').textContent()).trim() === 'Les plus commandés', 'Best Seller label is updated');
        const readable = await page.locator('#popularGrid .product-card').first().evaluate(card => {
            const luminance = colour => {
                const linear = colour.match(/[\d.]+/g).slice(0, 3).map(value => Number(value) / 255)
                    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
                return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
            };
            const background = luminance(getComputedStyle(card).backgroundColor);
            return ['h3', '.featured-category', '.product-card__price strong'].every(selector => {
                const element = card.querySelector(selector);
                const foreground = luminance(getComputedStyle(element).color);
                const contrast = (Math.max(background, foreground) + .05) / (Math.min(background, foreground) + .05);
                return element.checkVisibility() && contrast >= 4.5;
            });
        });
        check(readable, `${prefix}: best seller name, category and price are visible with readable contrast`);
        await page.locator('#popular').scrollIntoViewIfNeeded();
        await capture(page, prefix + '-best-seller');
        await choose(page);
        const pageY = await page.evaluate(() => scrollY);
        check(await page.locator('#btnModalAddToCart').getAttribute('data-ready') === 'false', 'Required single choice cannot be added yet');
        await page.locator('#choice-0-1').check();
        check((await page.locator('#modalTotalPriceDisplay').innerText()).includes('32'), 'Price changes immediately after size selection');
        await settle();
        check(await visibleTitle(page, 1), 'Single choice advances to the full next title');
        check(await page.locator('#modalContent').evaluate(el => el.scrollTop > 0), 'Only the customization content scrolls');
        check(await page.evaluate(() => scrollY) === pageY, 'Outer document is stable');
        const beforeSauce = await page.locator('#modalContent').evaluate(el => el.scrollTop);
        await page.locator('#choice-1-0').check();
        await settle();
        check(await page.locator('#modalContent').evaluate((el, before) => Math.abs(el.scrollTop - before) <= 1, beforeSauce), 'Multi-choice does not advance after its first selection');
        check(await page.locator('#btnModalAddToCart').getAttribute('data-ready') === 'true', 'Add to cart ready once required choices are selected');
        await page.locator('#choice-2-0').check();
        await page.locator('#choice-2-1').check();
        const supplementsTop = await page.locator('#modalContent').evaluate(el => el.scrollTop);
        await settle();
        check(await page.locator('#modalContent').evaluate((el, before) => Math.abs(el.scrollTop - before) <= 1, supplementsTop), 'Even all optional supplements do not force progression');
        check(await page.evaluate(() => window.cart.length === 0), 'No item is automatically added');
        await capture(page, prefix + '-supplements');
        check(await page.locator('#btnModalAddToCart').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), 'Final add action remains visible');
        check(await page.evaluate(() => scrollY) === pageY, 'Progression never scrolls the outer website');
        await page.getByRole('button', { name: 'Augmenter la quantité', exact: true }).click();
        check((await page.locator('#modalTotalPriceDisplay').innerText()).includes('82'), 'Quantity includes the selected options and supplements');
        await page.locator('#btnModalAddToCart').click();
        check(await page.evaluate(() => window.cart.length === 1 && window.cart[0].qty === 2 && window.cart[0].totalPrice === 82 && window.cart[0].supplements.length === 2), 'Explicit Add preserves options, quantity and cart calculation');

        await choose(page, 'Tacos Mixte');
        await page.locator('#choice-0-0').check();
        await settle();
        check(await page.locator('#btnModalAddToCart').getAttribute('data-ready') === 'false', 'Incomplete meats not ready to add');
        await page.locator('#choice-0-1').check();
        await settle();
        check(await page.locator('#btnModalAddToCart').getAttribute('data-ready') === 'true', 'Explicit maximum completes the last required group');
        check(await page.evaluate(() => window.cart.length === 1), 'Completing choices does not add automatically');
        await page.keyboard.press('Escape');

        await choose(page);
        await page.locator('#btnModalAddToCart').click();
        check(await page.locator('#choice-group-0').getAttribute('aria-invalid') === 'true' && await visibleTitle(page, 0), 'Incomplete required choice reveals inline error on Add');
        await page.locator('#choice-0-0').focus();
        await page.keyboard.press('ArrowDown');
        await settle();
        check(await page.locator('#choice-0-1').isChecked(), 'Native keyboard radio navigation is retained');
        check(await page.locator('#choice-0-1').evaluate(el => el === document.activeElement), 'Automatic scrolling does not steal keyboard option focus');
        await page.locator('#choice-1-0').check();
        await settle();
        await page.locator('#btnModalAddToCart').click();
        check(await page.evaluate(() => window.cart.length === 2), 'Valid product enters cart directly');
        await choose(page, 'Frites');
        check(await page.locator('#btnModalAddToCart').getAttribute('data-ready') === 'true', 'Supplement-only item is immediately ready to add');
        await page.keyboard.press('Escape');
        check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow');
        check(await page.evaluate(() => window.__fixture.orders.length === 0), 'No order was submitted');
        await context.close();
        console.log(`PASS guided customization: ${prefix}, ${reduced ? 'reduced' : 'smooth'} motion`);
    }
    const unbounded = await open(390, false, true, true);
    await choose(unbounded.page);
    await unbounded.page.locator('#choice-0-0').check();
    await unbounded.page.waitForTimeout(320);
    for (const index of [0, 1, 2]) await unbounded.page.locator(`#choice-1-${index}`).check();
    await unbounded.page.waitForTimeout(320);
    check(await unbounded.page.locator('#choice-1-2').evaluate(el => el === document.activeElement), 'Keyboard focus stays on last selected option');
    check(await unbounded.page.locator('#btnModalAddToCart').getAttribute('data-ready') === 'true', 'Unbounded choices ready once minimum is met');
    await unbounded.context.close();
    check(productionRequests === 0, 'No production Firebase requests');
    assert.deepEqual(errors, []); checks++;
    console.log(`PASS: ${checks} customization/style checks, zero production Firebase requests.`);
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
