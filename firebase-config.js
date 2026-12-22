
// Import the functions you need from the SDKs
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { 
    getFirestore, 
    collection, 
    getDocs, 
    addDoc, 
    deleteDoc, 
    updateDoc, 
    getDoc, 
    doc, 
    query, 
    orderBy, 
    onSnapshot, 
    serverTimestamp, 
    where, 
    runTransaction, 
    writeBatch, 
    setDoc 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

// --- NEW: Import Messaging ---
import { getMessaging, getToken, onMessage } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-messaging.js";

import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-functions.js";

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyBhxj-pfjX2BSJYXelUI-h0nU_QZ8zWdWE",
  authDomain: "bigtac-294c9.firebaseapp.com",
  projectId: "bigtac-294c9",
  storageBucket: "bigtac-294c9.firebasestorage.app",
  messagingSenderId: "774247023180",
  appId: "1:774247023180:web:a598b8ce9c3234e45b2ae9"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);
const messaging = getMessaging(app); // --- NEW: Initialize Messaging

// --- Server checkout ---
// The region must match firebase/functions/config.js.
const FUNCTIONS_REGION = "europe-west1";
// Public reCAPTCHA Enterprise site key. App Check stays off while this is empty.
const APP_CHECK_SITE_KEY = "";
if (APP_CHECK_SITE_KEY) {
    const { initializeAppCheck, ReCaptchaEnterpriseProvider } = await import("https://www.gstatic.com/firebasejs/10.8.0/firebase-app-check.js");
    initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
}
const functions = getFunctions(app, FUNCTIONS_REGION);
const callPlaceOrder = httpsCallable(functions, "placeOrder", { timeout: 30000 });
const placeOrder = async request => (await callPlaceOrder(request)).data;

// EXPORT the tools so admin.html and index.html can use them
export { 
    app, 
    db, 
    auth,
    messaging, // --- NEW: Export Messaging service
    firebaseConfig, // --- Export firebaseConfig for secondary app
    // Firestore functions
    collection, getDocs, addDoc, deleteDoc, updateDoc, getDoc, doc, query, orderBy, onSnapshot, serverTimestamp, where, runTransaction, writeBatch, setDoc,
    // Server checkout
    functions, placeOrder,
    // Auth functions
    signInWithEmailAndPassword, onAuthStateChanged, signOut,
    // Messaging functions
    getToken, onMessage // --- NEW: Export helper functions
};
