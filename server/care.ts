import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import { randomBytes, randomInt } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db, pool } from "./db";
import { storage } from "./storage";
import { careLinks, pairingCodes, pushSubscriptions, users } from "@shared/schema";
import { addDays, CARRY_OVER_MINUTES, dateInZone, isValidTimeZone, zonedTimeToMs } from "@shared/dates";
import { getVapidPublicKey, isPushEndpoint, sendWebPush } from "./webpush";

const CODE_TTL_MS = 24 * 60 * 60 * 1000;

const handle = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res) => {
    fn(req, res).catch((err) => {
      console.error(`${req.method} ${req.path} failed:`, err?.message);
      if (!res.headersSent) res.status(500).json({ message: "Something went wrong" });
    });
  };

async function requireCaregiver(req: Request, res: Response, next: NextFunction) {
  const [link] = await db.select().from(careLinks).where(and(
    eq(careLinks.caregiverId, req.session.userId!),
    eq(careLinks.patientId, String(req.params.patientId)),
  ));
  if (!link) return res.status(403).json({ message: "Not a caregiver of this person" });
  next();
}

async function createCode(patientId: string, kind: "patient" | "caregiver"): Promise<string> {
  for (;;) {
    const code = String(randomInt(0, 100_000_000)).padStart(8, "0");
    const inserted = await db.insert(pairingCodes)
      .values({ code, patientId, kind, expiresAt: new Date(Date.now() + CODE_TTL_MS) })
      .onConflictDoNothing().returning();
    if (inserted.length) return code;
  }
}

async function redeemCode(code: string, kind: "patient" | "caregiver"): Promise<string | null> {
  const [row] = await db.update(pairingCodes).set({ usedAt: new Date() }).where(and(
    eq(pairingCodes.code, code),
    eq(pairingCodes.kind, kind),
    isNull(pairingCodes.usedAt),
    gt(pairingCodes.expiresAt, new Date()),
  )).returning();
  return row?.patientId ?? null;
}

const cleanCode = (value: unknown) => String(value ?? "").replace(/\D/g, "");

