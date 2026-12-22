import React, { useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { useLanguage } from "@/contexts/LanguageContext";

// scripts/pwa-inject.js stores the browser's install prompt before React loads.
type InstallWindow = Window & { __installPrompt?: { prompt: () => Promise<unknown> } | null };

export default function InstallButton() {
  const { language } = useLanguage();
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const update = () => setAvailable(!!(window as InstallWindow).__installPrompt);
    update();
    window.addEventListener("pillmate-install", update);
    return () => window.removeEventListener("pillmate-install", update);
  }, []);

  if (!available) return null;

  const install = async () => {
    const w = window as InstallWindow;
    const saved = w.__installPrompt;
    w.__installPrompt = null;
    setAvailable(false);
    await saved?.prompt();
  };

  return (
    <Pressable style={styles.button} onPress={install} testID="install-app">
      <Ionicons name="download-outline" size={22} color={Colors.primaryDark} />
      <Text style={styles.text}>{language === "ko" ? "홈 화면에 앱 추가" : "Add to Home Screen"}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 8, borderWidth: 1, borderColor: Colors.primaryDark, borderRadius: 14, paddingVertical: 14 },
  text: { fontFamily: "Inter_600SemiBold", fontSize: 18, color: Colors.primaryDark },
});
