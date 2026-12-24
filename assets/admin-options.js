// Choices and supplements on phones, the same way for a dish and for a promotion.
// The form shows one line for each choice. A line opens its own page: a name, one plain question, a list.
// Everything here changes the draft only. Nothing is sent before "Enregistrer" on the form.
import { icon } from './admin-icons.js';
import { openSheet } from './admin-phone.js';
import { setUiText, uiMarkup, uiText } from './i18n.js';
import { copy, duplicateOption, groupIssues, groupTemplate, newId } from './menu-model.js';

const e = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const amount = value => Number(value) > 0 ? ` +${new Intl.NumberFormat('fr-MA', { maximumFractionDigits:2 }).format(Number(value))}` : '';
const names = rows => rows.map(row => `${row.name || '…'}${amount(row.price)}`).join(', ');
const isEmpty = row => !String(row.name || '').trim() && !Number(row.price);
const isSingle = group => group.type !== 'checkbox' || Number(group.max) === 1;
const extrasGroup = options => ({ title:'Suppléments', type:'checkbox', min:0, max:0, options });
const plain = text => String(text || '').trim().toLocaleLowerCase('fr');
const label = text => `aria-label="${e(uiText(text))}" data-ui-aria-label="${e(text)}"`;

// The same choice on fifteen dishes is offered once.
export function usedChoices(items) {
    const found = new Map(), add = (kind, group, item) => {
        const key = JSON.stringify([kind, String(group.title || '').trim(), group.type, Number(group.min), Number(group.max), group.options.map(row => [row.name, Number(row.price) || 0])]);
        if (!found.has(key)) found.set(key, { kind, group, items:new Set() });
        found.get(key).items.add(item);
    };
    for (const item of items) {
        for (const group of item.mandatoryChoices || []) if (String(group.title || '').trim() && group.options?.length) add('choice', group, item);
        if (item.supplements?.length) add('extras', extrasGroup(item.supplements), item);
    }
    return [...found.values()].map(({ kind, group, items }) => ({ kind, group, count:items.size })).sort((a, b) => b.count - a.count);
}
const freshOptions = options => copy(options).map(({ sourceGroupId, ...row }) => ({ ...row, id:newId(), price:Number(row.price) || 0, isAvailable:row.isAvailable !== false }));

/* source: groups() and extras() are the draft's own lists; changed() is called after each edit; library() gives the choices
   already used elsewhere; shared (dishes only) speaks to the groups kept in one place for several dishes. */
