// What this device remembers between orders. Nothing here is sent anywhere: the details only refill the
// checkout form, and the last cart is checked against today's menu before it can be ordered again.
const CUSTOMER_KEY = 'bigtacCustomer';
const LAST_CART_KEY = 'bigtacLastCart';

function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private browsing or full storage: ordering still works. */ }
}

export function savedCustomer() {
    const row = read(CUSTOMER_KEY);
    if (!row || typeof row !== 'object') return null;
    const [name, phone, address] = ['name', 'phone', 'address'].map(key => typeof row[key] === 'string' ? row[key] : '');
    return phone ? { name, phone, address } : null;
}
export function saveCustomer({ name, phone, address }) {
    if (!phone) return;
    // A takeaway order has no address; keep the one used for the last delivery.
    write(CUSTOMER_KEY, { name, phone, address: address || savedCustomer()?.address || '' });
}

export function lastCart() {
    const rows = read(LAST_CART_KEY);
    return Array.isArray(rows) ? rows.filter(row => row && typeof row.id === 'string' && typeof row.name === 'string') : [];
}
export function saveLastCart(rows) {
    write(LAST_CART_KEY, rows);
}

export function forgetCustomer() {
    try { for (const key of [CUSTOMER_KEY, LAST_CART_KEY]) localStorage.removeItem(key); } catch { /* Nothing was stored. */ }
}
