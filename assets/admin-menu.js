import { setUiText, uiMarkup, uiText, uiBinding } from './i18n.js';
import {icon} from './admin-icons.js';
import {watchMenu,createMenuService} from './admin-menu-service.js';
import {setupMenuImport} from './admin-menu-import.js';
import {createOptionPages} from './admin-options.js';
import {openSheet} from './admin-phone.js';
import {MENU_LIMIT,copy,newId,ordered,categoryFor,materializeProduct,independentProduct,productIssues,groupIssues,imageIssue,fingerprint,selectionPresets,selectionPreset,selectionSummary,applySelectionPreset,groupTemplate,duplicateOption} from './menu-model.js';
import {buildCustomizationSteps,choiceRules,selectionIssue,customizationPrice,moneyCents} from './customization.js';

const e=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=value=>`${new Intl.NumberFormat('fr-MA',{maximumFractionDigits:2}).format(Number(value)||0)} DH`;
const button=(label,action,glyph='note',extra='',customLabel=false)=>`<button type="button" class="admin-button ${action.startsWith('delete')?'is-destructive':''}" data-menu-action="${action}" ${extra}>${icon(glyph)}${customLabel ? `<span>${e(label)}</span>` : uiMarkup(label)}</button>`;
const field=(label,id,content)=>`<label class="menu-field"${id?` for="${id}"`:''}>${uiMarkup(label)}${content}</label>`;
const systemOption=(value,label,selected)=>option(value,label,selected,true);
const input=(id,value='',type='text',extra='')=>`<input id="${id}" name="${id}" type="${type}" value="${e(value)}" ${extra}>`;
const check=(id,label,checked,help='')=>`<label class="menu-check"><input type="checkbox" id="${id}" ${checked?'checked':''}>${help?`<span>${uiMarkup(label)}<small>${uiMarkup(help)}</small></span>`:uiMarkup(label)}</label>`;
const optionHead=name=>`<div class="menu-option-head" aria-hidden="true"><span>${uiMarkup(name)}</span><span>${uiMarkup('Prix ajouté (DH)')}</span><span>${uiMarkup('Disponible')}</span><span></span></div>`;
const option=(value,label,selected,localize=false)=>`<option value="${e(value)}" ${selected?'selected':''} ${localize?uiBinding(label):''}>${e(label)}</option>`;

