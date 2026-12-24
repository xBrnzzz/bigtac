// The Admin on phones: one title, one main button, one row of choices, then the work itself.
// Everything used less often waits behind "···", and Settings opens one subject at a time.
// Every row here presses the button that already exists, so no action has a second copy.
import { icon } from './admin-icons.js';
import { setUiText, uiMarkup, uiText } from './i18n.js';

const $ = id => document.getElementById(id);
const press = target => (typeof target === 'string' ? document.querySelector(target) : target)?.click();

/* ---------- The sheet behind "···" ---------- */
let sheetDialog = null, rows = [];
function sheet() {
    if (sheetDialog) return sheetDialog;
    sheetDialog = document.createElement('dialog');
    sheetDialog.id = 'phone-sheet'; sheetDialog.className = 'phone-sheet'; sheetDialog.setAttribute('aria-labelledby', 'phone-sheet-title');
    sheetDialog.innerHTML = `<header><h2 id="phone-sheet-title" tabindex="-1" autofocus></h2><button type="button" class="phone-close" aria-label="${uiText('Fermer')}" data-ui-aria-label="Fermer">${icon('x')}</button></header><div class="phone-rows"></div>`;
    $('admin-app').append(sheetDialog);
    sheetDialog.addEventListener('click', event => {
        if (event.target === sheetDialog || event.target.closest('.phone-close')) return sheetDialog.close();
        const row = event.target.closest('[data-row]');
        if (!row) return;
        sheetDialog.close();
        rows[row.dataset.row][2]();
    });
    return sheetDialog;
}
export function openSheet(title, entries) {
    rows = entries.filter(Boolean);
    const dialog = sheet();
    setUiText($('phone-sheet-title'), title);
    dialog.querySelector('.phone-rows').innerHTML = rows.map(([glyph, label, , hint, state], index) =>
        `<button type="button" class="phone-row" data-row="${index}" ${state === 'danger' ? 'data-danger' : ''} ${state === 'off' ? 'disabled' : ''}>${icon(glyph)}<span><strong>${uiMarkup(label)}</strong>${hint ? `<small>${uiMarkup(hint)}</small>` : ''}</span></button>`).join('');
    dialog.showModal();
}

