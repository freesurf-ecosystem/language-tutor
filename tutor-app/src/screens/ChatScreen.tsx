import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioRecorder,
} from "expo-audio";
import Ionicons from "@expo/vector-icons/Ionicons";
import { cacheDirectory, EncodingType, getInfoAsync, readAsStringAsync, writeAsStringAsync } from "expo-file-system/legacy";
import { chatStrings, ChatStrings } from "../lib/chatStrings";
import { load, save } from "../lib/store";
import { Segment, sendChat, speak, TutorError } from "../lib/tutorApi";
import { ACCENT, INK, LINE, SECONDARY, SURFACE, TINT } from "../theme";

type Message =
  | { id: string; at: number; role: "tutor"; segments: Segment[] }
  | { id: string; at: number; role: "learner"; text: string; correction?: string };
type Mic = "off" | "starting" | "on";

const KEEP_MESSAGES = 60;
const HISTORY_SENT = 60; // the worker accepts up to this many (CHAT_MAX_HISTORY)
const MAX_RECORDING_MS = 60_000;
const AWAY_MS = 8 * 60 * 60 * 1000; // after this long, Anna opens with a new question
const TYPING_MS = 28; // per character

const newId = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const plain = (m: Message) => (m.role === "tutor" ? m.segments.map((s) => s.text).join(" ") : m.text);
const fromTutor = (segments: Segment[]): Message => ({ id: newId(), at: Date.now(), role: "tutor", segments });

