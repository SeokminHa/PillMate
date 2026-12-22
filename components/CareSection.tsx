import React, { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import PushBanner from "@/components/PushBanner";
import { useLanguage } from "@/contexts/LanguageContext";
import { Alert } from "@/lib/alert";
import { apiRequest, getApiUrl } from "@/lib/query-client";
import { clockTime, timeLabel } from "@/lib/time-label";

interface CareItem {
  yesterday: boolean;
  medicationId: string;
  name: string;
  scheduledTime: string;
  status: "taken" | "pending" | "missed";
  takenAt: string | null;
}

interface Patient {
  id: string;
  displayName: string;
  connected: boolean;
  notificationsOn: boolean;
  caregivers: string[];
  items: CareItem[];
}

const groupCode = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;

function parseTime(text: string): string | null {
  const typed = text.replace(/\D/g, "");
  if (!typed) return null;
  const digits = (typed.length <= 2 ? `${typed}00` : typed).padStart(4, "0");
  const time = `${digits.slice(0, 2)}:${digits.slice(2)}`;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null;
}

export default function CareSection() {
  const { language } = useLanguage();
  const L = (ko: string, en: string) => (language === "ko" ? ko : en);
  const [patients, setPatients] = useState<Patient[] | null>(null);
  const [newName, setNewName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [codes, setCodes] = useState<Record<string, { kind: "patient" | "caregiver"; code: string }>>({});
  const [drafts, setDrafts] = useState<Record<string, { name: string; time: string }>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setPatients(await (await apiRequest("GET", "/api/care/patients")).json());
    } catch {}
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load]);

  const run = async (action: () => Promise<void>, failure: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      await load();
    } catch {
      Alert.alert(failure);
    } finally {
      setBusy(false);
    }
  };

  const tryAgain = L("저장하지 못했어요. 다시 시도해 주세요.", "Not saved. Please try again.");

  const addPatient = () => run(async () => {
    const res = await (await apiRequest("POST", "/api/care/patients", { displayName: newName.trim() })).json();
    setCodes((c) => ({ ...c, [res.id]: { kind: "patient", code: res.code } }));
    setNewName("");
  }, tryAgain);

  const makeCode = (id: string, kind: "patient" | "caregiver") => run(async () => {
    const { code } = await (await apiRequest("POST", `/api/care/patients/${id}/code`, { kind })).json();
    setCodes((c) => ({ ...c, [id]: { kind, code } }));
  }, tryAgain);

  const join = () => run(async () => {
    await apiRequest("POST", "/api/care/join", { code: joinCode });
    setJoinCode("");
  }, L("코드가 맞지 않거나 만료됐어요.", "That code is wrong or has expired."));

  const addMed = (id: string) => {
    const draft = drafts[id];
    const time = parseTime(draft?.time ?? "");
    if (!draft?.name.trim() || !time) {
      Alert.alert(L("이름과 시간을 확인해 주세요. 예: 아침 약, 08:00", "Check the name and time. Example: Morning pills, 08:00"));
      return;
    }
    run(async () => {
      await apiRequest("POST", `/api/care/patients/${id}/medications`, { name: draft.name.trim(), time });
      setDrafts((d) => ({ ...d, [id]: { name: "", time: "" } }));
    }, tryAgain);
  };

  const confirmThen = (title: string, message: string, onPress: () => void) =>
    Alert.alert(title, message, [
      { text: L("취소", "Cancel"), style: "cancel" },
      { text: L("확인", "Confirm"), style: "destructive", onPress },
    ]);

  const copyInvite = async (code: string) => {
    await Clipboard.setStringAsync(`${getApiUrl()}?code=${code}`);
    Alert.alert(L("링크를 복사했어요. 부모님 휴대폰에서 열어 주세요.", "Link copied. Open it on your parent's phone."));
  };

  return (
    <View style={styles.wrap}>
      <PushBanner />

      {patients?.map((p) => {
        const code = codes[p.id];
        const draft = drafts[p.id] ?? { name: "", time: "" };
        return (
          <View key={p.id} style={styles.card} testID="care-card">
            <View style={styles.headRow}>
              <Text style={styles.name}>{p.displayName}</Text>
              <Pressable
                hitSlop={10}
                onPress={() => confirmThen(
                  p.displayName,
                  L("내 목록에서 뺄까요? 확인 알림도 받지 않게 돼요.", "Remove from your list? You will stop getting alerts."),
                  () => run(async () => { await apiRequest("DELETE", `/api/care/patients/${p.id}`); }, tryAgain),
                )}
              >
                <Ionicons name="close-circle-outline" size={22} color={Colors.textTertiary} />
              </Pressable>
            </View>

            {(!p.connected || !p.notificationsOn) && (
              <Text style={styles.warn}>
                {!p.connected
                  ? L("아직 부모님 휴대폰이 연결되지 않았어요.", "Your parent's phone is not connected yet.")
                  : L("부모님 휴대폰의 알림이 꺼져 있어요.", "Alerts are off on your parent's phone.")}
              </Text>
            )}

            {p.items.map((item) => (
              <View key={`${item.yesterday}-${item.medicationId}-${item.scheduledTime}`} style={styles.item}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemName}>{item.name}</Text>
                  <Text style={styles.sub}>{item.yesterday ? L("어제 ", "Yesterday ") : ""}{timeLabel(item.scheduledTime, language)}</Text>
                </View>
                <Text style={[styles.status, {
                  color: item.status === "taken" ? "#047857" : item.status === "missed" ? "#B91C1C" : Colors.textSecondary,
                }]}>
                  {item.status === "taken" ? L(`${clockTime(item.takenAt!)} 드심`, `Taken ${clockTime(item.takenAt!)}`)
                    : item.status === "missed" ? L("확인 안 됨", "Not confirmed")
                    : L("아직", "Not yet")}
                </Text>
                <Pressable
                  hitSlop={10}
                  onPress={() => confirmThen(
                    item.name,
                    L("이 약 알림을 그만둘까요? 지난 기록은 남아요.", "Stop this reminder? Past records are kept."),
                    () => run(async () => { await apiRequest("DELETE", `/api/care/patients/${p.id}/medications/${item.medicationId}`); }, tryAgain),
                  )}
                >
                  <Ionicons name="trash-outline" size={18} color={Colors.textTertiary} />
                </Pressable>
              </View>
            ))}

            <View style={styles.formRow}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder={L("예: 아침 약", "e.g. Morning pills")}
                placeholderTextColor={Colors.textTertiary}
                value={draft.name}
                maxLength={50}
                onChangeText={(name) => setDrafts((d) => ({ ...d, [p.id]: { ...draft, name } }))}
                testID="care-med-name"
              />
              <TextInput
                style={[styles.input, { width: 80 }]}
                placeholder="08:00"
                placeholderTextColor={Colors.textTertiary}
                value={draft.time}
                maxLength={5}
                keyboardType="numbers-and-punctuation"
                onChangeText={(time) => setDrafts((d) => ({ ...d, [p.id]: { ...draft, time } }))}
                testID="care-med-time"
              />
              <Pressable style={styles.smallButton} onPress={() => addMed(p.id)} testID="care-med-add">
                <Text style={styles.smallButtonText}>{L("추가", "Add")}</Text>
              </Pressable>
            </View>

            {code && (
              <View style={styles.codeBox}>
                <Text style={styles.sub}>
                  {code.kind === "patient"
                    ? L("부모님 휴대폰에서 '부모님 휴대폰 연결'을 누르고 입력하세요. (24시간, 1회)", "On your parent's phone, tap 'Connect parent's phone' and enter this. (24 h, once)")
                    : L("형제자매가 이 화면 아래 '받은 코드'에 입력하세요. (24시간, 1회)", "Your sibling enters this under 'Code you received'. (24 h, once)")}
                </Text>
                <Text style={styles.code} selectable testID="care-code">{groupCode(code.code)}</Text>
                {code.kind === "patient" && (
                  <Pressable onPress={() => copyInvite(code.code)}>
                    <Text style={styles.link}>{L("링크 복사", "Copy link")}</Text>
                  </Pressable>
                )}
              </View>
            )}
            <View style={styles.linkRow}>
              <Pressable onPress={() => makeCode(p.id, "patient")}>
                <Text style={styles.link}>{p.connected ? L("새 휴대폰으로 바꾸기", "Switch to a new phone") : L("연결 코드 만들기", "Get a connection code")}</Text>
              </Pressable>
              <Pressable onPress={() => makeCode(p.id, "caregiver")}>
                <Text style={styles.link}>{L("형제자매 초대", "Invite a sibling")}</Text>
              </Pressable>
            </View>
            {p.caregivers.length > 1 && (
              <Text style={styles.sub}>{L("함께 보는 가족: ", "Shared with: ")}{p.caregivers.join(", ")}</Text>
            )}
          </View>
        );
      })}

      <View style={styles.card}>
        <Text style={styles.addTitle}>{L("부모님 추가", "Add a parent")}</Text>
        <Text style={styles.sub}>
          {L("부모님은 가입 없이 코드만 넣으면 돼요. 1시간 안에 확인이 없으면 알려 드려요.", "Your parent only enters a code. You are alerted if a dose is not confirmed within an hour.")}
        </Text>
        <View style={styles.formRow}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            placeholder={L("예: 엄마", "e.g. Mom")}
            placeholderTextColor={Colors.textTertiary}
            value={newName}
            maxLength={30}
            onChangeText={setNewName}
            testID="care-name"
          />
          <Pressable style={[styles.smallButton, !newName.trim() && { opacity: 0.5 }]} disabled={!newName.trim() || busy} onPress={addPatient} testID="care-add">
            <Text style={styles.smallButtonText}>{L("추가", "Add")}</Text>
          </Pressable>
        </View>
        <Text style={[styles.addTitle, { marginTop: 8 }]}>{L("받은 코드", "Code you received")}</Text>
        <View style={styles.formRow}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            placeholder={L("형제자매가 보낸 8자리 코드", "8-digit code from a sibling")}
            placeholderTextColor={Colors.textTertiary}
            value={joinCode}
            keyboardType="number-pad"
            maxLength={9}
            onChangeText={setJoinCode}
            testID="care-join-code"
          />
          <Pressable style={[styles.smallButton, !joinCode.trim() && { opacity: 0.5 }]} disabled={!joinCode.trim() || busy} onPress={join} testID="care-join">
            <Text style={styles.smallButtonText}>{L("연결", "Join")}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12, marginBottom: 16 },
  card: { backgroundColor: Colors.surface, borderRadius: 16, borderWidth: 1, borderColor: Colors.border, padding: 16, gap: 10 },
  headRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  name: { fontFamily: "Inter_700Bold", fontSize: 20, color: Colors.text },
  warn: { fontFamily: "Inter_500Medium", fontSize: 13, color: "#92400E", backgroundColor: Colors.warningBg, borderRadius: 8, padding: 10 },
  item: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  itemName: { fontFamily: "Inter_600SemiBold", fontSize: 16, color: Colors.text },
  sub: { fontFamily: "Inter_400Regular", fontSize: 13, lineHeight: 19, color: Colors.textSecondary },
  status: { fontFamily: "Inter_600SemiBold", fontSize: 14 },
  formRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  input: { minWidth: 0, borderWidth: 1, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontSize: 16, fontFamily: "Inter_400Regular", color: Colors.text, backgroundColor: "#fff" },
  smallButton: { backgroundColor: Colors.primaryDark, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12 },
  smallButtonText: { fontFamily: "Inter_600SemiBold", fontSize: 15, color: "#fff" },
  codeBox: { backgroundColor: Colors.primaryBg, borderRadius: 12, padding: 14, gap: 6, alignItems: "center" },
  code: { fontFamily: "Inter_700Bold", fontSize: 32, letterSpacing: 2, color: Colors.primaryDark },
  linkRow: { flexDirection: "row", gap: 20 },
  link: { fontFamily: "Inter_600SemiBold", fontSize: 14, color: Colors.primaryDark, paddingVertical: 6 },
  addTitle: { fontFamily: "Inter_600SemiBold", fontSize: 16, color: Colors.text },
});
