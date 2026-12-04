// Import the functions you need from the SDKs you need
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAnalytics, isSupported as isAnalyticsSupported } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-analytics.js";
import {
    getFirestore,
    doc,
    setDoc,
    deleteDoc,
    arrayUnion,
    arrayRemove,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {
    getMessaging,
    getToken,
    onMessage,
    deleteToken,
    isSupported as isMessagingSupported
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-messaging.js";

// Chave pública Web Push (VAPID) gerada no Console do Firebase:
// Configurações do projeto > Cloud Messaging > Certificados Push da Web
export const FCM_VAPID_KEY = "BIilqs5uGxI-n154aW1f1zGVrHzWW3hs3JhWWg1Atj0jmL7B2F4e7gfyXO3ZNOJs9SLd_UhyAUv08_lmgHKga8w";

const VAPID_STORAGE_KEY = "metadodia-fcm-vapid-key";
const FCM_TOKEN_STORAGE_KEY = "metadodia-fcm-token";
const SW_PATH = "./firebase-messaging-sw.js";

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
    apiKey: "AIzaSyBrNtwBl6W3adKvT-pQp8esdt9oDgTbC2I",
    authDomain: "metadodia-2bb70.firebaseapp.com",
    projectId: "metadodia-2bb70",
    storageBucket: "metadodia-2bb70.firebasestorage.app",
    messagingSenderId: "396909665869",
    appId: "1:396909665869:web:6c987058c6fea6eaa30604",
    measurementId: "G-6VR68C65M6"
};

// Initialize Firebase
export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);

let analytics = null;
isAnalyticsSupported()
    .then((supported) => {
        if (supported) {
            analytics = getAnalytics(app);
        }
    })
    .catch(() => {
        analytics = null;
    });

let messagingInstance = null;
let swRegistrationPromise = null;
const foregroundListeners = new Set();
let foregroundUnsubscribe = null;

function toFirestoreDocId(userEmail) {
    const normalized = String(userEmail || "").trim().toLowerCase();
    return normalized ? encodeURIComponent(normalized) : "anonymous";
}

export function resolveVapidKey(explicitKey = "") {
    const candidate = String(
        explicitKey
        || FCM_VAPID_KEY
        || localStorage.getItem(VAPID_STORAGE_KEY)
        || ""
    ).trim();
    return candidate;
}

export function saveVapidKey(key) {
    const normalized = String(key || "").trim();
    if (normalized) {
        localStorage.setItem(VAPID_STORAGE_KEY, normalized);
    } else {
        localStorage.removeItem(VAPID_STORAGE_KEY);
    }
    return normalized;
}

export function getSavedFcmToken() {
    return localStorage.getItem(FCM_TOKEN_STORAGE_KEY) || "";
}

export async function isPushSupported() {
    if (typeof window === "undefined") return false;
    if (!("Notification" in window) || !("serviceWorker" in navigator)) return false;
    try {
        return await isMessagingSupported();
    } catch {
        return false;
    }
}

export async function ensureServiceWorker() {
    if (!("serviceWorker" in navigator)) {
        throw new Error("Service Worker não é suportado neste navegador.");
    }
    if (!swRegistrationPromise) {
        swRegistrationPromise = navigator.serviceWorker
            .register(SW_PATH)
            .then(() => navigator.serviceWorker.ready)
            .catch((error) => {
                swRegistrationPromise = null;
                throw error;
            });
    }
    return swRegistrationPromise;
}

async function getMessagingInstance() {
    const supported = await isPushSupported();
    if (!supported) return null;
    if (!messagingInstance) {
        messagingInstance = getMessaging(app);
        attachForegroundDispatcher(messagingInstance);
    }
    return messagingInstance;
}

function attachForegroundDispatcher(messaging) {
    if (foregroundUnsubscribe) return;
    foregroundUnsubscribe = onMessage(messaging, (payload) => {
        foregroundListeners.forEach((listener) => {
            try {
                listener(payload);
            } catch (error) {
                console.error("[FCM] Erro ao processar mensagem em primeiro plano:", error);
            }
        });
    });
}

export function onForegroundMessage(callback) {
    if (typeof callback !== "function") return () => {};
    foregroundListeners.add(callback);
    getMessagingInstance().catch(() => {});
    return () => {
        foregroundListeners.delete(callback);
    };
}

