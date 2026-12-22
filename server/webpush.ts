import webpush from "web-push";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { getOrCreateSetting } from "./migrate";
import { pushSubscriptions } from "@shared/schema";

export interface PushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
  dose?: { medicationIds: string[]; scheduledTime: string; date: string };
}

let publicKey = "";

export async function initWebPush(): Promise<void> {
  const keys = JSON.parse(
    await getOrCreateSetting("vapid", () => JSON.stringify(webpush.generateVAPIDKeys())),
  );
  publicKey = keys.publicKey;
  const domain = process.env.PUBLIC_DOMAIN || process.env.RAILWAY_PUBLIC_DOMAIN || process.env.REPLIT_DOMAINS?.split(",")[0]?.trim();
  webpush.setVapidDetails(`https://${domain || "pillmate.example"}`, keys.publicKey, keys.privateKey);
}

export function getVapidPublicKey(): string {
  return publicKey;
}

const PUSH_HOSTS = ["googleapis.com", "google.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"];

// The server POSTs to this address, so only real browser push services are accepted.
export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1000) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && PUSH_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

export async function sendWebPush(userId: string, payload: PushPayload): Promise<{ delivered: number; failed: number }> {
  const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  let delivered = 0;
  let failed = 0;
  await Promise.all(subs.map(async (sub) => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
        { TTL: 1800, urgency: "high", timeout: 10000 },
      );
      delivered++;
    } catch (err: any) {
      // 403 means the subscription belongs to an older VAPID key.
      if ([403, 404, 410].includes(err?.statusCode)) {
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, sub.endpoint));
      } else {
        failed++;
        console.error("Web push failed:", err?.statusCode || err?.message);
      }
    }
  }));
  return { delivered, failed };
}
