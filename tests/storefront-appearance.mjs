import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { foreground, glovoURL, GLOVO_LISTING, siteTheme, storefrontAppearance, storefrontAppearanceIssue } from '../assets/storefront-appearance.js';
import { startAdminFixtureServer } from './fixtures/admin-server.mjs';
import { startFixtureServer } from './fixtures/server.mjs';
import { openSiteEditor } from './fixtures/phone-admin.mjs';

assert.equal(glovoURL(GLOVO_LISTING), GLOVO_LISTING);
for (const invalid of ['javascript:alert(1)', 'http://glovoapp.com/x', 'https://glovoapp.com.example.test/x', 'https://glovoapp.com@evil.test/x', 'https://glovoapp.com:1234/x']) {
    assert.equal(glovoURL(invalid), '');
}
assert.equal(foreground('#000000'), '#ffffff');
assert.equal(foreground('#ffffff'), '#000000');
// Themes: BIGTAC light stays the default with no palette of its own; dark presets fill the roles saved colours leave empty.
assert.equal(storefrontAppearance({}).theme, 'bigtac');
assert.equal(storefrontAppearance({storefront:{theme:'neon'}}).theme, 'bigtac');
assert.deepEqual(siteTheme({}), {id:'bigtac', mode:'light', palette:{accent:'', background:'', surface:'', hero:'', footer:'', glovo:''}});
const charcoal = siteTheme({storefront:{theme:'charbon', palette:{accent:'#3159ac'}}});
assert.equal(charcoal.mode, 'dark');
assert.equal(charcoal.palette.accent, '#3159ac', 'A saved colour overrides the theme colour');
assert.equal(charcoal.palette.background, '#141416');
assert.equal(storefrontAppearanceIssue({...storefrontAppearance({}), theme:'neon'}), 'Thème inconnu.');
assert.equal(storefrontAppearanceIssue(storefrontAppearance({storefront:{theme:'charbon'}})), '');

const admin = await startAdminFixtureServer();
const store = await startFixtureServer();
const browser = await chromium.launch();
const errors = [];
let production = 0;
const contexts = [];
const heroFile = fileURLToPath(new URL('../assets/tacos-campaign.jpg', import.meta.url));
async function visit(url, width) {
    const context = await browser.newContext({viewport:{width,height:900}, reducedMotion:'reduce'});
    contexts.push(context);
    await context.route(/firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|gstatic\.com\/firebasejs/, route => {
        production++;
        return route.abort();
    });
    await context.route('https://api.cloudinary.com/**', route => route.fulfill({
        contentType:'application/json', body:JSON.stringify({secure_url:'https://example.test/hero.webp'})
    }));
    await context.route('https://example.test/hero.jpg', route => route.fulfill({ path:heroFile, contentType:'image/jpeg'}));
    await context.route('https://example.test/hero.webp', route => route.fulfill({ path:heroFile, contentType:'image/jpeg'}));
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url, {waitUntil:'domcontentloaded'});
    return page;
}