export async function showServiceWorkerNotification(title, options = {}) {
    if (!("Notification" in window) || Notification.permission !== "granted") return false;
    try {
        if ("serviceWorker" in navigator) {
            const registration = await ensureServiceWorker();
            if (registration && typeof registration.showNotification === "function") {
                await registration.showNotification(title, options);
                return true;
            }
        }
    } catch {
        // Fallback para Notification API direta
    }
    const notification = new Notification(title, options);
    notification.onclick = () => {
        window.focus();
        notification.close();
    };
    return true;
}

export async function registerPushSubscription({ userEmail = "", userName = "", vapidKey = "" } = {}) {
    if (typeof window !== "undefined" && window.location.protocol === "file:") {
        return {
            ok: false,
            reason: "unsupported",
            message: "Push e Service Worker não funcionam via file://. Abra o projeto em http://localhost ou https://."
        };
    }

    const supported = await isPushSupported();
    if (!supported) {
        return {
            ok: false,
            reason: "unsupported",
            message: "Este navegador ou contexto (exige HTTPS ou localhost) não suporta Firebase Cloud Messaging."
        };
    }

    if (Notification.permission === "default") {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
            return {
                ok: false,
                reason: permission === "denied" ? "permission-denied" : "permission-dismissed",
                message: permission === "denied"
                    ? "Permissão de notificações bloqueada no navegador."
                    : "Permissão de notificações não concedida."
            };
        }
    } else if (Notification.permission === "denied") {
        return {
            ok: false,
            reason: "permission-denied",
            message: "Permissão de notificações bloqueada no navegador."
        };
    }

    const resolvedVapidKey = resolveVapidKey(vapidKey);
    if (!resolvedVapidKey) {
        return {
            ok: false,
            reason: "missing-vapid-key",
            message: "Configure sua chave pública VAPID (Certificados Push da Web no Firebase Console) para gerar o token FCM."
        };
    }

    let serviceWorkerRegistration;
    try {
        serviceWorkerRegistration = await ensureServiceWorker();
    } catch (swError) {
        console.error("[FCM] Falha ao registrar Service Worker:", swError);
        return {
            ok: false,
            reason: "sw-error",
            code: swError?.name || "",
            message: `Falha ao registrar firebase-messaging-sw.js: ${swError?.message || "verifique se o arquivo está na raiz do site."}`
        };
    }

    try {
        const messaging = await getMessagingInstance();
        if (!messaging) {
            return {
                ok: false,
                reason: "unsupported",
                message: "Firebase Messaging não está disponível neste navegador."
            };
        }

        const token = await getToken(messaging, {
            vapidKey: resolvedVapidKey,
            serviceWorkerRegistration
        });

        if (!token) {
            return {
                ok: false,
                reason: "no-token",
                message: "Não foi possível obter o token de registro FCM."
            };
        }

        localStorage.setItem(FCM_TOKEN_STORAGE_KEY, token);

        const normalizedEmail = String(userEmail || "").trim().toLowerCase();
        if (normalizedEmail) {
            const docId = toFirestoreDocId(normalizedEmail);
            await setDoc(doc(db, "pushSubscriptions", docId), {
                userEmail: normalizedEmail,
                userName: String(userName || "").trim(),
                token,
                tokens: arrayUnion(token),
                enabled: true,
                timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo",
                timezoneOffsetMinutes: new Date().getTimezoneOffset(),
                userAgent: navigator.userAgent,
                updatedAt: serverTimestamp()
            }, { merge: true });
        }

        return { ok: true, token, serviceWorkerRegistration };
    } catch (error) {
        console.error("[FCM] Falha ao registrar notificação push:", error);
        return {
            ok: false,
            reason: "error",
            code: error?.code || "",
            message: error?.message || "Erro ao registrar token FCM no Firebase."
        };
    }
}

