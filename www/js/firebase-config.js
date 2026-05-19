/**
 * Firebase Configuration
 * Replace these values with your actual Firebase project config
 * from Firebase Console > Project Settings > Your Apps
 */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-auth.js';
import { getDatabase } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-database.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js';
import { getAnalytics } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-analytics.js';

const firebaseConfig = {
  apiKey: "AIzaSyDDsduOj0AYIy9ZAOZep2QZrZEhsmcMahM",
  authDomain: "ludolegends-multyplayer.firebaseapp.com",
  databaseURL: "https://ludolegends-multyplayer-default-rtdb.firebaseio.com",
  projectId: "ludolegends-multyplayer",
  storageBucket: "ludolegends-multyplayer.firebasestorage.app",
  messagingSenderId: "470791372938",
  appId: "1:470791372938:web:863c11061135442cda2d73",
  measurementId: "G-9J1YF6SZVP"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Initialize services
export const auth = getAuth(app);
export const db = getDatabase(app);
export const firestore = getFirestore(app);
export const analytics = getAnalytics(app);

export default app;
