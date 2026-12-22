// What the browser sends to the server checkout. Prices are never part of the request,
// except the total the customer saw, which the server only compares with its own.
import { buildCustomizationSteps, moneyCents, recordedChoices } from './customization.js';

export const DEFAULT_DELIVERY_FEE = 4;
export const deliveryFee = config => typeof config?.deliveryPrice === 'number' ? config.deliveryPrice : DEFAULT_DELIVERY_FEE;

const selection = ({ id, sourceGroupId, name }) => ({ name, ...(id ? { id } : {}), ...(sourceGroupId ? { sourceGroupId } : {}) });

function orderLine(row, items, promotions) {
    const isPromo = row.isPromo === true || !items.some(item => item.id === row.id) && promotions.some(item => item.id === row.id);
    const product = (isPromo ? promotions : items).find(item => item.id === row.id);
    const steps = buildCustomizationSteps(product || {}).filter(step => step.type === 'choice');
    return {
        id: row.id,
        isPromo,
        qty: row.qty,
        choices: steps.map((step, index) => ({
            index,
            title: step.title,
            options: (recordedChoices(step, steps, row) || []).map(selection)
        })),
        extras: (row.supplements || []).map(selection)
    };
}

export function buildOrderRequest({ requestKey, cart, checkout, items, promotions }) {
    const fee = checkout.type === 'livraison' ? moneyCents(checkout.deliveryPrice) : 0;
    return {
        requestKey,
        type: checkout.type,
        customer: {
            name: checkout.name,
            phone: checkout.phone,
            address: checkout.type === 'livraison' ? checkout.address || '' : '',
            note: checkout.note || ''
        },
        tableNumber: checkout.type === 'sur_place' ? checkout.tableNumber || '' : '',
        lines: cart.map(row => orderLine(row, items, promotions)),
        expectedTotalCents: cart.reduce((sum, row) => sum + moneyCents(row.totalPrice), fee)
    };
}