export async function syncUserRemindersToFirestore({
    userEmail = "",
    tasks = [],
    fcmToken = "",
    notificationsEnabled = true
} = {}) {
    const normalizedEmail = String(userEmail || "").trim().toLowerCase();
    if (!normalizedEmail) return { ok: false, reason: "missing-user" };

    const token = String(fcmToken || getSavedFcmToken() || "").trim();
    const reminders = (Array.isArray(tasks) ? tasks : [])
        .filter((task) => !task.done && task.reminderEnabled && task.reminderTime)
        .map((task) => ({
            id: task.id,
            title: task.title || "",
            category: task.category || "",
            priority: task.priority || "Normal",
            reminderDate: task.reminderDate || "",
            reminderTime: task.reminderTime || "",
            repeatDays: Array.isArray(task.repeatDays) ? task.repeatDays : [],
            reminderEnabled: Boolean(task.reminderEnabled),
            lastNotifiedKey: task.lastNotifiedKey || ""
        }));

    try {
        const docId = toFirestoreDocId(normalizedEmail);
        const reminderPayload = {
            userEmail: normalizedEmail,
            fcmToken: token,
            notificationsEnabled: Boolean(notificationsEnabled),
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo",
            timezoneOffsetMinutes: new Date().getTimezoneOffset(),
            reminders,
            updatedAt: serverTimestamp()
        };
        if (token) {
            reminderPayload.fcmTokens = arrayUnion(token);
        }
        await setDoc(doc(db, "pushReminders", docId), reminderPayload, { merge: true });

        return { ok: true, count: reminders.length };
    } catch (error) {
        console.warn("[Firestore] Não foi possível sincronizar lembretes para push:", error);
        return {
            ok: false,
            reason: "firestore-error",
            code: error?.code || "",
            message: error?.message || ""
        };
    }
}

export async function setPushEnabledInFirestore({ userEmail = "", enabled = true } = {}) {
    const normalizedEmail = String(userEmail || "").trim().toLowerCase();
    if (!normalizedEmail) return { ok: false };

    const docId = toFirestoreDocId(normalizedEmail);
    try {
        await Promise.all([
            setDoc(doc(db, "pushSubscriptions", docId), {
                userEmail: normalizedEmail,
                enabled: Boolean(enabled),
                updatedAt: serverTimestamp()
            }, { merge: true }),
            setDoc(doc(db, "pushReminders", docId), {
                userEmail: normalizedEmail,
                notificationsEnabled: Boolean(enabled),
                updatedAt: serverTimestamp()
            }, { merge: true })
        ]);
        return { ok: true };
    } catch (error) {
        console.warn("[Firestore] Falha ao atualizar status de push:", error);
        return { ok: false, message: error?.message || "" };
    }
}

export async function removePushSubscription({ userEmail = "" } = {}) {
    const previousToken = getSavedFcmToken();
    try {
        const messaging = await getMessagingInstance();
        if (messaging) {
            await deleteToken(messaging);
        }
    } catch {
        // Ignora caso não haja token ativo
    }
    localStorage.removeItem(FCM_TOKEN_STORAGE_KEY);

    const normalizedEmail = String(userEmail || "").trim().toLowerCase();
    if (normalizedEmail) {
        const docId = toFirestoreDocId(normalizedEmail);
        if (previousToken) {
            await Promise.all([
                setDoc(doc(db, "pushSubscriptions", docId), {
                    tokens: arrayRemove(previousToken),
                    enabled: false,
                    updatedAt: serverTimestamp()
                }, { merge: true }).catch(() => {}),
                setDoc(doc(db, "pushReminders", docId), {
                    fcmTokens: arrayRemove(previousToken),
                    updatedAt: serverTimestamp()
                }, { merge: true }).catch(() => {})
            ]);
        } else {
            await deleteDoc(doc(db, "pushSubscriptions", docId)).catch(() => {});
        }
    }
    return { ok: true };
}

// Pré-inicializa o ouvinte de mensagens em primeiro plano caso o navegador suporte
getMessagingInstance().catch(() => {});

export const metadodiaPush = {
    app,
    db,
    get analytics() {
        return analytics;
    },
    isPushSupported,
    ensureServiceWorker,
    resolveVapidKey,
    saveVapidKey,
    getSavedFcmToken,
    registerPushSubscription,
    syncUserRemindersToFirestore,
    setPushEnabledInFirestore,
    removePushSubscription,
    onForegroundMessage,
    showServiceWorkerNotification
};

if (typeof window !== "undefined") {
    window.metadodiaPush = metadodiaPush;
    window.dispatchEvent(new CustomEvent("metadodia:push-ready", { detail: metadodiaPush }));
}
