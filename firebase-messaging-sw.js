/* Service Worker للتنبيهات (Firebase Cloud Messaging) — يجب أن يبقى في جذر الموقع */
importScripts('https://www.gstatic.com/firebasejs/10.8.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.8.0/firebase-messaging-compat.js');

firebase.initializeApp({
    apiKey: "AIzaSyAUpUPpURmryrW8f6HpzMN4iCrAEPJ3_QI",
    authDomain: "coach-ali.firebaseapp.com",
    projectId: "coach-ali",
    storageBucket: "coach-ali.firebasestorage.app",
    messagingSenderId: "151246612552",
    appId: "1:151246612552:web:6ed30cdb4921327cce907d"
});

const messaging = firebase.messaging();

// نرسل الإشعارات كـ data فقط، ونعرضها هنا (iOS يشترط إظهار إشعار مع كل push)
messaging.onBackgroundMessage((payload) => {
    const d = payload.data || {};
    return self.registration.showNotification(d.title || 'كوتش برو', {
        body: d.body || '',
        icon: 'icons/icon-192.png',
        tag: d.tag || 'coachpro',
        dir: 'rtl',
        lang: 'ar',
        data: { url: d.url || './' }
    });
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const url = new URL((event.notification.data && event.notification.data.url) || './', self.registration.scope).href;
    event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
        for (const c of list) { if ('focus' in c) return c.focus(); }
        return clients.openWindow(url);
    }));
});