export function mountPhoneAdmin() {
    const phone = matchMedia('(max-width:767px)');
    const optionsButton = (id, label) => `<button type="button" id="${id}" class="phone-options" aria-haspopup="dialog" aria-label="${uiText(label)}" data-ui-aria-label="${label}">${icon('more')}</button>`;

    sheet();

    /* ---------- Menu ---------- */
    const menu = $('view-menu'), grid = $('items-grid'), more = selector => menu.querySelector(`[data-menu-action="${selector}"]`);
    menu.querySelector('.menu-heading-actions').insertAdjacentHTML('afterbegin', optionsButton('menu-options', 'Options du menu'));
    menu.querySelector('.menu-list-heading').insertAdjacentHTML('beforeend', `<span class="phone-hint">${uiMarkup('Touchez un produit pour le modifier.')}</span><span class="phone-column">${uiMarkup('Disponible')}</span>`);
    $('menu-options').onclick = () => openSheet('Options du menu', [
        ['sliders', 'Gérer les catégories', () => press(more('categories'))],
        ['grid', 'Groupes de choix', () => press(more('groups')), menu.dataset.groups === 'unavailable' ? 'Pas disponibles pour le moment' : 'Sauces, viandes et suppléments partagés'],
        ['filter', 'Filtrer les produits', () => { if ($('menu-filter-panel').hidden) press($('menu-filter-toggle')); $('menu-state').focus(); }, 'En rupture, masqués'],
        ['check', 'Sélectionner plusieurs produits', () => { menu.dataset.selecting = 'true'; }, 'Pour les modifier ensemble'],
        ['note', 'Importer un menu', () => press(more('import'))],
        ['refresh', 'Actualiser', () => press(more('refresh'))]
    ]);
    // On phones the filter button is only there while a filter is on, so Escape goes back to "···".
    $('menu-filter-panel').addEventListener('keydown', event => { if (event.key === 'Escape' && phone.matches && !$('menu-filter-toggle').checkVisibility()) $('menu-options').focus(); });
    const clearSelection = menu.querySelector('[data-menu-action="clear"]');
    clearSelection.addEventListener('click', () => { delete menu.dataset.selecting; });
    menu.querySelector('.menu-list-heading').insertAdjacentHTML('beforeend', `<button type="button" class="phone-link phone-select-end">${uiMarkup('Terminer la sélection')}</button>`);
    menu.querySelector('.phone-select-end').onclick = () => { delete menu.dataset.selecting; if (!$('menu-bulk').hidden) press(clearSelection); };
    // The whole row opens the dish. While selecting, it ticks it.
    grid.addEventListener('click', event => {
        if (!phone.matches || event.target.closest('button,a,label,input,select,details')) return;
        const row = event.target.closest('.menu-product');
        press(row?.querySelector(menu.dataset.selecting ? '[data-select]' : '[data-menu-action="edit"]'));
    });

    // "•••" on a row opens the same sheet as everywhere else, instead of a small window over the list.
    grid.addEventListener('click', event => {
        const summary = event.target.closest('summary');
        if (!summary || !phone.matches) return;
        event.preventDefault();
        const row = summary.closest('.menu-product'), find = action => `#items-grid [data-product="${CSS.escape(row.dataset.product)}"] [data-menu-action="${action}"]`;
        rowSheet(row.querySelector('h4').textContent, [['edit', 'edit', 'Modifier'], ['duplicate', 'copy'], ['visibility', 'off'], ['up', 'up'], ['down', 'down'], ['delete-product', 'trash']], find);
    });
    function rowSheet(title, actions, find) {
        openSheet(title, actions.map(([action, glyph, name]) => {
            const target = document.querySelector(find(action));
            return target && [glyph, name || target.querySelector('[data-ui-copy]')?.dataset.uiCopy || target.textContent.trim(), () => press(find(action)), '', target.disabled ? 'off' : glyph === 'trash' ? 'danger' : ''];
        }));
    }

    /* ---------- Promotions ---------- */
    document.querySelector('#view-promotions .primary').insertAdjacentHTML('beforeend', `<span class="phone-label">${uiMarkup('Ajouter')}</span>`);
    const offers = $('promotions-list'), offerOptions = () => offers.querySelectorAll('.promo-entry').forEach(offer => {
        if (!offer.querySelector('.phone-options')) offer.insertAdjacentHTML('beforeend', `<button type="button" class="phone-options" aria-haspopup="dialog" aria-label="${uiText('Options de la promotion')}" data-ui-aria-label="Options de la promotion">${icon('more')}</button>`);
    });
    new MutationObserver(offerOptions).observe(offers, { childList:true });
    offers.addEventListener('click', event => {
        if (!phone.matches) return;
        const offer = event.target.closest('.promo-entry');
        if (!offer) return;
        const id = offer.querySelector('[data-promo-action]').dataset.id, find = action => `#promotions-list [data-promo-action="${action}"][data-id="${CSS.escape(id)}"]`;
        if (event.target.closest('.phone-options')) rowSheet(offer.querySelector('h3').textContent, [['edit', 'edit'], ['duplicate', 'copy'], ['toggle', 'off'], ['delete', 'trash']], find);
        else if (!event.target.closest('button,a')) press(find('edit'));
    });

    /* ---------- Categories: where to move the dishes is asked only when one is being deleted ---------- */
    $('menu-categories-dialog').addEventListener('click', event => {
        const button = event.target.closest('[data-menu-action="delete-category"]'), row = button?.closest('article');
        if (!row || row.dataset.removing) return;
        event.stopImmediatePropagation();
        row.dataset.removing = 'true';
        row.querySelector('select').focus();
    }, true);

    /* ---------- Orders ---------- */
    const orders = $('view-orders');
    const kitchenBack = `<button type="button" class="phone-link" id="orders-kitchen-end">${uiMarkup('Quitter la cuisine')}</button>`;
    orders.querySelector('.orders-heading').insertAdjacentHTML('beforeend', `<div class="phone-actions">${kitchenBack}${optionsButton('orders-options', 'Options des commandes')}</div>`);
    $('orders-kitchen-end').onclick = () => press($('orders-mode-service'));
    orders.querySelector('.orders-board').insertAdjacentHTML('afterend', `<button type="button" class="phone-link" id="orders-finished">${uiMarkup('Voir les commandes terminées')}</button>`);
    const finished = () => { press($('mtab-history')); orders.scrollTop = 0; };
    $('orders-finished').onclick = finished;
    const searchRow = orders.querySelector('.orders-search-row');
    searchRow.insertAdjacentHTML('beforeend', `<button type="button" class="phone-close" id="orders-search-end" aria-label="${uiText('Fermer la recherche')}" data-ui-aria-label="Fermer la recherche">${icon('x')}</button>`);
    $('orders-search-end').onclick = () => {
        delete orders.dataset.searching;
        press($('orders-clear'));
        if (!$('orders-filters').hidden) press($('orders-filters-toggle'));
    };
    // The sound button is shown beside the title: a silent phone is how an order gets missed.
    $('orders-options').before($('orders-sound').cloneNode(true));
    const sound = orders.querySelector('.phone-actions #orders-sound');
    sound.id = 'orders-sound-phone'; sound.className = 'phone-sound'; sound.title = '';
    sound.onclick = () => press($('orders-sound'));
    const copySound = () => {
        sound.setAttribute('aria-pressed', $('orders-sound').getAttribute('aria-pressed'));
        const text = $('orders-sound').querySelector('span').textContent;
        if (sound.querySelector('span').textContent !== text) sound.querySelector('span').textContent = text;
    };
    delete sound.querySelector('span').dataset.uiCopy;
    new MutationObserver(copySound).observe($('orders-sound'), { attributes:true, childList:true, subtree:true });
    copySound();
    $('orders-options').onclick = () => openSheet('Options des commandes', [
        ['search', 'Rechercher ou filtrer', () => { orders.dataset.searching = 'true'; $('orders-search').focus(); }, 'Numéro, service, date'],
        ['check', 'Commandes terminées', finished],
        ['chef', 'Vue cuisine', () => press($('orders-mode-kitchen')), 'Les plats à préparer, en grand'],
        !$('orders-pause').hidden && ['clock', 'Pause', () => press($('orders-pause')), 'Arrêter les nouvelles commandes 20 minutes'],
        ['refresh', 'Actualiser', () => press($('orders-refresh'))]
    ]);

    /* ---------- Settings: a short list, then one subject at a time ---------- */
    const settings = $('view-settings'), heading = settings.querySelector('.admin-page-heading'), form = $('restaurant-profile-form');
    settings.dataset.section = '';
    heading.insertAdjacentHTML('afterbegin', `<button type="button" class="phone-back" id="settings-back">${icon('arrow')}<span>${uiMarkup('Paramètres')}</span></button>`);
    const list = document.createElement('div');
    list.className = 'phone-settings'; list.id = 'phone-settings';
    $('settings-service').after(list);
    const value = name => form.elements.namedItem(name)?.value?.trim() || '';
    const checked = name => !!form.elements.namedItem(name)?.checked;
    const subjects = [
        ['settings-identity', 'Identité du restaurant', 'home', () => value('restaurantName')],
        ['settings-contact', 'Contact et adresse', 'pin', () => value('phone') || value('address')],
        ['settings-links', 'Liens et modes de commande', 'truck', () => [['livraison', 'Livraison'], ['emporter', 'À emporter'], ['sur_place', 'Sur place']].filter(([key]) => checked('mode-' + key)).map(([, label]) => uiText(label)).join(', ')],
        ['settings-weekly-hours', 'Horaires hebdomadaires', 'clock', () => uiText(checked('useHours') ? 'Appliqués' : 'Non appliqués')]
    ];
    const opened = [...subjects, ['settings-appearance', 'Vitrine en ligne', 'image', () => uiText('Couleurs, photo et textes du site')]];
    list.innerHTML = [['settings-service', 'Service en cours'], ['settings-appearance', 'Vitrine en ligne'], ...subjects].map(([id, label]) =>
        `<button type="button" class="phone-row desk-row" data-jump-section="${id}"><span><strong>${uiMarkup(label)}</strong></span></button>`).join('')
        + `<h3>${uiMarkup('Votre restaurant')}</h3><div class="phone-group">` + opened.map(([id, label, sign]) =>
        `<button type="button" class="phone-row" data-open-section="${id}"><i>${icon(sign)}</i><span><strong>${uiMarkup(label)}</strong><small></small></span>${icon('chevron-down')}</button>`).join('') + '</div>'
        + `<p>${uiMarkup('Les frais de livraison et le minimum de commande ne se changent pas encore ici. Vos réglages actuels sont gardés.')}</p>`;
    function describe() {
        for (const [id, , , read] of opened) {
            const note = list.querySelector(`[data-open-section="${id}"] small`), text = read();
            if (note.textContent !== text) note.textContent = text;
        }
    }
    function section(id) {
        settings.dataset.section = id;
        if (!phone.matches) return;
        settings.scrollTop = 0;
        if (id) $('settings-back').focus({ preventScroll:true }); else describe();
    }
    list.addEventListener('click', event => {
        const jump = event.target.closest('[data-jump-section]')?.dataset.jumpSection;
        if (jump) return $(jump).scrollIntoView({ block:'start', behavior:matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
        const id = event.target.closest('[data-open-section]')?.dataset.openSection;
        if (id === 'settings-appearance') return press($('edit-storefront'));
        if (id) section(id);
    });
    $('settings-back').onclick = () => {
        const last = settings.dataset.section;
        section('');
        list.querySelector(`[data-open-section="${last}"]`)?.focus({ preventScroll:true });
    };
    document.addEventListener('click', event => { if (event.target.closest('[data-view]')) section(''); });
    new MutationObserver(describe).observe(form, { childList:true });
    window.addEventListener('bigtac:langchange', describe);
    window.addEventListener('ordon:langchange', describe);
    describe();

    /* ---------- "Plus": language and night mode, instead of two icons on every page ---------- */
    const languages = [['fr', 'Français'], ['ar', 'العربية'], ['en', 'English']];
    $('admin-more-nav').insertAdjacentHTML('afterend', `<div class="phone-preferences"><div class="phone-segments" role="group" aria-label="Langue / Language / اللغة">${languages.map(([id, name]) => `<button type="button" data-lang-btn="${id}" lang="${id}">${name}</button>`).join('')}</div><button type="button" class="phone-row" id="phone-mode">${icon('moon')}<span><strong>${uiMarkup('Mode sombre')}</strong></span><i aria-hidden="true"></i></button></div>`);
    $('admin-more').addEventListener('click', event => { const button = event.target.closest('.phone-segments [data-lang-btn]'); if (button) window.setAppLanguage(button.dataset.langBtn); });
    const mode = $('admin-mode-toggle'), copyMode = () => {
        $('phone-mode').hidden = mode.hidden;
        $('phone-mode').setAttribute('aria-pressed', String(document.documentElement.dataset.siteMode === 'dark'));
    };
    $('phone-mode').onclick = () => { press(mode); copyMode(); };
    new MutationObserver(copyMode).observe(mode, { attributes:true });
    new MutationObserver(copyMode).observe(document.documentElement, { attributes:true });
    copyMode();
}
