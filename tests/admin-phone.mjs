import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startAdminFixtureServer } from './fixtures/admin-server.mjs';
import { addOptions, editProduct, editPromotion, finishOptions, isPhone, openSettings, optionPage, writeOption } from './fixtures/phone-admin.mjs';

// The simpler Admin keeps every function: whatever moved behind "···" on phones is still reached and still works,
// messages stay readable, and every page fits in both themes. Fixture database only.
const admin = await startAdminFixtureServer(), browser = await chromium.launch();
let passed = 0;
const errors = [];
const check = (value, message) => { assert.ok(value, message); passed++; };
async function open(width, query = '') {
    const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
    await context.route(/(firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|gstatic\.com\/firebasejs)/, route => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(`${admin.url}/admin.html?orders=rich&menu=rich&${query}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof switchView === 'function' && !document.getElementById('admin-app').hidden);
    return page;
}
const show = (page, view) => page.evaluate(view => switchView(view), view);
const sheetRows = page => page.locator('#phone-sheet .phone-row strong > span').evaluateAll(all => all.map(el => el.dataset.uiCopy));
const closeSheet = page => page.locator('#phone-sheet .phone-close').click();
const item = page => page.evaluate(() => __adminFixture.data.menuItems.find(row => row.id === 'tacos'));
async function fromRow(page, label) {
    await page.locator('[data-product=tacos] summary').click();
    await page.locator('#phone-sheet .phone-row').filter({ has: page.locator(`[data-ui-copy="${label}"]`) }).click();
}

async function phoneFunctions(width) {
    const page = await open(width);
    // Menu
    await show(page, 'menu');
    await page.locator('.menu-product').first().waitFor();
    await page.locator('#menu-options').click();
    assert.deepEqual(await sheetRows(page), ['Gérer les catégories', 'Groupes de choix', 'Filtrer les produits', 'Sélectionner plusieurs produits', 'Importer un menu', 'Actualiser']);
    await page.locator('#phone-sheet .phone-row').filter({ hasText: 'Sélectionner plusieurs produits' }).click();
    await page.locator('[data-product=tacos] h4').click();
    await page.locator('[data-product=burger] h4').click();
    check(await page.locator('#menu-bulk').isVisible() && await page.locator('[data-select]:checked').count() === 2, `${width}: tapping rows ticks them while selecting`);
    await page.locator('#menu-bulk-action').selectOption('move');
    check(await page.locator('#menu-bulk-category').isVisible(), `${width}: moving asks for the category`);
    await page.locator('#menu-bulk-action').selectOption('stock');
    await page.locator('#menu-bulk [data-menu-action=bulk]').click();
    await page.waitForFunction(() => ['tacos', 'burger'].every(id => __adminFixture.data.menuItems.find(row => row.id === id).isAvailable === false));
    await page.locator('.phone-select-end').click();
    check(await page.locator('#menu-options').isVisible() && !await page.locator('.phone-select-end').isVisible(), `${width}: selecting can be ended`);
    await page.locator('[data-product=tacos] .menu-stock').click();
    await page.waitForFunction(() => __adminFixture.data.menuItems.find(row => row.id === 'tacos').isAvailable === true);
    passed++;
    await page.locator('[data-product=tacos] summary').click();
    check((await sheetRows(page)).length >= 5, `${width}: a dish keeps edit, duplicate, hide, move and delete`);
    await closeSheet(page);
    const order = (await item(page)).order;
    await fromRow(page, 'Descendre');
    await page.waitForFunction(order => __adminFixture.data.menuItems.find(row => row.id === 'tacos').order !== order, order);
    await fromRow(page, 'Masquer');
    await page.waitForFunction(() => __adminFixture.data.menuItems.find(row => row.id === 'tacos').isVisible === false);
    passed += 2;
    // A refusal is read where the person is looking, in the product window and in the promotion window.
    await editProduct(page, page.locator('[data-product=tacos]'));
    check(!await page.locator('#item-editor [data-save-state]').isVisible(), `${width}: no resting line above the buttons`);
    await page.locator('#input-name').fill('Tacos local');
    await page.evaluate(() => { __adminFixture.failWrites = true; });
    await page.locator('#btn-save-item').click();
    await page.locator('#item-editor [data-save-state][role=alert]').waitFor();
    check(await page.locator('#btn-save-item').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), `${width}: the message leaves the buttons in reach`);
    await page.evaluate(() => { __adminFixture.failWrites = false; });
    await page.keyboard.press('Escape');
    await page.locator('#item-editor').waitFor({ state: 'hidden' });
    // Promotions
    await show(page, 'promotions');
    await page.locator('.promo-entry .phone-options').first().click();
    assert.deepEqual(await sheetRows(page), ['Modifier', 'Copier', 'Désactiver', 'Supprimer']);
    await page.locator('#phone-sheet .phone-row').filter({ hasText: 'Désactiver' }).click();
    await page.waitForFunction(() => __adminFixture.data.promotions[0].isVisible === false);
    await page.locator('.promo-entry .phone-options').first().click();
    await page.locator('#phone-sheet .phone-row').filter({ hasText: 'Supprimer' }).click();
    await page.waitForFunction(() => __adminFixture.data.promotions.length === 0);
    passed += 2;
    // Orders
    await show(page, 'orders');
    await page.locator('#list-pending .order-card').first().waitFor();
    check(await page.locator('#orders-sound-phone').isVisible(), `${width}: the sound button stays in view`);
    await page.locator('#orders-sound-phone').click();
    check(await page.locator('#orders-sound').getAttribute('aria-pressed') === 'true' && await page.locator('#orders-sound-phone').getAttribute('aria-pressed') === 'true', `${width}: it turns the sound on`);
    await page.locator('#orders-options').click();
    assert.deepEqual(await sheetRows(page), ['Rechercher ou filtrer', 'Commandes terminées', 'Vue cuisine', 'Pause', 'Actualiser']);
    await page.locator('#phone-sheet .phone-row').filter({ hasText: 'Commandes terminées' }).click();
    check(await page.locator('#view-orders').getAttribute('data-tab') === 'history' && await page.locator('#col-history').isVisible(), `${width}: finished orders open`);
    // Settings, one subject at a time
    await show(page, 'settings');
    check(await page.locator('#toggle-store').isVisible() && !await page.locator('#restaurant-profile-form').isVisible(), `${width}: Settings opens on the list, with open or close first`);
    for (const [section, field] of [['settings-identity', '#restaurant-restaurantName'], ['settings-contact', '#restaurant-phone'], ['settings-links', '[name="mode-livraison"]'], ['settings-weekly-hours', '[name=useHours]']]) {
        await openSettings(page, section);
        check(await page.locator(field).isVisible(), `${width}: ${section} opens`);
    }
    await page.locator('[name=useHours]').click();
    check(await page.locator('#restaurant-profile-form button:not([type])').evaluate(el => el.checkVisibility() && el.getBoundingClientRect().bottom <= document.getElementById('admin-bottom-nav').getBoundingClientRect().top + 1), `${width}: the save button appears with the first change, above the bottom bar`);
    await page.locator('#settings-back').click();
    await openSettings(page, 'settings-contact');
    await page.locator('#restaurant-email').fill('bad');
    await page.locator('#restaurant-profile-form button:not([type])').click();
    check(await page.locator('#restaurant-profile-feedback').isVisible() && (await page.locator('#restaurant-profile-feedback').innerText()).includes('invalide'), `${width}: a refused setting says why`);
    // "Plus": team, promotions, settings, language and night mode
    await page.evaluate(() => { document.documentElement.dataset.siteTheme = 'charbon'; });
    await page.locator('#admin-bottom-nav button').last().click();
    check(await page.locator('#admin-more .phone-segments').isVisible() && await page.locator('#admin-more-nav button, #admin-more-nav a').count() >= 3, `${width}: Plus lists the other pages and the languages`);
    await page.locator('#admin-more [data-lang-btn=ar]').click();
    check(await page.locator('html').getAttribute('dir') === 'rtl', `${width}: the language changes from Plus`);
    await page.context().close();
}

// Choices and supplements on phones: written once, copied from another dish, shared, kept in the saved shape,
// and understood by the guests' ordering rules.
async function options(width) {
    const page = await open(width), dialog = optionPage(page), offer = optionPage(page, 'promo');
    await page.evaluate(() => {
        const rows = __adminFixture.data.menuItems, by = id => rows.find(row => row.id === id);
        by('tacos').mandatoryChoices = [{ title: 'Sauces (2 Max)', type: 'checkbox', min: 0, max: 2, options: ['Biggy', 'Pita', 'Harissa'].map(name => ({ id: 's-' + name, name, price: 0, isAvailable: true })) }];
        by('tacos').supplements = [{ id: 'x-frites', name: 'Frites', price: 5, isAvailable: true }];
        // How the oldest dishes were saved: one choice, with zero as minimum and maximum.
        by('burger').mandatoryChoices = [{ title: 'Goût', type: 'radio', min: 0, max: 0, options: [{ name: 'Citron', price: 0 }, { name: 'Lotus', price: 0 }] }];
        by('burger').supplements = [];
        __adminFixture.emit();
        switchView('menu');
    });
    await page.locator('.menu-product').first().waitFor();
    const saved = id => page.evaluate(id => __adminFixture.data.menuItems.find(row => row.id === id), id);
    const lines = (kind = 'item') => page.locator(`#${kind}-options .option-line`);
    const save = async () => { await page.locator('#btn-save-item').click(); await page.locator('#item-editor').waitFor({ state: 'hidden' }); };

    // Opening and saving a dish without touching its choices changes nothing in them.
    const before = await saved('tacos');
    await editProduct(page, page.locator('[data-product=tacos]'));
    check(await lines().count() === 2 && (await lines().first().innerText()).includes('Jusqu’à 2'), `${width}: choices and supplements are two lines`);
    await lines().first().click(); await finishOptions(page); await lines().last().click(); await finishOptions(page);
    await page.locator('#input-name').fill('Tacos maison');
    await save();
    assert.deepEqual((await saved('tacos')).mandatoryChoices, before.mandatoryChoices);
    assert.deepEqual((await saved('tacos')).supplements, before.supplements);
    passed += 2;

    // An old dish: its choice reads as optional, and sauces and supplements are copied from the other dish.
    await editProduct(page, page.locator('[data-product=burger]'));
    check((await lines().first().innerText()).includes('Facultatif'), `${width}: an old choice is readable`);
    await page.locator('#item-options .option-add').click();
    check((await dialog.locator('[data-used]').allInnerTexts()).join().includes('Sauces (2 Max)'), `${width}: choices of other dishes are offered`);
    await dialog.locator('[data-used]').filter({ hasText: 'Sauces (2 Max)' }).click();
    check(await dialog.locator('.option-row:not([data-new])').count() === 3, `${width}: a copied choice brings its options`);
    await finishOptions(page);
    await page.locator('#item-options .option-add').click();
    check(!(await dialog.locator('[data-used]').allInnerTexts()).join().includes('Sauces (2 Max)'), `${width}: what the dish already has is not offered again`);
    await dialog.locator('[data-used]').filter({ hasText: 'Frites' }).click();
    await writeOption(page, 'Fromage', 6);
    await finishOptions(page);
    // Asked first, by hand.
    await addOptions(page, 'sizes');
    await dialog.locator('[data-option-action=earlier]').click();
    check((await lines().allInnerTexts())[1].startsWith('Taille'), `${width}: a choice can be asked earlier`);
    // An empty line leaves nothing behind.
    await addOptions(page, 'blank'); await dialog.locator('[data-option-action=back]').click();
    check(await lines().count() === 4, `${width}: an untouched new choice disappears`);
    await save();
    const burger = await saved('burger');
    assert.deepEqual(burger.mandatoryChoices.map(group => [group.title, group.type, group.min, group.max, group.options.length]), [['Goût', 'radio', 0, 1, 2], ['Taille', 'radio', 1, 1, 3], ['Sauces (2 Max)', 'checkbox', 0, 2, 3]]);
    assert.deepEqual(burger.supplements.map(row => [row.name, row.price, row.isAvailable]), [['Frites', 5, true], ['Fromage', 6, true]]);
    check(!burger.mandatoryChoices[2].options.some(row => row.id.startsWith('s-')) && burger.supplements[0].id !== 'x-frites', `${width}: a copy has its own identity`);
    passed += 2;

    // The guests' side reads it as written.
    const guest = await page.evaluate(async item => {
        const { buildCustomizationSteps, choiceRules, selectionIssue, customizationPrice } = await import('/assets/customization.js');
        const steps = buildCustomizationSteps(item), rules = steps.map(choiceRules), pick = (step, ...names) => rules[step].options.filter(row => names.includes(row.name));
        const chosen = [[], pick(1, 'L'), pick(2, 'Biggy', 'Pita'), pick(3, 'Fromage')];
        return { rules: rules.map(rule => [rule.min, rule.max, rule.radio, !!rule.invalid]), missing: selectionIssue(steps[1], []), tooMany: selectionIssue(steps[2], rules[2].options), fine: steps.map((step, index) => selectionIssue(step, chosen[index])).every(issue => !issue), extra: customizationPrice(item, chosen) - Number(item.price) };
    }, burger);
    assert.deepEqual(guest.rules, [[0, 1, true, false], [1, 1, true, false], [0, 2, false, false], [0, 2, false, false]]);
    check(guest.missing && guest.tooMany && guest.fine && Math.abs(guest.extra - 6) < .001, `${width}: guests must choose a size, take two sauces at most and pay for the cheese`);

    // Choices shared by several dishes can be linked, copied and removed.
    await page.evaluate(() => { __adminFixture.data.modifierGroups = [{ id: 'shared', title: 'Boissons', kind: 'choice', type: 'radio', min: 1, max: 1, productIds: [], options: [{ id: 'cola', name: 'Cola', price: 0, isAvailable: true }] }]; __adminFixture.emit(); });
    await editProduct(page, page.locator('[data-product=burger]'));
    await page.locator('#item-options .option-add').click();
    await dialog.locator('[data-attach=shared]').click();
    check((await page.locator('[data-option-shared=shared]').innerText()).includes('Partagé'), `${width}: a shared choice says so`);
    await page.locator('[data-option-shared=shared]').click();
    await dialog.locator('[data-shared-action=detach-group]').click();
    check(await page.locator('[data-option-shared]').count() === 0 && (await lines().allInnerTexts()).join().includes('Boissons'), `${width}: it can become a copy of its own`);
    page.removeAllListeners('dialog'); page.once('dialog', confirm => confirm.accept());
    await page.keyboard.press('Escape');
    await page.locator('#item-editor').waitFor({ state: 'hidden' });

    // The same pages for a promotion, with the choices already written on dishes.
    await show(page, 'promotions');
    await editPromotion(page);
    await page.waitForFunction(() => !document.getElementById('btn-save-promo').disabled);
    await page.locator('#promo-options .option-add').click();
    await offer.locator('[data-used]').filter({ hasText: 'Sauces (2 Max)' }).click();
    await finishOptions(page, 'promo');
    await addOptions(page, 'extras', 'promo');
    await writeOption(page, 'Boisson XL', 7, 'promo');
    await finishOptions(page, 'promo');
    await page.locator('#btn-save-promo').click();
    await page.locator('#promo-editor').waitFor({ state: 'hidden' });
    const promo = await page.evaluate(() => __adminFixture.data.promotions[0]);
    check(promo.mandatoryChoices.at(-1).max === 2 && promo.mandatoryChoices.at(-1).options.length === 3 && promo.supplements.at(-1).name === 'Boisson XL' && promo.supplements.at(-1).price === 7, `${width}: an offer saves its choices and supplements`);
    await page.context().close();
}

// On a computer the options of a choice and the supplements are one list: column names once, even gaps, room around the fields.
async function optionWindows(page, label) {
    const list = (root, row) => page.locator(root).evaluate((el, row) => {
        const box = node => node.getBoundingClientRect(), rows = [...el.querySelectorAll(row)].filter(node => node.checkVisibility());
        const add = el.querySelector('[data-menu-action=add-option],[data-menu-action=add-extra],[onclick*=addPromoSupplementRow]');
        const middle = node => box(node).top + box(node).height / 2;
        return {
            count: rows.length, gaps: rows.slice(1).map((node, i) => Math.round(box(node).top - box(rows[i]).bottom)), add: box(add).top - box(rows.at(-1)).bottom,
            frames: rows.filter(node => parseFloat(getComputedStyle(node).borderTopWidth)).length,
            level: rows.every(node => { const input = node.querySelector('input'); return [...node.querySelectorAll('button,summary,input')].filter(el => el.checkVisibility()).every(el => Math.abs(middle(el) - middle(input)) <= 1); }),
            fits: el.scrollWidth <= el.clientWidth + 1
        };
    }, row);
    const verify = async (root, row, name) => {
        const result = await list(root, row);
        check(result.count > 1 && !result.frames && result.gaps.every(gap => gap === 10) && result.add >= 16 && result.level && result.fits, `${label}: ${name} is one even list (${JSON.stringify(result)})`);
    };
    await show(page, 'menu');
    await editProduct(page, page.locator('[data-product=tacos]'));
    await page.locator('#item-editor [data-tab=extras]').click();
    while (await page.locator('#container-supplements .menu-option-row').count() < 2) await page.locator('#item-editor [data-menu-action=add-extra]').click();
    await verify('#item-editor [data-editor-panel=extras]', '.menu-option-row', 'Suppléments');
    check(await page.locator('[data-editor-panel=extras] .menu-option-head').isVisible(), `${label}: the columns of the supplements are named`);
    await page.locator('#item-editor [data-tab=choices]').click();
    if (!await page.locator('#container-choices .menu-choice-group').count()) await page.locator('#item-editor [data-menu-action=add-choice]').click();
    while (await page.locator('#container-choices .menu-choice-group').first().locator('.menu-option-row').count() < 2) await page.locator('#container-choices [data-menu-action=add-option]').first().click();
    const group = page.locator('#container-choices .menu-choice-group').first();
    await verify('#container-choices .menu-choice-group >> nth=0', '.menu-option-row', 'a choice');
    check(await group.evaluate(el => el.querySelector('legend').getBoundingClientRect().top - el.getBoundingClientRect().top >= 12), `${label}: the title of a choice is inside its card`);
    await page.evaluate(() => document.getElementById('item-editor').close());
    await show(page, 'promotions');
    await editPromotion(page);
    await page.evaluate(() => switchPromoTab('supplements'));
    while (await page.locator('#promo-container-supplements .promo-choice-option').count() < 2) await page.locator('#promo-panel-supplements').locator('[onclick*=addPromoSupplementRow]').click();
    await verify('#promo-panel-supplements', '.promo-choice-option', 'the supplements of an offer');
}
async function layouts(width) {
    for (const look of ['theme=bigtac', 'theme=charbon-light', 'theme=charbon']) {
        const page = await open(width, look);
        for (const language of ['fr', 'ar']) {
            await page.evaluate(language => setAppLanguage(language), language);
            for (const view of ['overview', 'orders', 'menu', 'promotions', 'drivers', 'settings']) {
                await show(page, view);
                const root = page.locator(`#view-${view}`);
                await root.waitFor();
                const result = await root.evaluate(el => {
                    const seen = node => node.checkVisibility() && node.getBoundingClientRect().width > 1;
                    const small = [...el.querySelectorAll('*')].filter(node => seen(node) && [...node.childNodes].some(child => child.nodeType === 3 && child.data.trim()) && parseFloat(getComputedStyle(node).fontSize) > 0 && parseFloat(getComputedStyle(node).fontSize) < 12);
                    const titles = [...el.querySelectorAll('h2')].filter(seen).map(node => parseFloat(getComputedStyle(node).fontSize));
                    const others = [...el.querySelectorAll('h3,h4')].filter(seen).map(node => parseFloat(getComputedStyle(node).fontSize));
                    return { fits: document.documentElement.scrollWidth <= innerWidth && el.scrollWidth <= el.clientWidth + 1, small: small.map(node => node.className + ':' + node.textContent.trim().slice(0, 20)), clear: titles.length === 1 && others.every(size => size < titles[0]) };
                });
                const label = `${width}/${look}/${language}/${view}`;
                check(result.fits, `${label}: fits`);
                check(!result.small.length, `${label}: no text under 12 px (${result.small})`);
                check(result.clear, `${label}: one page title, larger than every other title`);
            }
        }
        if (isPhone(page)) {
            const [red] = await page.locator('#admin-bottom-nav').evaluate(el => getComputedStyle(el).backgroundColor.match(/[\d.]+/g).map(Number));
            check(look === 'theme=charbon' ? red < 40 : red > 235, `${width}/${look}: the bottom bar is light by day and dark by night`);
            // One level of groups: a field inside a group has no frame of its own.
            await show(page, 'menu');
            await editProduct(page, page.locator('[data-product=tacos]'));
            const frames = await page.locator('#item-form .editor-basics').evaluate(el => [...el.querySelectorAll('input:not([type=file]),select,textarea')].map(node => getComputedStyle(node)).filter(style => parseFloat(style.borderTopWidth) || style.boxShadow !== 'none').length);
            check(!frames && await page.locator('#item-form .editor-basics').evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth) === 1), `${width}/${look}: fields are rows of one group`);
        } else {
            await show(page, 'settings');
            check(await page.locator('[data-jump-section]').first().isVisible() && await page.locator('#restaurant-restaurantName').isVisible(), `${width}/${look}: Settings keeps its list beside the form`);
            check(!await page.locator('.phone-options:visible').count(), `${width}/${look}: nothing hides behind "···" on a computer`);
            await optionWindows(page, `${width}/${look}`);
        }
        await page.context().close();
    }
}
try {
    await Promise.all([phoneFunctions(320), phoneFunctions(390), options(320), options(390), layouts(360), layouts(1440)]);
    assert.deepEqual(errors, []);
    console.log(`${passed} simpler Admin checks passed: phone paths, choices and supplements at 320 and 390 px, both themes in French and Arabic at 360 and 1440 px`);
} finally {
    await browser.close(); admin.server.close();
}