/** Stays mounted while minimized, so the conversation is still there when the learner comes back. */
export function ChatScreen({ lang, open, onMinimize }: { lang: string; open: boolean; onMinimize: () => void }) {
  const s = chatStrings(lang);
  const [messages, setMessages] = useState<Message[] | null>(null); // null until loaded
  const [typingId, setTypingId] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [mic, setMic] = useState<Mic>("off");
  const [notice, setNotice] = useState("");
  const [voiceOn, setVoiceOn] = useState(true);
  const [loadingVoice, setLoadingVoice] = useState("");

  const player = useAudioPlayer(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const scroll = useRef<ScrollView>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const voiceRef = useRef(voiceOn);
  voiceRef.current = voiceOn;
  const micRef = useRef<Mic>("off");
  const mounted = useRef(true);
  const speechTurn = useRef(0); // only the newest request may play
  const file = `chat-${lang}`;

  function setMicState(next: Mic) {
    micRef.current = next;
    setMic(next);
  }

  useEffect(() => {
    mounted.current = true;
    Promise.all([load<Message[]>(file), load<{ voiceOn: boolean }>("chat-prefs")]).then(([saved, prefs]) => {
      if (!mounted.current) return;
      if (prefs) {
        voiceRef.current = prefs.voiceOn;
        setVoiceOn(prefs.voiceOn);
      }
      const past = Array.isArray(saved) ? saved : [];
      const last = past[past.length - 1];
      if (!last) {
        addTutor([], [
          { text: "Hi! I'm Anna, your English tutor.", lang: "en" },
          { text: s.hint, lang },
          { text: "What is your name?", lang: "en" },
        ]);
      } else if (last.role === "learner" || Date.now() - last.at > AWAY_MS) {
        addTutor(past, [{ text: "Welcome back! What did you do today?", lang: "en" }]);
      } else {
        setMessages(past);
      }
    });
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (messages) save(file, messages.slice(-KEEP_MESSAGES));
  }, [messages]);

  // Minimizing silences Anna and drops an unfinished recording.
  useEffect(() => {
    if (open) return;
    Keyboard.dismiss();
    hush();
    if (micRef.current === "on") cancelRecording();
  }, [open]);

  useEffect(() => {
    if (mic !== "on") return;
    const timer = setTimeout(finishRecording, MAX_RECORDING_MS);
    return () => clearTimeout(timer);
  }, [mic]);

  function addTutor(before: Message[], segments: Segment[]) {
    const message = fromTutor(segments);
    setMessages([...before, message]);
    setTypingId(message.id);
    if (voiceRef.current && openRef.current) say(message.id, segments);
  }

  // ---- Voice ----

  function hush() {
    speechTurn.current++;
    setLoadingVoice("");
    player.pause();
  }

  // Each reply is generated once, then replayed from the phone's cache.
  async function say(id: string, segments: Segment[]) {
    hush();
    setNotice("");
    const turn = speechTurn.current;
    setLoadingVoice(id);
    try {
      const path = `${cacheDirectory}anna-${id}.wav`;
      if (!(await getInfoAsync(path)).exists) {
        await writeAsStringAsync(path, await speak(segments), { encoding: EncodingType.Base64 });
      }
      if (!mounted.current || turn !== speechTurn.current) return;
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (!mounted.current || turn !== speechTurn.current || !openRef.current) return;
      player.replace(path);
      player.play();
    } catch (e) {
      if (mounted.current && turn === speechTurn.current) {
        setNotice(e instanceof TutorError && e.code === "daily_limit" ? s.voiceLimit : s.voiceFailed);
      }
    } finally {
      if (mounted.current && turn === speechTurn.current) setLoadingVoice("");
    }
  }

  function toggleVoice() {
    const next = !voiceOn;
    setVoiceOn(next);
    save("chat-prefs", { voiceOn: next });
    if (!next) hush();
  }

  // ---- Sending ----

  async function send(message: { text: string } | { audio_base64: string }) {
    if (!messages || busy) return;
    hush();
    setNotice("");
    setTypingId("");
    setBusy(true);
    const before = messages;
    const typed = "text" in message ? message.text : null;
    const id = newId();
    const mine = (text: string, correction?: string): Message => ({ id, at: Date.now(), role: "learner", text, correction });
    if (typed) setMessages([...before, mine(typed)]);
    try {
      const history = before.slice(-HISTORY_SENT).map((m) => ({ role: m.role, text: plain(m) }));
      const reply = await sendChat(lang, history, message);
      if (!mounted.current) return;
      addTutor([...before, mine(reply.original, reply.correction)], reply.segments);
    } catch (e) {
      if (!mounted.current) return;
      setMessages(before);
      if (typed) setDraft((now) => now || typed); // give their words back to try again
      setNotice(errorText(s, e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function sendDraft() {
    const text = draft.trim();
    if (!text || busy || !messages) return;
    setDraft("");
    send({ text });
  }

  // ---- Dictation ----

  async function startRecording() {
    if (busy || !messages || micRef.current !== "off") return;
    setMicState("starting");
    setNotice("");
    hush();
    try {
      const { granted } = await requestRecordingPermissionsAsync();
      if (!granted) {
        setNotice(s.micDenied);
        setMicState("off");
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (!mounted.current || !openRef.current) {
        setMicState("off"); // minimized while the permission question was up
        return;
      }
      recorder.record();
      setMicState("on");
    } catch {
      setNotice(s.notHeard);
      setMicState("off");
    }
  }

  async function finishRecording() {
    if (micRef.current !== "on") return;
    setMicState("off");
    try {
      await recorder.stop();
      // Leave recording mode, or an iPhone keeps playing sound through the earpiece.
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (!recorder.uri) throw new TutorError("not_heard");
      await send({ audio_base64: await readAsStringAsync(recorder.uri, { encoding: EncodingType.Base64 }) });
    } catch {
      setNotice(s.notHeard);
    }
  }

  function cancelRecording() {
    setMicState("off");
    recorder
      .stop()
      .then(() => setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }))
      .catch(() => {});
  }

  const toEnd = () => scroll.current?.scrollToEnd({ animated: true });
  const canSend = draft.trim().length > 0;

  return (
    <KeyboardAvoidingView style={styles.root} behavior="padding" enabled={open}>
      <View style={styles.header}>
        <Pressable onPress={onMinimize} hitSlop={14} accessibilityRole="button" accessibilityLabel="Minimize chat and show stories" style={styles.headerBtn}>
          <View style={styles.chevronDown} />
        </Pressable>
        <View style={styles.headerNames}>
          <Text style={styles.name}>Anna</Text>
          <Text style={styles.role}>AI English tutor</Text>
        </View>
        <Pressable
          onPress={toggleVoice}
          hitSlop={14}
          accessibilityRole="switch"
          accessibilityLabel="Anna's voice"
          accessibilityState={{ checked: voiceOn }}
          style={styles.headerBtn}
        >
          <Ionicons name={voiceOn ? "volume-high" : "volume-mute"} size={25} color={voiceOn ? INK : SECONDARY} />
        </Pressable>
      </View>

      <ScrollView
        ref={scroll}
        style={styles.list}
        contentContainerStyle={styles.listInner}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={toEnd}
        onLayout={toEnd}
      >
        {(messages ?? []).map((m) =>
          m.role === "tutor" ? (
            <Pressable key={m.id} accessibilityRole="button" accessibilityHint="Plays this message" onPress={() => say(m.id, m.segments)} style={styles.tutor}>
              <TutorText segments={m.segments} typing={m.id === typingId} onTyped={() => setTypingId("")} />
              {loadingVoice === m.id ? <ActivityIndicator size="small" color={ACCENT} style={styles.voiceLoading} /> : null}
            </Pressable>
          ) : (
            <View key={m.id} style={styles.learnerWrap}>
              <View style={styles.learner}>
                <Text style={styles.learnerText}>{m.text}</Text>
              </View>
              {m.correction && m.correction !== m.text ? (
                <Text style={styles.correction}>
                  <Text style={styles.correctionLabel}>{s.better} </Text>
                  {m.correction}
                </Text>
              ) : null}
            </View>
          )
        )}
        {busy ? <ActivityIndicator color={ACCENT} style={styles.waiting} /> : null}
      </ScrollView>

      {notice ? <Text style={styles.notice}>{notice}</Text> : null}

      <View style={styles.bar}>
        {mic === "on" ? (
          <>
            <Pressable onPress={cancelRecording} hitSlop={8} accessibilityRole="button" accessibilityLabel="Cancel recording" style={styles.cancel}>
              <Text style={styles.cancelText}>✕</Text>
            </Pressable>
            <Text style={styles.listening}>{s.listening}</Text>
          </>
        ) : (
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder={s.placeholder}
            placeholderTextColor={SECONDARY}
            multiline
            maxLength={1000}
            autoCorrect={false}
          />
        )}
        <Pressable
          disabled={busy || !messages || mic === "starting"}
          onPress={mic === "on" ? finishRecording : canSend ? sendDraft : startRecording}
          accessibilityRole="button"
          accessibilityLabel={mic === "on" || canSend ? "Send" : "Speak"}
          style={[styles.action, busy && styles.actionOff]}
        >
          {mic === "on" ? <View style={styles.stop} /> : canSend ? <Text style={styles.sendGlyph}>↑</Text> : <MicIcon />}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

/** A reply, typed out letter by letter when it is new. Native-language parts are lighter. */
function TutorText({ segments, typing, onTyped }: { segments: Segment[]; typing: boolean; onTyped: () => void }) {
  const total = segments.reduce((n, seg) => n + Array.from(seg.text).length, 0);
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!typing) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const next = Math.floor((Date.now() - startedAt) / TYPING_MS);
      setCount(next);
      if (next >= total) {
        clearInterval(timer);
        onTyped();
      }
    }, TYPING_MS);
    return () => clearInterval(timer);
  }, [typing]);

  let left = typing ? count : total;
  return (
    <Text style={styles.tutorText} accessibilityLabel={segments.map((seg) => seg.text).join(" ")}>
      {segments.map((seg, i) => {
        const letters = Array.from(seg.text);
        const shown = letters.slice(0, Math.max(0, left)).join("");
        left -= letters.length;
        if (!shown) return null;
        return (
          <Text key={i} style={seg.lang === "en" ? undefined : styles.native}>
            {i ? " " : ""}
            {shown}
          </Text>
        );
      })}
    </Text>
  );
}

function MicIcon() {
  return (
    <View style={styles.micIcon}>
      <View style={styles.micHead} />
      <View style={styles.micCup} />
      <View style={styles.micStem} />
    </View>
  );
}

function errorText(s: ChatStrings, e: unknown): string {
  const code = e instanceof TutorError ? e.code : "";
  if (code === "daily_limit") return s.dailyLimit;
  if (code === "not_heard") return s.notHeard;
  if (code === "too_long") return s.tooLong;
  return s.network;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SURFACE },
  header: { flexDirection: "row", alignItems: "center", paddingTop: 52, paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: LINE },
  headerBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  chevronDown: { width: 14, height: 14, marginTop: -7, borderRightWidth: 3, borderBottomWidth: 3, borderColor: INK, transform: [{ rotate: "45deg" }] },
  headerNames: { flex: 1, alignItems: "center" },
  name: { fontSize: 18, fontWeight: "800", color: INK },
  role: { fontSize: 12, color: SECONDARY },

  list: { flex: 1 },
  listInner: { flexGrow: 1, justifyContent: "flex-end", paddingHorizontal: 20, paddingVertical: 20, gap: 20 },
  tutor: { alignSelf: "flex-start", maxWidth: "94%" },
  tutorText: { fontSize: 23, lineHeight: 33, fontWeight: "600", color: INK },
  native: { fontWeight: "400", color: SECONDARY },
  voiceLoading: { alignSelf: "flex-start", marginTop: 6 },
  learnerWrap: { alignSelf: "flex-end", alignItems: "flex-end", maxWidth: "86%" },
  learner: { backgroundColor: TINT, borderRadius: 20, borderBottomRightRadius: 6, paddingHorizontal: 16, paddingVertical: 11 },
  learnerText: { fontSize: 18, lineHeight: 25, color: INK },
  correction: { marginTop: 6, fontSize: 15, lineHeight: 21, color: INK },
  correctionLabel: { color: ACCENT, fontWeight: "700" },
  waiting: { alignSelf: "flex-start" },
  notice: { paddingHorizontal: 24, paddingBottom: 8, fontSize: 14, lineHeight: 20, color: SECONDARY, textAlign: "center" },

  bar: { flexDirection: "row", alignItems: "flex-end", gap: 10, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 36 },
  input: { flex: 1, minHeight: 52, maxHeight: 130, borderWidth: 1, borderColor: LINE, borderRadius: 26, backgroundColor: "#fff", paddingHorizontal: 18, paddingVertical: 13, fontSize: 17, color: INK },
  listening: { flex: 1, minHeight: 52, textAlignVertical: "center", lineHeight: 52, fontSize: 15, color: SECONDARY },
  cancel: { width: 40, height: 52, alignItems: "center", justifyContent: "center" },
  cancelText: { fontSize: 20, color: SECONDARY },
  action: { width: 52, height: 52, borderRadius: 26, backgroundColor: ACCENT, alignItems: "center", justifyContent: "center" },
  actionOff: { opacity: 0.4 },
  sendGlyph: { color: "#fff", fontSize: 26, lineHeight: 30, fontWeight: "700" },
  stop: { width: 18, height: 18, borderRadius: 4, backgroundColor: "#fff" },
  micIcon: { alignItems: "center", width: 20, height: 25 },
  micHead: { width: 10, height: 16, borderRadius: 5, backgroundColor: "#fff" },
  micCup: { position: "absolute", top: 8, width: 18, height: 12, borderWidth: 2, borderTopWidth: 0, borderColor: "#fff", borderBottomLeftRadius: 9, borderBottomRightRadius: 9 },
  micStem: { position: "absolute", bottom: 0, width: 2, height: 5, backgroundColor: "#fff" },
});
