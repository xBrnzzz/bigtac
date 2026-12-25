// Synthetic data only, served by the isolated test server. Never imported by the application.
import { parseOrderRequest, priceOrder, OrderRefusal } from '/fixture-functions/order-core.js';

export const db = {};
const scenario = new URLSearchParams(location.search).get('scenario') || 'normal';
const choices = [
 {title:'Taille',type:'radio',min:1,max:1,options:[{name:'M',price:0},{name:'L',price:10},{name:'XL',price:23}]},
 {title:'Sauces',type:'checkbox',min:1,max:2,options:[{name:'Algérienne',price:0},{name:'Barbecue',price:0},{name:'Fromagère',price:2}]}
];
const base={imageUrl:'assets/tacos-hero.jpg',isVisible:true,mandatoryChoices:[],supplements:[]};
const items = [
 {...base,id:'tacos',name:'Tacos Poulet',category:'Tacos Français',price:22,description:'Poulet, frites et sauce fromagère. Composez-le à votre goût.',isPopular:true,mandatoryChoices:choices,supplements:[{name:'Cheddar',price:5},{name:'Frites',price:4}]},
 {...base,id:'single',name:'Tacos Mixte',category:'Tacos Français',price:25,description:'Deux viandes au choix, une pause bien généreuse.',mandatoryChoices:[{title:'Viandes',type:'checkbox',min:2,max:2,options:[{name:'Poulet',price:0},{name:'Viande hachée',price:2},{name:'Cordon bleu',price:3}]}]},
 {...base,id:'simple',name:'Poulet Gratiné',category:'Gratinés',price:27,description:'Le tacos au poulet sous une couche de fromage fondant.',isPopular:true},
 {...base,id:'optional',name:'Burger Maison',category:'Burgers',price:30,description:'Steak, fromage, salade et sauce.',mandatoryChoices:[{title:'Sauce en plus',type:'checkbox',min:0,max:1,options:[{name:'BBQ',price:2},{name:'Harissa',price:0}]}]},
 {...base,id:'supplements',name:'Frites',category:'À côté',price:10,description:'Une portion de frites pour accompagner votre commande.',supplements:[{name:'Sauce cheddar',price:4},{name:'Jalapeños',price:3}]}
];
const promotions=[{...base,id:'promo',isPromo:true,name:'Menu Tacos',price:35,description:'Un tacos, des frites et une boisson.',mandatoryChoices:[choices[0]]}];
const categories=['Tacos Français','Gratinés','Burgers','À côté'];
// ?cutouts=1 mixes photos with cut-outs on a transparent background (tests/fixtures/images/LICENSES.md),
// so the preview shows both ways Charbon displays dish images. The default data stays unchanged for the tests.
if (new URLSearchParams(location.search).has('cutouts')) {
 items.find(item=>item.id==='optional').imageUrl='/fixture-images/cheeseburger.png';
 items.push({...base,id:'cheese',name:'Cheeseburger',category:'Burgers',price:32,description:'Double cheddar, oignons et cornichons.',imageUrl:'/fixture-images/cheeseburger-side.png',isPopular:true});
 items.push({...base,id:'pizza',name:'Pizza 4 saisons',category:'Pizzas',price:45,description:'Jambon, champignons, artichauts et olives.',imageUrl:'/fixture-images/pizza-quattro-stagioni.png',isPopular:true});
 categories.splice(3,0,'Pizzas');
}
const categoryRows=categories.map((name,i)=>({id:'cat'+i,name,order:i,isVisible:true}));
const catalogListeners=new Set();
const ordersById=new Map();
window.__fixture={orders:[],ordersById,failMenu:scenario==='error',failSubmission:scenario==='submit-error',failTracking:scenario==='tracker-error',state:'pending',tracker:null,setStatus(status){this.state=status;this.tracker?.({exists:()=>true,data:()=>({shortId:'K7M9P2',status,type:'livraison'})});}};
Object.assign(window.__fixture,{settings:{isOpen:scenario!=='closed',whatsappMode:scenario==='whatsapp',...(new URLSearchParams(location.search).get('theme')?{storefront:{theme:new URLSearchParams(location.search).get('theme')}}:{})},promotions,settingsListeners:new Set(),emitSettings(){for(const cb of this.settingsListeners)cb({exists:()=>true,data:()=>this.settings});},menuItems:items,categories:categoryRows,catalogListeners,emitCatalog(){for(const listener of catalogListeners)getDocs(listener.ref).then(listener.next,listener.error);}});
export const collection=(_,name)=>({name,filters:[]});
export const doc=(_,name,id)=>({name,id});
export const where=(field,op,value)=>({field,op,value});
export const query=(ref,...filters)=>({...ref,filters:[...(ref.filters||[]),...filters.filter(Boolean)]});
export const orderBy=()=>null;
const applyFilters=(rows,ref)=>{
 let out=[...rows];
 for(const f of ref?.filters||[])if(f?.field)out=out.filter(r=>f.op==='=='?r[f.field]===f.value:true);
 return out;
};
export const getDocs=async ref=>{
 const name=typeof ref==='string'?ref:ref?.name;
 await new Promise(r=>setTimeout(r,scenario==='loading'?1800:80));
 if(window.__fixture.failMenu&&name==='menuItems')throw new Error('Mock network failure');
 const baseRows=scenario==='empty'?[]:name==='menuItems'?items:name==='categories'?categoryRows:promotions;
 const rows=typeof ref==='string'?baseRows:applyFilters(baseRows,ref);
 return {docs:rows.map(x=>({id:x.id,data:()=>x})),forEach:fn=>rows.forEach(x=>fn({id:x.id,data:()=>x})),empty:!rows.length};
};
export const onSnapshot=(ref,callback,error,extraError)=>{
 if(typeof callback!=='function'&&!callback?.next){callback=error;error=extraError;}
 const refName=typeof ref==='string'?ref:ref?.name;
 if(['menuItems','categories','promotions'].includes(refName)) {
   const listener={ref,next:callback,error};catalogListeners.add(listener);getDocs(ref).then(value=>{if(catalogListeners.has(listener))callback(value);},error);
   return ()=>catalogListeners.delete(listener);
 }
 if(refName==='settings'){
   if (scenario === 'settings-error') {
     queueMicrotask(() => error?.(new Error('Fixture settings unavailable')));
     return () => {};
   }
   window.__fixture.settingsListeners.add(callback);
   if (scenario === 'settings-wait') {
     callback({exists:()=>true,metadata:{fromCache:true},data:()=>({restaurantName:'BIGTAC',isOpen:true})});
   } else callback({exists:()=>true,data:()=>window.__fixture.settings});
   return ()=>window.__fixture.settingsListeners.delete(callback);
 }
 else if(refName==='orderTracking'){
   const next=typeof callback==='function'?callback:callback.next;
   window.__fixture.tracker=next;
   if(window.__fixture.failTracking) callback.error?.(new Error('Mock tracker failure'));
   else next({exists:()=>true,data:()=>({shortId:'K7M9P2',status:window.__fixture.state,type:'livraison'})});
 }
 return ()=>{};
};
// Runs the real server pricing on the synthetic catalogue; only the database is replaced.
export const placeOrder=async data=>{
 const fixture=window.__fixture;
 if(fixture.failSubmission)throw new Error('Mock submission failure');
 const trackingId=`trk-${data.requestKey}`,saved=fixture.ordersById.get(trackingId);
 if(saved)return {shortId:saved.shortId,trackingId,total:saved.total};
 const byId=rows=>new Map(rows.map(row=>[row.id,row]));
 try{
  const order={...priceOrder(parseOrderRequest(structuredClone(data)),{config:fixture.settings,categories:categoryRows,items:byId(items),promotions:byId(promotions),now:Date.now()}),shortId:'K7M9P2',trackingId,createdAt:new Date()};
  fixture.orders.push(order);fixture.ordersById.set(trackingId,order);
  return {shortId:order.shortId,trackingId,total:order.total};
 }catch(error){
  if(error instanceof OrderRefusal)throw Object.assign(new Error(error.reason),{code:'functions/failed-precondition',details:{reason:error.reason,...error.details}});
  throw error;
 }
};
