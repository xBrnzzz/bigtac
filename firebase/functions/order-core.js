// Pure checkout logic: no Firebase access, so it is also exercised by the browser fixtures.
import { buildCustomizationSteps, customizationPrice, moneyCents, selectionIssue } from './shared/customization.js';
import { available, listed, validPrice } from './shared/menu-model.js';
import { orderingAvailable, promotionState } from './shared/operations-model.js';
import { deliveryFee } from './shared/order-request.js';

export const MAX_LINES = 40;
export const MAX_QUANTITY = 50;
// A table is shared by several guests, so it may send more orders than one phone.
export const RATE_LIMIT = { orders: 5, tableOrders: 10, windowMs: 10 * 60 * 1000 };

// Reasons are part of the contract with index.html, which translates them.
export class OrderRefusal extends Error {
    constructor(reason, details = {}) {
        super(reason);
        this.reason = reason;
        this.details = details;
    }
}
const invalid = field => new OrderRefusal('invalid', { field });
const changed = name => new OrderRefusal('item-changed', { name });

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function text(value, field, max, min = 0) {
    if (typeof value !== 'string') throw invalid(field);
    const clean = value.trim();
    if (clean.length < min || clean.length > max) throw invalid(field);
    return clean;
}
function documentId(value, field) {
    // A slash would address another collection.
    if (typeof value !== 'string' || !value || value.length > 200 || value.includes('/') || /^\.{1,2}$|^__.*__$/.test(value)) throw invalid(field);
    return value;
}
function selections(value, field) {
    if (!Array.isArray(value) || value.length > 60) throw invalid(field);
    return value.map(option => {
        if (!isObject(option)) throw invalid(field);
        const clean = { name: text(option.name, field, 300, 1) };
        for (const key of ['id', 'sourceGroupId']) if (option[key] !== undefined) clean[key] = text(option[key], field, 200, 1);
        return clean;
    });
}

export function parseOrderRequest(data) {
    if (!isObject(data)) throw invalid('request');
    if (typeof data.requestKey !== 'string' || !/^[A-Za-z0-9-]{32,80}$/.test(data.requestKey)) throw invalid('requestKey');
    if (!['livraison', 'emporter', 'sur_place'].includes(data.type)) throw invalid('type');
    if (!isObject(data.customer)) throw invalid('customer');
    const tableNumber = data.type === 'sur_place' ? text(data.tableNumber ?? '', 'tableNumber', 30) : '';
    // Staff can find a guest at a numbered table, so only there are the name and phone optional.
    const phone = text(data.customer.phone, 'phone', 40).replace(/[\s\-.()]/g, '');
    const name = text(data.customer.name, 'name', 120) || (tableNumber ? `Table ${tableNumber}` : '');
    if (name.length < 2) throw invalid('name');
    if (!(tableNumber && !phone) && !/^(\+212|0)(5|6|7)\d{8}$/.test(phone)) throw invalid('phone');
    if (!Array.isArray(data.lines) || !data.lines.length || data.lines.length > MAX_LINES) throw invalid('lines');
    if (!Number.isSafeInteger(data.expectedTotalCents) || data.expectedTotalCents < 0) throw invalid('expectedTotalCents');
    return {
        requestKey: data.requestKey,
        type: data.type,
        customer: {
            name,
            phone,
            address: data.type === 'livraison' ? text(data.customer.address, 'address', 2000, 1) : '',
            note: text(data.customer.note ?? '', 'note', 1000)
        },
        tableNumber,
        lines: data.lines.map(line => {
            if (!isObject(line) || typeof line.isPromo !== 'boolean') throw invalid('lines');
            if (!Number.isSafeInteger(line.qty) || line.qty < 1 || line.qty > MAX_QUANTITY) throw invalid('qty');
            if (!Array.isArray(line.choices) || line.choices.length > 20) throw invalid('choices');
            return {
                id: documentId(line.id, 'lines'),
                isPromo: line.isPromo,
                qty: line.qty,
                choices: line.choices.map(choice => {
                    if (!isObject(choice) || !Number.isSafeInteger(choice.index)) throw invalid('choices');
                    return { index: choice.index, title: text(choice.title, 'choices', 300), options: selections(choice.options, 'choices') };
                }),
                extras: selections(line.extras, 'extras')
            };
        }),
        expectedTotalCents: data.expectedTotalCents
    };
}

