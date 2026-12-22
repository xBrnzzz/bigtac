// Which dishes are drinks or sides. Menus have no such field, so this reads the names the restaurant gave them.
import { buildCustomizationSteps, choiceRules, selectionIssue } from './customization.js';

const plain = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const DRINK = /\b(boissons?|drinks?|sodas?|jus|juices?|eaux?|water|coca|pepsi|fanta|sprite|hawai|oulmes|sidi ali|limonade|cafes?|coffee|smoothies?|milkshakes?|mogu|the (vert|glace|a la menthe))\b|مشروب|عصير/;
const SIDE = /\b(frites|fries|potatoes|poutine)\b|بطاطس/;
const EXTRAS_CATEGORY = /\b(supplements?|accompagnements?|extras?|sides?|a cote|desserts?|boissons?|drinks?)\b|مقبلات|حلويات|مشروب/;

export const isDrink = item => DRINK.test(plain(item.name)) || /^\W*(boissons?|drinks?|مشروبات)\W*$/.test(plain(item.category));
const isExtra = item => EXTRAS_CATEGORY.test(plain(item.category));
const isSide = item => isExtra(item) && SIDE.test(plain(item.name));

// "4 boissons", "8 articles" for a mixed extras category, otherwise "6 plats".
export function countKind(items) {
    return items.every(isDrink) ? 'drink' : items.some(isExtra) ? 'item' : 'dish';
}

// "À partir de" is only true when a compulsory choice, such as the size, can raise the price.
export function priceVaries(item) {
    return buildCustomizationSteps(item).some(step => {
        if (step.type !== 'choice') return false;
        const { options, min } = choiceRules(step);
        return min > 0 && options.some(option => Number(option.price) > 0);
    });
}

// A drink when the cart has none, fries when it has none. Only dishes that need no choice, so one tap adds them.
export function cartExtras(cart, items, promotions = [], limit = 3) {
    if (!cart.length) return [];
    // An offer often includes them already; its own text says so.
    const contents = cart.map(row => ({ ...row, text: plain(`${row.name} ${row.isPromo ? promotions.find(offer => offer.id === row.id)?.description || '' : ''}`) }));
    const ready = items.filter(item => Number(item.price) > 0 && !cart.some(row => row.id === item.id)
        && buildCustomizationSteps(item).every(step => !selectionIssue(step, [])));
    const drinks = contents.some(row => isDrink(row) || DRINK.test(row.text)) ? [] : ready.filter(isDrink);
    const sides = contents.some(row => SIDE.test(row.text)) ? [] : ready.filter(isSide);
    return [...drinks.slice(0, sides.length ? limit - 1 : limit), ...sides].slice(0, limit);
}
