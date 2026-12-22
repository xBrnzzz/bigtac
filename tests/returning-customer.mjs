// Clearer menu, remembered details, "order again" and cart suggestions. Fixture data only.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { cartExtras, countKind, priceVaries } from '../assets/cart-extras.js';
import { startFixtureServer } from './fixtures/server.mjs';

let checks = 0;
const check = (value, message) => { assert(value, message); checks++; };

// --- Rules, with the names used on a real menu where drinks share a category with desserts ---
const extrasMenu = ['Boisson', 'Tiramisu', 'Eau Minérale', 'Frites', 'Oulmès'].map((name, i) => ({ id: 'x' + i, name, price: 5 + i, category: 'Supplements & Desserts' }));
const tacos = { id: 't', name: 'Tacos Poulet', price: 22, category: 'Tacos', mandatoryChoices: [{ title: 'Taille', type: 'radio', min: 1, options: [{ name: 'M', price: 0 }, { name: 'L', price: 10 }] }] };
const combo = { id: 'z', name: 'Zinger + Frites', price: 35, category: 'Sandwich & Plats' };
const menu = [...extrasMenu, tacos, combo];
const names = (cart, promotions) => cartExtras(cart, menu, promotions).map(item => item.name).join(',');
check(names([]) === '', 'An empty cart gets no suggestion');
check(names([tacos]) === 'Boisson,Eau Minérale,Frites', 'A dish alone is offered drinks and fries');
check(names([combo]) === 'Boisson,Eau Minérale,Oulmès', 'No fries for a dish that comes with fries');
check(names([tacos, extrasMenu[0]]) === 'Frites', 'No second drink');
check(names([{ id: 'p', name: 'Duo', isPromo: true }], [{ id: 'p', description: '2 tacos, frites, 2 Mogu Mogu' }]) === '', 'An offer that includes both gets no suggestion');
check(!cartExtras([combo], [{ ...tacos, name: 'Coca', id: 'c' }]).length, 'A drink that needs a choice is not added blindly');
check(countKind([{ name: 'Coca' }, { name: 'Jus d’orange' }]) === 'drink' && countKind(extrasMenu) === 'item' && countKind([tacos]) === 'dish', 'Drinks and extras are not counted as dishes');
check(priceVaries(tacos) && !priceVaries(combo), '"From" needs a compulsory choice that costs more');
check(!priceVaries({ ...tacos, mandatoryChoices: [{ ...tacos.mandatoryChoices[0], min: 0, type: 'checkbox' }] }), 'An optional extra does not make the price a "from" price');

