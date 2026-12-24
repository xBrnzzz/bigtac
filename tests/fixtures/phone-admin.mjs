// The Admin's less frequent actions sit behind "···" on phones and on the page itself from 768 px.
// These helpers take the path a person takes at the current width, so the suites test both layouts.
export const isPhone = page => page.viewportSize().width < 768;

const row = (page, label) => page.locator('#phone-sheet .phone-row').filter({ has:page.locator(`[data-ui-copy="${label}"]`) });
async function choose(page, opener, label) {
    await opener.click();
    await row(page, label).click();
}

const MENU = { categories:'Gérer les catégories', groups:'Groupes de choix', import:'Importer un menu', refresh:'Actualiser' };
export async function menuAction(page, name) {
    if (isPhone(page)) await choose(page, page.locator('#menu-options'), MENU[name]);
    else await page.locator(`#view-menu [data-menu-action="${name}"]`).click();
}
export async function openMenuFilters(page) {
    if (isPhone(page)) await choose(page, page.locator('#menu-options'), 'Filtrer les produits');
    else await page.locator('#menu-filter-toggle').click();
}
export async function editProduct(page, product = page.locator('.menu-product').first()) {
    if (isPhone(page)) await product.locator('h4').click();
    else await product.locator('[data-menu-action="edit"]').first().click();
}
export async function editPromotion(page, offer = page.locator('.promo-entry').first()) {
    if (isPhone(page)) {
        await offer.locator('[data-promo-action="edit"]:enabled').waitFor({ state:'attached' });
        await offer.locator('h3').click();
    }
    else await offer.locator('[data-promo-action="edit"]').click();
}
export async function duplicatePromotion(page, offer = page.locator('.promo-entry').first()) {
    if (isPhone(page)) await choose(page, offer.locator('.phone-options'), 'Copier');
    else await offer.locator('[data-promo-action="duplicate"]').click();
}

export async function openKitchen(page) {
    if (isPhone(page)) await choose(page, page.locator('#orders-options'), 'Vue cuisine');
    else await page.locator('#orders-mode-kitchen').click();
}
export async function leaveKitchen(page) {
    await page.locator(isPhone(page) ? '#orders-kitchen-end' : '#orders-mode-service').click();
}
export async function openPause(page) {
    if (isPhone(page)) await choose(page, page.locator('#orders-options'), 'Pause');
    else await page.locator('#orders-pause').click();
}
export async function openOrderSearch(page) {
    if (isPhone(page)) await choose(page, page.locator('#orders-options'), 'Rechercher ou filtrer');
}
export async function closeOrderSearch(page) {
    if (isPhone(page)) await page.locator('#orders-search-end').click();
}

export async function openSettings(page, section) {
    if (!isPhone(page)) return;
    if (await page.locator('#settings-back').isVisible()) await page.locator('#settings-back').click();
    await page.locator(`[data-open-section="${section}"]`).click();
}
export async function openSiteEditor(page) {
    if (isPhone(page)) await openSettings(page, 'settings-appearance');
    else await page.locator('#edit-storefront').click();
}

// On phones a dish or an offer is one page: choices and supplements are lines that open their own page.
export const optionPage = (page, kind = 'item') => page.locator(`#${kind}-options-page`);
export async function addOptions(page, ready, kind = 'item') {
    await page.locator(`#${kind}-options .option-add`).click();
    await optionPage(page, kind).locator(`[data-ready="${ready}"]`).click();
}
export async function writeOption(page, name, price = '', kind = 'item') {
    const dialog = optionPage(page, kind), index = await dialog.locator('.option-row').count() - 1;
    await dialog.locator('.option-row').nth(index).locator('[data-row-field=name]').fill(name);
    if (price !== '') await dialog.locator('.option-row').nth(index).locator('[data-row-field=price]').fill(String(price));
}
export async function finishOptions(page, kind = 'item') {
    await optionPage(page, kind).locator('[data-option-action=done]').click();
}
export async function openPreview(page) {
    if (isPhone(page)) await page.locator('#item-editor [data-menu-action="phone-preview"]').click();
    else await page.locator('#item-editor [data-tab=preview]').click();
}
