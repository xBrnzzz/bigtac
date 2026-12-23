import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startFixtureServer } from './fixtures/server.mjs';
import { startAdminFixtureServer } from './fixtures/admin-server.mjs';

// Order cards of very different heights never cover each other, and the dot of the active category
// stays beside its word in Arabic. Fixture database only.
const store = await startFixtureServer(), admin = await startAdminFixtureServer();
const browser = await chromium.launch();
let passed = 0;
const check = (value, message) => { assert.ok(value, message); passed++; };
async function visit(address, width, height, language) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.route(/(firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|gstatic\.com\/firebasejs)/, route => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => assert.fail(error.message));
    await page.goto(address, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof setAppLanguage === 'function');
    if (language) await page.evaluate(language => setAppLanguage(language), language);
    return page;
}
async function openAdmin(query, width, height, language) {
    const page = await visit(`${admin.url}/admin.html?orders=analysis&menu=rich&${query}`, width, height, language);
    await page.waitForFunction(() => typeof switchView === 'function' && !document.getElementById('admin-app').hidden);
    return page;
}
// Seven orders per step: short, long, with notes, just received and weeks old.
const fillOrders = () => {
    const data = __adminFixture.data, base = data.orders[0];
    const time = minutes => ({ seconds: Math.floor(Date.now() / 1000 - minutes * 60), toDate() { return new Date(this.seconds * 1000); }, toMillis() { return this.seconds * 1000; } });
    const items = count => Array.from({ length: count }, (_, i) => ({ name: 'Tacos Cordon-bleu maxi gratiné', qty: i + 1, price: 20, note: i ? 'Sans oignon, sauce à part' : '', options: [{ name: 'XL' }, { name: 'Pili pili' }] }));
    const kinds = [['livraison', 'b', 1, 71875], ['livraison', 'g', 1, 71873], ['livraison', 'Deuxième étage à gauche après la pharmacie, appeler avant de monter', 5, 71307], ['emporter', '', 1, 1], ['sur_place', '', 2, 30], ['livraison', 'x', 3, 1500], ['emporter', 'y', 1, 12]];
    data.orders = ['pending', 'confirmed', 'en_livraison'].flatMap(status => kinds.map(([type, note, count, age], i) => ({ ...base, id: `${status}-${i}`, shortId: `T${i}`, status, type, createdAt: time(age), customer: { name: 'Client démo', phone: '0600000000', address: '12 rue démo', note }, items: items(count), total: 54 })));
    __adminFixture.emit(); switchView('orders');
};
const layoutProblems = () => {
    const cards = [...document.querySelectorAll('#view-orders .order-card')].filter(card => card.offsetParent && card.offsetHeight), problems = [];
    const boxes = cards.map(card => card.getBoundingClientRect());
    if (document.getElementById('view-orders').dataset.kitchen !== 'true' && document.querySelector('.orders-tabs').offsetHeight < 40) problems.push('tabs are squeezed');
    if (cards.length < 7) problems.push(`only ${cards.length} cards`);
    cards.forEach((card, i) => {
        if (card.querySelector('.order-actions').getBoundingClientRect().bottom > boxes[i].bottom + 1) problems.push(`card ${i} is cut`);
        for (let j = i + 1; j < cards.length; j++) if (Math.min(boxes[i].right, boxes[j].right) - Math.max(boxes[i].left, boxes[j].left) > 2 && Math.min(boxes[i].bottom, boxes[j].bottom) - Math.max(boxes[i].top, boxes[j].top) > 2) problems.push(`cards ${i} and ${j} overlap`);
    });
    return problems.join(', ');
};
const dotClear = selector => {
    const button = document.querySelector(selector), dot = getComputedStyle(button, '::before'), box = button.getBoundingClientRect(), range = document.createRange();
    range.selectNodeContents(button);
    return box.right - range.getBoundingClientRect().right >= parseFloat(dot.insetInlineStart) + parseFloat(dot.width) + 2;
};
try {
    for (const theme of ['', 'theme=charbon-light']) for (const [width, height] of [[390, 844], [768, 1024], [1280, 700], [1535, 745]]) {
        const page = await openAdmin(theme, width, height);
        await page.evaluate(fillOrders);
        for (const button of ['mtab-all', 'mtab-pending', 'mtab-confirmed', 'mtab-delivery', 'orders-mode-kitchen']) {
            await page.evaluate(id => document.getElementById(id).click(), button);
            const problems = await page.evaluate(layoutProblems);
            check(!problems, `${theme || 'classic'} ${width} ${button}: ${problems}`);
        }
        await page.context().close();
    }
    for (const width of [390, 1280]) {
        const page = await openAdmin('theme=charbon-light', width, 800, 'ar');
        await page.evaluate(() => { switchView('orders'); document.getElementById('mtab-confirmed').click(); });
        check(await page.evaluate(dotClear, '.orders-tabs button[aria-pressed=true]'), `${width}: Arabic dot beside the active order tab`);
        await page.evaluate(() => switchView('menu'));
        check(await page.evaluate(dotClear, '.menu-category-chips button[aria-pressed=true]'), `${width}: Arabic dot beside the active Admin category`);
        await page.context().close();
        const shop = await visit(`${store.url}/?theme=charbon-light`, width, 800, 'ar');
        await shop.locator('.filter-btn-pill').nth(1).click();
        await shop.locator('.filter-btn-pill[aria-current=true]').waitFor();
        check(await shop.evaluate(dotClear, '.filter-btn-pill[aria-current=true]'), `${width}: Arabic dot beside the active customer category`);
        await shop.context().close();
    }
    console.log(`${passed} order layout checks passed`);
} finally {
    await browser.close(); store.server.close(); admin.server.close();
}
