// Copy this file to firebase-config.ts (git-ignored) and paste your Firebase web app config.
// With the config left as null, Sayable runs rules + on-device naming only, and the cloud step
// shows "Cloud not set up" instead of an error.

import type { FirebaseOptions } from "firebase/app";

export const firebaseConfig: FirebaseOptions | null = null;

// Example shape (the web config is not a secret; App Check debug tokens are, and go in .env.local):
// export const firebaseConfig: FirebaseOptions | null = {
//   apiKey: "AIza...",
//   authDomain: "your-project.firebaseapp.com",
//   projectId: "your-project",
//   appId: "1:123:web:abc",
// };
