# BIGTAC backend

Server checkout, private order tracking and database rules. **Nothing here is live until it is published by hand**, and every live step needs the owner's approval.

| File | Purpose |
| --- | --- |
| `firestore.lockdown.rules` | Interim rules. Protect the menu and order list while the current browser checkout stays in use. Work on the free plan. |
| `firestore.rules` | Final rules. Customers can no longer create or read orders directly. Publish only after the server checkout works. |
| `functions/` | `placeOrder` prices and saves an order. `syncOrderTracking` copies the status to the customer's tracking record. |
| `functions/config.js` | Server region and the websites allowed to call the checkout. |

The older drafts in `backend/`, including the untracked `backend/firestore.rules` on the owner's PC, must not be published.

## Test

Needs Java 21 or newer and Node 22. Uses local emulators and a `demo-` project, which cannot reach production.

```
npm ci --prefix firebase
npm ci --prefix firebase/functions
npm run test:backend
```

## Before publishing

1. Copy the live rules from Firestore > Rules into a private file. That is the way back.
2. Check that each staff account has a `users/{uid}` document whose ID is its Authentication UID, with role `admin`, `manager`, `caissier`, `livreur` or `delivery`. Anyone without one loses access.
3. Check the database location. If it is not in Europe, change `REGION` in `functions/config.js` **and** `FUNCTIONS_REGION` in `firebase-config.js`.
4. Add any custom domain to `ALLOWED_ORIGINS`.
5. Confirm `deliveryPrice` in `settings/config`. Without it the fee is 4 DH.

## Publish

**Lock-down, possible today:** paste `firestore.lockdown.rules` into Firestore > Rules and publish. Then check a test order, its tracking, and each staff role.

**Server checkout, at a quiet hour.** Needs the Blaze plan, a Cloud Functions spend cap, a budget alert and daily backups. The lock-down rules must already be live. From this folder:

1. `npx firebase login`, then `npx firebase deploy --only functions --project bigtac-294c9`
2. Merge the website change and wait for Netlify.
3. Place one test order. Check the price, Admin, and the tracking bar.
4. `npx firebase deploy --only firestore:rules --project bigtac-294c9`
5. Repeat the test order.

Phones that still have the old page open must reload after step 4.

**Way back:** publish `firestore.lockdown.rules`, then restore the previous Netlify deploy.

## Later

- App Check: create a reCAPTCHA Enterprise key, put it in `APP_CHECK_SITE_KEY` in `firebase-config.js`, watch the `appCheck` value in the function logs, then add `enforceAppCheck: true` to `placeOrder`.
- Turn on a Firestore TTL policy for `orderLimits.expireAt` to delete old limit records.
- WhatsApp mode bypasses this checkout: it only opens a message and saves no order.
