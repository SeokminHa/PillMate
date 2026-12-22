import { Platform } from "react-native";
import { apiRequest } from "@/lib/query-client";

export type PushState = "unsupported" | "needs-install" | "off" | "denied" | "on";

function isSupported(): boolean {
  return Platform.OS === "web" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function decodeKey(key: string): Uint8Array<ArrayBuffer> {
  const base64 = key.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function subscribe(): Promise<void> {
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const { key } = await (await apiRequest("GET", "/api/web-push/key")).json();
  const serverKey = decodeKey(key);
  let existing = await registration.pushManager.getSubscription();
  const usedKey = existing?.options.applicationServerKey;
  if (existing && usedKey && String(new Uint8Array(usedKey)) !== String(serverKey)) {
    await existing.unsubscribe();
    existing = null;
  }
  const subscription = existing ?? await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: serverKey,
  });
  await apiRequest("POST", "/api/web-push/subscribe", subscription.toJSON());
}

// Also re-registers a granted device, so the server recovers a lost subscription.
export async function syncPush(): Promise<PushState> {
  if (!isSupported()) {
    const isIOS = Platform.OS === "web" && /iPhone|iPad/.test(navigator.userAgent);
    return isIOS ? "needs-install" : "unsupported";
  }
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission !== "granted") return "off";
  await subscribe();
  return "on";
}

export async function enablePush(): Promise<PushState> {
  if (!isSupported()) return syncPush();
  await Notification.requestPermission();
  return syncPush();
}

export async function sendTestPush(): Promise<boolean> {
  const { delivered } = await (await apiRequest("POST", "/api/web-push/test")).json();
  return delivered > 0;
}

export async function disablePush(): Promise<void> {
  if (!isSupported()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  await apiRequest("POST", "/api/web-push/unsubscribe", { endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}

export async function closeNotifications(tag: string): Promise<void> {
  if (!isSupported()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  for (const notification of (await registration?.getNotifications({ tag })) ?? []) notification.close();
}