const { server, url } = await startFixtureServer();
const browser = await chromium.launch();
const errors = [];
const DRINK = { id: 'coca', name: 'Coca-Cola', category: 'Boissons', price: 8, isVisible: true, imageUrl: 'assets/snack.png', mandatoryChoices: [], supplements: [] };
async function visit(context, query = '') {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${url}/?${query}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#menuContent .product-card').first().waitFor();
    await page.evaluate(drink => {
        __fixture.menuItems.push(drink);
        __fixture.categories.push({ id: 'drinks', name: 'Boissons', order: 9, isVisible: true }, { id: 'empty', name: 'Vide', order: 10, isVisible: true });
        return __fixture.emitCatalog();
    }, DRINK);
    await page.locator('#section-Boissons').waitFor({ state: 'attached' });
    return page;
}
const newContext = async width => {
    const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
    await context.route(/(firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|gstatic\.com\/firebasejs)/, route => route.abort());
    return context;
};
const add = async (page, name) => {
    await page.locator('#menuContent').getByRole('button', { name: `Choisir ${name}`, exact: true }).click();
    await page.locator('#btnModalAddToCart').click();
};
try {
    for (const [width, theme] of [[390, ''], [1366, ''], [390, 'theme=charbon']]) {
        const context = await newContext(width);
        let page = await visit(context, theme);
        const label = `${width} ${theme}`;
        check(!(await page.locator('#reorderBar').isVisible()), `${label}: a new visitor sees no "order again"`);
        check(await page.locator('#categoryFilters [data-cat=Vide]').count() === 0, `${label}: an empty category has no button`);
        check(await page.locator('#section-Boissons .store-category-heading span').innerText() === '1 boisson', `${label}: drinks are counted as drinks`);
        check(await page.locator('#section-Boissons .product-card__description').count() === 0, `${label}: no invented description`);
        check(await page.locator('#menuContent .product-card__price small:visible').count() === 2, `${label}: only dishes with paid compulsory choices say "from"`);
        const sizes = await page.evaluate(() => ['#menu-title', '#promotions-title', '#popular-title'].map(id => parseFloat(getComputedStyle(document.querySelector(id)).fontSize)));
        check(sizes[0] > sizes[1] && sizes[0] > sizes[2], `${label}: the menu title leads the page`);
        await page.locator('#categoryFilters [data-cat=Boissons]').click();
        await page.waitForTimeout(100);
        check(await page.locator('#categoryFilters [aria-current=true]').innerText() === 'Boissons', `${label}: the last category stays marked after a tap`);

        await add(page, 'Poulet Gratiné');
        await page.evaluate(() => openCart());
        const offered = await page.locator('.cart-extra span').allInnerTexts();
        check(offered.join() === 'Coca-Cola,Frites', `${label}: a drink and fries are offered`);
        await page.getByRole('button', { name: 'Ajouter Coca-Cola', exact: true }).click();
        check(await page.evaluate(() => cart.length === 2 && cart[1].totalPrice === 8 && document.getElementById('cartModal').contains(document.activeElement)), `${label}: one tap adds it and focus stays in the cart`);
        check((await page.locator('.cart-extra span').allInnerTexts()).join() === 'Frites', `${label}: only fries are left to offer`);

        await page.locator('#btnGoToCheckout').click();
        check(!(await page.locator('#btnForgetDetails').isVisible()), `${label}: nothing to delete yet`);
        await page.locator('#customerName').fill('Amine Test');
        await page.locator('#customerPhone').fill('0612345678');
        await page.locator('.checkout-form [type=submit]').first().click();
        await page.locator('.service-choice').first().click();
        await page.locator('#customerAddress').fill('12 rue Test, Fès');
        await page.locator('#btnConfirmZone').click();
        await page.locator('#btnFinalize').click();
        await page.locator('#confirmationModal').waitFor();
        await page.keyboard.press('Escape');
        check(!(await page.locator('#reorderBar').isVisible()), `${label}: not offered while the order is followed`);
        await page.evaluate(() => closeTracker());
        check(await page.locator('#reorderBar').isVisible(), `${label}: offered once the order is closed`);
        await page.close();

        page = await visit(context, theme);
        await page.locator('#reorderBar').waitFor();
        check((await page.locator('#reorderItems').innerText()) === '1 × Poulet Gratiné, 1 × Coca-Cola', `${label}: the bar names the last order`);
        // Today's price, and without a dish that is sold out today.
        await page.evaluate(() => {
            __fixture.menuItems.find(item => item.id === 'simple').price = 29;
            __fixture.menuItems.find(item => item.id === 'coca').isAvailable = false;
            return __fixture.emitCatalog();
        });
        await page.waitForFunction(() => document.getElementById('reorderTotal').textContent.includes('29'));
        await page.locator('#reorderBar button').click();
        check(await page.evaluate(() => cart.length === 1 && cart[0].totalPrice === 29 && cart[0].unitBasePrice === 29), `${label}: order again uses today's price`);
        check((await page.locator('#toastRegion').innerText()).includes('Coca-Cola'), `${label}: the missing dish is named`);
        check(await page.locator('#btnGoToCheckout').isEnabled(), `${label}: the repeated cart can be ordered`);
        await page.locator('#btnGoToCheckout').click();
        check(await page.locator('#customerName').inputValue() === 'Amine Test' && await page.locator('#customerPhone').inputValue() === '0612345678', `${label}: details are filled in`);
        await page.locator('.checkout-form [type=submit]').first().click();
        await page.locator('.service-choice').first().click();
        check(await page.locator('#customerAddress').inputValue() === '12 rue Test, Fès' && await page.locator('#btnConfirmZone').isEnabled(), `${label}: the address is filled in`);
        await page.evaluate(() => switchModal('deliveryZoneModal', 'nameModal'));
        await page.locator('#btnForgetDetails').click();
        check(await page.locator('#customerPhone').inputValue() === '' && await page.evaluate(() => !localStorage.getItem('bigtacCustomer') && !localStorage.getItem('bigtacLastCart')), `${label}: details can be deleted from the device`);
        check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label}: no overflow`);
        await context.close();
    }

    // A table order stores no contact details, and needs none.
    const context = await newContext(390);
    const page = await visit(context, 'table=4');
    await add(page, 'Poulet Gratiné');
    await page.evaluate(() => openCart());
    await page.locator('#btnGoToCheckout').click();
    await page.locator('#btnFinalize').click();
    await page.locator('#confirmationModal').waitFor();
    check(await page.evaluate(() => !localStorage.getItem('bigtacCustomer') && JSON.parse(localStorage.getItem('bigtacLastCart')).length === 1), 'A table order remembers the dishes, not a contact');
    await context.close();
    assert.deepEqual(errors, []);
    console.log(`Returning customer: ${checks} checks passed`);
} finally {
    await browser.close();
    server.close();
}