export function createMenuWorkspace(root,{session,toast,upload}) {
    const service=createMenuService(session);
    let data={menuItems:[],categories:[],modifierGroups:[]},stops=[],running=false,version=0,loading=true,readError='',blocked=true;
    let sharedReady=false;
    let search='',category='all',stock='all',publication='all',selected=new Set(),busy=false,draft=null,expected=null,baseline='',file=null,objectURL=null,section='basic';
    let categoryExpected=null,groupExpected=null,groupDraft=null,groupBaseline='',categoryBaseline='';
    const dialogs={};
    root.className='menu-workspace hidden';
    root.innerHTML=`<header class="menu-heading"><div><h2 data-ui-copy="Menu">Menu</h2><p id="menu-summary" data-ui-copy="Vos produits, leurs choix et leur disponibilité.">Vos produits, leurs choix et leur disponibilité.</p></div><div class="menu-heading-actions">${button('Importer un menu','import','note')}<button class="admin-button primary" data-menu-action="new">${icon('plus')}<span class="menu-add-label" data-short-label="Ajouter" data-ui-short-label="Ajouter" data-ui-copy="Ajouter un produit">Ajouter un produit</span></button></div></header>
        <div class="menu-tools"><label class="menu-search"><span class="sr-only" data-ui-copy="Rechercher un produit">Rechercher un produit</span>${icon('search')}<input id="menu-admin-search" type="search" name="product-search" placeholder="Nom du produit…" autocomplete="off" data-ui-placeholder="Nom du produit…"></label>${button('Gérer les catégories','categories','sliders','data-short-label="Gérer" data-ui-short-label="Gérer"')}${button('Groupes de choix','groups','sliders','data-short-label="Choix" data-ui-short-label="Choix"')}<button type="button" class="admin-button catalog-filter-toggle" id="menu-filter-toggle" aria-expanded="false" aria-controls="menu-filter-panel">${icon('filter')}<span data-ui-copy="Filtres">Filtres</span><b id="menu-filter-count" hidden></b></button></div>
        <div id="menu-filter-panel" class="catalog-filter-panel" hidden>
            ${field('Stock','menu-state',`<select id="menu-state">${systemOption('all','Tous')}${systemOption('available','Disponibles')}${systemOption('stock','En rupture')}</select>`)}
            ${field('Publication','menu-publication',`<select id="menu-publication">${systemOption('all','Tous')}${systemOption('published','Publiés')}${systemOption('hidden','Masqués')}</select>`)}
            <div class="catalog-filter-actions"><button type="button" id="menu-filter-reset" class="admin-button" disabled data-ui-copy="Réinitialiser">Réinitialiser</button>${button('Actualiser','refresh','refresh')}</div>
        </div>
        <nav id="menu-categories-list" class="menu-category-chips" aria-label="Catégories des produits" data-ui-aria-label="Catégories des produits"></nav><div id="menu-feedback" role="status" class="menu-feedback"></div>
        <div id="menu-bulk" class="menu-bulk" hidden><strong id="menu-selected"></strong><select id="menu-bulk-action" aria-label="Action groupée" data-ui-aria-label="Action groupée"><option value="stock" data-ui-copy="Mettre en rupture">Mettre en rupture</option><option value="available" data-ui-copy="Rendre disponible">Rendre disponible</option><option value="hide" data-ui-copy="Masquer">Masquer</option><option value="show" data-ui-copy="Publier">Publier</option><option value="move" data-ui-copy="Changer de catégorie">Changer de catégorie</option><option value="delete" data-ui-copy="Supprimer de la carte">Supprimer de la carte</option></select><select id="menu-bulk-category" aria-label="Catégorie de destination" data-ui-aria-label="Catégorie de destination"></select>${button('Appliquer','bulk','check')}${button('Annuler la sélection','clear','x')}</div>
        <div class="menu-list-heading"><h3 id="active-category-title" data-ui-copy="Tous les produits">Tous les produits</h3><span id="menu-count" role="status"></span></div><div id="items-grid" class="menu-products" aria-label="Produits" data-ui-aria-label="Produits"></div>`;
    const layout=document.createElement('div');layout.className='menu-approved-layout';
    const categoriesPane=document.createElement('aside');categoriesPane.className='menu-approved-categories';
    categoriesPane.innerHTML="<p data-ui-copy=\"Catégories\">Catégories</p>";
    categoriesPane.append(root.querySelector('#menu-categories-list'),root.querySelector('[data-menu-action="categories"]'));
    const productsPane=document.createElement('div');productsPane.className='menu-approved-products';
    for(const selector of ['#menu-feedback','#menu-bulk'])productsPane.append(root.querySelector(selector));
    const productSurface=document.createElement('div');productSurface.className='menu-list-surface';
    productSurface.append(root.querySelector('.menu-list-heading'),root.querySelector('#items-grid'));
    productsPane.append(productSurface);
    layout.append(categoriesPane,productsPane);root.append(layout);
    for(const [id,title] of [['item-editor','Produit'],['menu-categories-dialog','Catégories'],['menu-groups-dialog','Groupes réutilisables'],['menu-group-editor','Groupe de choix'],['menu-preview','Aperçu client'],['menu-import-dialog','Importer un menu']]) {
        if(id==='item-editor')document.getElementById(id)?.remove();
        const dialog=document.createElement('dialog');dialog.id=id;dialog.className='menu-dialog';dialog.setAttribute('aria-labelledby',`${id}-title`);
        dialog.innerHTML=`<header><div><p data-ui-copy="Catalogue">Catalogue</p><h2 id="${id}-title" tabindex="-1" autofocus ${uiBinding(title)}>${e(title)}</h2></div>${button('Fermer','close','x',`data-dialog="${id}" aria-label="Fermer"`)}</header><div class="menu-dialog-body"></div><footer></footer>`;
        document.body.append(dialog);dialogs[id]=dialog;
        dialog.addEventListener('cancel',event=>{event.preventDefault();close(id);});
        dialog.addEventListener('click',event=>{
            dialog.querySelectorAll('.menu-option-actions[open]').forEach(menu=>{
                if(!menu.contains(event.target))menu.open=false;
            });
            const summary=event.target.closest('.menu-option-actions>summary');
            if(!summary||summary.parentElement.open)return;
            const menu=summary.parentElement;
            const bounds=menu.closest('.menu-dialog-body').getBoundingClientRect(),control=menu.getBoundingClientRect();
            const above=control.top-bounds.top,below=bounds.bottom-control.bottom;
            menu.dataset.placement=below>above?'below':'above';
            menu.querySelector('div').style.maxHeight=Math.max(44,Math.max(above,below)-12)+'px';
        });
        dialog.addEventListener('keydown',event=>{
            if(event.key==='Escape'){
                const menu=dialog.querySelector('.menu-option-actions[open]');
                if(menu){event.preventDefault();event.stopPropagation();menu.open=false;menu.querySelector('summary').focus();return;}
            }
            if(event.key!=='Tab')return;
            const targets=[...dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,a[href]')].filter(el=>el.getClientRects().length);
            if(!event.shiftKey&&document.activeElement===targets.at(-1)){event.preventDefault();targets[0]?.focus();}
            else if(event.shiftKey&&document.activeElement===targets[0]){event.preventDefault();targets.at(-1)?.focus();}
        });
    }
    document.getElementById('category-editor-modal')?.remove();
    const body=id=>dialogs[id].querySelector('.menu-dialog-body');
    const footer=id=>dialogs[id].querySelector('footer');
    const $=id=>document.getElementById(id);
    // On phones the dish is one short page. Choices and supplements are lines that open their own page.
    const phone=matchMedia('(max-width:767px)');
    const linkedGroup=id=>{const group=data.modifierGroups.find(row=>row.id===id);return {id,title:group?.title||uiText('Groupe supprimé'),options:group?.options||[]};};
    const optionPages=createOptionPages('item-options-page',{
        groups:()=>draft.mandatoryChoices,extras:()=>draft.supplements,setExtras:rows=>{draft.supplements=rows;},
        changed:()=>{const errors=$('menu-product-errors');if(errors&&!errors.hidden&&!productIssues(materializeProduct(draft,data.modifierGroups),data.categories).length)errors.hidden=true;},
        library:()=>data.menuItems.filter(row=>row.id!==expected?.id),
        shared:{
            linked:()=>draft.modifierGroupIds.map(linkedGroup),
            available:()=>data.modifierGroups.filter(group=>!draft.modifierGroupIds.includes(group.id)),
            attach:id=>{draft.modifierGroupIds.push(id);},
            act:changeLinkedGroup
        }
    });
    phone.addEventListener('change',()=>{if(!draft)return;optionPages.close();syncProduct();if(section==='preview')section='basic';renderEditor();});
    const message=error=>['MenuError','MenuImportError'].includes(error.name)?error.message:'Enregistrement non confirmé. Vérifiez votre connexion ou vos autorisations, puis réessayez.';
    const translateProductIssue=value=>{
        const group=/^Groupe (\d+) : (.+)$/.exec(value);
        return group ? uiText('Groupe {number} : {message}',{number:group[1],message:uiText(group[2])}) : uiText(value);
    };
    const isDirty=()=>draft&&(fingerprint(draft)!==baseline||!!file);
    const allowed=()=>running&&session()&&['admin','manager'].includes(session().role);
    function close(id,force=false) {
        if(!force && busy)return false;
        const dirty=id==='item-editor'?isDirty():id==='menu-group-editor'?groupDraft&&fingerprint(groupDraft)!==groupBaseline:id==='menu-categories-dialog'?categoryExpected!==undefined && categoryFormValue()!==categoryBaseline:false;
        if(!force && dirty&&!confirm('Quitter sans enregistrer les modifications ?'))return false;
        dialogs[id].close();if(id==='item-editor'){optionPages.close();draft=null;file=null;if(objectURL)URL.revokeObjectURL(objectURL);objectURL=null;}
        return true;
    }
    function paint() {
        const categories=data.categories,items=ordered(data.menuItems);
        const rows=items.filter(item=>{
            if(category!=='all'&&categoryFor(item,categories)?.id!==category)return false;
            if(stock==='stock'&&item.isAvailable!==false||stock==='available'&&item.isAvailable===false)return false;
            if(publication==='hidden'&&item.isVisible!==false||publication==='published'&&item.isVisible===false)return false;
            return !search||`${item.name} ${item.category}`.toLocaleLowerCase('fr').includes(search.toLocaleLowerCase('fr'));
        });
        const filtersUsed=Number(stock!=='all')+Number(publication!=='all');
        $('menu-filter-count').textContent=filtersUsed;
        $('menu-filter-count').hidden=!filtersUsed;
        $('menu-filter-reset').disabled=!filtersUsed;
        $('menu-filter-toggle').setAttribute('aria-label',filtersUsed?`Filtres du menu, ${filtersUsed} ${filtersUsed===1?'actif':'actifs'}`:'Filtres du menu');
        $('menu-categories-list').innerHTML=`${button('Tout voir','filter','grid',`data-category="all" aria-pressed="${category==='all'}"`)}${categories.map(row=>button(`${row.name} · ${items.filter(item=>categoryFor(item,categories)?.id===row.id).length}`,'filter','grid',`data-category="${e(row.id)}" aria-pressed="${category===row.id}"`,true)).join('')}`;
        const categoryList=$('menu-categories-list'),activeChip=categoryList.querySelector('[aria-pressed="true"]');
        if(activeChip&&matchMedia('(max-width:767px)').matches){const bounds=categoryList.getBoundingClientRect(),chip=activeChip.getBoundingClientRect();const delta=chip.left<bounds.left+4?chip.left-bounds.left-4:chip.right>bounds.right-4?chip.right-bounds.right+4:0;if(delta)categoryList.scrollTo({left:categoryList.scrollLeft+delta,behavior:'auto'});}
        setUiText($('menu-summary'), '{count} produits · {visible} publiés · {stock} épuisés', {count:items.length,visible:items.filter(item=>item.isVisible!==false).length,stock:items.filter(item=>item.isAvailable===false).length});
        setUiText($('menu-count'), '{shown} / {count} produits', {shown:rows.length,count:items.length});
        const heading=$('active-category-title'), activeCategory=categories.find(row=>row.id===category);
        if(activeCategory){delete heading.dataset.uiCopy;heading.textContent=activeCategory.name;}else setUiText(heading,'Tous les produits');
        setUiText($('menu-feedback'),busy?'Enregistrement…':loading?'Chargement de la carte…':'');
        if(readError)setUiText($('menu-feedback'), readError);
        else if(blocked&&!loading)setUiText($('menu-feedback'), 'Carte en cache, incomplète ou groupes non vérifiés : les modifications attendent une lecture complète du serveur.');
        $('menu-feedback').hidden=!busy&&!loading&&!readError&&!blocked;
        $('items-grid').innerHTML=rows.map(item=>`<div class="menu-product ${item.isAvailable===false?'menu-product--stock':''}" data-product="${e(item.id)}"><div class="menu-product-main"><div class="menu-product-visual"><label class="menu-select"><input type="checkbox" aria-label="${e(uiText('Sélectionner {name}',{name:item.name}))}" data-select="${e(item.id)}" ${selected.has(item.id)?'checked':''}></label><img src="${e(safeImage(item.imageUrl))}" width="72" height="72" alt="" class="menu-product-image"></div><div class="menu-product-info"><h4>${e(item.name)}</h4><p>${e(categoryFor(item,categories)?.name||item.category||uiText('Catégorie manquante'))}</p>${item.description?`<p class="menu-product-description">${e(item.description)}</p>`:''}<div class="menu-badges"><span class="menu-badge ${item.isVisible===false?'muted':'green'}">${icon(item.isVisible===false?'off':'check')}${item.isVisible===false?uiMarkup('Masqué'):uiMarkup('Publié')}</span>${item.isPopular?`<span class="menu-badge purple">${icon('tag')}${uiMarkup('Best Seller')}</span>`:''}${categoryFor(item,categories)?.isVisible===false?"<span class=\"menu-badge amber\" data-ui-copy=\"Catégorie masquée\">Catégorie masquée</span>":''}</div></div><div class="menu-row-actions"><details><summary aria-label="${e(uiText('Autres actions pour {name}',{name:item.name}))}">•••</summary><div>${button('Dupliquer','duplicate','copy',`data-id="${e(item.id)}"`)}${button(item.isVisible===false?'Publier':'Masquer','visibility','off',`data-id="${e(item.id)}"`)}${button('Monter','up','up',`data-id="${e(item.id)}"`)}${button('Descendre','down','down',`data-id="${e(item.id)}"`)}${button('Supprimer','delete-product','trash',`data-id="${e(item.id)}"`)}</div></details>${button('Modifier','edit','edit',`data-id="${e(item.id)}"`)}</div></div><div class="menu-product-bottom"><strong class="menu-price">${money(item.price)}</strong><button class="menu-stock" data-menu-action="stock" data-id="${e(item.id)}" role="switch" aria-checked="${item.isAvailable!==false}" aria-busy="${busy}" aria-label="${e(uiText('Disponibilité de {name}',{name:item.name}))}" ${busy||blocked?'disabled':''}>${icon(item.isAvailable===false?'off':'check')}<span>${item.isAvailable===false?'En rupture':uiMarkup('Disponible')}</span></button></div></div>`).join('')||`<div class="menu-empty">${icon(loading?'clock':'shopping-bag')}<h3>${loading?uiMarkup('Chargement…'):uiMarkup('Aucun produit à afficher')}</h3><p>${search||filtersUsed?uiMarkup('Modifiez vos filtres.'):uiMarkup('Ajoutez votre premier produit ou choisissez une autre catégorie.')}</p></div>`;
        root.querySelectorAll('img').forEach(img=>img.onerror=()=>{img.onerror=null;img.src='assets/tacos-campaign.jpg';});
        $('menu-bulk').hidden=!selected.size;setUiText($('menu-selected'),'{count} sélectionné(s)',{count:selected.size});
        $('menu-bulk-category').innerHTML=categories.map(row=>option(row.id,row.name)).join('');
        root.querySelectorAll('button[data-menu-action]:not([data-menu-action=filter]):not([data-menu-action=refresh]):not([data-menu-action=clear])').forEach(button=>button.disabled=busy||blocked);
    }
    function safeImage(value){return typeof value==='string'&&(/^(https?:|blob:)/.test(value)||/^assets\/[\w./-]+$/.test(value))?value:'assets/tacos-campaign.jpg';}
    async function operation(action,done) {
        if(busy||blocked||!allowed())return false;busy=true;readError='';const generation=version;paint();
        document.querySelectorAll('.menu-dialog[open] button').forEach(button=>button.disabled=true);
        const activeDialog=Object.values(dialogs).find(dialog=>dialog.open);let status=activeDialog?.querySelector('[data-save-state]');
        if(status){setUiText(status, 'Enregistrement…');status.setAttribute('role','status');}
        try {await action();if(generation===version){toast('Modification enregistrée.');done?.();}return true;}
        catch(error){if(generation===version){toast(message(error),'error');if(status){setUiText(status, message(error));status.setAttribute('role','alert');}else{readError=message(error);}}return false;}
        finally{if(generation===version){busy=false;paint();document.querySelectorAll('.menu-dialog button').forEach(button=>button.disabled=false);}}
    }
    setupMenuImport(dialogs['menu-import-dialog'], {service, operation});
    window.addEventListener('bigtac:langchange', () => {
        if(running)paint();
        for(const box of document.querySelectorAll('.menu-dialog [data-group-index]')) {
            const shared=box.classList.contains('shared');
            const group=shared?groupDraft:draft?.mandatoryChoices[Number(box.dataset.groupIndex)];
            if(group)box.querySelector('[data-rule-summary]').textContent=selectionSummary(group);
        }
    });
    function openProduct(id,duplicate=false) {
        if(!allowed()||blocked)return;
        const source=data.menuItems.find(row=>row.id===id);expected=duplicate?null:source||null;
        draft=source?(duplicate?independentProduct(materializeProduct(source,data.modifierGroups)):copy(source)):{name:'',description:'',price:0,categoryId:category==='all'?data.categories[0]?.id||'':category,isAvailable:true,isVisible:true,isPopular:false,mandatoryChoices:[],supplements:[],modifierGroupIds:[],order:Math.max(-1,...data.menuItems.map(row=>Number(row.order)||0))+1};
        draft.categoryId ||= categoryFor(draft,data.categories)?.id||'';
        draft.description ||= '';draft.price=Number(draft.price??0);draft.isAvailable=draft.isAvailable!==false;draft.isVisible=draft.isVisible!==false;draft.isPopular=draft.isPopular===true;
        if(!expected)draft.order=Math.max(-1,...data.menuItems.map(row=>Number(row.order)||0))+1;
        draft.mandatoryChoices ||= [];draft.supplements ||= [];draft.modifierGroupIds ||= [];
        draft.mandatoryChoices=draft.mandatoryChoices.map(group=>({...group,type:group.type||'radio',min:group.min??(group.type==='checkbox'?0:1),max:group.type==='radio'||!group.type?1:group.max??0,options:(group.options||[]).map(row=>({...row,price:row.price??0}))}));
        baseline=fingerprint(draft);file=null;section='basic';renderEditor();dialogs['item-editor'].showModal();body('item-editor').scrollTop=0;
    }
    function tab(label,id,glyph){return `<button type="button" data-menu-action="editor-tab" data-tab="${id}" aria-pressed="${section===id}">${icon(glyph)}${uiMarkup(label)}</button>`;}
    function renderEditor() {
        if(!draft)return;
        const editorBody=body('item-editor'),previousScroll=editorBody.scrollTop;
        const expanded=[...editorBody.querySelectorAll('[data-rule-key][open]')].map(el=>el.dataset.ruleKey);
        setUiText($('item-editor-title'), expected?'Modifier le produit':'Nouveau produit');
        const basicHidden=section!=='basic'&&!phone.matches,publishHidden=section!=='publish'&&!phone.matches;
        const basic=`<section data-editor-panel="basic" ${basicHidden?'hidden':''}><h3>${icon('note')}${uiMarkup('Informations du produit')}</h3><div class="editor-basics"><div class="editor-details">${field('Nom du produit','input-name',input('input-name',draft.name,'text',`autocomplete="off" required maxlength="160" placeholder="${uiText('Ex. Tacos poulet')}" data-ui-placeholder="Ex. Tacos poulet"`))}${field('Description','input-desc',`<textarea id="input-desc" name="description" rows="2" maxlength="1500" placeholder="${uiText('Ce qu’il y a dedans')}" data-ui-placeholder="Ce qu’il y a dedans">${e(draft.description)}</textarea>`)}<div class="menu-field-pair">${field('Catégorie','input-category',`<select id="input-category">${systemOption('','Choisir une catégorie')}${data.categories.map(row=>option(row.id,row.name,row.id===draft.categoryId)).join('')}</select>`)}${field(phone.matches?'Prix (DH)':'Prix de base (DH)','input-price',input('input-price',draft.price,'number','min="0" max="1000000" step="0.01" inputmode="decimal"'))}</div></div><aside class="editor-media"><h4 data-ui-copy="Photo du produit">Photo du produit</h4><div class="menu-image-editor"><label class="editor-image-frame" for="menu-image-file" aria-label="${uiText(objectURL||draft.imageUrl?'Remplacer la photo du produit':'Ajouter la photo du produit')}"><span class="editor-image-placeholder">${icon('image')}<span data-ui-copy="Ajoutez votre photo">Ajoutez votre photo</span></span><b class="photo-badge">${icon('camera')}</b><img id="menu-image-preview" ${!objectURL&&!draft.imageUrl?'hidden':''} src="${e(objectURL||safeImage(draft.imageUrl))}" width="120" height="100" alt="Aperçu du produit" data-ui-alt="Aperçu du produit"></label><div class="catalog-photo-caption" id="product-photo-caption" hidden><strong></strong><span></span></div><div class="editor-photo-control"><input id="menu-image-file" class="editor-file-input" type="file" accept="image/jpeg,image/png,image/webp" aria-describedby="menu-photo-filename menu-photo-help"><label class="editor-photo-button" for="menu-image-file">${objectURL||draft.imageUrl?uiMarkup('Remplacer la photo'):uiMarkup('Ajouter une photo')}</label></div><p id="menu-photo-filename" class="editor-photo-filename">${e(file?.name||uiText(draft.imageUrl?'Photo actuelle':'Aucun fichier sélectionné'))}</p><p id="menu-photo-help" class="editor-photo-help" data-ui-copy="JPG, PNG ou WebP · 5 Mo maximum">JPG, PNG ou WebP · 5 Mo maximum</p>${button('Retirer l’image','remove-image','x')}<p id="menu-upload-progress" role="status"></p></div></aside></div></section>`;
        const publish=`<section data-editor-panel="publish" ${publishHidden?'hidden':''}><h3>${icon('check')}${uiMarkup('Disponibilité et publication')}</h3>${check('input-available','Disponible à la commande',draft.isAvailable!==false,'En rupture, le produit reste affiché mais ne peut plus être commandé.')}${check('input-visible','Publié sur la carte',draft.isVisible!==false)}${check('input-popular','Afficher dans Best Seller',draft.isPopular===true)}<p class="menu-help" data-ui-copy="Le classement des produits se règle avec Monter / Descendre dans la liste. Une duplication commence masquée.">Le classement des produits se règle avec Monter / Descendre dans la liste. Une duplication commence masquée.</p></section>`;
        const errorLine='<div id="menu-product-errors" class="menu-inline-error" role="alert" hidden></div>';
        const phoneForm=()=>`${errorLine}<form id="item-form" novalidate>${basic}<section data-editor-panel="options"><h3>${uiMarkup('Choix et suppléments')}</h3><div id="item-options"></div></section><section data-editor-panel="publish"><h3>${uiMarkup('Sur le menu')}</h3><div class="form-card">${check('input-available','Disponible à la commande',draft.isAvailable!==false,'À désactiver en cas de rupture.')}${check('input-visible','Publié sur la carte',draft.isVisible!==false)}${check('input-popular','Afficher dans Best Seller',draft.isPopular===true)}</div></section><div class="form-card form-ends">${button('Voir comme un client','phone-preview','eye')}${expected?button('Supprimer le produit','delete-product','trash',`data-id="${e(expected.id)}"`):''}</div></form>`;
        const tabbedForm=()=>`<nav class="menu-editor-tabs" aria-label="Sections du produit" data-ui-aria-label="Sections du produit">${tab('Informations','basic','note')}${tab('Choix','choices','sliders')}${tab('Suppléments','extras','plus')}${tab('Publication','publish','check')}${tab('Aperçu','preview','external-link')}</nav>${errorLine}<form id="item-form" novalidate>${basic}<section data-editor-panel="choices" ${section!=='choices'?'hidden':''}><h3 data-ui-copy="Choix du client">${icon('sliders')}${uiMarkup('Choix du client')}</h3><p class="menu-help" data-ui-copy="Configurez les tailles, sauces ou viandes.">Configurez les tailles, sauces ou viandes.</p><div id="container-choices">${draft.mandatoryChoices.map((group,index)=>(draft.modifierGroupIds||[]).includes(group.sourceGroupId)?'':groupEditor(group,index)).join('')}</div><div class="menu-group-create">${templatePicker('menu-choice-template')}${button('Ajouter un groupe','add-choice','plus')}</div><div class="menu-shared-attach" ${data.modifierGroups.length||draft.modifierGroupIds?.length?'':'hidden'}><h4 data-ui-copy="Réutiliser un groupe partagé">Réutiliser un groupe partagé</h4><select id="menu-attach-group" aria-label="Groupe à lier" data-ui-aria-label="Groupe à lier">${data.modifierGroups.filter(group=>!(draft.modifierGroupIds||[]).includes(group.id)).map(group=>option(group.id,`${group.title} · ${group.kind==='supplements'?'suppléments':'choix'}`)).join('')}</select>${button('Lier au produit','attach-group','sliders')}<div>${(draft.modifierGroupIds||[]).map((id,index)=>{const group=data.modifierGroups.find(row=>row.id===id);return `<div class="menu-linked"><span>${icon('sliders')}${e(group?.title||uiText('Groupe supprimé'))}</span>${button('Copie indépendante','detach-group','note',`data-id="${e(id)}"`)}${button('Monter','linked-up','up',`data-index="${index}"`)}${button('Détacher','unlink-group','x',`data-id="${e(id)}"`)}</div>`;}).join('')}</div><p class="menu-help" data-ui-copy="Les changements partagés s’appliquent à tous les produits liés après enregistrement. Une copie indépendante reste propre à ce produit.">Les changements partagés s’appliquent à tous les produits liés après enregistrement. Une copie indépendante reste propre à ce produit.</p></div></section><section data-editor-panel="extras" ${section!=='extras'?'hidden':''}><h3 data-ui-copy="Suppléments payants">${icon('plus')}${uiMarkup('Suppléments payants')}</h3><p class="menu-help" data-ui-copy="Plusieurs suppléments facultatifs peuvent être sélectionnés par le client.">Plusieurs suppléments facultatifs peuvent être sélectionnés par le client.</p>${draft.supplements.some(row=>!(draft.modifierGroupIds||[]).includes(row.sourceGroupId))?optionHead('Supplément'):''}<div id="container-supplements">${draft.supplements.map((row,index)=>(draft.modifierGroupIds||[]).includes(row.sourceGroupId)?'':optionEditor(row,index,'extra')).join('')}</div><div class="menu-group-footer">${button('Ajouter un supplément','add-extra','plus')}</div></section>${publish}<section data-editor-panel="preview" ${section!=='preview'?'hidden':''}><h3>${icon('external-link')}${uiMarkup('Aperçu local non publié')}</h3><div id="menu-product-preview"></div></section></form>`;
        editorBody.innerHTML=phone.matches?phoneForm():tabbedForm();
        if(phone.matches)optionPages.renderList($('item-options'));
        footer('item-editor').innerHTML=`<p data-save-state role="status">${expected?uiMarkup('Enregistrer pour appliquer.'):uiMarkup('Brouillon non publié.')}</p><div>${expected&&!phone.matches?button('Supprimer le produit','delete-product','trash',`data-id="${e(expected.id)}" aria-label="Supprimer le produit"`):''}${button('Annuler','close','x','data-dialog="item-editor"')}<button id="btn-save-item" class="admin-button primary" data-menu-action="save-product">${icon('check')}${uiMarkup('Enregistrer')}</button></div>`;
        if(section==='preview'&&!phone.matches)renderPreview($('menu-product-preview'),materializeProduct(draft,data.modifierGroups));
        updatePhotoCaption();
        syncEditorTabs();
        for(const key of expanded){const details=editorBody.querySelector(`[data-rule-key="${key}"]`);if(details)details.open=true;}
        editorBody.scrollTop=previousScroll;
    }
    function updatePhotoCaption() {
        const caption=$('product-photo-caption');
        if(!caption)return;
        caption.hidden=!draft.name&&!String(draft.price??'').trim();
        caption.querySelector('strong').textContent=draft.name;
        caption.querySelector('span').textContent=String(draft.price??'').trim()?money(draft.price):'';
    }
    function syncEditorTabs() {
        const tabs=body('item-editor').querySelector('.menu-editor-tabs');
        if(!tabs)return;
        tabs.querySelectorAll('[data-tab]').forEach(tab=>tab.setAttribute('aria-pressed',String(tab.dataset.tab===section)));
        const activeTab=tabs.querySelector('[aria-pressed="true"]');
        const rail=tabs.getBoundingClientRect(),active=activeTab.getBoundingClientRect();
        tabs.scrollLeft+=active.left<rail.left?active.left-rail.left:Math.max(0,active.right-rail.right);
    }
    function optionEditor(row,index,kind,groupIndex='') {
        const attrs=`data-kind="${kind}" data-group="${groupIndex}" data-index="${index}"`;
        return `<div class="menu-option-row" data-option-kind="${kind}" data-group="${groupIndex}" data-index="${index}">${field('Option','',`<input aria-label="Nom de l’option" data-option-field="name" value="${e(row.name)}" maxlength="120" data-ui-aria-label="Nom de l’option">`)}${field('Prix ajouté (DH)','',`<input aria-label="Prix de l’option" type="number" step="0.01" min="0" inputmode="decimal" data-option-field="price" value="${e(row.price??0)}" data-ui-aria-label="Prix de l’option">`)}<label class="menu-option-check" data-ui-copy="Disponible"><input type="checkbox" data-option-field="isAvailable" ${row.isAvailable!==false?'checked':''}>Disponible</label><details class="menu-option-actions"><summary title="Actions de l’option" aria-label="Actions de l’option ${e(row.name||index+1)}" data-ui-title="Actions de l’option">${icon('more')}</summary><div>${button('Monter','option-up','up',attrs)}${button('Descendre','option-down','down',attrs)}${button('Dupliquer','option-duplicate','copy',attrs)}${button('Retirer','option-remove','trash',attrs)}</div></details></div>`;
    }
    function templatePicker(id){return field('Modèle de départ (prix à vérifier)',id,`<select id="${id}">${[['blank','Groupe vide'],['sizes','Tailles'],['sauces','Sauces'],['meats','Viandes']].map(([key,label])=>systemOption(key,label)).join('')}</select>`);}
    function groupEditor(group,index,shared=false) {
        const disabled=group.kind==='supplements'?'disabled':'';
        const currentPreset=group.type==='radio'&&Number(group.min??1)===0?'custom':selectionPreset(group);
        return `<fieldset class="menu-choice-group ${shared?'shared':''}" data-group-index="${index}"><legend>${shared?uiMarkup('Groupe partagé'):uiMarkup('Groupe {number}',{number:index+1})}</legend><div class="menu-group-config">${field('Nom du groupe','',`<input aria-label="Nom du groupe" data-group-field="title" value="${e(group.title)}" data-ui-aria-label="Nom du groupe">`)}${field('Règle de sélection','',`<select aria-label="Règle de sélection" data-selection-preset ${disabled} data-ui-aria-label="Règle de sélection">${selectionPresets.map(([key,label])=>systemOption(key,label,key===currentPreset)).join('')}</select>`)}</div><p class="menu-rule-summary" data-rule-summary>${e(selectionSummary(group))}</p><details class="menu-rule-details" data-rule-key="${shared?'shared':'product'}-${index}"><summary data-ui-copy="Ajuster">Ajuster</summary><div class="menu-rule-fields">${field('Type de choix','',`<select aria-label="Type de sélection" data-group-field="type" ${disabled} data-ui-aria-label="Type de sélection">${systemOption('radio','Choix unique',group.type==='radio')}${systemOption('checkbox','Choix multiple',group.type==='checkbox')}</select>`)}<label class="menu-option-check" data-ui-copy="Choix obligatoire"><input type="checkbox" data-group-required ${disabled} ${Number(group.min)>0?'checked':''}>Choix obligatoire</label>${field('Minimum requis','',`<input aria-label="Minimum requis" data-group-field="min" ${disabled} type="number" min="0" value="${e(group.min??(group.type==='radio'?1:0))}" data-ui-aria-label="Minimum requis">`)}${field('Maximum','',`<input aria-label="Maximum" data-group-field="max" ${disabled} type="number" min="0" value="${e(group.max??(group.type==='radio'?1:0))}" data-ui-aria-label="Maximum">`)}</div><p class="menu-help" data-ui-copy="Minimum 0 : facultatif. Maximum 0 : toutes les options, pour un choix multiple.">Minimum 0 : facultatif. Maximum 0 : toutes les options, pour un choix multiple.</p></details><p class="menu-inline-error" data-group-error role="status" hidden></p>${optionHead('Option')}<div class="menu-group-options">${(group.options||[]).map((row,optionIndex)=>optionEditor(row,optionIndex,shared?'shared':'choice',index)).join('')}</div><div class="menu-group-footer">${button('Ajouter une option','add-option','plus',`data-index="${index}" data-shared="${shared}"`)}${shared?'':`<details class="menu-option-actions"><summary title="Actions du groupe" aria-label="Actions du groupe ${index+1}" data-ui-title="Actions du groupe">${icon('more')}</summary><div>${button('Monter le groupe','choice-up','up',`data-index="${index}"`)}${button('Retirer le groupe','choice-remove','trash',`data-index="${index}"`)}</div></details>`}</div></fieldset>`;
    }
    function syncProduct() {
        if(!draft||!$('item-form'))return;
        draft.name=$('input-name').value;draft.description=$('input-desc').value;draft.price=$('input-price').value===''?'':Number($('input-price').value);draft.categoryId=$('input-category').value;
        for(const [field,id] of [['isAvailable','input-available'],['isVisible','input-visible'],['isPopular','input-popular']])draft[field]=$(id).checked;
    }
    async function saveProduct() {
        syncProduct();const resolved=materializeProduct(draft,data.modifierGroups),issues=productIssues(resolved,data.categories);
        const errors=$('menu-product-errors');errors.hidden=!issues.length;errors.textContent=issues.map(row=>translateProductIssue(row[1])).join(' ');
        $('menu-product-field-error')?.remove();
        body('item-editor').querySelectorAll('[aria-invalid]').forEach(el=>{el.removeAttribute('aria-invalid');el.removeAttribute('aria-describedby');});
        if(issues.length&&phone.matches&&['choices','extras'].includes(issues[0][0])){optionPages.openIssue();return false;}
        if(issues.length){section=['choices','extras'].includes(issues[0][0])?issues[0][0]:'basic';if(!phone.matches)body('item-editor').querySelectorAll('[data-editor-panel]').forEach(el=>el.hidden=el.dataset.editorPanel!==section);syncEditorTabs();const id={name:'input-name',price:'input-price',categoryId:'input-category'}[issues[0][0]];const target=id?$(id):errors;if(id){const inline=document.createElement('p');inline.id='menu-product-field-error';inline.className='editor-field-error';setUiText(inline, issues[0][1]);(target.closest(phone.matches?'.menu-field':'.menu-field-pair')||target).after(inline);errors.hidden=true;}target.setAttribute('aria-invalid','true');if(id)target.setAttribute('aria-describedby','menu-product-field-error');target.tabIndex ||= -1;target.focus({preventScroll:true});target.scrollIntoView({block:'center'});return false;}
        const generation=version;
        return operation(async()=>{
            let imageUrl=draft.imageUrl||'';
            if(file){const issue=imageIssue(file);if(issue)throw Error(issue);imageUrl=await upload(file,progress=>{if(version===generation&&$('menu-upload-progress'))setUiText($('menu-upload-progress'),'Envoi de l’image : {progress}%',{progress});});}
            if(generation!==version||!allowed())throw Error('Session changée');
            const payload={};for(const key of ['name','description','categoryId','price','isAvailable','isVisible','isPopular','mandatoryChoices','supplements','modifierGroupIds','order'])if(draft[key]!==undefined)payload[key]=copy(draft[key]);
            payload.name=payload.name.trim();payload.price=Number(payload.price);payload.imageUrl=imageUrl;
            payload.mandatoryChoices=payload.mandatoryChoices.map(group=>({...group,min:Number(group.min??(group.type==='radio'?1:0)),max:Number(group.max??(group.type==='radio'?1:0)),options:group.options.map(row=>({...row,price:Number(row.price)}))}));payload.supplements=payload.supplements.map(row=>({...row,price:Number(row.price)}));
            await service.product(payload,expected,data.categories);
        },()=>close('item-editor',true));
    }
    function openCategories(id) {
        if(!allowed()||blocked)return;categoryExpected=id?data.categories.find(row=>row.id===id)||null:null;renderCategories();dialogs['menu-categories-dialog'].showModal();
    }
    function categoryFormValue(){return dialogs['menu-categories-dialog'].open&&$('menu-category-name')?JSON.stringify([$('menu-category-name').value,$('menu-category-visible').checked]):'';}
    const productCount=count=>count===1?uiMarkup('1 produit'):uiMarkup('{count} produits',{count});
    function renderCategories() {
        body('menu-categories-dialog').innerHTML=`<p class="menu-help" data-ui-copy="Renommer une catégorie garde ses produits. Avant d’en supprimer une, vous choisirez où vont ses produits.">Renommer une catégorie garde ses produits. Avant d’en supprimer une, vous choisirez où vont ses produits.</p><div class="menu-category-editor">${field(categoryExpected?'Renommer la catégorie':'Nouvelle catégorie','menu-category-name',input('menu-category-name',categoryExpected?.name||''))}${check('menu-category-visible','Afficher cette catégorie',categoryExpected?.isVisible!==false)}${button('Enregistrer la catégorie','save-category','check')}<p data-save-state role="status"></p></div><div class="menu-category-list">${data.categories.map(row=>`<article data-category-id="${e(row.id)}"><h3>${icon('grid')}${e(row.name)}</h3><p>${productCount(data.menuItems.filter(item=>categoryFor(item,data.categories)?.id===row.id).length)} · ${row.isVisible===false?uiMarkup('Masquée'):uiMarkup('Visible')}</p><div>${button('Modifier','edit-category','note',`data-id="${e(row.id)}"`)}${button('Monter','category-up','up',`data-id="${e(row.id)}"`)}${button('Supprimer','delete-category','trash',`data-id="${e(row.id)}"`)}</div><label data-ui-copy="Déplacer les produits vers">Déplacer les produits vers<select data-destination="${e(row.id)}"><option value="" data-ui-copy="Choisir avant suppression…">Choisir avant suppression…</option>${data.categories.filter(cat=>cat.id!==row.id).map(cat=>option(cat.id,cat.name)).join('')}</select></label></article>`).join('')}</div>`;
        footer('menu-categories-dialog').innerHTML=`<div>${button('Importer un menu','import','note')}${button('Terminé','close','check','data-dialog="menu-categories-dialog"')}</div>`;
        categoryBaseline=JSON.stringify([categoryExpected?.name||'',categoryExpected?.isVisible!==false]);
    }
    function openGroups() {
        if(!allowed()||blocked)return;
        body('menu-groups-dialog').innerHTML=`<div class="menu-library-intro">${icon('sliders')}${uiMarkup('Créez une fois vos sauces, viandes ou suppléments, puis liez-les aux produits.')}</div>${button('Créer un groupe','new-group','plus')}<div class="menu-library">${data.modifierGroups.map(group=>`<article><h3>${icon('sliders')}${e(group.title)}</h3><p>${group.options.length===1?uiMarkup('1 option'):uiMarkup('{count} options',{count:group.options.length})} · ${productCount((group.productIds||[]).length)}</p><div>${button('Modifier le groupe partagé','edit-group','note',`data-id="${e(group.id)}"`)}${button('Dupliquer','duplicate-group','plus',`data-id="${e(group.id)}"`)}${button('Supprimer et détacher','delete-group','trash',`data-id="${e(group.id)}"`)}</div></article>`).join('')||"<p class=\"menu-empty\" data-ui-copy=\"Aucun groupe partagé. Les choix existants restent dans chaque produit.\">Aucun groupe partagé. Les choix existants restent dans chaque produit.</p>"}</div>`;
        footer('menu-groups-dialog').innerHTML=button('Terminé','close','check','data-dialog="menu-groups-dialog"');dialogs['menu-groups-dialog'].showModal();
    }
    function openGroup(id,duplicate=false) {
        const source=data.modifierGroups.find(row=>row.id===id);groupExpected=duplicate?null:source||null;groupDraft=source?copy(source):{title:'',type:'radio',min:1,max:1,kind:'choice',options:[{id:newId(),name:'',price:0,isAvailable:true}]};
        if(duplicate){delete groupDraft.id;groupDraft.productIds=[];groupDraft.title+=' (copie)';groupDraft.options=groupDraft.options.map(option=>({...option,id:newId()}));}
        groupBaseline=fingerprint(groupDraft);renderGroup();dialogs['menu-group-editor'].showModal();
    }
    function renderGroup(){const expanded=body('menu-group-editor').querySelector('.menu-rule-details')?.open;body('menu-group-editor').innerHTML=`<p class="menu-library-intro">${icon('sliders')}${groupExpected?uiMarkup('Produits liés, mis à jour ensemble : {count}',{count:(groupExpected.productIds||[]).length}):uiMarkup('Groupe réutilisable indépendant.')}</p><div id="menu-group-error" role="alert" hidden></div>${field('Usage du groupe','menu-group-kind',`<select id="menu-group-kind">${systemOption('choice','Choix du client',groupDraft.kind!=='supplements')}${systemOption('supplements','Suppléments facultatifs',groupDraft.kind==='supplements')}</select>`)}<details class="menu-template-details"><summary data-ui-copy="Partir d’un modèle">Partir d’un modèle</summary><div>${templatePicker('menu-group-template')}${button('Utiliser ce modèle','group-template','sliders')}</div></details>${groupEditor(groupDraft,0,true)}`;footer('menu-group-editor').innerHTML=`<p data-save-state role="status"></p>${button('Annuler','close','x','data-dialog="menu-group-editor"')}<button class="admin-button primary" data-menu-action="save-group">${icon('check')}Enregistrer le groupe</button>`;if(expanded)body('menu-group-editor').querySelector('.menu-rule-details').open=true;}
    function renderPreview(container,product) {
        const steps=buildCustomizationSteps(product);
        const rulesByStep=steps.map(choiceRules);
        const selections={};
        try {
            moneyCents(product.price||0);
            rulesByStep.flatMap(rules=>rules.options).forEach(option=>moneyCents(option.price||0));
        } catch {
            container.innerHTML="<p class=\"menu-inline-error\" role=\"alert\" data-ui-copy=\"Corrigez les prix : deux décimales maximum avant la simulation.\">Corrigez les prix : deux décimales maximum avant la simulation.</p>";
            container.onchange=null;
            return;
        }
        const soldOut=product.isAvailable===false;
        container.innerHTML=`
            <article class="menu-customer-preview">
                <img src="${e(objectURL||safeImage(product.imageUrl))}" alt="" width="320" height="180">
                <div class="menu-preview-body">
                    <div class="menu-preview-title">
                        <h4>${e(product.name||'Nom du produit')}</h4>
                        <span class="menu-badge ${soldOut?'amber':'green'}">${soldOut?uiMarkup('Rupture de stock'):uiMarkup('Disponible')}</span>
                    </div>
                    ${product.description?'<p class="menu-preview-description">'+e(product.description)+'</p>':''}
                    ${steps.length?`<div class="menu-preview-base"><span data-ui-copy="Prix de base">Prix de base</span><b>${money(product.price)}</b></div>`:''}
                    ${steps.map((step,index)=>{
                        const rules=rulesByStep[index];
                        return `<fieldset class="menu-preview-step">
                            <legend>${e(step.title)} <small>${e(selectionSummary({type:rules.radio?'radio':'checkbox',min:rules.min,max:rules.max}))}</small></legend>
                            ${rules.options.map((row,i)=>`<label><input type="${rules.radio?'radio':'checkbox'}" name="preview-${index}" data-preview-step="${index}" data-preview-option="${i}"><span>${e(row.name)}</span><b>+ ${money(row.price)}</b></label>`).join('')}
                        </fieldset>`;
                    }).join('')}
                    ${steps.length?'<p id="menu-preview-issue" role="status"></p>':''}
                </div>
                <div class="menu-preview-summary" aria-live="polite" aria-atomic="true">
                    <span data-ui-copy="Total">Total</span><strong id="menu-preview-total">${money(product.price)}</strong>
                </div>
            </article>`;
        container.onchange=null;
        if(!steps.length)return;
        const issue=container.querySelector('#menu-preview-issue');
        const total=container.querySelector('#menu-preview-total');
        const updateIssue=()=>{issue.textContent=uiText(steps.map((step,i)=>selectionIssue(step,selections[i])).find(Boolean)||'');};
        updateIssue();
        container.onchange=event=>{
            const systemOption=(value,label,selected)=>option(value,label,selected,true);
const input=event.target;
            if(input.dataset.previewStep===undefined)return;
            const index=Number(input.dataset.previewStep);
            const rules=rulesByStep[index];
            const row=rules.options[Number(input.dataset.previewOption)];
            const current=selections[index]||[];
            if(input.checked&&!rules.radio&&current.length>=rules.max){
                input.checked=false;
                setUiText(issue,'Maximum {count} option(s).',{count:rules.max});
                return;
            }
            selections[index]=rules.radio?[row]:input.checked?[...current,row]:current.filter(value=>value!==row);
            total.textContent=money(customizationPrice(product,selections));
            updateIssue();
        };
    }
    function changeLinkedGroup(action,id){
        if(action==='linked-up')return move(draft.modifierGroupIds,draft.modifierGroupIds.indexOf(id),-1);
        if(action==='detach-group'){const resolved=materializeProduct({mandatoryChoices:draft.mandatoryChoices.filter(row=>row.sourceGroupId===id),supplements:draft.supplements.filter(row=>row.sourceGroupId===id),modifierGroupIds:[id]},data.modifierGroups);draft.mandatoryChoices.push(...resolved.mandatoryChoices.map(({sourceGroupId,...row})=>row));draft.supplements.push(...resolved.supplements.map(({sourceGroupId,...row})=>row));}
        draft.modifierGroupIds=draft.modifierGroupIds.filter(value=>value!==id);draft.mandatoryChoices=draft.mandatoryChoices.filter(row=>row.sourceGroupId!==id);draft.supplements=draft.supplements.filter(row=>row.sourceGroupId!==id);
    }
    function move(rows,index,direction){if(index<0||index+direction<0||index+direction>=rows.length)return;[rows[index],rows[index+direction]]=[rows[index+direction],rows[index]];}
    function groupFeedback(fieldset,target){
        const issues=groupIssues(target),feedback=fieldset.querySelector('[data-group-error]');
        if(feedback){feedback.hidden=!issues.length;feedback.textContent=issues.map(issue=>uiText(issue)).join(' ');}
        const preset=fieldset.querySelector('[data-selection-preset]');if(preset)preset.value=target.type==='radio'&&Number(target.min??1)===0?'custom':selectionPreset(target);
        const required=fieldset.querySelector('[data-group-required]');if(required)required.checked=Number(target.min)>0;
        const summary=fieldset.querySelector('[data-rule-summary]');if(summary)summary.textContent=selectionSummary(target);
    }
    function editField(event) {
        if(event.target.closest('#item-form'))syncProduct();
        if(event.target.matches('#input-name,#input-price'))updatePhotoCaption();
        const row=event.target.closest('[data-option-kind]'),group=event.target.closest('[data-group-index]');
        const activeGroup=group?(event.target.closest('#menu-group-editor')?groupDraft:draft?.mandatoryChoices[Number(group.dataset.groupIndex)]):null;
        if(activeGroup&&(event.target.matches('[data-selection-preset]')||event.target.matches('[data-group-required]'))){
            if(event.type!=='change')return;
            if(event.target.matches('[data-selection-preset]'))Object.assign(activeGroup,applySelectionPreset(activeGroup,event.target.value));
            else activeGroup.min=event.target.checked?Math.max(1,Number(activeGroup.min)||1):0;
            const custom=event.target.matches('[data-selection-preset]')&&event.target.value==='custom';
            const shared=!!event.target.closest('#menu-group-editor'),required=event.target.matches('[data-group-required]'),index=Number(group.dataset.groupIndex);shared?renderGroup():renderEditor();
            const replacement=body(shared?'menu-group-editor':'item-editor').querySelector(`[data-group-index="${index}"]`);
            if(custom||required){const details=replacement.querySelector('.menu-rule-details');details.open=true;}
            if(custom)replacement.querySelector('[data-selection-preset]').value='custom';
            body(shared?'menu-group-editor':'item-editor').querySelector(`[data-group-index="${index}"] ${required?'[data-group-required]':'[data-selection-preset]'}`)?.focus({preventScroll:true});return;
        }
        if(row&&event.target.dataset.optionField){const target=row.dataset.optionKind==='shared'?groupDraft.options:row.dataset.optionKind==='extra'?draft.supplements:draft.mandatoryChoices[Number(row.dataset.group)].options;target[Number(row.dataset.index)][event.target.dataset.optionField]=event.target.type==='checkbox'?event.target.checked:event.target.value;}
        else if(group&&event.target.dataset.groupField){const target=event.target.closest('#menu-group-editor')?groupDraft:draft.mandatoryChoices[Number(group.dataset.groupIndex)];target[event.target.dataset.groupField]=event.target.value;}
        if(activeGroup&&event.target.dataset.groupField==='type'&&event.type==='change'&&activeGroup.type==='radio'){
            activeGroup.max=1;activeGroup.min=Math.min(1,Number(activeGroup.min)||0);
            const shared=!!event.target.closest('#menu-group-editor');shared?renderGroup():renderEditor();return;
        }
        if(activeGroup&&group.isConnected)groupFeedback(group,activeGroup);
        if(event.target.id==='menu-group-kind'){groupDraft.kind=event.target.value;if(groupDraft.kind==='supplements'){groupDraft.type='checkbox';groupDraft.min=0;groupDraft.max=0;}renderGroup();}
        if(event.target.closest('#item-form')) {
            event.target.removeAttribute('aria-invalid');
            if(event.target.getAttribute('aria-describedby')==='menu-product-field-error'){$('menu-product-field-error')?.remove();event.target.removeAttribute('aria-describedby');}
            const errors=$('menu-product-errors');
            if(errors&&!errors.hidden&&!productIssues(materializeProduct(draft,data.modifierGroups),data.categories).length)errors.hidden=true;
        }
    }
    async function handle(event) {
        const target=event.target.closest('[data-menu-action]');if(!target||target.disabled||!allowed())return;
        const action=target.dataset.menuAction,id=target.dataset.id,index=Number(target.dataset.index),item=data.menuItems.find(row=>row.id===id);
        if(action==='close')return close(target.dataset.dialog);
        if(action==='import'){
            if(busy||blocked)return;
            if(dialogs['menu-categories-dialog'].open&&!close('menu-categories-dialog'))return;
            root.querySelector('[data-menu-action="import"]').focus({preventScroll:true});
            return dialogs['menu-import-dialog'].showModal();
        }
        if(action==='new')return openProduct();if(action==='edit')return openProduct(id);if(action==='duplicate')return openProduct(id,true);
        if(action==='delete-product'){
            const targetItem=item||(expected&&expected.id===id?expected:data.menuItems.find(row=>row.id===id));
            if(!targetItem)return;
            if(!confirm(`Supprimer définitivement "${targetItem.name}" de la carte ?`))return;
            return operation(()=>service.product(null,targetItem,data.categories,{remove:true}),()=>{
                if(dialogs['item-editor']&&dialogs['item-editor'].open)close('item-editor',true);
                selected.delete(targetItem.id);
            });
        }
        if(action==='filter'){category=target.dataset.category;return paint();}if(action==='clear'){selected.clear();return paint();}
        if(action==='refresh')return api.start(true);if(action==='categories')return openCategories();if(action==='groups')return sharedReady?openGroups():toast('Les groupes partagés ne sont pas disponibles. Faites vérifier leurs autorisations.','error');
        if(action==='stock'||action==='visibility'){
            await operation(()=>service.bulk([item],action==='stock'?{isAvailable:item.isAvailable===false}:{isVisible:item.isVisible===false}));
            if(action==='stock'&&event.detail===0&&running&&document.activeElement===document.body){
                const control=root.querySelector(`[data-menu-action="stock"][data-id="${CSS.escape(id)}"]`);
                (control||$('menu-filter-toggle')).focus({preventScroll:true});
            }
            return;
        }
        if(action==='bulk'){
            const rows=data.menuItems.filter(row=>selected.has(row.id)),kind=$('menu-bulk-action').value;
            if(kind==='delete'){
                if(!confirm(`Supprimer définitivement ces ${rows.length} produit(s) de la carte ?`))return;
                return operation(()=>service.bulk(rows,{},{remove:true}),()=>selected.clear());
            }
            if(!confirm(`Appliquer cette modification à ${rows.length} produit(s) ?`))return;const patch=kind==='move'?{categoryId:$('menu-bulk-category').value}:kind==='stock'||kind==='available'?{isAvailable:kind==='available'}:{isVisible:kind==='show'};if(kind==='move'&&!patch.categoryId)return toast('Choisissez une catégorie.','error');return operation(()=>service.bulk(rows,patch),()=>selected.clear());}
        if(action==='up'||action==='down'){const rows=ordered(data.menuItems);move(rows,rows.findIndex(row=>row.id===id),action==='up'?-1:1);return operation(()=>service.reorder('menuItems',rows));}
        if(action==='editor-tab'){syncProduct();section=target.dataset.tab;body('item-editor').scrollTop=0;renderEditor();body('item-editor').querySelector('[aria-pressed=true]').focus({preventScroll:true});return;}if(action==='save-product')return saveProduct();
        if(action==='phone-preview'){syncProduct();return optionPages.show('Aperçu',container=>renderPreview(container,materializeProduct(draft,data.modifierGroups)));}
        if(action==='remove-image'){draft.imageUrl='';file=null;if(objectURL)URL.revokeObjectURL(objectURL);objectURL=null;return renderEditor();}
        if(action==='add-choice'){draft.mandatoryChoices.push(groupTemplate($('menu-choice-template').value));renderEditor();body('item-editor').querySelector(`[data-group-index="${draft.mandatoryChoices.length-1}"] [data-group-field=title]`)?.focus();return;}
        if(action==='add-extra'){draft.supplements.push({id:newId(),name:'',price:0,isAvailable:true});return renderEditor();}
        if(action==='add-option'){const shared=target.dataset.shared==='true',options=shared?groupDraft.options:draft.mandatoryChoices[index].options;options.push({id:newId(),name:'',price:0,isAvailable:true});shared?renderGroup():renderEditor();body(shared?'menu-group-editor':'item-editor').querySelector(`[data-group-index="${index}"] .menu-option-row:last-child [data-option-field=name]`)?.focus();return;}
        if(action==='choice-remove'||action==='choice-up'){if(action==='choice-remove')draft.mandatoryChoices.splice(index,1);else move(draft.mandatoryChoices,index,-1);return renderEditor();}
        if(['option-up','option-down','option-remove','option-duplicate'].includes(action)){const options=target.dataset.kind==='shared'?groupDraft.options:target.dataset.kind==='extra'?draft.supplements:draft.mandatoryChoices[Number(target.dataset.group)].options;if(action==='option-remove')options.splice(index,1);else if(action==='option-duplicate')options.splice(index+1,0,duplicateOption(options,index));else move(options,index,action==='option-up'?-1:1);const kind=target.dataset.kind;kind==='shared'?renderGroup():renderEditor();
            const nextIndex=Math.max(0,Math.min(options.length-1,index+(action==='option-duplicate'||action==='option-down'?1:action==='option-up'?-1:0)));
            body(kind==='shared'?'menu-group-editor':'item-editor').querySelector(`[data-option-kind="${kind}"][data-group="${target.dataset.group}"][data-index="${nextIndex}"] [data-option-field=name]`)?.focus();return;}
        if(action==='attach-group'){const groupId=$('menu-attach-group').value;if(!groupId)return;draft.modifierGroupIds.push(groupId);return renderEditor();}
        if(['linked-up','detach-group','unlink-group'].includes(action)){changeLinkedGroup(action,id??draft.modifierGroupIds[index]);return renderEditor();}
        if(action==='save-category'){const name=$('menu-category-name').value.trim();if(!name)return toast('Donnez un nom à la catégorie.','error');const payload={name,isVisible:$('menu-category-visible').checked,order:categoryExpected?.order??Math.max(-1,...data.categories.map(row=>Number(row.order)||0))+1};return operation(()=>service.category(payload,categoryExpected,data.menuItems,data.categories),()=>{categoryExpected=null;renderCategories();});}
        if(action==='edit-category'){if(categoryFormValue()!==categoryBaseline&&!confirm(uiText('Abandonner les modifications de cette catégorie ?')))return;categoryExpected=data.categories.find(row=>row.id===id);return renderCategories();}
        if(action==='delete-category'){const row=data.categories.find(row=>row.id===id),destination=body('menu-categories-dialog').querySelector(`[data-destination="${CSS.escape(id)}"]`).value;if(!confirm(`Supprimer ${row.name} et déplacer ses produits vers la destination choisie ?`))return;return operation(()=>service.category(null,row,data.menuItems,data.categories,{remove:true,targetId:destination}),()=>{categoryExpected=null;renderCategories();});}
        if(action==='category-up'){const rows=ordered(data.categories);move(rows,rows.findIndex(row=>row.id===id),-1);return operation(()=>service.reorder('categories',rows),renderCategories);}
        if(action==='new-group')return openGroup();if(action==='edit-group')return openGroup(id);if(action==='duplicate-group')return openGroup(id,true);
        if(action==='delete-group'){const group=data.modifierGroups.find(row=>row.id===id);if(!confirm(`Supprimer ${group.title} ? Les ${(group.productIds||[]).length} produits liés conserveront une copie indépendante de leurs choix.`))return;return operation(()=>service.group(null,group,{remove:true}),()=>{dialogs['menu-groups-dialog'].close();openGroups();});}
        if(action==='group-template'){
            if(!confirm(uiText('Remplacer les choix de ce brouillon par le modèle ? Rien ne sera publié avant Enregistrer.')))return;
            Object.assign(groupDraft,groupTemplate($('menu-group-template').value));
            if(groupDraft.kind==='supplements'){groupDraft.type='checkbox';groupDraft.min=0;groupDraft.max=0;}
            return renderGroup();
        }
        if(action==='save-group'){const issues=groupIssues(groupDraft);if(issues.length){$('menu-group-error').hidden=false;$('menu-group-error').textContent=issues.map(issue=>uiText(issue)).join(' ');return;}
            if(groupExpected?.productIds?.length&&!confirm(`Mettre à jour les ${groupExpected.productIds.length} produits liés à ce groupe ?`))return;
            const payload={title:groupDraft.title.trim(),type:groupDraft.type,min:Number(groupDraft.min),max:Number(groupDraft.max),kind:groupDraft.kind||'choice',options:groupDraft.options.map(row=>({...row,price:Number(row.price)}))};return operation(()=>service.group(payload,groupExpected),()=>{close('menu-group-editor',true);dialogs['menu-groups-dialog'].close();openGroups();});}
    }
    root.addEventListener('click',handle);Object.values(dialogs).forEach(dialog=>{dialog.addEventListener('click',handle);dialog.addEventListener('input',editField);dialog.addEventListener('change',event=>{
        editField(event);if(event.target.id==='menu-image-file'){
            const next=event.target.files[0],issue=imageIssue(next);if(issue){event.target.value='';toast(issue,'error');return;}file=next;if(objectURL)URL.revokeObjectURL(objectURL);objectURL=URL.createObjectURL(file);$('menu-image-preview').src=objectURL;$('menu-image-preview').hidden=false;$('menu-photo-filename').textContent=file.name;setUiText(body('item-editor').querySelector('.editor-photo-button'), 'Remplacer la photo');body('item-editor').querySelector('.editor-image-frame').setAttribute('aria-label','Remplacer la photo du produit');
        }
    });});
    // On phones the picture itself is the button. Once there is one, it asks: another one, or none.
    dialogs['item-editor'].addEventListener('click',event=>{
        if(!phone.matches||!event.target.closest('.editor-image-frame')||$('menu-image-preview').hidden)return;
        event.preventDefault();
        openSheet('Photo du produit',[['camera','Remplacer la photo',()=>$('menu-image-file').click()],['trash','Retirer l’image',()=>body('item-editor').querySelector('[data-menu-action=remove-image]').click(),'','danger']]);
    });
    dialogs['item-editor'].addEventListener('focusin',event=>{if(event.target.id==='input-price'&&Number(event.target.value)===0)event.target.select();});
    root.addEventListener('input',event=>{if(event.target.id==='menu-admin-search'){search=event.target.value;paint();}});
    const filterToggle=$('menu-filter-toggle'),filterPanel=$('menu-filter-panel');
    function setFilterPanel(open) {
        filterPanel.hidden=!open;
        filterToggle.setAttribute('aria-expanded',String(open));
    }
    filterToggle.addEventListener('click',()=>setFilterPanel(filterPanel.hidden));
    filterPanel.addEventListener('keydown',event=>{
        if(event.key==='Escape'){setFilterPanel(false);filterToggle.focus();}
    });
    $('menu-filter-reset').addEventListener('click',()=>{
        stock=publication='all';
        $('menu-state').value=$('menu-publication').value='all';
        paint();
        $('menu-state').focus();
    });
    root.addEventListener('change',event=>{
        if(event.target.id==='menu-state'||event.target.id==='menu-publication'){
            stock=$('menu-state').value;
            publication=$('menu-publication').value;
            paint();
        }
        if(event.target.dataset.select){event.target.checked?selected.add(event.target.dataset.select):selected.delete(event.target.dataset.select);paint();}
    });
    window.addEventListener('beforeunload',event=>{if(isDirty()||groupDraft&&dialogs['menu-group-editor'].open&&fingerprint(groupDraft)!==groupBaseline){event.preventDefault();event.returnValue='';}});
    const api={
        start(force=false){
            if(!session()||!['admin','manager'].includes(session().role))return Promise.resolve();if(running&&!force)return Promise.resolve();
            stops.forEach(stop=>stop());stops=[];running=true;const generation=++version;loading=true;blocked=true;readError='';paint();
            const states={};return Promise.all(['categories','menuItems','modifierGroups'].map(name=>new Promise(resolve=>{
                const receive=result=>{if(generation!==version)return;data[name]=result.rows.slice(0,MENU_LIMIT);states[name]=result;if(name==='modifierGroups'){sharedReady=!result.error&&!result.cached&&!result.partial;root.dataset.groups=result.error?'unavailable':'ready';}loading=Object.keys(states).length<3;blocked=loading||Object.entries(states).some(([key,value])=>key!=='modifierGroups'&&(value.cached||value.partial||value.error));paint();resolve();};
                // Shared choice groups are optional: without them the dishes are complete, and only that button says so.
                stops.push(watchMenu(name,receive,()=>{if(name!=='modifierGroups')readError='Impossible de vérifier toute la carte. Actualisez ou faites vérifier vos autorisations.';receive({rows:data[name],error:true});}));
            })));
        },
        stop(){running=false;version++;stops.forEach(stop=>stop());stops=[];Object.keys(dialogs).forEach(id=>close(id,true));data={menuItems:[],categories:[],modifierGroups:[]};selected.clear();draft=groupDraft=null;busy=false;},
        canLeave(){if(busy)return false;return !(isDirty()||dialogs['menu-group-editor'].open&&fingerprint(groupDraft)!==groupBaseline||dialogs['menu-categories-dialog'].open&&categoryFormValue()!==categoryBaseline)||confirm('Quitter la carte sans enregistrer les modifications ?');},
        // For promotions: the choices already written on dishes. Reads the menu once when it is not open.
        library(){
            if(running&&!loading)return Promise.resolve(data.menuItems);
            return new Promise((resolve,reject)=>{let done=false,stop=null;const finish=run=>value=>{if(done)return;done=true;setTimeout(()=>stop?.());run(value);};stop=watchMenu('menuItems',finish(result=>resolve(result.rows.slice(0,MENU_LIMIT))),finish(reject));});
        },
        openProduct,saveProduct,openCategories,
        filter(name){category=data.categories.find(row=>row.name===name)?.id||'all';paint();}
    };
    return api;
}
