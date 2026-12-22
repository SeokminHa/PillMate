import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "./db";
import { careLinks, doseLogs, medications, medicationTimes, reminderEvents, users } from "@shared/schema";
import { addDays, dateInZone, wasExpected, zonedTimeToMs } from "@shared/dates";
import { PushPayload, sendWebPush } from "./webpush";

// Minutes after the scheduled time. Each stage stays sendable until `until`,
// so a short server outage delays an alert instead of dropping it.
const STAGES = [
  { stage: 0, until: 10, to: "patient" },
  { stage: 10, until: 30, to: "patient" },
  { stage: 30, until: 60, to: "patient" },
  { stage: 60, until: 180, to: "caregivers" },
] as const;

interface DueGroup {
  patientId: string;
  patientName: string;
  date: string;
  time: string;
  stage: (typeof STAGES)[number];
  meds: { id: string; name: string }[];
}

export async function runReminders(now: Date = new Date()): Promise<void> {
  const rows = await db
    .select({
      medId: medications.id, medName: medications.name, createdAt: medications.createdAt,
      time: medicationTimes.time,
      userId: users.id, displayName: users.displayName, timezone: users.timezone,
    })
    .from(medications)
    .innerJoin(medicationTimes, eq(medicationTimes.medicationId, medications.id))
    .innerJoin(users, eq(users.id, medications.userId))
    .where(isNull(medications.archivedAt));

  const groups = new Map<string, DueGroup>();
  for (const row of rows) {
    const today = dateInZone(now, row.timezone);
    for (const date of [today, addDays(today, -1)]) {
      const due = zonedTimeToMs(date, row.time, row.timezone);
      const elapsed = (now.getTime() - due) / 60000;
      const stage = STAGES.find((s) => elapsed >= s.stage && elapsed < s.until);
      if (!stage || !wasExpected(due, row.createdAt)) continue;
      const key = `${row.userId}|${date}|${row.time}`;
      const group = groups.get(key) ?? {
        patientId: row.userId, patientName: row.displayName, date, time: row.time, stage, meds: [],
      };
      group.meds.push({ id: row.medId, name: row.medName });
      groups.set(key, group);
    }
  }

  for (const group of groups.values()) await sendGroup(group);
}

async function sendGroup(group: DueGroup): Promise<void> {
  const taken = await db.select({ id: doseLogs.medicationId }).from(doseLogs).where(and(
    inArray(doseLogs.medicationId, group.meds.map((m) => m.id)),
    eq(doseLogs.date, group.date),
    eq(doseLogs.scheduledTime, group.time),
  ));
  const takenIds = new Set(taken.map((t) => t.id));
  const open = group.meds.filter((m) => !takenIds.has(m.id));
  if (open.length === 0) return;

  // No date in the tag: today's alert replaces one left over from yesterday.
  const tag = `${group.patientId}-${group.time}`;

  if (group.stage.to === "patient") {
    await sendOnce(group, open, group.patientId, (meds) => ({
      title: `💊 ${namesOf(meds)}`,
      body: group.stage.stage === 0
        ? `${group.time} 약 시간이에요. 드신 뒤 [먹었어요]를 눌러 주세요.`
        : `${group.time} 약을 이미 드셨다면 [먹었어요]를 눌러 주세요.`,
      tag,
      url: "/",
      dose: { medicationIds: meds.map((m) => m.id), scheduledTime: group.time, date: group.date },
    }));
    return;
  }

  const links = await db.select().from(careLinks).where(eq(careLinks.patientId, group.patientId));
  await Promise.all(links.map((link) => sendOnce(group, open, link.caregiverId, (meds) => ({
    title: `${group.patientName} · ${namesOf(meds)}`,
    body: `${group.time} 약을 드셨는지 아직 확인되지 않았어요.`,
    tag,
    url: "/caregiver",
  }))));
}

type Med = DueGroup["meds"][number];

const namesOf = (meds: Med[]) => meds.map((m) => m.name).join(", ");

// The unique index makes the insert a claim, so each person gets an alert once
// even when two server instances run.
async function sendOnce(
  group: DueGroup, open: Med[], recipientId: string, payload: (meds: Med[]) => PushPayload,
): Promise<void> {
  const claimed = await db.insert(reminderEvents).values(open.map((m) => ({
    medicationId: m.id, date: group.date, scheduledTime: group.time, stage: group.stage.stage, recipientId,
  }))).onConflictDoNothing().returning({ id: reminderEvents.id, medicationId: reminderEvents.medicationId });
  if (claimed.length === 0) return;

  const claimedIds = new Set(claimed.map((c) => c.medicationId));
  const { delivered, failed } = await sendWebPush(recipientId, payload(open.filter((m) => claimedIds.has(m.id))));
  // Not reached: give the claim back so the next run retries.
  if (delivered === 0 && failed > 0) {
    await db.delete(reminderEvents).where(inArray(reminderEvents.id, claimed.map((c) => c.id)));
  }
}

export function startReminders(): void {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runReminders();
    } catch (err: any) {
      console.error("Reminder run failed:", err?.message);
    } finally {
      running = false;
    }
  }, 30000);
}
