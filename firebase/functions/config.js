// REGION must match firebase-config.js and sit close to the Firestore database.
// Confirm the database location in Google Cloud before the first deployment.
export const REGION = 'europe-west1';

// Websites whose pages may call the checkout. Add the custom domain here if there is one.
export const ALLOWED_ORIGINS = [
    'https://bigtac.netlify.app',
    /^https:\/\/deploy-preview-\d+--bigtac\.netlify\.app$/,
    ...(process.env.FUNCTIONS_EMULATOR === 'true' ? [/^http:\/\/127\.0\.0\.1:\d+$/] : [])
];