// The stored option supplies the price. An option that fits zero or several entries is refused.
function resolveOptions(options, wanted, name) {
    return wanted.map(selection => {
        const matches = options.filter(option => available(option) && option.name?.trim() === selection.name
            && (!selection.id || option.id === selection.id)
            && (!selection.sourceGroupId || option.sourceGroupId === selection.sourceGroupId));
        if (matches.length !== 1 || !validPrice(matches[0].price ?? 0)) throw changed(name);
        return matches[0];
    });
}

function priceLine(line, { items, promotions, categories, now }) {
    const product = (line.isPromo ? promotions : items).get(line.id);
    const name = String(product?.name || '');
    if (!product || !available(product)) throw new OrderRefusal('item-unavailable', { name });
    if (line.isPromo ? promotionState(product, now) !== 'active' : !listed(product, categories)) throw new OrderRefusal('item-unavailable', { name });
    if (!validPrice(product.price)) throw new OrderRefusal('item-unavailable', { name });

    const steps = buildCustomizationSteps(product);
    const choiceSteps = steps.filter(step => step.type === 'choice');
    if (line.choices.length !== choiceSteps.length) throw changed(name);
    const chosen = steps.map((step, index) => {
        if (step.type === 'supplements') return resolveOptions(step.data, line.extras, name);
        const record = line.choices.find(choice => choice.index === index);
        if (!record || record.title !== String(step.title).trim()) throw changed(name);
        return resolveOptions(step.data.options, record.options, name);
    });
    if (line.extras.length && !steps.some(step => step.type === 'supplements')) throw changed(name);
    if (steps.some((step, index) => selectionIssue(step, chosen[index]))) throw changed(name);

    const options = chosen.flat();
    const totalCents = moneyCents(customizationPrice(product, chosen, line.qty));
    return {
        totalCents,
        basePrice: Number(product.price),
        stored: {
            productId: line.id,
            ...(line.isPromo ? { isPromo: true } : {}),
            name,
            qty: line.qty,
            // Existing screens and receipts read `price` as the whole line, options and quantity included.
            price: totalCents / 100,
            unitPrice: totalCents / line.qty / 100,
            options: options.map(option => option.name)
        }
    };
}

function locationText(request, config) {
    if (request.type === 'livraison') return `Livraison: ${request.customer.address}`;
    if (request.type === 'emporter') return `À Emporter (Comptoir ${config.restaurantName || 'BIGTAC'})`;
    return request.tableNumber ? `Sur Place (Table ${request.tableNumber})` : `Sur Place (${config.address || 'Rue Abdelkrim Benjelloun'})`;
}

export function priceOrder(request, catalog) {
    const { config, now } = catalog;
    if (!config || config.whatsappMode === true || !orderingAvailable(config, request.type, now)) throw new OrderRefusal('closed');
    const lines = request.lines.map(line => priceLine(line, catalog));
    const fee = request.type === 'livraison' ? deliveryFee(config) : 0;
    if (!validPrice(fee)) throw new OrderRefusal('closed');
    const feeCents = moneyCents(fee);
    const subtotalCents = lines.reduce((sum, line) => sum + line.totalCents, 0);
    const totalCents = subtotalCents + feeCents;
    if (totalCents !== request.expectedTotalCents) {
        throw new OrderRefusal('price-changed', {
            totalCents,
            deliveryFeeCents: feeCents,
            lines: lines.map(line => ({ totalCents: line.totalCents, basePrice: line.basePrice }))
        });
    }
    return {
        customer: request.customer,
        address: request.customer.address,
        tableNumber: request.tableNumber,
        table: request.tableNumber,
        items: lines.map(line => line.stored),
        subtotal: subtotalCents / 100,
        deliveryFee: feeCents / 100,
        total: totalCents / 100,
        type: request.type,
        location: locationText(request, config),
        status: 'pending',
        pricedBy: 'server'
    };
}

// Who the order limit counts: the phone however it is written, or the table when there is no phone.
export const limitSubject = ({ customer, tableNumber }) => customer.phone
    ? { key: customer.phone.replace(/^\+212/, '0'), max: RATE_LIMIT.orders }
    : { key: `table:${tableNumber.toLowerCase()}`, max: RATE_LIMIT.tableOrders };

export function recentOrders(timestamps, now, max = RATE_LIMIT.orders) {
    const recent = (Array.isArray(timestamps) ? timestamps : []).filter(at => Number.isFinite(at) && at > now - RATE_LIMIT.windowMs);
    if (recent.length >= max) throw new OrderRefusal('too-many-orders');
    return [...recent, now];
}

export const trackingRecord = order => ({ shortId: order.shortId, type: order.type, status: order.status });
