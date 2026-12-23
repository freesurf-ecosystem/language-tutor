import { ReactNode, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { chatStrings } from "../lib/chatStrings";
import { ACCENT, INK, SECONDARY, SURFACE } from "../theme";

const SUPPORT_EMAIL = "support@freesurf.tools";
const LINKS: Record<string, string> = {
  terms: "https://freesurf.tools/terms",
  privacy: "https://freesurf.tools/privacy",
  ai: "https://freesurf.tools/privacy#ai-processing",
  email: `mailto:${SUPPORT_EMAIL}`,
};

/** AI processing agreement, shown once after the language is chosen and again from Settings. */
export function ConsentScreen({ lang, onDecide }: { lang: string; onDecide: (agreed: boolean) => void }) {
  const s = chatStrings(lang);
  const [terms, setTerms] = useState(false);
  const [ai, setAi] = useState(false);
  const ready = terms && ai;

  // Turns "I agree to the {terms}" into text with a tappable link.
  const withLinks = (template: string): ReactNode[] =>
    template.split(/\{(\w+)\}/).map((part, i) => {
      if (i % 2 === 0) return part;
      const label = part === "email" ? SUPPORT_EMAIL : s[part as "terms" | "privacy" | "ai"];
      return (
        <Text key={i} style={styles.link} accessibilityRole="link" onPress={() => Linking.openURL(LINKS[part]).catch(() => {})}>
          {label}
        </Text>
      );
    });

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.inner}>
      <Text style={styles.title}>{s.title}</Text>
      <Text style={styles.body}>{s.intro}</Text>
      <Text style={styles.heading}>{s.aiHeading}</Text>
      <Text style={styles.body}>{s.data}</Text>
      <Text style={styles.body}>{s.policy}</Text>
      <Text style={styles.body}>{withLinks(s.deletion)}</Text>
      <Text style={styles.body}>{s.declineNote}</Text>

      <Check on={terms} onToggle={() => setTerms(!terms)}>{withLinks(s.agreeTerms)}</Check>
      <Check on={ai} onToggle={() => setAi(!ai)}>{withLinks(s.agreeAi)}</Check>

      <Pressable
        disabled={!ready}
        accessibilityRole="button"
        accessibilityState={{ disabled: !ready }}
        onPress={() => onDecide(true)}
        style={[styles.agree, !ready && styles.off]}
      >
        <Text style={styles.agreeText}>{s.agree}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => onDecide(false)} style={styles.decline}>
        <Text style={styles.declineText}>{s.decline}</Text>
      </Pressable>
    </ScrollView>
  );
}

function Check({ on, onToggle, children }: { on: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <View style={styles.checkRow}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on }}
        hitSlop={10}
        onPress={onToggle}
        style={[styles.box, on && styles.boxOn]}
      >
        {on ? <Text style={styles.tick}>✓</Text> : null}
      </Pressable>
      <Text style={styles.checkText} onPress={onToggle}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SURFACE },
  inner: { paddingTop: 74, paddingHorizontal: 28, paddingBottom: 56 },
  title: { fontSize: 28, fontWeight: "800", color: INK, marginBottom: 10 },
  heading: { fontSize: 18, fontWeight: "700", color: INK, marginTop: 10, marginBottom: 8 },
  body: { fontSize: 15, lineHeight: 22, color: SECONDARY, marginBottom: 12 },
  link: { color: ACCENT, textDecorationLine: "underline" },
  checkRow: { flexDirection: "row", gap: 14, marginTop: 14 },
  box: { width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: ACCENT, alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: ACCENT },
  tick: { color: "#fff", fontSize: 15, fontWeight: "800" },
  checkText: { flex: 1, fontSize: 15, lineHeight: 22, color: INK },
  agree: { marginTop: 30, backgroundColor: ACCENT, borderRadius: 28, minHeight: 56, paddingHorizontal: 20, alignItems: "center", justifyContent: "center" },
  off: { opacity: 0.4 },
  agreeText: { color: "#fff", fontSize: 17, fontWeight: "700" },
  decline: { marginTop: 8, minHeight: 48, alignItems: "center", justifyContent: "center" },
  declineText: { color: SECONDARY, fontSize: 15, fontWeight: "600" },
});
