import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {startAdminFixtureServer} from './fixtures/admin-server.mjs';
import {startFixtureServer} from './fixtures/server.mjs';
import { addOptions, editProduct, finishOptions, menuAction, openPreview, optionPage, writeOption } from './fixtures/phone-admin.mjs';
const admin=await startAdminFixtureServer(),store=await startFixtureServer(),browser=await chromium.launch();
let checks=0,production=0;const errors=[];
const check=(value,label)=>{assert.ok(value,label);checks++;};
async function open(url,width){
    const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
    await context.route(/firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|gstatic\.com\/firebasejs/,route=>{production++;return route.abort();});
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(url,{waitUntil:'domcontentloaded'});return {page,context};
}
const act=(page,action)=>page.locator(`#item-editor [data-menu-action="${action}"]`);
try{
    for(const width of [768,1440]){
        const {page:p,context}=await open(admin.url+'/admin.html#menu',width);await p.locator('.menu-product').first().waitFor();
        const history=await p.evaluate(()=>JSON.stringify(__adminFixture.data.orders));
        await editProduct(p,p.locator('[data-product=tacos]'));
        check(await p.locator('#input-desc').evaluate(e=>{const c=getComputedStyle(e);return parseFloat(c.borderTopWidth)>=1&&c.borderTopColor!==c.backgroundColor;}),'A field shows its edge on the paper');
        await act(p,'editor-tab').filter({hasText:'Choix'}).click();
        await p.locator('#menu-choice-template').selectOption('sizes');await act(p,'add-choice').click();
        check(await p.locator('#item-editor .menu-option-row').count()===3,'Template adds three draft options');
        check(await p.locator('#item-editor [data-group-field=title]').evaluate(e=>e===document.activeElement),'Adding a group focuses its name');
        await p.locator('#item-editor .menu-group-config .menu-field>span').first().click();
        check(await p.locator('#item-editor [data-group-field=title]').evaluate(e=>e===document.activeElement),'Clicking the group label focuses its input');
        await p.locator('#item-editor .menu-rule-details>summary').click();
        await p.locator('#item-editor [data-group-required]').uncheck();
        check(await p.locator('#item-editor [data-selection-preset]').inputValue()==='custom'&&await p.locator('#item-editor [data-rule-summary]').innerText()==='Un choix facultatif','Optional single-choice rule is not labelled exactly one required choice');
        await p.locator('#item-editor [data-selection-preset]').selectOption('one');
        await p.locator('#item-editor .menu-rule-details>summary').click();
        await p.locator('#item-editor [data-selection-preset]').selectOption('upto');
        check(await p.locator('#item-editor [data-group-field=min]').inputValue()==='0'&&await p.locator('#item-editor [data-group-field=max]').inputValue()==='2','Preset maps to legacy min/max');
        await p.locator('#item-editor .menu-rule-details>summary').click();
        await p.locator('#item-editor [data-group-required]').check();check(await p.locator('#item-editor [data-group-field=min]').inputValue()==='1','Required toggle updates canonical minimum');
        await p.locator('#item-editor [data-group-field=min]').fill('3');check(await p.locator('#item-editor [data-group-error]').isVisible(),'Invalid group feedback is inline');await p.locator('#item-editor [data-group-field=min]').fill('1');
        await act(p,'add-option').click();
        check(await p.locator('#item-editor [data-option-field=name]').last().evaluate(e=>e===document.activeElement),'Adding an option focuses the new name');
        await p.locator('#item-editor [data-option-field=name]').last().fill('Spécial');
        await p.locator('#item-editor .menu-option-row .menu-option-actions>summary').last().click();
        await act(p,'option-remove').last().click();
        check(await p.locator('#item-editor .menu-option-row').count()===3,'Option menu removes only the selected draft option');
        await p.locator('#item-editor .menu-option-row .menu-option-actions>summary').first().click();
        const popup=await p.locator('#item-editor .menu-option-actions[open]>div').evaluate(e=>{
            const r=e.getBoundingClientRect(),b=e.closest('.menu-dialog-body').getBoundingClientRect();
            return {fits:r.top>=b.top-1&&r.bottom<=b.bottom+1,top:r.top,bottom:r.bottom,containerTop:b.top,containerBottom:b.bottom,placement:e.parentElement.dataset.placement};
        });
        check(popup.fits,`Option actions fit inside the ${width}px editor: ${JSON.stringify(popup)}`);
        await p.keyboard.press('Escape');check(await p.locator('#item-editor').isVisible()&&!await p.locator('#item-editor .menu-option-actions[open]').count(),'Escape closes row actions without closing the editor');
        await p.locator('#item-editor .menu-option-row .menu-option-actions>summary').first().click();
        await act(p,'option-duplicate').first().click();check(await p.locator('#item-editor .menu-option-row').count()===4,'Option duplicated');
        check(await p.locator('#item-editor [data-option-field=name]').nth(1).inputValue()==='M (copie)','Duplicate gets a distinct editable name');
        await p.locator('#item-editor .menu-option-row .menu-option-actions>summary').first().click();
        await act(p,'option-down').first().click();check(await p.locator('#item-editor [data-option-field=name]').first().inputValue()==='M (copie)','Move Down reorders draft options');
        check(await p.locator('#item-editor').evaluate(el=>el.scrollWidth<=el.clientWidth)&&await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`New controls fit ${width}px`);
        p.once('dialog',dialog=>dialog.dismiss());await p.keyboard.press('Escape');check(await p.locator('#item-editor').isVisible(),'Unsaved changes remain protected');
        await p.locator('#btn-save-item').click();await p.locator('#item-editor').waitFor({state:'hidden'});
        check(await p.evaluate(()=>{const g=__adminFixture.data.menuItems.find(row=>row.id==='tacos').mandatoryChoices[0];return g.type==='checkbox'&&g.min===1&&g.max===2&&new Set(g.options.map(o=>o.id)).size===4&&!('preset'in g);}), 'Save preserves stable IDs and existing rule contract');
        check(await p.evaluate(()=>JSON.stringify(__adminFixture.data.orders))===history,'Historical orders unchanged');await context.close();
    }
    // The same rules on phones: one plain question instead of presets, minimum and maximum. The saved shape does not change.
    for(const width of [320,390]){
        const {page:p,context}=await open(admin.url+'/admin.html#menu',width);await p.locator('.menu-product').first().waitFor();
        const dialog=optionPage(p),rows=dialog.locator('.option-row:not([data-new])'),names=()=>rows.locator('[data-row-field=name]').evaluateAll(all=>all.map(e=>e.value));
        const press=action=>dialog.locator(`[data-option-action=${action}]`).click(),output=index=>dialog.locator('.option-step output').nth(index).innerText();
        const menu=async(index,label)=>{await rows.nth(index).locator('[data-option-action=row-menu]').click();await p.locator('#phone-sheet .phone-row').filter({has:p.locator(`[data-ui-copy="${label}"]`)}).click();};
        await editProduct(p,p.locator('[data-product=tacos]'));
        await addOptions(p,'sizes');check((await names()).join()==='M,L,XL','Size starts with three options');
        check(await dialog.locator('[data-option-action=one]').getAttribute('aria-pressed')==='true'&&await dialog.locator('[data-rule-required]').isChecked(),'Size is one required choice');
        await dialog.locator('[data-rule-required]').uncheck();await press('back');
        check((await p.locator('#item-options .option-line').first().innerText()).includes('Un choix facultatif'),'One optional choice is named as such');
        await p.locator('#item-options .option-line').first().click();
        await press('many');check(await output(0)==='2','Several starts at two');
        await press('max-more');check(await output(0)==='3','The limit goes up');await press('max-more');check(await output(0)==='Sans limite','Past the number of options there is no limit');
        await press('max-less');await press('max-less');check(await output(0)==='2','The limit comes back down');
        await dialog.locator('[data-rule-required]').check();check(await output(1)==='1','A required choice asks for at least one');
        await press('min-more');check(await output(1)==='2'&&await dialog.locator('[data-option-action=min-more]').isDisabled(),'The minimum never passes the maximum');await press('min-less');
        await writeOption(p,'Spécial');check(await dialog.locator('.option-row[data-new]').count()===1&&await rows.count()===4,'Writing on the empty line adds an option and opens the next line');
        await p.keyboard.press('Enter');check(await dialog.locator('.option-row[data-new] [data-row-field=name]').evaluate(e=>e===document.activeElement),'Enter goes to the next option');
        await menu(3,'Retirer');check((await names()).join()==='M,L,XL','Only the chosen option is removed');
        await menu(0,'Dupliquer');check((await names())[1]==='M (copie)','A copied option gets its own name');
        await menu(0,'Descendre');check((await names())[0]==='M (copie)','Options can be moved');
        await menu(2,'Mettre en rupture');check(await rows.nth(2).evaluate(e=>e.hasAttribute('data-off')&&e.querySelector('small').checkVisibility()),'A sold-out option says so');
        check(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),`The choice page fits ${width}px`);
        await rows.nth(0).locator('[data-row-field=price]').fill('4.5');
        await finishOptions(p);p.once('dialog',d=>d.dismiss());await p.keyboard.press('Escape');check(await p.locator('#item-editor').isVisible(),'Unsaved choices remain protected');
        await p.locator('#btn-save-item').click();await p.locator('#item-editor').waitFor({state:'hidden'});
        check(await p.evaluate(()=>{const g=__adminFixture.data.menuItems.find(row=>row.id==='tacos').mandatoryChoices[0];return g.title==='Taille'&&g.type==='checkbox'&&g.min===1&&g.max===2&&new Set(g.options.map(o=>o.id)).size===4&&g.options[0].price===4.5&&g.options[1].price===0&&g.options[2].isAvailable===false&&Object.keys(g).sort().join()==='max,min,options,title,type';}),'The saved choice has the same shape as before');
        await context.close();
    }
    {
        const {page:p,context}=await open(admin.url+'/admin.html#menu',390);await p.locator('.menu-product').first().waitFor();await menuAction(p,'groups');await p.locator('#menu-groups-dialog [data-menu-action=new-group]').click();
        await p.locator('#menu-group-editor .menu-template-details>summary').click();await p.locator('#menu-group-template').selectOption('sauces');p.once('dialog',dialog=>dialog.accept());await p.locator('#menu-group-editor [data-menu-action=group-template]').click();
        await p.locator('#menu-group-editor [data-selection-preset]').selectOption('atleast');await p.locator('#menu-group-editor .menu-rule-details>summary').click();await p.locator('#menu-group-editor [data-group-field=min]').fill('2');
        await p.locator('#menu-group-editor [data-menu-action=save-group]').click();await p.locator('#menu-group-editor').waitFor({state:'hidden'});
        check(await p.evaluate(()=>__adminFixture.data.modifierGroups[0].min===2&&__adminFixture.data.modifierGroups[0].max===0),'Shared group uses same preset contract');await p.keyboard.press('Escape');
        await editProduct(p,p.locator('[data-product=tacos]'));await p.locator('#input-price').fill('0.001');await openPreview(p);
        check(await optionPage(p).innerText().then(text=>text.includes('Corrigez les prix')),'Invalid draft money shows preview feedback');await context.close();
    }
    {
        const {page:p,context}=await open(store.url,390);await p.locator('#menuContent .product-card').first().waitFor();
        await p.evaluate(()=>{const item=__fixture.menuItems.find(item=>item.id==='tacos');item.price=.1;item.mandatoryChoices=[{id:'sauce-id',title:'Sauce précise',type:'radio',min:1,max:1,options:[{id:'a',name:'Alpha',price:.2},{id:'b',name:'Beta',price:.2},{id:'c',name:'Rupture',price:.2,isAvailable:false}]}];item.supplements=[];__fixture.emitCatalog();});
        await p.waitForFunction(()=>document.querySelector('#menuContent').textContent.includes('0,10'));
        await p.evaluate(()=>openItemModal('tacos'));check(await p.locator('#wizardContainer input').count()===2,'Sold-out option cannot be selected');
        await p.locator('#choice-0-0').check();await p.locator('#btnModalAddToCart').click();await p.locator('#addItemModal').waitFor({state:'hidden'});
        await p.evaluate(()=>{openItemModal('tacos');});await p.locator('#choice-0-1').check();await p.locator('#btnModalAddToCart').click();await p.locator('#addItemModal').waitFor({state:'hidden'});
        check(await p.evaluate(()=>cart.length===2&&cart[0].selectedOptions[0].id==='a'&&cart[1].selectedOptions[0].id==='b'&&cart[0].cartId!==cart[1].cartId),'Different configurations retain separate cart identities');
        check(await p.evaluate(()=>cart[0].choiceSelections[0].groupId==='sauce-id'),'Group identity retained in local cart');
        await p.evaluate(()=>updateCartItemQty(0,2));check(await p.evaluate(()=>cart[0].qty===3&&cart[0].totalPrice===.9),'Quantity total uses exact cents');
        await p.evaluate(()=>{__fixture.menuItems.find(item=>item.id==='tacos').mandatoryChoices[0].options[0].id='replaced';__fixture.emitCatalog();});await p.waitForFunction(()=>document.getElementById('btnGoToCheckout').disabled);
        check(await p.locator('#cartMenuWarning').innerText().then(text=>text.includes('changé')),'Replaced option identity requires explicit reconfiguration');check(await p.evaluate(()=>__fixture.orders.length===0),'No test order created');
        await p.evaluate(()=>{cart[0].totalPrice=.123;updateCartUI();updateCartItemQty(0,1);});
        check(await p.locator('#cartMenuWarning').innerText().then(text=>text.includes('montant'))&&await p.locator('#btnGoToCheckout').isDisabled(),'Malformed legacy cart amount fails with feedback instead of breaking the page');await context.close();
    }
    check(production===0,'No production Firebase requests');check(errors.length===0,errors.join('\n'));console.log(`${checks} focused menu-logic browser checks passed`);
}finally{await browser.close();await Promise.all([admin,store].map(({server})=>new Promise(resolve=>server.close(resolve))));}
