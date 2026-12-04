/* eslint-disable no-undef */
importScripts("https://www.gstatic.com/firebasejs/13.4.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/13.4.0/firebase-messaging-compat.js");

const firebaseConfig = {
    apiKey: "AIzaSyBrNtwBl6W3adKvT-pQp8esdt9oDgTbC2I",
    authDomain: "metadodia-2bb70.firebaseapp.com",
    projectId: "metadodia-2bb70",
    storageBucket: "metadodia-2bb70.firebasestorage.app",
    messagingSenderId: "396909665869",
    appId: "1:396909665869:web:6c987058c6fea6eaa30604",
    measurementId: "G-6VR68C65M6"
};

firebase.initializeApp(firebaseConfig);

const messaging = firebase.messaging();

// Mensagens com payload "notification" são exibidas automaticamente pelo FCM em segundo plano.
// Para payloads apenas de "data", exibimos a notificação manualmente para evitar duplicidade.
messaging.onBackgroundMessage((payload) => {
    if (payload.notification) return;

    const data = payload.data || {};
    const title = data.title || "Meta do Dia — Lembrete";
    const options = {
        body: data.body || "Você tem um lembrete agendado.",
        tag: data.tag || `metadodia-push-${Date.now()}`,
        data: {
            url: data.url || new URL("./index.html", self.registration.scope).href,
            taskId: data.taskId || ""
        }
    };

    if (data.icon) {
        options.icon = data.icon;
    }

    return self.registration.showNotification(title, options);
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const targetUrl = event.notification?.data?.url || new URL("./index.html", self.registration.scope).href;

    event.waitUntil(
        self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
            for (const client of windowClients) {
                if (client.url.startsWith(self.registration.scope) && "focus" in client) {
                    return client.focus();
                }
            }
            if (self.clients.openWindow) {
                return self.clients.openWindow(targetUrl);
            }
            return undefined;
        })
    );
});
