import { createHash, randomInt } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { logger, setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { ALLOWED_ORIGINS, REGION } from './config.js';
import { OrderRefusal, RATE_LIMIT, limitSubject, parseOrderRequest, priceOrder, recentOrders, trackingRecord } from './order-core.js';

initializeApp();
const db = getFirestore();
// The instance cap bounds both abuse and cost.
setGlobalOptions({ region: REGION, maxInstances: 5, memory: '256MiB', timeoutSeconds: 30 });

const SHORT_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const shortId = () => Array.from({ length: 6 }, () => SHORT_ID_ALPHABET[randomInt(SHORT_ID_ALPHABET.length)]).join('');
const digest = value => createHash('sha256').update(value).digest('base64url');
const rows = snapshots => new Map(snapshots.filter(row => row.exists).map(row => [row.id, { ...row.data(), id: row.id }]));
const receipt = order => ({ shortId: order.shortId, trackingId: order.trackingId, total: order.total });

async function createOrder(request) {
    // Both IDs derive from the customer's secret request key: a retry finds its first order.
    const orderRef = db.collection('orders').doc(`ord-${digest(`order:${request.requestKey}`)}`);
    const trackingId = `trk-${digest(`tracking:${request.requestKey}`)}`;
    const limit = limitSubject(request);
    const limitRef = db.collection('orderLimits').doc(digest(limit.key));
    const references = promo => [...new Set(request.lines.filter(line => line.isPromo === promo).map(line => line.id))]
        .map(id => db.collection(promo ? 'promotions' : 'menuItems').doc(id));

    return db.runTransaction(async tx => {
        const existing = await tx.get(orderRef);
        if (existing.exists) return receipt(existing.data());

        const itemRefs = references(false), promotionRefs = references(true);
        const [config, limits, categories, items, promotions] = await Promise.all([
            tx.get(db.collection('settings').doc('config')),
            tx.get(limitRef),
            tx.get(db.collection('categories')),
            itemRefs.length ? tx.getAll(...itemRefs) : [],
            promotionRefs.length ? tx.getAll(...promotionRefs) : []
        ]);
        const now = Date.now();
        const recent = recentOrders(limits.data()?.at, now, limit.max);
        const order = {
            ...priceOrder(request, {
                config: config.data(),
                categories: [...rows(categories.docs).values()],
                items: rows(items),
                promotions: rows(promotions),
                now
            }),
            shortId: shortId(),
            trackingId,
            createdAt: FieldValue.serverTimestamp()
        };
        tx.create(orderRef, order);
        tx.create(db.collection('orderTracking').doc(trackingId), { ...trackingRecord(order), updatedAt: FieldValue.serverTimestamp() });
        tx.set(limitRef, { at: recent, expireAt: Timestamp.fromMillis(now + RATE_LIMIT.windowMs) });
        return receipt(order);
    });
}

export const placeOrder = onCall({ cors: ALLOWED_ORIGINS }, async call => {
    try {
        const result = await createOrder(parseOrderRequest(call.data));
        // Watch-only App Check. Never log customer details.
        logger.info('order placed', { appCheck: Boolean(call.app) });
        return result;
    } catch (error) {
        if (!(error instanceof OrderRefusal)) {
            logger.error('order failed', { code: error?.code, message: error?.message });
            throw new HttpsError('internal', 'internal');
        }
        logger.info('order refused', { reason: error.reason, field: error.details.field, appCheck: Boolean(call.app) });
        const code = error.reason === 'invalid' ? 'invalid-argument' : error.reason === 'too-many-orders' ? 'resource-exhausted' : 'failed-precondition';
        throw new HttpsError(code, error.reason, { reason: error.reason, ...error.details });
    }
});

// Events can arrive late or twice, so the current order is read again instead of trusting the event.
export const syncOrderTracking = onDocumentWritten({ document: 'orders/{orderId}', retry: true }, async event => {
    const before = event.data?.before.data(), after = event.data?.after.data();
    const trackingId = after?.trackingId || before?.trackingId;
    if (!before || !trackingId || before.status === after?.status) return;
    const orderRef = event.data.after.ref, trackingRef = db.collection('orderTracking').doc(trackingId);
    await db.runTransaction(async tx => {
        const order = await tx.get(orderRef);
        if (order.exists) tx.set(trackingRef, { ...trackingRecord(order.data()), updatedAt: FieldValue.serverTimestamp() });
        else tx.delete(trackingRef);
    });
});