export function registerCareRoutes(
  app: Express,
  requireAuth: RequestHandler,
  codeLimiter: RequestHandler,
  startSession: (req: Request, userId: string) => Promise<void>,
) {
  app.get("/api/care/patients", requireAuth, handle(async (req, res) => {
    const links = await db.select({ patientId: careLinks.patientId }).from(careLinks)
      .where(eq(careLinks.caregiverId, req.session.userId!));
    res.json(await Promise.all(links.map(async ({ patientId }) => {
      const [summary, subs, paired, caregivers] = await Promise.all([
        storage.getUserSummary(patientId),
        db.select({ endpoint: pushSubscriptions.endpoint }).from(pushSubscriptions)
          .where(eq(pushSubscriptions.userId, patientId)),
        db.select().from(pairingCodes)
          .where(and(eq(pairingCodes.patientId, patientId), eq(pairingCodes.kind, "patient"))),
        db.select({ displayName: users.displayName }).from(careLinks)
          .innerJoin(users, eq(users.id, careLinks.caregiverId))
          .where(eq(careLinks.patientId, patientId)),
      ]);
      const { timezone } = summary.user;
      const yesterday = addDays(summary.date, -1);
      const isRecent = (time: string) =>
        Date.now() - zonedTimeToMs(yesterday, time, timezone) < CARRY_OVER_MINUTES * 60000;
      const carried = dateInZone(new Date(Date.now() - CARRY_OVER_MINUTES * 60000), timezone) === yesterday
        ? (await storage.getUserSummary(patientId, yesterday)).items.filter((i) => isRecent(i.scheduledTime))
        : [];
      return {
        id: patientId,
        displayName: summary.user.displayName,
        connected: paired.some((c) => c.usedAt),
        notificationsOn: subs.length > 0,
        caregivers: caregivers.map((c) => c.displayName),
        items: [
          ...carried.map((i) => ({ ...i, yesterday: true })),
          ...summary.items.map((i) => ({ ...i, yesterday: false })),
        ],
      };
    })));
  }));

  app.post("/api/care/patients", requireAuth, handle(async (req, res) => {
    const displayName = String(req.body?.displayName ?? "").trim().slice(0, 30);
    if (!displayName) return res.status(400).json({ message: "Name is required" });
    const me = await storage.getUserById(req.session.userId!);
    if (!me || me.managed) return res.status(403).json({ message: "Forbidden" });
    const patient = await storage.createUser({
      username: `care_${randomBytes(9).toString("hex")}`,
      password: randomBytes(24).toString("base64url"),
      displayName, timezone: me.timezone, managed: true,
    });
    await db.insert(careLinks).values({ caregiverId: me.id, patientId: patient.id });
    res.json({ id: patient.id, displayName, code: await createCode(patient.id, "patient") });
  }));

  app.post("/api/care/patients/:patientId/code", requireAuth, requireCaregiver, handle(async (req, res) => {
    const kind = req.body?.kind === "caregiver" ? "caregiver" : "patient";
    res.json({ code: await createCode(String(req.params.patientId), kind) });
  }));

  app.post("/api/care/patients/:patientId/medications", requireAuth, requireCaregiver, handle(async (req, res) => {
    const name = String(req.body?.name ?? "").trim().slice(0, 50);
    const time = req.body?.time;
    if (!name || !isTime(time)) return res.status(400).json({ message: "Name and time are required" });
    res.json(await storage.createMedication(String(req.params.patientId), {
      name, dosageAmount: "1", dosageUnit: "tablet", color: "#0D9488", timeEntries: [{ time }],
    }));
  }));

  app.delete("/api/care/patients/:patientId/medications/:medId", requireAuth, requireCaregiver, handle(async (req, res) => {
    const med = await storage.getMedication(String(req.params.medId));
    if (!med || med.userId !== req.params.patientId) return res.status(404).json({ message: "Not found" });
    await storage.deleteMedication(med.id);
    res.json({ message: "Removed" });
  }));

  app.delete("/api/care/patients/:patientId", requireAuth, requireCaregiver, handle(async (req, res) => {
    await db.delete(careLinks).where(and(
      eq(careLinks.caregiverId, req.session.userId!),
      eq(careLinks.patientId, String(req.params.patientId)),
    ));
    res.json({ message: "Disconnected" });
  }));

  // The parent's phone: a one-time code replaces sign-up and password.
  app.post("/api/care/pair", codeLimiter, handle(async (req, res) => {
    const patientId = await redeemCode(cleanCode(req.body?.code), "patient");
    if (!patientId) return res.status(404).json({ message: "Invalid or expired code" });
    if (isValidTimeZone(req.body?.timezone)) {
      await storage.updateUser(patientId, { timezone: req.body.timezone });
    }
    // One phone per parent: connecting a new one signs the previous one out.
    await pool.query(`DELETE FROM session WHERE sess->>'userId' = $1`, [patientId]);
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, patientId));
    await startSession(req, patientId);
    const user = (await storage.getUserById(patientId))!;
    res.json({
      id: user.id, username: user.username, displayName: user.displayName,
      timezone: user.timezone, managed: user.managed,
    });
  }));

  app.post("/api/care/join", requireAuth, codeLimiter, handle(async (req, res) => {
    const me = await storage.getUserById(req.session.userId!);
    if (!me || me.managed) return res.status(403).json({ message: "Forbidden" });
    const patientId = await redeemCode(cleanCode(req.body?.code), "caregiver");
    if (!patientId) return res.status(404).json({ message: "Invalid or expired code" });
    await db.insert(careLinks).values({ caregiverId: me.id, patientId }).onConflictDoNothing();
    res.json({ message: "Joined" });
  }));

  app.get("/api/care/sharing", requireAuth, handle(async (req, res) => {
    const rows = await db.select({ displayName: users.displayName }).from(careLinks)
      .innerJoin(users, eq(users.id, careLinks.caregiverId))
      .where(eq(careLinks.patientId, req.session.userId!));
    res.json(rows);
  }));

  app.delete("/api/care/sharing", requireAuth, handle(async (req, res) => {
    const me = req.session.userId!;
    await db.delete(careLinks).where(eq(careLinks.patientId, me));
    await db.delete(pairingCodes).where(and(eq(pairingCodes.patientId, me), isNull(pairingCodes.usedAt)));
    res.json({ message: "Sharing stopped" });
  }));

  app.get("/api/web-push/key", (_req, res) => {
    res.json({ key: getVapidPublicKey() });
  });

  app.post("/api/web-push/subscribe", requireAuth, handle(async (req, res) => {
    const { endpoint, keys } = req.body ?? {};
    if (!isPushEndpoint(endpoint) || typeof keys?.p256dh !== "string" || typeof keys?.auth !== "string") {
      return res.status(400).json({ message: "Invalid subscription" });
    }
    const values = { userId: req.session.userId!, p256dh: keys.p256dh, auth: keys.auth };
    await db.insert(pushSubscriptions).values({ endpoint, ...values })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values });
    res.json({ message: "Subscribed" });
  }));

  app.post("/api/web-push/unsubscribe", requireAuth, handle(async (req, res) => {
    await db.delete(pushSubscriptions).where(and(
      eq(pushSubscriptions.endpoint, String(req.body?.endpoint)),
      eq(pushSubscriptions.userId, req.session.userId!),
    ));
    res.json({ message: "Unsubscribed" });
  }));

  app.post("/api/web-push/test", requireAuth, codeLimiter, handle(async (req, res) => {
    res.json(await sendWebPush(req.session.userId!, {
        title: "PillMate", body: "알림이 잘 도착했어요 👍", tag: "test", url: "/",
    }));
  }));
}

export function isTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
