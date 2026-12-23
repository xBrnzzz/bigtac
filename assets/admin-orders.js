import { uiMarkup, setUiText, uiText, i18n } from './i18n.js';
import {db,collection,query,where,getDocs} from '../firebase-config.js';
import {limit} from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js';
import {operationsService} from './operations-service.js';
import { icon } from './admin-icons.js';
import { mayView, profileRole, reportingTimezone, timestampDate, dateKey, shiftDay } from './admin-model.js';
import { ORDER_COLUMNS, ORDER_LIMIT, HISTORY_PAGE, HISTORY_STATUSES, IncomingOrderTracker, textValue, escapeText as e, orderNumber, serviceName, statusName, nextOrderAction, orderAmount, recordedItems, customerNotes, orderAge, orderColumn, filterOrders, timelineEntries, customerPhone, deliveryMap } from './admin-orders-model.js';
import { watchActiveOrders, watchOrder, fetchOrderHistory, commitOrderTransition, operationMessage } from './admin-orders-service.js';

// Minutes since reception: orange from half this value, red from it. Staff can change it per device; 0 turns it off.
const DEFAULT_THRESHOLD = 20;
const queueIcon = id => ({pending:'clock',confirmed:'chef',delivery:'package',history:'check'})[id] || 'note';
const serviceIcon = type => type === 'livraison' ? 'truck' : type === 'emporter' ? 'package' : 'grid';