try {
    for (const width of [320, 390, 1440]) {
        const page = await visit(store.url + '/index.html?scenario=closed', width);
        await page.locator('#hero-photo[src]').waitFor();
        const copy = await page.locator('.hero-message').boundingBox();
        const cta = await page.locator('.intro-cta').boundingBox();
        const panel = await page.locator('.restaurant-intro__copy').boundingBox();
        assert(await page.locator('html').evaluate(el => el.scrollWidth <= innerWidth));
        if (width < 700) {
            assert(cta.y >= copy.y + copy.height, 'Hero button sits under the title');
            assert(cta.width >= panel.width * .8, 'Hero button uses the full width');
            for (const label of await page.locator('.hero-links a:not([hidden]) span').all()) {
                assert((await label.boundingBox()).height < 30, 'Hero button labels stay on one line');
            }
            assert.equal(await page.locator('.intro-cta').evaluate(el => getComputedStyle(el).textAlign), 'center');
        } else {
            assert(await page.locator('.hero-lead').evaluate(el => parseFloat(getComputedStyle(el).fontSize)) >= 88);
            assert(cta.height >= 60);
        }
        await page.context().close();
    }
    for (const width of [320, 390, 768, 1440]) {
        const page = await visit(admin.url + '/admin.html#settings', width);
        await openSiteEditor(page);
        const dialog = page.locator('#storefront-editor');
        const frame = dialog.frameLocator('iframe');
        await frame.locator('[data-glovo-placement="hero"]').waitFor();
        assert.equal(await frame.locator('[data-glovo-placement="hero"]').getAttribute('href'), null);
        assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth));
        await dialog.locator('#site-color-accent').fill('#3159ac');
        await dialog.getByText('Photo et texte du bandeau', {exact:true}).click();
        await dialog.locator('[name="heroLead"]').fill('Une nouvelle accroche');
        assert.equal(await frame.locator('.hero-lead').textContent(), 'Une nouvelle accroche');
        assert.equal(await frame.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--app-accent').trim()), '#3159ac');
        assert.equal(await page.evaluate(() => __adminFixture.writes.length), 0);
        if (process.env.BIGTAC_APPEARANCE_SCREENSHOTS) {
            if (width < 800) await dialog.locator('#jump-storefront-preview').click();
            await dialog.screenshot({path:join(process.env.BIGTAC_APPEARANCE_SCREENSHOTS, `bigtac-appearance-${width}.png`)});
        }
        await page.context().close();
    }
    const page = await visit(admin.url + '/admin.html?role=manager#settings', 1366);
    await page.locator('#edit-storefront').click();
    const dialog = page.locator('#storefront-editor');
    const frame = dialog.frameLocator('iframe');
    await frame.locator('[data-glovo-placement="hero"]').waitFor();
    await dialog.locator('#site-color-accent').fill('#3159ac');
    await dialog.locator('#site-color-background').fill('#edf7fa');
    await dialog.locator('#site-color-surface').fill('#f4f1fb');
    assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--admin-primary').trim()), '#b8410e', 'Admin keeps the saved palette while previewing a draft');
    await dialog.getByText('Glovo', {exact:true}).click();
    await dialog.locator('[name="glovoUrl"]').fill('https://glovoapp.com.example.test/x');
    await dialog.locator('button[type=submit]').click();
    assert.match(await dialog.locator('#storefront-editor-status').innerText(), /glovoapp.com/);
    assert.equal(await page.evaluate(() => __adminFixture.writes.length), 0);
    await dialog.locator('[name="glovoUrl"]').fill(GLOVO_LISTING);
    await dialog.locator('[name="glovoPlacement"]').selectOption('both');
    await dialog.locator('[name="glovoLabel"]').fill('Livraison via Glovo');
    assert.equal(await frame.locator('[data-glovo-placement="footer"] [data-glovo-label]').textContent(), 'Livraison via Glovo');
    await dialog.getByText('Photo et texte du bandeau', {exact:true}).click();
    await dialog.locator('[name="heroLead"]').fill('À table');
    await dialog.locator('[name="heroClosedCta"]').fill('Découvrir la carte');
    await dialog.locator('#storefront-preview-closed').check();
    assert.equal(await frame.locator('.intro-cta span:first-child').innerText(), 'Découvrir la carte');
    await dialog.locator('[name="heroFile"]').setInputFiles(heroFile);
    await frame.locator('#hero-photo[src^="blob:"]').waitFor();
    await dialog.locator('[name="locale"]').selectOption('ar');
    await dialog.locator('[name="heroLead"]').fill('اكتشف قائمتنا');
    assert.equal(await frame.locator('html').getAttribute('dir'), 'rtl');
    assert.equal(await frame.locator('.hero-lead').innerText(), 'اكتشف قائمتنا');
    await dialog.locator('#storefront-preview-dark').check();
    assert.match(await frame.locator('html').getAttribute('class'), /\bdark\b/);
    await dialog.locator('#storefront-preview-device').selectOption('desktop');
    assert.equal(await frame.locator('html').evaluate(el => el.clientWidth), 1200);
    await dialog.getByText('Navigation, carte et pied de page', {exact:true}).click();
    await dialog.locator('[name="showPopular"]').uncheck();
    assert(await frame.locator('#popular').isHidden());
    await dialog.locator('button[type=submit]').click();
    await dialog.getByText('Vitrine enregistrée.', {exact:true}).waitFor();
    const saved = await page.evaluate(() => __adminFixture.data.settings.find(row => row.id === 'config').storefront);
    assert.equal(saved.copy.fr.heroLead, 'À table');
    assert.equal(saved.copy.ar.heroLead, 'اكتشف قائمتنا');
    assert.equal(saved.heroImage, 'https://example.test/hero.webp');
    assert.equal(saved.showPopular, false);
    assert.equal(saved.glovo.placement, 'both');
    assert.equal(saved.palette.accent, '#3159ac');
    const adminButton = page.locator('#edit-storefront');
    assert.equal(await adminButton.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(244, 241, 251)');
    assert.equal(await page.locator('#views-container').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(237, 247, 250)');
    assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--admin-primary').trim()), '#3159ac');
    await page.evaluate(() => {
        const config = __adminFixture.data.settings[0];
        config.storefront.palette.accent = '#f8e36a';
        __adminFixture.emit();
    });
    assert.equal(await page.locator('#admin-desktop-nav [aria-current]').evaluate(el => getComputedStyle(el).color), 'rgb(0, 0, 0)');
    await dialog.locator('#site-color-accent').fill('#235f54');
    await page.evaluate(() => {
        __adminFixture.data.settings[0].address = 'Réglage modifié en parallèle';
        __adminFixture.emit();
    });
    await dialog.getByText(/Les réglages ont changé/).waitFor();
    assert(await dialog.locator('button[type=submit]').isDisabled());

    const customer = await visit(store.url + '/index.html', 390);
    const glovo = customer.locator('[data-glovo-placement="hero"]');
    await glovo.waitFor();
    assert.equal(await glovo.getAttribute('href'), GLOVO_LISTING);
    await customer.evaluate(config => {__fixture.settings.storefront = config; __fixture.emitSettings();}, saved);
    assert.equal(await customer.locator('.hero-lead').textContent(), 'À table');
    assert(await customer.locator('#popular').isHidden());
    assert.equal(await customer.locator('#hero-photo').getAttribute('src'), saved.heroImage);
    assert.equal(await customer.locator('body').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(237, 247, 250)');
    assert.equal(await customer.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--app-accent').trim()), '#3159ac');
    assert.equal(await customer.locator('[data-glovo-placement="footer"] [data-glovo-label]').textContent(), 'Livraison via Glovo');
    await customer.evaluate(() => setAppLanguage('ar'));
    assert.equal(await customer.locator('.hero-lead').textContent(), 'اكتشف قائمتنا');
    await customer.evaluate(() => {__fixture.settings.storefront.glovo.enabled = false; __fixture.emitSettings();});
    assert(await glovo.isHidden());
    assert.equal(await glovo.getAttribute('href'), null);
    assert.equal(await customer.evaluate(() => __fixture.orders.length), 0);

    const delayed = await visit(store.url + '/index.html?scenario=settings-wait', 390);
    for (let entry = 0; entry < 2; entry++) {
        await delayed.waitForFunction(() => __fixture.settingsListeners.size === 1);
        await delayed.waitForTimeout(1100);
        assert(await delayed.locator('#storefront-startup').isVisible(), 'Slow config shows a neutral loading state');
        assert(await delayed.locator('#app-shell').isHidden(), 'Cached branding stays hidden');
        assert.equal(await delayed.locator('#hero-photo').getAttribute('src'), null);
        assert.equal(await delayed.title(), 'Carte du restaurant');
        await delayed.evaluate(config => {
            __fixture.settings.restaurantName = 'Maison Démo';
            __fixture.settings.storefront = config;
            __fixture.emitSettings();
        }, saved);
        await delayed.locator('#app-shell').waitFor();
        assert.equal(await delayed.locator('#store-brand-name').textContent(), 'Maison Démo');
        assert.equal(await delayed.locator('.hero-lead').textContent(), 'À table');
        assert.equal(await delayed.locator('#hero-photo').getAttribute('src'), saved.heroImage);
        assert(await delayed.locator('#storefront-startup').isHidden());
        if (entry === 0) await delayed.reload({waitUntil:'domcontentloaded'});
    }
    // Charbon defaults to dark and remembers the visitor's local mode.
    // BIGTAC classique restores the customer's own light/dark choice and the classic layout.
    const themed = await visit(store.url + '/index.html', 390);
    await themed.locator('#app-shell').waitFor();
    assert.doesNotMatch(await themed.locator('html').getAttribute('class'), /\bdark\b/);
    assert(await themed.locator('.theme-tabbar').isHidden(), 'Charbon-only elements stay hidden in the classic theme');
    await themed.evaluate(() => {__fixture.settings.storefront = {theme:'charbon'}; __fixture.emitSettings();});
    assert.match(await themed.locator('html').getAttribute('class'), /\bdark\b/);
    assert.equal(await themed.locator('html').getAttribute('data-site-theme'), 'charbon');
    const toggle = themed.locator('#btnDarkMode');
    await toggle.click();
    assert.equal(await themed.locator('html').getAttribute('data-site-mode'), 'light');
    assert.equal(await themed.locator('body').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(245, 244, 241)');
    await themed.goto(store.url + '/index.html?theme=charbon');
    await themed.locator('#app-shell').waitFor();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false', 'Light preference survives a fresh page load');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    assert(await themed.locator('.theme-tabbar').isVisible(), 'Phones get the bottom tab bar');
    // The hero shows the dish on phones too, and fills the screen down to the tab bar.
    await themed.locator('#hero[data-cutout="true"]').waitFor();
    assert.match(await themed.locator('#hero-photo').getAttribute('src'), /hero-dish\.webp$/, 'Without a saved photo, Charbon shows its own dish');
    assert(await themed.evaluate(() => Math.abs(document.getElementById('hero').getBoundingClientRect().bottom - document.querySelector('.theme-tabbar').getBoundingClientRect().top) <= 2), 'The hero ends at the tab bar on phones');
    const title = () => themed.evaluate(() => {
        const name = document.getElementById('hero-brand'), box = name.getBoundingClientRect();
        return {inside:box.left >= 0 && box.right <= innerWidth, size:parseFloat(getComputedStyle(name).fontSize)};
    });
    const shortTitle = await title();
    await themed.evaluate(() => {__fixture.settings.restaurantName = 'Le Comptoir des Saveurs de Fès'; __fixture.emitSettings();});
    const longTitle = await title();
    assert(shortTitle.inside && longTitle.inside, 'Short and long names stay inside the page');
    assert(longTitle.size < shortTitle.size && longTitle.size >= 34, 'A long name is smaller but stays large');
    await themed.evaluate(() => {delete __fixture.settings.restaurantName; __fixture.emitSettings();});
    assert.equal(await themed.locator('body').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(29, 29, 31)');
    assert.equal(await themed.locator('meta[name="theme-color"]').getAttribute('content'), '#141416');
    assert.equal(await themed.locator('#menuContent .product-card__choose').first().evaluate(el => getComputedStyle(el).borderRadius), '50%');
    assert(await themed.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    // Photos (JPEG) stay framed; a single clear button in search; the cart label fits on one line.
    await themed.locator('#menuContent .product-card[data-cutout="false"]').first().waitFor({state:'attached'});
    assert.equal(await themed.locator('#menuContent .product-card__media').first().evaluate(el => getComputedStyle(el).borderRadius), '16px');
    assert(await themed.evaluate(() => [...document.styleSheets].filter(sheet => sheet.href?.startsWith(location.origin)).some(sheet => [...sheet.cssRules].some(rule =>
        rule.selectorText?.includes('#menuSearch::-webkit-search-cancel-button') && rule.style.display === 'none'))), 'Only the app’s own clear button shows');
    await themed.locator('#menuContent .product-card__choose').first().click();
    await themed.locator('#addItemModal .add-to-cart-icon').waitFor();
    assert.equal(await themed.locator('#addToCartLabel').evaluate(el => getComputedStyle(el).whiteSpace), 'nowrap');
    assert.equal(await themed.locator('#addItemModal .modal-panel').evaluate(el => { el.focus(); return getComputedStyle(el).outlineStyle; }), 'none');
    await themed.evaluate(() => closeAddItemModal());
    // A product photo that fails falls back every time, not only for the first product opened.
    const brokenNames = await themed.evaluate(() => {
        const rows = __fixture.menuItems.filter(item => item.isVisible !== false).slice(0, 2);
        rows.forEach(item => { item.imageUrl = 'assets/missing-photo.jpg'; });
        __fixture.emitCatalog();
        return rows.map(item => item.name);
    });
    for (const name of brokenNames) {
        await themed.getByRole('button', {name:`Choisir ${name}`}).first().click();
        await themed.waitForFunction(() => {
            const image = document.getElementById('modalItemImage');
            return image.complete && image.naturalWidth > 0 && !image.currentSrc.endsWith('missing-photo.jpg');
        });
        await themed.evaluate(() => closeAddItemModal());
    }
    await themed.setViewportSize({width:1366, height:900});
    assert(await themed.locator('.theme-tabbar').isHidden(), 'Desktop has no tab bar');
    await themed.evaluate(() => {__fixture.settings.storefront.heroImage = 'https://example.test/hero.jpg'; __fixture.emitSettings();});
    await themed.locator('#hero[data-cutout="false"]:not([data-house-dish])').waitFor({state:'attached'});
    assert(await themed.evaluate(() => Math.abs(document.getElementById('hero').getBoundingClientRect().bottom + scrollY - innerHeight) <= 2), 'The hero fills the screen on desktop');
    assert.equal(await themed.locator('#hero-photo').evaluate(el => getComputedStyle(el).objectFit), 'cover', 'The owner’s photo fills the hero');
    assert.equal(await themed.locator('#hero-photo').evaluate(el => el.getBoundingClientRect().width - el.closest('#hero').getBoundingClientRect().width), 0);
    assert.equal(await themed.locator('#stickyFilterBar').evaluate(el => getComputedStyle(el).clipPath.startsWith('inset')), true, 'The sticky bar spans the page');
    // A cut-out on a transparent background is shown whole beside the text.
    await themed.evaluate(() => {
        const canvas = Object.assign(document.createElement('canvas'), {width:200, height:200});
        const draw = canvas.getContext('2d');
        draw.fillStyle = '#d58a32'; draw.beginPath(); draw.arc(100, 105, 70, 0, Math.PI * 2); draw.fill();
        document.getElementById('hero-photo').src = canvas.toDataURL('image/png');
    });
    await themed.locator('#hero[data-cutout="true"]').waitFor({state:'attached'});
    assert.equal(await themed.locator('#hero-photo').evaluate(el => getComputedStyle(el).objectFit), 'contain');
    assert.equal(await themed.locator('.intro-cta').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(225, 29, 56)');
    assert(await themed.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await themed.evaluate(() => {__fixture.settings.storefront = {theme:'bigtac'}; __fixture.emitSettings();});
    assert.doesNotMatch(await themed.locator('html').getAttribute('class'), /\bdark\b/);
    assert(await themed.locator('#btnDarkMode').isVisible());
    assert(await themed.locator('#btnThemeSearch').isHidden());

    // Admin follows the saved theme: Charbon brings the rail and glass cards; BIGTAC classique restores the light workspace.
    const studio = await visit(admin.url + '/admin.html#orders', 1366);
    await studio.locator('#view-orders .order-card').first().waitFor();
    const paper = () => studio.locator('#view-orders .order-card').first().evaluate(el => getComputedStyle(el).backgroundColor);
    const rail = () => studio.locator('.admin-sidebar').evaluate(el => Math.round(el.getBoundingClientRect().width));
    assert.equal(await paper(), 'rgb(255, 253, 249)', 'Classique cards are cream paper');
    const classicRail = await rail();
    await studio.evaluate(() => {__adminFixture.data.settings[0].storefront = {theme:'charbon'}; __adminFixture.emit();});
    assert.equal(await studio.locator('html').getAttribute('data-site-mode'), 'dark');
    assert.equal(await studio.locator('html').getAttribute('data-site-theme'), 'charbon');
    assert.equal(await rail(), 112, 'Charbon uses the slim rail');
    assert.equal(await studio.locator('.admin-body').evaluate(el => getComputedStyle(el).color), 'rgb(244, 244, 243)');
    assert.equal(await studio.locator('#view-orders .order-card').first().evaluate(el => getComputedStyle(el).borderTopWidth), '1px');
    await studio.evaluate(() => {__adminFixture.data.settings[0].storefront = {theme:'bigtac'}; __adminFixture.emit();});
    assert.equal(await studio.locator('html').getAttribute('data-site-mode'), 'light');
    assert.equal(await paper(), 'rgb(255, 253, 249)', 'Classique cards are cream paper');
    assert.equal(await rail(), classicRail, 'The classic sidebar returns unchanged');

    // The editor's theme choice resets saved colours to the theme's own and previews its default mode.
    const chooser = await visit(admin.url + '/admin.html#settings', 1366);
    await chooser.locator('#edit-storefront').click();
    const themeDialog = chooser.locator('#storefront-editor');
    await themeDialog.frameLocator('iframe').locator('#hero-photo').waitFor();
    await themeDialog.locator('#site-color-accent').fill('#3159ac');
    await themeDialog.getByText('Charbon', {exact:true}).click();
    assert.equal(await themeDialog.locator('#site-color-accent').inputValue(), '');
    assert.equal(await themeDialog.locator('#site-color-accent').getAttribute('placeholder'), '#e11d38');
    assert(await themeDialog.locator('#storefront-preview-dark').isChecked());
    assert(await themeDialog.locator('#storefront-preview-dark').isEnabled());
    assert.match(await themeDialog.frameLocator('iframe').locator('html').getAttribute('class'), /\bdark\b/);
    assert.equal(await themeDialog.frameLocator('iframe').locator('html').getAttribute('data-site-theme'), 'charbon');
    await themeDialog.locator('button[type=submit]').click();
    await themeDialog.getByText('Vitrine enregistrée.', {exact:true}).waitFor();
    assert.equal(await chooser.evaluate(() => __adminFixture.data.settings[0].storefront.theme), 'charbon');
    assert.equal(await chooser.locator('html').getAttribute('data-site-mode'), 'dark');

    assert.equal(await themeDialog.locator('[name=theme]').count(), 2);
    await themeDialog.locator('[name=startMode]').selectOption('light');
    const previewRoot = themeDialog.frameLocator('iframe').locator('html');
    assert.equal(await previewRoot.getAttribute('data-site-mode'), 'light');
    await themeDialog.locator('#storefront-preview-dark').check();
    assert.equal(await previewRoot.getAttribute('data-site-mode'), 'dark');
    await themeDialog.locator('button[type=submit]').click();
    await themeDialog.getByText('Vitrine enregistrée.', {exact:true}).waitFor();
    assert.equal(await chooser.evaluate(() => __adminFixture.data.settings[0].storefront.theme), 'charbon-light');
    assert.equal(await chooser.locator('html').getAttribute('data-site-mode'), 'light');
    await themeDialog.evaluate(el => el.close());
    await chooser.locator('#admin-mode-toggle').click();
    assert.equal(await chooser.locator('html').getAttribute('data-site-mode'), 'dark');
    assert.equal(await chooser.evaluate(() => __adminFixture.data.settings[0].storefront.theme), 'charbon-light');

    await chooser.locator('#edit-storefront').click();
    await themeDialog.locator('[name=startMode]').selectOption('auto');
    await themeDialog.locator('button[type=submit]').click();
    await themeDialog.getByText('Vitrine enregistrée.', {exact:true}).waitFor();
    assert.deepEqual(await chooser.evaluate(() => {
        const {theme, followDevice} = __adminFixture.data.settings[0].storefront;
        return [theme, followDevice];
    }), ['charbon', true]);
    assert.equal(await chooser.locator('html').getAttribute('data-site-mode'), 'light');
    await chooser.emulateMedia({colorScheme:'dark'});
    await chooser.evaluate(() => __adminFixture.emit());
    await chooser.waitForFunction(() => document.documentElement.dataset.siteMode === 'dark');

    for (const width of [320, 390, 768, 1366]) {
        const view = await visit(store.url + '/index.html?theme=charbon-light', width);
        await view.locator('#promotionsGrid article').first().waitFor();
        assert.equal(await view.locator('html').getAttribute('data-site-mode'), 'light');
        assert(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const action = view.locator('#promotionsGrid .product-card__choose').first();
        assert((await action.boundingBox()).height >= 44);
        await view.evaluate(() => setAppLanguage('ar'));
        await action.click();
        await view.locator('#addItemModal').waitFor();
        await view.context().close();
    }

    const unavailable = await visit(store.url + '/index.html?scenario=settings-error', 390);
    await unavailable.locator('#storefront-startup-retry').waitFor();
    assert(await unavailable.locator('#app-shell').isHidden(), 'A failed configuration read stays neutral and offers retry');
    assert.equal(production, 0);
    assert.deepEqual(errors, []);
    console.log('PASS storefront appearance: Glovo defaults and validation, live preview, four widths, photo upload, translations, persisted storefront and light/dark restaurant themes.');
} finally {
    for (const context of contexts) await context.close();
    await browser.close();
    await Promise.all([new Promise(resolve => admin.server.close(resolve)), new Promise(resolve => store.server.close(resolve))]);
}