export function createOptionPages(id, { groups, extras, setExtras, changed, library, shared }) {
    const dialog = document.createElement('dialog');
    dialog.id = id; dialog.className = 'option-page'; dialog.setAttribute('aria-labelledby', `${id}-title`);
    dialog.innerHTML = `<header><button type="button" class="phone-back" data-option-action="back" ${label('Retour')}>${icon('arrow')}</button><h2 id="${id}-title" tabindex="-1" autofocus></h2></header><div class="option-page-body"></div><footer><button type="button" class="admin-button primary" data-option-action="done">${uiMarkup('Terminé')}</button></footer>`;
    document.body.append(dialog);
    const title = dialog.querySelector('h2'), body = dialog.querySelector('.option-page-body'), footer = dialog.querySelector('footer');
    let page = null, list = null, choices = [];

    const linkedIds = () => new Set((shared?.linked() || []).map(row => row.id));
    const own = rows => rows.map((row, index) => ({ row, index })).filter(({ row }) => !linkedIds().has(row.sourceGroupId));
    const optionsOf = () => page.kind === 'extras' ? extras() : groups()[page.index].options;
    // One line: what kind of choice (the sign), its name, what is on offer, and at the end whether the guest must answer.
    const line = (open, sign, name, detail, end = '', wrong = false) => `<button type="button" class="option-line" ${open}><i>${icon(sign)}</i><span><strong>${name}</strong>${detail ? `<small dir="auto">${detail}</small>` : ''}</span>${end ? `<em ${wrong ? 'data-wrong' : ''}>${end}</em>` : ''}${icon('chevron-down')}</button>`;
    const signOf = group => isSingle(group) ? 'one' : 'many';

    /* ---------- The lines on the form ---------- */
    function renderList(container = list) {
        list = container;
        if (!list) return;
        const added = own(extras());
        list.className = 'option-lines';
        list.innerHTML = own(groups()).map(({ row, index }) => {
            const wrong = groupIssues(row).length;
            return line(`data-option-open="${index}"`, signOf(row), e(String(row.title || '').trim()) || uiMarkup('Choix sans nom'), e(names(row.options)), wrong ? uiMarkup('À compléter') : Number(row.min) > 0 ? uiMarkup('Obligatoire') : !isSingle(row) && Number(row.max) ? uiMarkup('Jusqu’à {count}', { count:row.max }) : uiMarkup('Facultatif'), wrong);
        }).join('')
            + (shared?.linked() || []).map(row => line(`data-option-shared="${e(row.id)}"`, 'copy', e(row.title), e(names(row.options)), uiMarkup('Partagé'))).join('')
            + (added.length ? line('data-option-open="extras"', 'plus', uiMarkup('Suppléments payants'), e(names(added.map(({ row }) => row))), uiMarkup(groupIssues(extrasGroup(added.map(({ row }) => row))).length ? 'À compléter' : 'Facultatif'), groupIssues(extrasGroup(added.map(({ row }) => row))).length) : '')
            + `<button type="button" class="option-add" data-option-open="add">${icon('plus')}${uiMarkup('Ajouter un choix')}</button>`;
        list.onclick = event => {
            const target = event.target.closest('button');
            if (!target) return;
            if (target.dataset.optionShared) return open({ kind:'shared', id:target.dataset.optionShared });
            const where = target.dataset.optionOpen;
            open(where === 'add' ? { kind:'add' } : where === 'extras' ? { kind:'extras' } : { kind:'choice', index:Number(where) });
        };
    }

    /* ---------- Pages ---------- */
    function open(next) {
        page = next;
        render();
        if (!dialog.open) dialog.showModal();
        body.scrollTop = 0;
        title.focus({ preventScroll:true });
    }
    function setTitle(text, own = false) {
        if (own) { delete title.dataset.uiCopy; title.textContent = text; } else setUiText(title, text);
    }
    function render() {
        footer.hidden = !['choice', 'extras'].includes(page.kind);
        ({ choice:renderChoice, extras:renderExtras, add:renderAdd, shared:renderShared, custom:() => { setTitle(page.title); page.draw(body); } })[page.kind]();
    }
    const optionRow = (row, index) => `<div class="option-row" data-row="${index}" ${row?.isAvailable === false ? 'data-off' : ''} ${row ? '' : 'data-new'}>
        <input type="text" maxlength="120" autocomplete="off" enterkeyhint="next" data-row-field="name" value="${e(row?.name)}" placeholder="${e(uiText('Ajouter une option'))}" data-ui-placeholder="Ajouter une option" ${label('Nom de l’option')}>
        <input type="number" min="0" step="0.01" inputmode="decimal" enterkeyhint="next" data-row-field="price" value="${Number(row?.price) ? e(row.price) : ''}" placeholder="0" ${label('Prix de l’option')}>
        <button type="button" data-option-action="row-menu" ${label('Actions de l’option')}>${icon('more')}</button>
        <small>${uiMarkup('En rupture')}</small></div>`;
    const optionRows = () => {
        const rows = page.kind === 'extras' ? own(extras()) : optionsOf().map((row, index) => ({ row, index }));
        return `<p class="option-error" role="alert" tabindex="-1" hidden></p><div class="option-head"><span>${uiMarkup('Options')}</span><span>${uiMarkup('Prix en plus')}</span></div><div class="option-rows option-card">${rows.map(({ row, index }) => optionRow(row, index)).join('')}${optionRow(null, '')}</div>`;
    };
    const card = (html, kind = '') => `<div class="option-card ${kind}">${html}</div>`;
    function renderExtras() {
        setTitle('Suppléments payants');
        body.innerHTML = `<p class="option-note">${uiMarkup('Facultatifs : le client en prend autant qu’il veut.')}</p>${optionRows()}${own(extras()).length ? card(`<button type="button" class="option-remove" data-option-action="remove">${icon('trash')}${uiMarkup('Retirer tous les suppléments')}</button>`, 'option-ends') : ''}`;
    }
    const stepper = (key, text, value, less, more) => `<div class="option-step"><span>${uiMarkup(text)}</span><div><button type="button" data-option-action="${key}-less" ${less ? '' : 'disabled'} ${label('Diminuer')}>−</button><output aria-live="polite">${value || uiMarkup('Sans limite')}</output><button type="button" data-option-action="${key}-more" ${more ? '' : 'disabled'} ${label('Augmenter')}>+</button></div></div>`;
    const ceiling = group => Math.max(2, group.options.filter(row => !isEmpty(row)).length);
    function rulesHTML(group) {
        const single = isSingle(group), min = Number(group.min) || 0, max = Number(group.max) || 0;
        return `<fieldset class="option-rules"><legend>${uiMarkup('Combien le client peut-il en choisir ?')}</legend><div class="option-card">
            <div class="option-pick">${[['one', 'Un seul', single], ['many', 'Plusieurs', !single]].map(([key, text, on]) => `<button type="button" data-option-action="${key}" aria-pressed="${on}">${uiMarkup(text)}</button>`).join('')}</div>
            ${single ? '' : stepper('max', 'Au maximum', max, max !== 2, max > 0)}
            <label class="option-switch"><span>${uiMarkup('Obligatoire')}<small>${uiMarkup('Le client doit choisir pour commander.')}</small></span><input type="checkbox" role="switch" data-rule-required ${min > 0 ? 'checked' : ''}></label>
            ${!single && min > 0 ? stepper('min', 'Au minimum', min, min > 1, min < (max || ceiling(group))) : ''}</div></fieldset>`;
    }
    function renderChoice() {
        const group = groups()[page.index], before = own(groups()).findLast(row => row.index < page.index);
        setTitle(page.fresh ? 'Nouveau choix' : group.title || 'Choix sans nom', !page.fresh && !!group.title);
        body.innerHTML = `<label class="option-name"><span>${uiMarkup('Nom vu par le client')}</span><div class="option-card"><input type="text" maxlength="120" autocomplete="off" data-choice-title value="${e(group.title)}" placeholder="${e(uiText('Ex. Taille, sauce, cuisson'))}" data-ui-placeholder="Ex. Taille, sauce, cuisson"></div></label>
            <div data-rules>${rulesHTML(group)}</div>${optionRows()}
            ${card(`${before ? `<button type="button" data-option-action="earlier">${icon('up')}${uiMarkup('Demander avant « {name} »', { name:before.row.title })}</button>` : ''}<button type="button" class="option-remove" data-option-action="remove">${icon('trash')}${uiMarkup('Retirer ce choix')}</button>`, 'option-ends')}`;
    }
    function renderAdd() {
        setTitle('Ajouter un choix');
        const has = new Set(own(groups()).map(({ row }) => plain(row.title))), noExtras = !own(extras()).length;
        // What the dish already has is not offered a second time.
        const ready = [['sizes', 'ruler', 'Taille'], ['sauces', 'drop', 'Sauces'], ['meats', 'flame', 'Viande'], ['extras', 'plus', 'Suppléments payants'], ['blank', 'edit', 'Autre choix']]
            .filter(([key, , name]) => key === 'extras' ? noExtras : !has.has(plain(name)) && !has.has(plain(uiText(name))));
        const cardOf = rows => `<div class="option-lines option-card">${rows.join('')}</div>`;
        const draw = (used, all = false) => {
            choices = used.filter(({ kind, group }) => kind === 'extras' ? noExtras : !has.has(plain(group.title)));
            const available = shared?.available() || [], shown = all ? choices.length : 4;
            body.innerHTML = `<h3>${uiMarkup('Nouveau')}</h3><div class="option-tiles">${ready.map(([key, sign, name]) => `<button type="button" data-ready="${key}">${icon(sign)}<span>${uiMarkup(name)}</span></button>`).join('')}</div>`
                + (choices.length ? `<h3>${uiMarkup('Copier depuis un autre plat')}</h3>${cardOf(choices.slice(0, shown).map(({ kind, group, count }, index) => line(`data-used="${index}"`, kind === 'extras' ? 'plus' : signOf(group), kind === 'extras' ? uiMarkup('Suppléments payants') : e(group.title), e(names(group.options)), count === 1 ? uiMarkup('1 plat') : uiMarkup('{count} plats', { count }))).concat(choices.length > shown ? `<button type="button" class="option-more" data-option-action="more">${uiMarkup('Tout voir ({count})', { count:choices.length })}</button>` : ''))}` : '')
                + (available.length ? `<h3>${uiMarkup('Groupes partagés')}</h3>${cardOf(available.map(row => line(`data-attach="${e(row.id)}"`, 'copy', e(row.title), e(names(row.options)))))}<p class="option-note">${uiMarkup('Un changement s’applique à tous les plats liés.')}</p>` : '');
            page.more = () => { const from = body.querySelectorAll('[data-used]').length; draw(used, true); body.querySelectorAll('[data-used]')[from]?.focus({ preventScroll:true }); };
        };
        draw([]);
        const asked = page;
        Promise.resolve(library()).then(items => { if (page === asked) draw(usedChoices(items)); }).catch(() => {});
    }
    function renderShared() {
        const rows = shared.linked(), index = rows.findIndex(row => row.id === page.id), row = rows[index];
        setTitle(row.title, true);
        body.innerHTML = `<p class="option-note">${uiMarkup('Ce choix est partagé avec d’autres plats. Pour le changer ici seulement, faites-en une copie.')}</p><p class="option-shared-names option-card">${e(names(row.options))}</p>
            <div class="option-ends option-card"><button type="button" data-shared-action="detach-group">${icon('copy')}${uiMarkup('Copie indépendante')}</button>${index ? `<button type="button" data-shared-action="linked-up">${icon('up')}${uiMarkup('Monter')}</button>` : ''}<button type="button" class="option-remove" data-shared-action="unlink-group">${icon('trash')}${uiMarkup('Retirer ce choix')}</button></div>`;
    }

    /* ---------- Leaving a page ---------- */
    function tidy() {
        if (page.kind === 'extras') setExtras(extras().filter(row => !isEmpty(row)));
        if (page.kind !== 'choice') return;
        const group = groups()[page.index];
        group.options = group.options.filter(row => !isEmpty(row));
        if (!String(group.title || '').trim() && !group.options.length) { groups().splice(page.index, 1); page.kind = 'gone'; }
    }
    function leave() {
        if (page) tidy();
        page = null;
        dialog.close();
        changed();
        renderList();
        const target = list?.querySelector('.option-add');
        if (target?.isConnected && document.activeElement === document.body) target.focus({ preventScroll:true });
    }
    function issues() {
        const rows = page.kind === 'extras' ? extrasGroup(own(extras()).map(({ row }) => row)) : groups()[page.index];
        const filled = { ...rows, options:rows.options.filter(row => !isEmpty(row)) };
        return page.kind === 'extras' && !filled.options.length ? [] : groupIssues(filled);
    }
    function showIssues() {
        const found = issues(), error = body.querySelector('.option-error');
        error.hidden = !found.length;
        error.textContent = found.map(text => uiText(text === 'Donnez un nom au groupe.' ? 'Donnez un nom à ce choix.' : text)).join(' ');
        if (!found.length) return false;
        const field = !String(body.querySelector('[data-choice-title]')?.value ?? 'x').trim() ? body.querySelector('[data-choice-title]')
            : [...body.querySelectorAll('.option-row:not([data-new])')].map(row => row.querySelector('[data-row-field=name]').value.trim() ? row.querySelector('[data-row-field=price]:invalid') : row.querySelector('[data-row-field=name]')).find(Boolean) || error;
        (field.closest('.option-name') || body.querySelector('.option-head')).insertAdjacentElement(field.closest('.option-name') ? 'afterend' : 'beforebegin', error);
        field.focus({ preventScroll:true });
        error.scrollIntoView({ block:'center' });
        return true;
    }

    /* ---------- Editing ---------- */
    function redrawRules() {
        const group = groups()[page.index], focused = document.activeElement?.dataset?.optionAction;
        body.querySelector('[data-rules]').innerHTML = rulesHTML(group);
        body.querySelector(`[data-option-action="${focused}"]:not(:disabled)`)?.focus({ preventScroll:true });
        if (!body.querySelector('.option-error').hidden) showIssues();
    }
    function redrawRows(focus) {
        const scroll = body.scrollTop;
        render();
        body.scrollTop = scroll;
        body.querySelector(`[data-row="${focus}"] [data-option-action="row-menu"]`)?.focus({ preventScroll:true });
    }
    dialog.addEventListener('input', ({ target }) => {
        if (target.matches('[data-choice-title]')) { groups()[page.index].title = target.value; return; }
        if (!target.dataset.rowField) return;
        const row = target.closest('.option-row'), options = optionsOf();
        // The last line is always empty: writing in it adds the option and opens the next one.
        if (row.hasAttribute('data-new')) {
            options.push({ id:newId(), name:'', price:0, isAvailable:true });
            row.dataset.row = options.length - 1; row.removeAttribute('data-new');
            row.insertAdjacentHTML('afterend', optionRow(null, ''));
        }
        const option = options[Number(row.dataset.row)];
        if (target.dataset.rowField === 'name') option.name = target.value;
        else option.price = target.validity.badInput ? '' : target.value === '' ? 0 : Number(target.value);
        const error = body.querySelector('.option-error');
        if (!error.hidden && !issues().length) error.hidden = true;
    });
    dialog.addEventListener('change', ({ target }) => {
        if (target.matches('[data-rule-required]')) { const group = groups()[page.index]; group.min = target.checked ? 1 : 0; redrawRules(); body.querySelector('[data-rule-required]').focus({ preventScroll:true }); }
        if (['choice', 'extras'].includes(page?.kind)) changed();
    });
    dialog.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || !event.target.matches('input:not([type=checkbox])')) return;
        event.preventDefault();
        const next = event.target.closest('.option-row')?.nextElementSibling || body.querySelector('.option-rows .option-row');
        next.querySelector('input').focus();
    });
    function add(kind, value) {
        if (kind === 'extras') { setExtras([...extras(), ...value]); open({ kind:'extras' }); }
        else { groups().push(value); open({ kind:'choice', index:groups().length - 1, fresh:!value.title }); }
        changed();
    }
    function rowMenu(index) {
        const options = optionsOf(), row = options[index], act = (run, focus) => () => { run(); changed(); redrawRows(focus); };
        const swap = by => act(() => { [options[index], options[index + by]] = [options[index + by], options[index]]; }, index + by);
        openSheet(row.name || 'Actions de l’option', [
            row.isAvailable === false ? ['check', 'Rendre disponible', act(() => { row.isAvailable = true; }, index)] : ['off', 'Mettre en rupture', act(() => { row.isAvailable = false; }, index), 'Le client ne la voit plus'],
            index > 0 && ['up', 'Monter', swap(-1)],
            index < options.length - 1 && ['down', 'Descendre', swap(1)],
            ['copy', 'Dupliquer', act(() => { options.splice(index + 1, 0, duplicateOption(options, index)); }, index + 1)],
            ['trash', 'Retirer', act(() => { options.splice(index, 1); }, Math.max(0, index - 1)), '', 'danger']
        ]);
    }
    dialog.addEventListener('click', event => {
        const target = event.target.closest('button');
        if (!target || !page) return;
        if (target.dataset.ready) {
            const key = target.dataset.ready, group = key === 'extras' ? null : groupTemplate(key);
            if (!group) return add('extras', []);
            // Names such as "Sauce 1" would only have to be erased.
            if (key !== 'sizes') group.options = [];
            if (key === 'sauces') group.max = 2;
            return add('choice', group);
        }
        if (target.dataset.used) {
            const { kind, group } = choices[Number(target.dataset.used)], options = freshOptions(group.options);
            return add(kind, kind === 'extras' ? options : { title:group.title, type:group.type || 'radio', min:Number(group.min) || 0, max:Number(group.max) || (group.type === 'checkbox' ? 0 : 1), options });
        }
        if (target.dataset.attach) { shared.attach(target.dataset.attach); return leave(); }
        if (target.dataset.sharedAction) { shared.act(target.dataset.sharedAction, page.id); return leave(); }
        const action = target.dataset.optionAction;
        if (action === 'back') return leave();
        if (action === 'more') return page.more();
        if (action === 'done') return showIssues() ? undefined : leave();
        if (action === 'row-menu') return rowMenu(Number(target.closest('.option-row').dataset.row));
        if (action === 'remove') {
            if (page.kind === 'extras') setExtras(extras().filter(row => linkedIds().has(row.sourceGroupId))); else groups().splice(page.index, 1);
            page = null;
            return leave();
        }
        const group = groups()[page.index];
        if (action === 'earlier') {
            const before = own(groups()).findLast(row => row.index < page.index).index;
            [groups()[before], groups()[page.index]] = [group, groups()[before]];
            return leave();
        }
        const min = Number(group?.min) || 0, max = Number(group?.max) || 0;
        const rule = {
            one:() => ({ type:'radio', min:Math.min(1, min), max:1 }),
            many:() => isSingle(group) ? { type:'checkbox', min, max:2 } : {},
            // Past the number of options there is no limit left to set.
            'max-more':() => ({ max:max + 1 > ceiling(group) ? 0 : max + 1 }),
            'max-less':() => { const next = max ? Math.max(2, max - 1) : ceiling(group); return { max:next, min:Math.min(min, next) }; },
            'min-more':() => ({ min:min + 1 }), 'min-less':() => ({ min:min - 1 })
        }[action];
        if (rule) { Object.assign(group, rule()); changed(); redrawRules(); }
    });
    dialog.addEventListener('cancel', event => { event.preventDefault(); leave(); });

    return {
        renderList,
        show(titleText, draw) { open({ kind:'custom', title:titleText, draw }); },
        // After "Enregistrer": opens the first choice that is not finished and says why.
        openIssue() {
            const wrong = own(groups()).find(({ row }) => groupIssues(row).length);
            open(wrong ? { kind:'choice', index:wrong.index } : { kind:'extras' });
            showIssues();
        },
        close() { if (dialog.open) { page = null; dialog.close(); } }
    };
}
