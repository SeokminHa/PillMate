import { Alert as NativeAlert, AlertButton, Platform } from "react-native";

// react-native-web ships Alert.alert as an empty function.
export const Alert = {
  alert(title: string, message?: string, buttons?: AlertButton[]) {
    if (Platform.OS !== "web") {
      NativeAlert.alert(title, message, buttons);
      return;
    }
    const text = message ? `${title}\n\n${message}` : title;
    const confirm = buttons?.find((b) => b.style !== "cancel");
    if (!buttons || buttons.length < 2) {
      window.alert(text);
      confirm?.onPress?.();
    } else if (window.confirm(text)) {
      confirm?.onPress?.();
    } else {
      buttons.find((b) => b.style === "cancel")?.onPress?.();
    }
  },
};