export function createOrderWorkspace(root,{session,settings,toast}) {
    root.className='orders-workspace hidden';
    root.innerHTML=`<header class="orders-heading"><div><h2 id="orders-title" data-ui-copy="Commandes">Commandes</h2></div><div class="orders-utilities"><button id="orders-pause" class="admin-button" type="button" hidden>${icon('clock')}<span data-ui-copy="Pause">Pause</span></button><button id="orders-sound" class="admin-button" aria-pressed="false">${icon('sound')}<span data-ui-copy="Son désactivé">Son désactivé</span></button><button id="orders-refresh" class="admin-button" data-ui-copy="Actualiser">${icon('refresh')}Actualiser</button></div></header>
        <div class="orders-toolbar"><div class="orders-control-row"><div class="orders-mode" role="group" aria-label="Présentation des commandes" data-ui-aria-label="Présentation des commandes"><button id="orders-mode-service" aria-pressed="true" data-ui-copy="Service">${icon('shopping-bag')}Service</button><button id="orders-mode-kitchen" aria-pressed="false" data-ui-copy="Cuisine">${icon('chef')}Cuisine</button></div><span id="orders-connection" role="status" data-ui-copy="Chargement…">Chargement…</span><span id="orders-period" class="orders-period"></span></div>
        <div class="orders-search-row"><label class="orders-search"><span class="sr-only" data-ui-copy="Rechercher un numéro de commande">Rechercher un numéro de commande</span>${icon('search')}<input id="orders-search" type="search" placeholder="Rechercher un numéro…" autocomplete="off" name="order-search" data-ui-placeholder="Rechercher un numéro…"></label><button id="orders-filters-toggle" class="admin-button" aria-expanded="false" aria-controls="orders-filters" data-ui-copy="Filtres">${icon('filter')}Filtres</button></div></div>
        <div id="orders-filters" class="orders-filters" hidden><label data-ui-copy="Service">Service<select id="orders-service"><option value="all" data-ui-copy="Tous les services">Tous les services</option><option value="livraison" data-ui-copy="Livraison">Livraison</option><option value="emporter" data-ui-copy="À emporter">À emporter</option><option value="sur_place" data-ui-copy="Sur place">Sur place</option></select></label><label data-ui-copy="Statut">Statut<select id="orders-status"><option value="all" data-ui-copy="Tous les statuts">Tous les statuts</option><option value="pending" data-ui-copy="En attente">En attente</option><option value="confirmed" data-ui-copy="En cuisine">En cuisine</option><option value="en_livraison" data-ui-copy="Prêt / livraison">Prêt / livraison</option><option value="history" data-ui-copy="Terminées">Terminées</option><option value="delivered" data-ui-copy="Remises / livrées">Remises / livrées</option><option value="rejected" data-ui-copy="Refusées">Refusées</option><option value="ready" data-ui-copy="Prêtes (ancien statut)">Prêtes (ancien statut)</option></select></label><label data-ui-copy="Date de réception">Date de réception<input id="orders-date" type="date" name="order-date"></label><label data-ui-copy="Repère local (min)">Repère local (min)<input id="orders-threshold" type="number" min="0" max="240" step="1" value="${DEFAULT_THRESHOLD}" inputmode="numeric"><small data-ui-copy="Rouge à partir de ce délai depuis la réception, orange à la moitié. 0 : aucun avertissement.">Rouge à partir de ce délai depuis la réception, orange à la moitié. 0 : aucun avertissement.</small></label><button id="orders-clear" class="admin-button" data-ui-copy="Effacer les filtres">Effacer les filtres</button></div>
        <div id="orders-notification" class="orders-notification" role="status" hidden>${icon('bell')}<span></span><button class="admin-button" id="orders-show-new" data-ui-copy="Voir les nouvelles">Voir les nouvelles</button></div>
        <div id="orders-error" class="orders-feedback" role="alert" hidden></div><div id="orders-summary" class="orders-summary" role="status"></div>
        <nav class="orders-tabs" aria-label="Files de commandes" data-ui-aria-label="Files de commandes"><button id="mtab-all" data-tab="all" aria-pressed="true">${icon('grid')}${uiMarkup('Tous')} <span id="count-all">—</span></button>${ORDER_COLUMNS.map(column=>`<button id="mtab-${column.id}" data-tab="${column.id}" data-tone="${column.tone}" aria-pressed="false">${icon(queueIcon(column.id))}${uiMarkup(column.label)} <span id="count-${column.id}">—</span></button>`).join('')}</nav>
        <div class="orders-board">${ORDER_COLUMNS.map(column=>`<section id="col-${column.id}" class="orders-column" data-column="${column.id}" data-tone="${column.tone}" aria-labelledby="order-heading-${column.id}"><header><div><h3 id="order-heading-${column.id}" tabindex="-1">${icon(queueIcon(column.id))}${uiMarkup(column.label)}</h3><p>${uiMarkup(column.hint)}</p></div><span data-count="${column.id}" aria-label="Commandes affichées" data-ui-aria-label="Commandes affichées">—</span></header><div id="list-${column.id}" class="orders-list"></div>${column.id==='history'?"<footer><button id=\"orders-history-more\" class=\"admin-button\" data-ui-copy=\"Charger l’historique\">Charger l’historique</button><p id=\"orders-history-note\" data-ui-copy=\"7 derniers jours. Chargement à la demande.\">7 derniers jours. Chargement à la demande.</p></footer>":''}</section>`).join('')}</div>`;
    const toolbar=root.querySelector('.orders-toolbar');
    toolbar.append(root.querySelector('.orders-utilities'));
    const metadata=document.createElement('div');metadata.className='orders-metadata';
    for(const id of ['orders-connection','orders-period','orders-summary'])metadata.append(root.querySelector('#'+id));
    toolbar.after(metadata);
    const heading=root.querySelector('.orders-heading');
    heading.append(root.querySelector('.orders-mode'));
    toolbar.prepend(root.querySelector('.orders-tabs'));
    root.querySelector('.orders-control-row').remove();
    root.querySelector('#orders-sound').setAttribute('aria-label','Activer ou désactiver les notifications sonores');
    root.querySelector('#orders-refresh').setAttribute('aria-label','Actualiser les commandes');
    for(const [id,title] of [['orders-refresh','Actualiser'],['orders-sound','Notifications sonores'],['orders-filters-toggle','Filtres'],['orders-mode-service','Service'],['orders-mode-kitchen','Cuisine']])root.querySelector('#'+id).title=title;
    const dialog=document.createElement('dialog'); dialog.id='order-detail'; dialog.className='order-detail'; dialog.setAttribute('aria-labelledby','order-detail-title');
    dialog.innerHTML=`<header><div><p data-ui-copy="Détail de commande">Détail de commande</p><h2 id="order-detail-title"></h2></div><button id="order-detail-close" class="admin-icon-button" aria-label="Fermer le détail" data-ui-aria-label="Fermer le détail">${icon('x')}</button></header><div id="order-detail-body" class="order-detail-body"></div><footer id="order-detail-actions"></footer>`;
    document.body.append(dialog);
    const receipt=document.createElement('section'); receipt.id='order-print-receipt'; receipt.hidden=true; document.body.append(receipt);
    let active=[],historyOrders=[],historyCursor=null,hasMore=true,historyLoaded=false,historyBusy=false,historyError='',historyRequest=0;
    let stopLive=null,stopDetail=null,timer=null,selected=null,detailError='',detailCached=false;
    let enabled=false,epoch=0,activeError='',loading=true,cached=false,partial=false,kitchen=false,tab='all',timezone='Africa/Casablanca',newCount=0;
    let filter={search:'',service:'all',status:'all',date:''},threshold=DEFAULT_THRESHOLD,tracker=null,audio=null,sound=false;
    let deliveryDrivers=[],driverError='',driverLoaded=false,driverRequest=0,assignmentBusy=false,driversCache=null,driversCacheAt=0,driversCacheEpoch=-1;
    let detailFingerprint='';
    const assignments=operationsService(session);
    const pending=new Map(),failures=new Map(),cards=new Map();
    const $=id=>document.getElementById(id);
    const money=order=>e(uiText(orderAmount(order.total)));
    const knownOrder=id=>selected?.id===id ? selected : active.find(order=>order.id===id)||historyOrders.find(order=>order.id===id);
    const profile=()=>session();
    const canContact=()=>enabled&&!kitchen&&['admin','manager'].includes(profileRole(profile()));
    function contactMarkup(order) {
        if(!canContact())return '';
        const phone=customerPhone(order.customer?.phone),map=deliveryMap(order);
        const link=(kind,href,label,glyph,title)=>`<a class="order-contact-link ${kind}" data-order-contact="${kind}" href="${e(href)}" ${kind==='call'?'':'target="_blank" rel="noopener noreferrer"'} title="${e(uiText(title))}">${icon(glyph)}${uiMarkup(label)}</a>`;
        const links=(phone?link('whatsapp','https://wa.me/'+phone.slice(1),'WhatsApp','message','Conversation WhatsApp du client')+link('call','tel:'+phone,'Appeler','phone','Appeler le client'):'')+(map?link('maps',map.url,map.kind==='gps'?'GPS / Maps':'Adresse','pin',map.kind==='gps'?'Coordonnées GPS fournies par le client — position à confirmer':'Rechercher l’adresse dans Google Maps — emplacement à confirmer'):'');
        return links?`<nav class="order-contact-actions" aria-label="Contacter le client de la commande #${e(orderNumber(order))}">${links}</nav>`:'';
    }
    function config() { timezone=reportingTimezone(settings()?.reportingTimezone); }
    const clockFormatters=new Map();
    function clock(date,full=false) {
        if(!date) return uiText('Heure non renseignée');
        const key=`${i18n.getLang()}|${timezone}|${full}`;
        let fmt=clockFormatters.get(key);
        if(!fmt){fmt=new Intl.DateTimeFormat(i18n.getLang()+'-MA',{timeZone:timezone,...(full?{dateStyle:'medium',timeStyle:'short'}:{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})});clockFormatters.set(key,fmt);}
        return fmt.format(date);
    }
    function table(order) { const value=textValue(order.tableNumber ?? order.table); return value ? e(uiText('Table {number}', {number:value})) : ''; }
    function canAct() { return enabled && !!profile() && !loading && !cached && !activeError && navigator.onLine; }
    function actionMarkup(order,detail=false) {
        const state=pending.get(order.id),failure=failures.get(order.id),next=nextOrderAction(order),disabled=assignmentBusy || !canAct() || !!state || detail && (detailCached||!!detailError);
        const primary=next?`<button class="admin-button primary" data-transition="${next.status}" data-service="${e(order.type)}" aria-busy="${!!state}" ${disabled?'disabled':''}>${icon(next.status==='confirmed'?'chef':next.status==='en_livraison'?'package':'check')}${state ? state.waiting?uiMarkup('Confirmation en attente…'):uiMarkup('Enregistrement…') : uiMarkup(next.label)}</button>`:'';
        return `<div class="order-actions" data-order-id="${e(order.id)}">${primary}${order.status==='pending'?`<button class="admin-button order-reject" data-transition="rejected" ${disabled?'disabled':''}>${icon('x')}<span data-ui-copy="Refuser">Refuser</span></button>`:''}</div>${failure?`<div class="order-operation-error" role="alert"><p>${uiMarkup(failure.message)}</p>${next && !['conflict','missing','permission','transition'].includes(failure.code)?`<button class="admin-button" data-retry="${e(order.id)}" ${disabled?'disabled':''} data-ui-copy="Réessayer">Réessayer</button>`:''}</div>`:''}`;
    }
    function itemMarkup(order,detail=false) {
        const items=recordedItems(order);
        if(!items.length) return "<p class=\"orders-muted\" data-ui-copy=\"Détail des produits non renseigné.\">Détail des produits non renseigné.</p>";
        return `<ul class="order-products">${items.map(item=>`<li><div class="order-product-title"><strong><span>${e(item.qty)}×</span> ${e(item.name)}</strong>${detail && !kitchen?`<span>${e(uiText(orderAmount(item.price)))}</span>`:''}</div>${item.options.length?`<p class="order-options"><b data-ui-copy="Choix :">Choix :</b> ${item.options.map(e).join(' · ')}</p>`:''}${item.supplements.length?`<p class="order-options"><b data-ui-copy="Suppléments :">Suppléments :</b> ${item.supplements.map(e).join(' · ')}</p>`:''}${item.note?`<p class="order-instructions"><b data-ui-copy="Instruction produit :">Instruction produit :</b> ${e(item.note)}</p>`:''}</li>`).join('')}</ul>`;
    }
    function noteMarkup(order) { return customerNotes(order).map(note=>`<div class="order-instructions"><b>${icon('note')}${uiMarkup('Consigne client')}</b><p>${e(note)}</p></div>`).join(''); }
    // Where the order is, in the same colours as the board.
    function stepsMarkup(order) {
        const steps=[['pending','Reçue'],['confirmed','En cuisine'],['en_livraison','Prête'],['delivered',order.type==='livraison'?'Livrée':'Remise']],current=steps.findIndex(([status])=>status===order.status);
        return current<0?'':`<ol class="order-steps">${steps.map(([status,label],index)=>`<li data-step="${status}" data-state="${index<current?'done':index===current?'current':'next'}" ${index===current?'aria-current="step"':''}>${uiMarkup(label)}</li>`).join('')}</ol>`;
    }
    // Who to call and where to go come first: that is why staff open an order during service.
    function customerMarkup(order,contact) {
        const phone=contact?textValue(order.customer?.phone):'',place=contact&&order.type==='livraison'?textValue(order.location,uiText('Non renseignée')):'';
        return `<section class="order-customer"><h3>${e(textValue(order.customer?.name,uiText('Client')))}</h3>${phone?`<p class="order-customer-phone"><span class="sr-only">${uiMarkup('Téléphone :')} </span><bdi dir="ltr">${e(phone)}</bdi></p>`:''}${place?`<p><span class="sr-only">${uiMarkup('Destination :')} </span><bdi>${e(place)}</bdi></p>`:''}${contactMarkup(order)}</section>`;
    }
    function ageText(order) { const age=orderAge(order,Date.now(),threshold); return uiText(age.label,age.values); }
    function ageMarkup(order) { const age=orderAge(order,Date.now(),threshold); return `<span class="order-age" data-age-id="${e(order.id)}" data-age-tone="${age.tone}" title="Temps depuis réception" data-ui-title="Temps depuis réception">${uiMarkup(age.label,age.values)}${age.tone==='late'?uiMarkup(' · en retard'):age.tone==='soon'?uiMarkup(' · à surveiller'):''}</span>`; }
    function cardMarkup(order) {
        const number=e(orderNumber(order)),id=e(order.id);
        return `<div class="order-card-heading">
            <button class="order-open" data-open="${id}" aria-label="${e(uiText('Ouvrir la commande {number}', {number:orderNumber(order)}))}"><strong dir="ltr">#${number}</strong></button>
            ${ageMarkup(order)}
        </div>
        <div class="order-ticket-time">
            <span class="order-service" data-service="${e(order.type)}">${icon(serviceIcon(order.type))}${uiMarkup(serviceName(order.type))}${table(order)?' · '+table(order):''}</span>
            <span class="order-status" data-state="${e(order.status)}">${uiMarkup(statusName(order))}</span>
        </div>
        <div class="order-ticket-content">${itemMarkup(order)}${noteMarkup(order)}</div>
        <footer class="order-ticket-footer">
            ${!kitchen?`<div class="ticket-handoff"><div class="order-card-total"><span data-ui-copy="Total enregistré">Total enregistré</span><strong>${money(order)}</strong></div>${contactMarkup(order)}</div>`:''}
            ${actionMarkup(order)}
            <button class="order-detail-link" data-open="${id}" aria-label="${e(uiText('Détails et reçu de la commande {number}',{number:orderNumber(order)}))}" title="Détails et reçu" data-ui-title="Détails et reçu">${icon('arrow')}<span class="sr-only" data-ui-copy="Détails &amp; reçu">Détails & reçu</span></button>
        </footer>`;

    }
    function updateTimers() {
        if(!enabled) return;
        root.querySelectorAll('[data-age-id]').forEach(element=>{
            const order=knownOrder(element.dataset.ageId); if(!order) return;
            const age=orderAge(order,Date.now(),threshold); element.dataset.ageTone=age.tone;
            element.textContent=uiText(age.label,age.values)+(age.tone==='late'?uiText(' · en retard'):age.tone==='soon'?uiText(' · à surveiller'):'');
        });
        if(selected && dialog.open) { const element=$('order-detail-age'); if(element) element.textContent=ageText(selected); }
    }
    function render() {
        if(!enabled) return;
        config(); root.dataset.tab=tab; root.dataset.kitchen=String(kitchen); $('admin-app')?.toggleAttribute('data-kitchen',kitchen);
        $('orders-pause').hidden=!mayView(profileRole(profile()),'settings');
        setUiText($('orders-title'),kitchen?'Cuisine':'Commandes');
        setUiText($('orders-connection'), !navigator.onLine?'Hors connexion':activeError?'Synchronisation interrompue':loading?'Chargement…':cached?'Données en cache':'Synchronisé en direct');
        $('orders-connection').dataset.live=String(navigator.onLine&&!activeError&&!loading&&!cached);
        $('orders-period').textContent=`${timezone} · ${threshold ? uiText('repère local {count} min',{count:threshold}) : uiText('sans seuil de délai')}`;
        const problems=[];
        if(activeError) problems.push(activeError);
        if(cached) problems.push('File en cache : les actions attendent la reconnexion et une lecture confirmée.');
        if(partial) problems.push(`${uiText('{count} commandes actives affichées. La file dépasse cette limite : les compteurs sont partiels. Faites vérifier la capacité de la file.',{count:ORDER_LIMIT})}`);
        $('orders-error').dataset.tone=activeError?'error':'attention';
        $('orders-error').hidden=!problems.length; $('orders-error').textContent=problems.map(problem=>uiText(problem)).join(' ');
        const activeIds=new Set(active.slice(0,ORDER_LIMIT).map(order=>order.id));
        const data=[...active.slice(0,ORDER_LIMIT),...historyOrders.filter(order=>!activeIds.has(order.id))];
        const filtered=filterOrders(data,{...filter,kitchen},timezone).sort((a,b)=>(timestampDate(a.createdAt)?.getTime()||0)-(timestampDate(b.createdAt)?.getTime()||0));
        const activeKnown=!loading && !activeError;
        // Tous shows every queue at once, one lane per status.
        const visibleCount=tab==='all'?filtered.length:filtered.filter(order=>orderColumn(order.status)===tab).length;
        const known=tab==='history'?historyLoaded:activeKnown;
        const unavailable=tab==='history'?(historyError?'Historique indisponible':'Chargement de l’historique…'):(activeError?'Files indisponibles':'Chargement des files…');
        const summary=known ? uiText(visibleCount===1?'{count} commande affichée':'{count} commandes affichées',{count:visibleCount}) : uiText(unavailable);
        $('orders-summary').textContent=summary+(known && filter.search ? ' · '+uiText('recherche dans les commandes chargées') : '');
        $('orders-mode-service').setAttribute('aria-pressed',String(!kitchen)); $('orders-mode-kitchen').setAttribute('aria-pressed',String(kitchen));
        $('mtab-all').setAttribute('aria-pressed',String(tab==='all'));
        $('count-all').textContent=activeKnown?String(filtered.filter(order=>orderColumn(order.status)!=='history').length):'—';
        const present=new Set();
        for(const column of ORDER_COLUMNS) {
            const rows=filtered.filter(order=>orderColumn(order.status)===column.id); if(column.id==='history') rows.reverse();
            const list=$(`list-${column.id}`); list.dataset.empty=String(!rows.length);
            const countKnown=column.id==='history'?historyLoaded:activeKnown;
            const count=countKnown?String(rows.length):'—';
            $(`count-${column.id}`).textContent=count; root.querySelector(`[data-count="${column.id}"]`).textContent=count;
            $(`mtab-${column.id}`).setAttribute('aria-pressed',String(tab===column.id));
            const empty=list.querySelector('.orders-queue-empty'); if(empty) empty.remove();
            rows.forEach((order,index)=>{
                present.add(order.id);
                let card=cards.get(order.id); if(!card) {card=document.createElement('article');card.className='order-card';card.dataset.orderId=order.id;cards.set(order.id,card);}
                const fingerprint=JSON.stringify([i18n.getLang(),order,kitchen,canContact(),pending.get(order.id),failures.get(order.id),canAct()]);
                if(card._fingerprint!==fingerprint) {
                    const focused=card.contains(document.activeElement),action=document.activeElement?.dataset.transition;
                    card.innerHTML=cardMarkup(order); card._fingerprint=fingerprint;
                    if(focused) (card.querySelector(`[data-transition="${action}"]:not(:disabled)`) || card.querySelector('[data-open]'))?.focus({preventScroll:true});
                }
                if(list.children[index]!==card) list.insertBefore(card,list.children[index]||null);
            });
            if(!rows.length) {
                const empty=document.createElement('p');empty.className='orders-queue-empty';
                empty.textContent=loading && column.id!=='history'?'Chargement…':activeError && column.id!=='history'?'File indisponible. Utilisez Actualiser.':column.id==='history'&&!historyLoaded?'Chargez les commandes terminées à la demande.':filter.search||filter.date||filter.service!=='all'||filter.status!=='all'?'Aucune commande ne correspond aux filtres.':'Aucune commande dans cette file.';
                setUiText(empty,empty.textContent);
                empty.insertAdjacentHTML('afterbegin',icon(activeError?'alert':loading?'clock':queueIcon(column.id)));list.append(empty);
            }
        }
        for(const [id,card] of cards) if(!present.has(id)) { const focused=card.contains(document.activeElement);card.remove();cards.delete(id);if(focused) $(`order-heading-${tab}`)?.focus({preventScroll:true}); }
        $('orders-history-more').disabled=historyBusy || !navigator.onLine || historyLoaded&&!hasMore&&!historyError;
        setUiText($('orders-history-more'), historyBusy?'Chargement…':historyError?'Réessayer l’historique':!historyLoaded?'Charger l’historique':hasMore?'Charger davantage':'Historique chargé');
        $('orders-history-note').textContent=historyError ? uiText(historyError) : `${uiText('{count} chargée(s)',{count:historyOrders.length})} · ${uiText(filter.date?'date sélectionnée':'7 derniers jours')}${historyLoaded?' · '+uiText('Actualiser pour relire les états.'):'.'}`;
        if(selected && dialog.open) {
            const fp=JSON.stringify([i18n.getLang(),selected,kitchen,canContact(),canAct(),detailError,detailCached,pending.get(selected.id),failures.get(selected.id),driverLoaded,driverError,assignmentBusy,deliveryDrivers.map(d=>[d.id,d.name])]);
            if(fp!==detailFingerprint) renderDetail();
        }
    }
    function renderDetail() {
        if(!selected || !profile()) return;
        detailFingerprint=JSON.stringify([i18n.getLang(),selected,kitchen,canContact(),canAct(),detailError,detailCached,pending.get(selected.id),failures.get(selected.id),driverLoaded,driverError,assignmentBusy,deliveryDrivers.map(d=>[d.id,d.name])]);
        const focused=document.activeElement,footerFocused=$('order-detail-actions').contains(focused),focusedTransition=focused?.dataset.transition;
        const order=selected,contact=canContact();
        const priorAssignment=$('delivery-assignee');
        const savedDriver=priorAssignment?.dataset.order===order.id && priorAssignment.dataset.assigned===(order.deliveryGuyId||'') ? priorAssignment.value : null;
        const assignmentFocus=['delivery-assignee','delivery-assign'].includes(focused?.id)?focused.id:null;
        setUiText($('order-detail-title'),'Commande #{number}', {number:orderNumber(order)});
        const milestones=timelineEntries(order);
        $('order-detail-body').innerHTML=`${stepsMarkup(order)}${!kitchen?customerMarkup(order,contact):''}<div class="order-detail-meta"><span>${uiMarkup(serviceName(order.type))}${table(order)?` · ${table(order)}`:''}</span><strong>${uiMarkup(statusName(order))}</strong><span>${uiMarkup('Reçue')} ${e(clock(timestampDate(order.createdAt),true))}</span><span data-ui-copy="Depuis réception :">Depuis réception : <b id="order-detail-age">${e(ageText(order))}</b></span></div>${detailError?`<p class="orders-feedback" role="alert">${uiMarkup(detailError)}</p>`:''}${detailCached?"<p class=\"orders-feedback\" data-ui-copy=\"Détail en cache. Les actions sont suspendues.\">Détail en cache. Les actions sont suspendues.</p>":''}<section><h3>${icon('chef')}${uiMarkup('À préparer')}</h3>${itemMarkup(order,true)}${noteMarkup(order)}</section>${!kitchen?`<section><h3>${icon('package')}${uiMarkup('Remise de commande')}</h3>${contact&&order.type==='livraison'?`<p>${uiMarkup('Livreur :')} ${e(textValue(order.deliveryGuyName,uiText('Non attribué')))}</p>`:''}<dl class="admin-breakdown"><dt data-ui-copy="Total enregistré">Total enregistré</dt><dd>${money(order)}</dd><dt data-ui-copy="Paiement">Paiement</dt><dd data-ui-copy="Non vérifié">Non vérifié</dd></dl></section>`:''}<section><h3>${icon('clock')}${uiMarkup('Historique enregistré')}</h3><ul class="order-timeline">${milestones.map(entry=>`<li><span>${uiMarkup(entry.label)}</span><time>${e(clock(entry.date,true))}</time></li>`).join('')}</ul><p class="orders-muted" data-ui-copy="Seules les heures enregistrées sont affichées. Aucune durée de cuisson ou preuve d’encaissement n’est déduite.">Seules les heures enregistrées sont affichées. Aucune durée de cuisson ou preuve d’encaissement n’est déduite.</p></section>`;
        if(contact&&order.type==='livraison'&&order.status==='en_livraison'){
            const section=document.createElement('section');section.innerHTML=`<h3>${icon('truck')}${uiMarkup('Attribution au livreur')}</h3><p role="status">${e(uiText(driverError||(!driverLoaded?'Chargement des livreurs…':'Les attributions précédentes ne constituent pas un historique audité.')))}</p><label for="delivery-assignee" data-ui-copy="Livreur">Livreur</label><select id="delivery-assignee" class="admin-button w-full" ${!driverLoaded||assignmentBusy?'disabled':''}><option value="" data-ui-copy="Sans livreur">Sans livreur</option>${deliveryDrivers.map(driver=>`<option value="${e(driver.id)}" ${order.deliveryGuyId===driver.id?'selected':''}>${e(driver.name||uiText('Livreur'))}</option>`).join('')}</select><button id="delivery-assign" class="admin-button primary" ${!driverLoaded||assignmentBusy||!canAct()||detailCached||!!detailError?'disabled':''}>${assignmentBusy?uiMarkup('Enregistrement…'):uiMarkup('Enregistrer l’attribution')}</button>`;
            const select=section.querySelector('select');
            select.dataset.order=order.id;
            select.dataset.assigned=order.deliveryGuyId||'';
            if(savedDriver!==null && Array.from(select.options).some(option=>option.value===savedDriver))select.value=savedDriver;
            $('order-detail-body').append(section);
            if(assignmentFocus && !$(assignmentFocus).disabled)$(assignmentFocus).focus({preventScroll:true});
            section.querySelector('#delivery-assign').onclick=async()=>{
                if(assignmentBusy||!canAct()||detailCached||detailError)return;
                const driverId=section.querySelector('select').value,expected=order.deliveryGuyId||null,version=epoch;
                if((driverId||null)===expected)return;
                assignmentBusy=true;renderDetail();
                try{await assignments.assign({id:order.id,driverId,expected});if(version===epoch)toast('Attribution enregistrée.');}catch(error){if(version===epoch){driverError=error.message;toast(error.message,'error');}}finally{assignmentBusy=false;if(version===epoch&&dialog.open)renderDetail();}
            };
        }
        $('order-detail-actions').innerHTML=`${actionMarkup(order,true)}<button class="admin-button" id="order-print">${icon('printer')}${uiMarkup(kitchen?'Imprimer le bon cuisine':'Imprimer le reçu')}</button>`;
        if(footerFocused) ($('order-detail-actions').querySelector(`[data-transition="${focusedTransition}"]:not(:disabled)`) || $('order-print')).focus({preventScroll:true});
    }
    function openDetail(id) {
        if(!id || !enabled || !['admin','manager','caissier'].includes(profileRole(profile()))) return;
        stopDetail?.(); selected=knownOrder(id); detailError='';detailCached=cached;
        const version=epoch,request=++driverRequest;
        deliveryDrivers=[];driverLoaded=false;driverError='';
        if(selected) renderDetail();
        else {
            setUiText($('order-detail-title'), 'Commande');
            $('order-detail-body').innerHTML="<p class=\"orders-feedback\" role=\"status\" data-ui-copy=\"Chargement de la commande…\">Chargement de la commande…</p>";
            $('order-detail-actions').replaceChildren();
        }
        if(!dialog.open) dialog.showModal();
        let requestedDrivers=false;
        function loadDriversFor(order) {
            if(requestedDrivers||!canContact()||order.type!=='livraison'||order.status!=='en_livraison')return;
            requestedDrivers=true;
            if(driversCache && driversCacheEpoch===version && Date.now()-driversCacheAt<60000) {
                deliveryDrivers=driversCache;driverLoaded=true;renderDetail();return;
            }
            getDocs(query(collection(db,'users'),where('role','in',['livreur','delivery']),limit(51))).then(snap=>{
            if(request!==driverRequest||version!==epoch||!dialog.open)return;
            if(snap.metadata?.fromCache||snap.docs.length>50)throw Error('Liste des livreurs non confirmée ou trop longue.');
            deliveryDrivers=snap.docs.map(d=>({...d.data(),id:d.id})).filter(d=>d.disabled!==true&&d.isActive!==false&&!['disabled','inactive'].includes(d.status));
            driversCache=deliveryDrivers;driversCacheAt=Date.now();driversCacheEpoch=version;driverLoaded=true;renderDetail();
        }).catch(()=>{if(request===driverRequest&&version===epoch&&dialog.open){driverError='Liste indisponible. Vérifiez votre autorisation serveur puis rouvrez ce détail.';renderDetail();}});
        }
        if(selected)loadDriversFor(selected);
        stopDetail=watchOrder(id,(fresh,metadata)=>{
            if(version!==epoch || request!==driverRequest || !enabled || !dialog.open) return;
            if(!fresh) {selected=null;dialog.close();toast('Cette commande n’existe plus.','error');return;}
            selected=fresh;detailCached=metadata?.fromCache===true || metadata?.hasPendingWrites===true;detailError='';loadDriversFor(fresh);renderDetail();
        },error=>{
            if(version!==epoch||request!==driverRequest||!enabled||!dialog.open)return;
            detailError=operationMessage(error);
            if(selected)renderDetail();
            else {$('order-detail-body').innerHTML=`<p class="orders-feedback" role="alert">${uiMarkup(detailError)}</p>`;}
        });
    }
    function printSelected() {
        if(!selected || !enabled || !profile()) return;
        const order=selected,name=textValue(settings()?.restaurantName,'BIGTAC');
        receipt.innerHTML=`<h1>${e(name)}</h1><h2>${kitchen?uiMarkup('Bon cuisine'):uiMarkup('Reçu de commande')} #${e(orderNumber(order))}</h2><p>${uiMarkup(serviceName(order.type))} ${table(order)}</p><p>${e(clock(timestampDate(order.createdAt),true))}</p>${itemMarkup(order,true)}${noteMarkup(order)}${!kitchen?`<p data-ui-copy="Total enregistré :">Total enregistré : <strong>${money(order)}</strong></p><p data-ui-copy="Paiement non vérifié. Ce document ne confirme pas un encaissement.">Paiement non vérifié. Ce document ne confirme pas un encaissement.</p>`:''}`;
        window.print();
    }
    async function changeStatus(id,next,explicitExpected) {
        const order=knownOrder(id);if(!order || !profile()) return false;
        if(pending.has(id)) return false;
        if(!canAct() || dialog.open&&selected?.id===id&&(detailCached||detailError)) {failures.set(id,{code:'offline',message:'Attendez une connexion et une lecture confirmées, puis réessayez.',next,expected:explicitExpected||order.status});render();return false;}
        if(next==='rejected' && !confirm(`Refuser la commande #${orderNumber(order)} ? Cette action est définitive.`)) return false;
        const version=epoch,actor={...profile()},expected=explicitExpected || order.status;
        const operation={next,expected,waiting:false};failures.delete(id);pending.set(id,operation);render();
        const slow=setTimeout(()=>{const operation=pending.get(id);if(operation){operation.waiting=true;render();}},8000);
        try {
            const updated=await commitOrderTransition({id,next,expected,session:actor,currentSession:session});
            if(version!==epoch || !enabled) return true;
            if(selected?.id===id) selected=updated;
            if(HISTORY_STATUSES.includes(next)) {
                const created=timestampDate(updated.createdAt),key=created?dateKey(created,timezone):'',today=dateKey(new Date(),timezone);
                if(key && key>=(filter.date||shiftDay(today,-6)) && key<=(filter.date||today))historyOrders=[updated,...historyOrders.filter(item=>item.id!==id)];
            }
            if(next==='en_livraison') toast(`Commande #${orderNumber(updated)} prête pour ${updated.type==='livraison'?'le livreur':'la remise au client'}.`);
            else toast(`Commande #${orderNumber(updated)} : ${statusName(updated).toLocaleLowerCase('fr')}.`);
            return true;
        } catch(error) {
            if(version!==epoch || !enabled) return false;
            failures.set(id,{code:String(error.code||''),message:operationMessage(error),next,expected});render();return false;
        } finally {clearTimeout(slow);if(pending.get(id)===operation)pending.delete(id);if(version===epoch && enabled)render();}
    }
    async function historyPage(reset=false) {
        if(!enabled || !profile() || historyBusy&&!reset) return;
        if(!navigator.onLine) {historyError='Hors connexion. Reconnectez-vous puis réessayez.';render();return;}
        if(!reset && historyLoaded && !hasMore && !historyError) return;
        const version=epoch,date=filter.date,zone=timezone,request=++historyRequest;
        historyBusy=true;historyError='';if(reset){historyCursor=null;historyOrders=[];historyLoaded=false;hasMore=true;}render();
        try {
            const page=await fetchOrderHistory({date,timezone:zone,cursor:reset?null:historyCursor});
            if(version!==epoch || request!==historyRequest || date!==filter.date || zone!==timezone || !enabled)return;
            const map=new Map((reset?[]:historyOrders).map(order=>[order.id,order]));page.orders.forEach(order=>map.set(order.id,order));
            historyOrders=[...map.values()];historyCursor=page.cursor;hasMore=page.hasMore;historyLoaded=true;
            if(page.cached)historyError='Historique en cache. Reconnectez-vous et actualisez pour vérifier les états.';
        } catch(error){if(version===epoch && request===historyRequest)historyError=operationMessage(error);}
        finally{if(version===epoch && request===historyRequest){historyBusy=false;render();}}
    }
    function setTab(id) {if(id!=='all'&&!ORDER_COLUMNS.some(column=>column.id===id))return;tab=kitchen?'confirmed':id;if(id==='history'&&!historyLoaded&&!historyBusy)historyPage();render();}
    function subscribe() {
        stopLive?.();loading=true;activeError='';cached=false;render();const version=epoch;
        stopLive=watchActiveOrders(snapshot=>{
            if(version!==epoch||!enabled)return;
            loading=false;activeError='';cached=snapshot.cached||snapshot.pending;partial=snapshot.orders.length>ORDER_LIMIT;active=snapshot.orders;
            const incoming=tracker.receive(active,{cached:snapshot.cached,pending:snapshot.pending,partial});
            if(incoming.length){newCount+=incoming.length;$('orders-notification').hidden=false;$('orders-notification').querySelector('span').textContent=`${newCount} nouvelle(s) commande(s) à accepter`;if(sound)playAlert();}
            render();
        },error=>{if(version===epoch&&enabled){loading=false;activeError='Impossible de charger les commandes. Utilisez Actualiser pour réessayer.';active=[];render();}});
    }
    async function playAlert() {
        if(!audio || audio.state!=='running' || !sound)return;
        const oscillator=audio.createOscillator(),gain=audio.createGain();oscillator.type='sine';oscillator.frequency.value=660;gain.gain.setValueAtTime(.0001,audio.currentTime);gain.gain.exponentialRampToValueAtTime(.08,audio.currentTime+.015);gain.gain.exponentialRampToValueAtTime(.0001,audio.currentTime+.22);oscillator.connect(gain);gain.connect(audio.destination);oscillator.start();oscillator.stop(audio.currentTime+.24);
    }
    $('orders-pause').onclick=()=>$('admin-store-status').click();
    $('orders-sound').onclick=async()=>{
        try {if(!sound){const Context=window.AudioContext||window.webkitAudioContext;if(!Context)throw Error();audio ||=new Context();await audio.resume();if(audio.state!=='running')throw Error();}sound=!sound;}
        catch{sound=false;toast('Le son n’est pas disponible. Les alertes visuelles restent actives.','error');}
        setUiText($('orders-sound').querySelector('span'), sound?'Son activé':'Son désactivé');$('orders-sound').setAttribute('aria-pressed',String(sound));
    };
    $('orders-refresh').onclick=()=>{if(enabled){subscribe();if(historyLoaded||tab==='history')historyPage(true);}};
    $('orders-filters-toggle').onclick=()=>{const open=$('orders-filters').hidden;$('orders-filters').hidden=!open;$('orders-filters-toggle').setAttribute('aria-expanded',String(open));};
    $('orders-search').oninput=event=>{filter.search=event.target.value;render();};
    for(const [id,key]of [['service','service'],['status','status'],['date','date']])$(`orders-${id}`).onchange=event=>{
        filter[key]=event.target.value;
        if(key==='status'&&HISTORY_STATUSES.concat('history').includes(filter.status)){kitchen=false;tab='history';if(!historyLoaded)historyPage();}
        if(key==='status'&&['pending','confirmed','en_livraison'].includes(filter.status)){tab=orderColumn(filter.status);if(filter.status!=='confirmed')kitchen=false;}
        if(key==='date') {
            if(filter.date && filter.date!==dateKey(new Date(),timezone) && filter.status==='all'){kitchen=false;tab='history';}
            if(historyLoaded||historyBusy||tab==='history'){historyOrders=[];historyCursor=null;historyLoaded=false;hasMore=true;historyPage(true);}
        }
        render();
    };
    $('orders-threshold').onchange=event=>{const value=Number(event.target.value);if(!Number.isInteger(value)||value<0||value>240){event.target.setCustomValidity('Choisissez un repère entre 0 et 240 minutes.');event.target.reportValidity();return;}event.target.setCustomValidity('');threshold=value;try{localStorage.setItem(`bigtac.order-age.${profile()?.uid}`,String(value));}catch{}updateTimers();render();};
    $('orders-clear').onclick=()=>{filter={search:'',service:'all',status:'all',date:''};for(const key of ['search','date'])$(`orders-${key}`).value='';for(const key of ['service','status'])$(`orders-${key}`).value='all';if(historyLoaded)historyPage(true);render();};
    $('orders-mode-service').onclick=()=>{kitchen=false;render();};$('orders-mode-kitchen').onclick=()=>{kitchen=true;tab='confirmed';filter.status='all';$('orders-status').value='all';render();};
    $('orders-show-new').onclick=()=>{kitchen=false;filter={search:'',service:'all',status:'all',date:''};$('orders-search').value=$('orders-date').value='';$('orders-service').value=$('orders-status').value='all';newCount=0;$('orders-notification').hidden=true;if(historyLoaded)historyPage(true);setTab('pending');$('list-pending').scrollTop=0;$('order-heading-pending').focus({preventScroll:true});};
    $('orders-history-more').onclick=()=>historyPage();
    $('order-detail-close').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{driverRequest++;stopDetail?.();stopDetail=null;selected=null;detailFingerprint='';receipt.replaceChildren();});
    const click=event=>{
        if(event.target.closest('[data-order-contact]')&&!canContact()){event.preventDefault();render();return;}
        if(event.target.closest('#order-print'))return printSelected();
        const button=event.target.closest('[data-tab],[data-open],[data-transition],[data-retry]');
        if(button?.dataset.tab)return setTab(button.dataset.tab);
        if(button?.dataset.open)return openDetail(button.dataset.open);
        if(button?.dataset.transition){const id=button.closest('[data-order-id]')?.dataset.orderId;return changeStatus(id,button.dataset.transition);}
        if(button?.dataset.retry){const failure=failures.get(button.dataset.retry);if(failure)return changeStatus(button.dataset.retry,failure.next,failure.expected);}
        const card=event.target.closest('article[data-order-id]');if(card&&!event.target.closest('button,a,input,select'))openDetail(card.dataset.orderId);
    };
    root.addEventListener('click',click);dialog.addEventListener('click',click);
    window.addEventListener('offline',()=>{if(enabled)render();});window.addEventListener('online',()=>{if(enabled)render();});
    window.addEventListener('bigtac:langchange', () => { if(enabled)render(); });
    return {
        start(){if(enabled)return;enabled=true;epoch++;config();active=[];historyOrders=[];historyCursor=null;historyLoaded=false;historyBusy=false;historyError='';hasMore=true;failures.clear();newCount=0;$('orders-notification').hidden=true;tracker=new IncomingOrderTracker();threshold=DEFAULT_THRESHOLD;try{const saved=Number(localStorage.getItem(`bigtac.order-age.${profile()?.uid}`)??DEFAULT_THRESHOLD);if(Number.isInteger(saved)&&saved>=0&&saved<=240)threshold=saved;}catch{}$('orders-threshold').value=threshold;subscribe();timer=setInterval(updateTimers,30000);},
        stop(){enabled=false;epoch++;$('admin-app')?.removeAttribute('data-kitchen');stopLive?.();stopLive=null;stopDetail?.();stopDetail=null;clearInterval(timer);timer=null;if(dialog.open)dialog.close();$('order-detail-body').replaceChildren();$('order-detail-actions').replaceChildren();active=[];historyOrders=[];detailFingerprint='';driversCache=null;driversCacheAt=0;cards.forEach(card=>card.remove());cards.clear();pending.clear();failures.clear();receipt.replaceChildren();sound=false;setUiText($('orders-sound').querySelector('span'), 'Son désactivé');$('orders-sound').setAttribute('aria-pressed','false');if(audio){audio.close().catch(()=>{});audio=null;}},
        column:setTab,focusOrder:openDetail,changeStatus, settingsChanged(){if(enabled){const before=timezone;config();if(before!==timezone&&(historyLoaded||historyBusy))historyPage(true);render();}},
    };
}
