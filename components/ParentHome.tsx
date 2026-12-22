import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import InstallButton from "@/components/InstallButton";
import PushBanner from "@/components/PushBanner";
import { useAuth } from "@/contexts/AuthContext";
import { useLanguage } from "@/contexts/LanguageContext";
import { Alert } from "@/lib/alert";
import { apiRequest } from "@/lib/query-client";
import { addDays, CARRY_OVER_MINUTES, deviceDate } from "@/shared/dates";
import { clockTime, timeLabel } from "@/lib/time-label";
import { closeNotifications } from "@/lib/web-push";

interface Item {
  date: string;
  status: "taken" | "pending" | "missed";
  medicationId: string;
  name: string;
  scheduledTime: string;
  taken: boolean;
  logId: string | null;
  takenAt: string | null;
}

interface Group {
  date: string;
  time: string;
  items: Item[];
  taken: boolean;
}

const EARLY_MINUTES = 120;

const minutesUntil = (g: { date: string; time: string }) =>
  (new Date(`${g.date}T${g.time}:00`).getTime() - Date.now()) / 60000;

const isSignedOut = (err: unknown) => err instanceof Error && err.message.startsWith("401");

export default function ParentHome({ onNewCode }: { onNewCode: () => void }) {
  const insets = useSafeAreaInsets();
  const { user, sessionLost } = useAuth();
  const { language } = useLanguage();
  const L = (ko: string, en: string) => (language === "ko" ? ko : en);
  const [day, setDay] = useState<{ loadedOn: string; items: Item[] } | null>(null);
  const [offline, setOffline] = useState(false);
  const [busyTime, setBusyTime] = useState<string | null>(null);
  const [sharedWith, setSharedWith] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      const loadedOn = deviceDate();
      const summaryOf = async (date: string): Promise<Item[]> => {
        const res = await apiRequest("GET", `/api/summary/${user!.id}?date=${date}`);
        return (await res.json()).items.map((i: Item) => ({ ...i, date }));
      };
      const [yesterday, today, sharing] = await Promise.all([
        new Date().getHours() * 60 < CARRY_OVER_MINUTES ? summaryOf(addDays(loadedOn, -1)) : [],
        summaryOf(loadedOn),
        apiRequest("GET", "/api/care/sharing").then((r) => r.json()),
      ]);
      const carried = yesterday.filter((i) => -minutesUntil({ date: i.date, time: i.scheduledTime }) < CARRY_OVER_MINUTES);
      setDay({ loadedOn, items: [...carried, ...today] });
      setSharedWith(sharing.map((s: { displayName: string }) => s.displayName));
      setOffline(false);
    } catch (err) {
      if (isSignedOut(err)) sessionLost();
      else setOffline(true);
    }
  }, [user, sessionLost]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") load(); });
    return () => { clearInterval(timer); sub.remove(); };
  }, [load]);

  const groups = useMemo<Group[]>(() => {
    const byTime = new Map<string, Group>();
    for (const item of day?.items ?? []) {
      const { date, scheduledTime: time } = item;
      // Long past yet not "missed" means it was added afterwards, so it was never due.
      if (item.status === "pending" && minutesUntil({ date, time }) < -60) continue;
      const group = byTime.get(`${date} ${time}`) ?? { date, time, items: [], taken: true };
      group.items.push(item);
      group.taken = group.taken && item.taken;
      byTime.set(`${date} ${time}`, group);
    }
    return [...byTime.values()];
  }, [day]);

  const record = async (group: Group) => {
    // A screen left open overnight still shows yesterday.
    if (day!.loadedOn !== deviceDate()) return load();
    setBusyTime(group.time);
    try {
      for (const item of group.items.filter((i) => !i.taken)) {
        await apiRequest("POST", "/api/dose-logs", {
          medicationId: item.medicationId, scheduledTime: group.time, date: group.date,
        });
      }
      closeNotifications(`${user!.id}-${group.time}`).catch(() => {});
    } catch {
      Alert.alert(L("기록하지 못했어요. 인터넷을 확인하고 다시 눌러 주세요.", "Not saved. Check your connection and try again."));
    }
    await load();
    setBusyTime(null);
  };

  const undo = (group: Group) => {
    Alert.alert(L("기록을 지울까요?", "Remove this record?"), L("아직 안 드셨다면 '확인'을 눌러 주세요.", "Confirm if you have not taken it yet."), [
      { text: L("취소", "Cancel"), style: "cancel" },
      {
        text: L("확인", "Confirm"),
        onPress: async () => {
          try {
            for (const item of group.items) if (item.logId) await apiRequest("DELETE", `/api/dose-logs/${item.logId}`);
          } catch {
            Alert.alert(L("지우지 못했어요. 다시 눌러 주세요.", "Not removed. Please try again."));
          }
          load();
        },
      },
    ]);
  };

  const when = (group: Group) =>
    (group.date === day?.loadedOn ? "" : L("어제 ", "Yesterday ")) + timeLabel(group.time, language);

  const stopSharing = () => {
    Alert.alert(
      L("가족에게 그만 보여 줄까요?", "Stop sharing with family?"),
      L("가족이 복용 여부를 볼 수 없고, 확인 알림도 가지 않아요.", "Your family will no longer see your record or get alerts."),
      [
        { text: L("취소", "Cancel"), style: "cancel" },
        {
          text: L("확인", "Confirm"),
          onPress: async () => {
            try {
              await apiRequest("DELETE", "/api/care/sharing");
            } catch {
              Alert.alert(L("바꾸지 못했어요. 다시 눌러 주세요.", "Not changed. Please try again."));
            }
            load();
          },
        },
      ],
    );
  };

  if (!day && !offline) {
    return <View style={[styles.screen, styles.center]}><ActivityIndicator size="large" color={Colors.primary} /></View>;
  }

  const open = groups.filter((g) => !g.taken);
  const actionable = open.filter((g) => minutesUntil(g) <= EARLY_MINUTES);
  const later = open.filter((g) => minutesUntil(g) > EARLY_MINUTES);
  const done = groups.filter((g) => g.taken);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 32 }]}
    >
      <Text style={styles.hello}>{L(`${user?.displayName}, 안녕하세요`, `Hello, ${user?.displayName}`)}</Text>
      {offline && (
        <Pressable style={styles.offline} onPress={load}>
          <Text style={styles.offlineText}>{L("인터넷이 연결되지 않았어요. 눌러서 다시 시도", "No connection. Tap to retry")}</Text>
        </Pressable>
      )}
      <PushBanner large />
      <InstallButton />

      {actionable.map((group) => (
        <View key={`${group.date} ${group.time}`} style={styles.card}>
          <Text style={styles.time}>{when(group)}</Text>
          <Text style={styles.names}>{group.items.filter((i) => !i.taken).map((i) => i.name).join(", ")}</Text>
          <Pressable
            onPress={() => record(group)}
            disabled={busyTime !== null}
            style={({ pressed }) => [styles.bigButton, (pressed || busyTime === group.time) && { opacity: 0.7 }]}
            accessibilityRole="button"
            testID={`taken-${group.time}`}
          >
            <Text style={styles.bigButtonText}>{L("먹었어요", "I took it")}</Text>
          </Pressable>
        </View>
      ))}

      {day && actionable.length === 0 && (
        <View style={styles.calm}>
          <Ionicons name="checkmark-circle" size={72} color={Colors.success} />
          <Text style={styles.calmTitle}>
            {groups.length === 0 ? L("오늘은 약이 없어요", "No medicine today")
              : later.length ? L("지금 드실 약은 없어요", "Nothing to take now")
              : L("오늘 약을 모두 드셨어요", "All done for today")}
          </Text>
          {later[0] && (
            <Text style={styles.names}>{L("다음 약: ", "Next: ")}{timeLabel(later[0].time, language)}</Text>
          )}
        </View>
      )}

      {done.map((group) => (
        <View key={`${group.date} ${group.time}`} style={styles.doneRow}>
          <Ionicons name="checkmark-circle" size={28} color={Colors.success} />
          <View style={{ flex: 1 }}>
            <Text style={styles.doneText}>{when(group)} {L("약", "dose")}</Text>
            <Text style={styles.doneSub}>
              {group.items[0].takenAt ? L(`${clockTime(group.items[0].takenAt)}에 기록함`, `Recorded at ${clockTime(group.items[0].takenAt)}`) : ""}
            </Text>
          </View>
          <Pressable onPress={() => undo(group)} style={styles.undo} hitSlop={8}>
            <Text style={styles.undoText}>{L("잘못 눌렀어요", "Undo")}</Text>
          </Pressable>
        </View>
      ))}

      {sharedWith.length > 0 && (
        <View style={styles.sharing}>
          <Text style={styles.sharingText}>
            {L(`${sharedWith.join(", ")} 님이 복용 여부를 함께 봐요.`, `Shared with ${sharedWith.join(", ")}.`)}
          </Text>
          <Pressable onPress={stopSharing} hitSlop={8}>
            <Text style={styles.sharingLink}>{L("그만 보여 주기", "Stop sharing")}</Text>
          </Pressable>
        </View>
      )}
      <Pressable onPress={onNewCode} hitSlop={8} style={{ alignItems: "center" }} testID="new-code">
        <Text style={styles.sharingLink}>{L("새 연결 코드 넣기", "Enter a new code")}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.background },
  center: { alignItems: "center", justifyContent: "center" },
  content: { paddingHorizontal: 20, gap: 20, width: "100%", maxWidth: 560, alignSelf: "center" },
  hello: { fontFamily: "Inter_700Bold", fontSize: 28, color: Colors.text },
  offline: { backgroundColor: Colors.dangerBg, borderRadius: 16, padding: 16 },
  offlineText: { fontFamily: "Inter_600SemiBold", fontSize: 20, lineHeight: 28, color: "#B91C1C" },
  card: { backgroundColor: Colors.surface, borderRadius: 24, padding: 24, gap: 12, borderWidth: 1, borderColor: Colors.border },
  time: { fontFamily: "Inter_700Bold", fontSize: 34, color: Colors.text },
  names: { fontFamily: "Inter_500Medium", fontSize: 24, lineHeight: 32, color: Colors.textSecondary },
  bigButton: { backgroundColor: Colors.primaryDark, borderRadius: 24, minHeight: 120, alignItems: "center", justifyContent: "center", marginTop: 8 },
  bigButtonText: { fontFamily: "Inter_700Bold", fontSize: 40, color: "#fff" },
  calm: { alignItems: "center", gap: 12, paddingVertical: 40 },
  calmTitle: { fontFamily: "Inter_700Bold", fontSize: 28, color: Colors.text, textAlign: "center" },
  doneRow: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: Colors.successBg, borderRadius: 16, padding: 16 },
  doneText: { fontFamily: "Inter_600SemiBold", fontSize: 20, color: Colors.text },
  doneSub: { fontFamily: "Inter_400Regular", fontSize: 16, color: Colors.textSecondary },
  undo: { minHeight: 44, justifyContent: "center" },
  undoText: { fontFamily: "Inter_500Medium", fontSize: 16, color: Colors.textSecondary, textDecorationLine: "underline" },
  sharing: { alignItems: "center", gap: 8, marginTop: 16 },
  sharingText: { fontFamily: "Inter_400Regular", fontSize: 16, color: Colors.textSecondary, textAlign: "center" },
  sharingLink: { fontFamily: "Inter_500Medium", fontSize: 16, color: Colors.textSecondary, textDecorationLine: "underline", paddingVertical: 8 },
});
