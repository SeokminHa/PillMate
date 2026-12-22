import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { useLanguage } from "@/contexts/LanguageContext";
import { Alert } from "@/lib/alert";
import { enablePush, PushState, sendTestPush, syncPush } from "@/lib/web-push";

export default function PushBanner({ large = false }: { large?: boolean }) {
  const { language } = useLanguage();
  const L = (ko: string, en: string) => (language === "ko" ? ko : en);
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    syncPush().then(setState).catch(() => {
      // Offline says nothing about whether alerts are on.
      if (navigator.onLine !== false) setState("off");
    });
  }, []);

  if (state === null || state === "on" || state === "unsupported") return null;

  const turnOn = async () => {
    setBusy(true);
    try {
      const next = await enablePush();
      setState(next);
      if (next === "on") await sendTestPush();
    } catch {
      Alert.alert(L("알림을 켜지 못했어요. 인터넷을 확인하고 다시 눌러 주세요.", "Could not turn on alerts. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  };

  const text = state === "denied"
    ? L("알림이 차단돼 있어요. 휴대폰 설정에서 이 앱의 알림을 허용해 주세요.", "Alerts are blocked. Allow notifications for this app in your phone settings.")
    : state === "needs-install"
      ? L("공유 버튼 → '홈 화면에 추가'를 한 뒤, 새 아이콘으로 열면 알림을 켤 수 있어요.", "Tap Share, then Add to Home Screen, and open the new icon to turn on alerts.")
      : L("알림이 꺼져 있어요. 켜야 약 시간을 알려 드릴 수 있어요.", "Alerts are off. Turn them on to get reminders.");

  return (
    <View style={styles.banner}>
      <View style={styles.row}>
        <Ionicons name="notifications-off" size={large ? 28 : 20} color={Colors.warning} />
        <Text style={[styles.text, large && styles.textLarge]}>{text}</Text>
      </View>
      {state === "off" && (
        <Pressable onPress={turnOn} disabled={busy} style={[styles.button, busy && { opacity: 0.6 }]} testID="enable-push">
          <Text style={[styles.buttonText, large && styles.textLarge, { color: "#fff" }]}>{L("알림 켜기", "Turn on alerts")}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { backgroundColor: Colors.warningBg, borderColor: Colors.accentLight, borderWidth: 1, borderRadius: 16, padding: 16, gap: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  text: { flex: 1, fontFamily: "Inter_500Medium", fontSize: 14, lineHeight: 20, color: Colors.text },
  textLarge: { fontSize: 20, lineHeight: 28 },
  button: { backgroundColor: Colors.primaryDark, borderRadius: 12, paddingVertical: 14, alignItems: "center" },
  buttonText: { fontFamily: "Inter_600SemiBold", fontSize: 16, color: "#fff" },
});
