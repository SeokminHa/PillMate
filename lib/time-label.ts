export function timeLabel(time: string, language: "ko" | "en"): string {
  const [h, m] = time.split(":").map(Number);
  const hour = h % 12 || 12;
  if (language === "en") return `${hour}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  const part = h < 5 ? "새벽" : h < 12 ? "아침" : h < 17 ? "낮" : h < 21 ? "저녁" : "밤";
  return m ? `${part} ${hour}시 ${m}분` : `${part} ${hour}시`;
}

export function clockTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
