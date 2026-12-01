/**
 * FreeSurf Language Tutor — Cloudflare Worker (Together AI pipeline)
 *
 * Replaces the RunPod-pod proxy. Calls Together AI directly:
 *   ASR (Whisper) -> LLM "brain" (GLM) -> TTS (swappable: Orpheus / Cartesia / Kokoro).
 * Supports VOICE (audio in -> audio out) and TEXT (no audio cost) modes, and returns
 * language-tagged segments so a single tutor voice can switch languages per span.
 *
 * Contract: see ../../docs/TUTOR_AI_PIPELINE.md
 *
 * Secrets (wrangler secret put):
 *   TOGETHER_API_KEY
 * Models and voice are fixed in code (no env/var override); changing them requires a deploy.
 */

export interface Env {
  TOGETHER_API_KEY: string;
}

const ALLOWED_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:8081",
  "https://freesurf.tools",
  "https://links.freesurf.tools",
];

const CHAT_URL = "https://api.together.xyz/v1/chat/completions";
const AUDIO_BASE = "https://api.together.ai/v1/audio";

const DEFAULT_ASR = "openai/whisper-large-v3";
const DEFAULT_LLM = "MiniMaxAI/MiniMax-M3.1-Flash";
const DEFAULT_TTS = "Qwen/Qwen3-TTS-12Hz-1.7B"; // cross-lingual same-voice (ono_anna)

// Single voice per model. Qwen3-TTS keeps the same voice across
// its supported languages, so ONE voice id preserves the tutor's timbre everywhere.
const DEFAULT_VOICE_BY_MODEL: Record<string, string> = {
  "Qwen/Qwen3-TTS-12Hz-1.7B": "ono_anna",
  "canopylabs/orpheus-3b-0.1-ft": "tara",
  "cartesia/sonic": "db6b0ed5-d5d3-463d-ae85-518a07d3c2b4",
};
function defaultVoiceFor(model: string): string {
  return DEFAULT_VOICE_BY_MODEL[model] || "";
}

// Qwen3-TTS natively supports these 10 languages. For other native languages we let the model infer
// from the text (fall back to English) rather than pass an unsupported language tag.
const QWEN_LANGS = new Set(["en", "es", "fr", "de", "it", "pt", "ru", "zh", "ja", "ko"]);

// Known native languages the tutor supports (used to clamp LLM `lang` output to sane values).
const NATIVE_LANGS = new Set([
  "ar", "da", "de", "el", "es", "fi", "fr", "he", "hi", "it", "ja", "ko",
  "ms", "nl", "no", "pl", "pt", "ru", "sv", "sw", "tr", "zh", "en",
]);

// Full names, so the LLM writes in the language instead of just tagging English text with a code.
const LANG_NAMES: Record<string, string> = {
  ar: "Arabic", da: "Danish", de: "German", el: "Greek", es: "Spanish", fi: "Finnish", fr: "French", he: "Hebrew",
  hi: "Hindi", it: "Italian", ja: "Japanese", ko: "Korean", ms: "Malay", nl: "Dutch", no: "Norwegian", pl: "Polish",
  pt: "Portuguese", ru: "Russian", sv: "Swedish", sw: "Swahili", tr: "Turkish", zh: "Chinese", en: "English",
};

type Segment = { text: string; lang: string };
interface TutorRequest {
  mode?: string;
  audio_base64?: string;
  audio_format?: string; // recorded container, e.g. "m4a", "wav", "mp3"
  text?: string;
  native_language?: string;
  history?: { role: string; text: string }[];
  speed?: number; // TTS playback speed (0.5 – 4.0); default 1.0
  passage?: string; // read-along: the story text the learner is discussing
}
interface TutorResult {
  mode: string;
  original?: string;
  correction?: string;
  segments: Segment[];
  audio_base64?: string;
  tts_warning?: string | null;
}

function corsHeaders(origin: string): Record<string, string> {
  const allowed = ALLOWED_ORIGINS.some(
    (o) => origin === o || origin.startsWith("exp://") || origin.startsWith("http://localhost")
  );
  return {
    "Access-Control-Allow-Origin": allowed ? origin : "",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}
function jsonResponse(data: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, "Content-Type": "application/json" },
  });
}

// ---------- Together helpers ----------

const MIME_BY_EXT: Record<string, string> = {
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  mp3: "audio/mpeg",
  webm: "audio/webm",
};

// Used when Whisper is down (5xx / timeout). Parakeet v3 covers English plus ~25
// European languages (incl. es/fr/de/it/pt/ru) but not zh/ja/ko.
const FALLBACK_ASR = "nvidia/parakeet-tdt-0.6b-v3";
// Tutor clips are short; Whisper normally answers in 1-2s, so 5s means it is down.
const ASR_TIMEOUT_MS = 5000;
// After Whisper fails, skip it for this long, then try again.
const WHISPER_SKIP_AFTER_FAILURE_MS = 2 * 60 * 1000;
// Per-instance memory (workers.dev has no shared cache), so each instance learns on its own.
let whisperDownUntil = 0;

class AsrError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

async function togetherTranscribe(env: Env, audioBase64: string, ext: string): Promise<string> {
  const bytes = Uint8Array.from(atob(audioBase64), (c) => c.charCodeAt(0));
  if (Date.now() < whisperDownUntil) return await transcribeWith(env, FALLBACK_ASR, bytes, ext);
  try {
    return await transcribeWith(env, DEFAULT_ASR, bytes, ext, ASR_TIMEOUT_MS);
  } catch (err) {
    if (!(err instanceof AsrError) || !err.retryable) throw err;
    whisperDownUntil = Date.now() + WHISPER_SKIP_AFTER_FAILURE_MS;
    console.log(`[tutor] asr primary failed, falling back to ${FALLBACK_ASR}: ${err.message}`);
    return await transcribeWith(env, FALLBACK_ASR, bytes, ext);
  }
}

async function transcribeWith(env: Env, model: string, bytes: Uint8Array, ext: string, timeoutMs?: number): Promise<string> {
  const safeExt = MIME_BY_EXT[ext] ? ext : "wav";
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: MIME_BY_EXT[safeExt] }), `audio.${safeExt}`);
  form.append("model", model);
  // Together's `language` param defaults to "en", which TRANSLATES other languages to English.
  // "auto" transcribes in the spoken language instead (no forced translation).
  form.append("language", "auto");
  let res: Response;
  try {
    res = await fetch(`${AUDIO_BASE}/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.TOGETHER_API_KEY}` },
      body: form,
      signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
    });
  } catch (err) {
    throw new AsrError(`ASR ${model} request failed: ${(err as Error).message}`, true);
  }
  const raw = await res.text();
  let data: { text?: string; error?: { message?: string } } | null = null;
  try {
    data = JSON.parse(raw);
  } catch {
    data = null;
  }
  if (!res.ok || !data?.text) {
    const errMsg = data?.error?.message || raw.slice(0, 300);
    throw new AsrError(
      `ASR ${model} HTTP ${res.status}: ${errMsg || "(empty body)"}`,
      res.status >= 500 || res.status === 429
    );
  }
  return data.text.trim();
}

async function togetherBrain(
  env: Env,
  mode: "voice" | "text",
  original: string,
  nativeLang: string,
  history: { role: string; text: string }[],
  passage?: string
): Promise<{ correction: string; segments: Segment[] }> {
  const model = DEFAULT_LLM;
  const langLabel = nativeLang && NATIVE_LANGS.has(nativeLang) ? nativeLang : "en";

  // When the learner is lost, English-first replies just lose them again: switch to their language.
  const lostRule =
    "IMPORTANT EXCEPTION: if the learner says they don't know, don't understand, didn't catch what was said, asks " +
    "for help, or answers in their native language instead of English, reply PRIMARILY in " +
    (LANG_NAMES[langLabel] || langLabel) +
    " (lang code \"" +
    langLabel +
    "\"): calmly explain what was said or asked in simple words, WRITTEN IN THAT LANGUAGE (translate it; never put " +
    "English words in a segment tagged with their language; this overrides 'speak mostly English' above) (lang=\"" +
    langLabel +
    "\"). Then end with ONE very short, easy English sentence for them to try (lang=\"en\"). Never answer a confused " +
    "learner mostly in English. Once they understand and reply in English again, go back to mostly English. ";

  const system = passage
    ? // READ-ALONG comprehension mode: judge whether the learner understood the passage's meaning.
      "You are a warm, patient English tutor doing a READ-ALONG lesson. The learner (native \"" +
      langLabel +
      "\" speaker) has just read this passage and was asked \"what did you understand?\". You now " +
      "hear their answer. Your job is to ASSESS COMPREHENSION, not just fix grammar: confirm what they " +
      "understood correctly, gently fill in the main meaning they missed, and keep it encouraging. " +
      "Speak mostly English; if they clearly struggled, add ONE short native-language clue in \"" +
      langLabel +
      "\" to help them. " +
      lostRule +
      'Return STRICT JSON only (no markdown): {"correction": string, "segments": [{"text": string, "lang": string}]}. ' +
      '"correction" is a short written fix (empty if fine). "segments" are what you SAY OUT LOUD in order; ' +
      'mostly lang="en", at most one short native-language clue (lang="' +
      langLabel +
      '"). RULES: short, natural, conversational; no reasoning or meta-commentary; never say "let me think".'
    : "You are a warm, patient English tutor who also speaks the learner's native language fluently. You are " +
      "helping a native \"" +
      langLabel +
      "\" speaker learn English, the way a real human tutor would. TEACH AND SPEAK MOSTLY ENGLISH and correct " +
      "their English, but occasionally drop in ONE SHORT native-language clue to help them understand — never " +
      "over-explain in the native language, because the learner is here to PRACTICE ENGLISH. " +
      lostRule +
      'Return STRICT JSON only (no markdown): {"correction": string, "segments": [{"text": string, "lang": string}]}. ' +
      '"correction" is a short fix of what they said (empty string if natural). "segments" are what you SAY OUT ' +
      "LOUD in order; most are English (lang=en), with at most one short native-language clue per reply (lang=" +
      "\"" + langLabel + "\"). " +
      "RULES: short, natural, conversational sentences; no run-ons; NEVER include reasoning, meta-commentary, or " +
      'phrases like "let me think" — just say the tutor line.';

  const messages = [{ role: "system", content: system }];
  if (history && history.length) {
    for (const h of history.slice(-8)) {
      // Chat APIs accept only system/user/assistant/... — map our client's "tutor" role to "assistant".
      const role = h.role === "tutor" ? "assistant" : h.role === "user" ? "user" : null;
      if (role) messages.push({ role, content: h.text });
    }
  }
  const userContent = passage
    ? `Passage: "${passage}"\n\nThe learner's answer to "what did you understand?": "${original}"` +
      (langLabel !== "en"
        ? `\n\n(If this answer shows they did not understand, explain the passage mainly in ${LANG_NAMES[langLabel] || langLabel}, ` +
          `writing those sentences in ${LANG_NAMES[langLabel] || langLabel} words, then add one short English sentence.)`
        : "")
    : mode === "text"
      ? original
      : `The learner said: "${original}". Correct it and keep the conversation going.`;
  messages.push({ role: "user", content: userContent });

  const res = await fetch(CHAT_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.TOGETHER_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.5,
      max_tokens: 240,
      response_format: { type: "json_object" },
    }),
  });
  const raw = await res.text();
  let data: { choices?: { message?: { content?: string } }[]; error?: { message?: string } } | null = null;
  try {
    data = JSON.parse(raw);
  } catch {
    data = null;
  }
  if (!res.ok || !data?.choices?.[0]?.message?.content) {
    const errMsg = data?.error?.message || raw.slice(0, 300);
    throw new Error(`LLM ${model} HTTP ${res.status}: ${errMsg || "(empty body)"}`);
  }
  const content = data.choices[0].message.content;
  let parsed: { correction?: string; segments?: Segment[] };
  try {
    parsed = JSON.parse(content);
  } catch {
    // Fallback if the model returns non-JSON: treat whole output as one English segment.
    parsed = { correction: "", segments: [{ text: content, lang: "en" }] };
  }
  const segments = Array.isArray(parsed.segments) && parsed.segments.length ? parsed.segments : [{ text: content, lang: "en" }];
  return { correction: parsed.correction || "", segments };
}

// ---------- WAV concatenation (single-voice, multi-language audio) ----------

// Parse a wav buffer and return the raw PCM bytes AFTER its 'data' chunk header.
function pcmFromWav(buf: Uint8Array): Uint8Array {
  // Scan chunks until 'data'.
  let off = 12;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  while (off + 8 <= buf.byteLength) {
    const id = String.fromCharCode(buf[off], buf[off + 1], buf[off + 2], buf[off + 3]);
    const size = dv.getUint32(off + 4, true);
    if (id === "data") {
      return buf.subarray(off + 8, off + 8 + Math.min(size, buf.byteLength - (off + 8)));
    }
    off += 8 + size;
  }
  return buf.subarray(44); // fallback
}

function concatWavs(chunks: Uint8Array[], sampleRate: number): Uint8Array {
  const pcmParts = chunks.map(pcmFromWav);
  const dataLen = pcmParts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(44 + dataLen);
  const dv = new DataView(out.buffer);
  const w = (s: string, o: number) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  w("RIFF", 0); dv.setUint32(4, 36 + dataLen, true); w("WAVE", 8);
  w("fmt ", 12); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  w("data", 36); dv.setUint32(40, dataLen, true);
  let o = 44;
  for (const p of pcmParts) { out.set(p, o); o += p.length; }
  return out;
}

async function togetherSpeechPerSegment(
  env: Env,
  segment: Segment,
  speed: number
): Promise<{ bytes?: Uint8Array; error?: string }> {
  const model = DEFAULT_TTS;
  const sampleRate = 24000;
  try {
    // Qwen3-TTS accepts an explicit `language` tag (only pass supported langs; otherwise let it infer).
    const lang = QWEN_LANGS.has(segment.lang) ? segment.lang : undefined;
    const body: Record<string, unknown> = {
      model,
      input: segment.text,
      // Same single voice regardless of segment.lang; Qwen keeps the same timbre across languages.
      voice: defaultVoiceFor(model),
      response_format: "wav",
      sample_rate: sampleRate,
      speed,
    };
    if (lang) body.language = lang;
    const res = await fetch(`${AUDIO_BASE}/speech`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.TOGETHER_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const txt = await res.text();
      return { error: `${model} TTS HTTP ${res.status}: ${txt.slice(0, 300)}` };
    }
    return { bytes: new Uint8Array(await res.arrayBuffer()) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "TTS error" };
  }
}

async function ttsSegments(
  env: Env,
  segments: Segment[],
  speed: number
): Promise<{ audio_base64?: string; warnings: string[] }> {
  const chunks: Uint8Array[] = [];
  const warnings: string[] = [];
  const sampleRate = 24000;
  for (const seg of segments) {
    const { bytes, error } = await togetherSpeechPerSegment(env, seg, speed);
    if (bytes && bytes.byteLength > 0) chunks.push(bytes);
    else warnings.push(`Could not speak segment (${seg.lang}): ${error || "no audio"}`);
  }
  if (!chunks.length) return { warnings };
  return { audio_base64: base64FromBytes(concatWavs(chunks, sampleRate)), warnings };
}

function clampSpeed(s?: number): number {
  if (typeof s !== "number" || !isFinite(s)) return 1.0;
  return Math.min(4.0, Math.max(0.5, s));
}

function base64FromBytes(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

// ---------- Router ----------

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") ?? "";
    const headers = corsHeaders(origin);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST" || url.pathname !== "/api/tutor") {
      return jsonResponse({ error: "Not found" }, 404, headers);
    }
    if (!env.TOGETHER_API_KEY) {
      return jsonResponse({ error: "Service not configured (TOGETHER_API_KEY)" }, 500, headers);
    }

    try {
      const body = (await request.json()) as TutorRequest;
      const mode = body.mode === "text" ? "text" : body.mode === "read" ? "read" : "voice";
      const nativeLang = body.native_language || "";
      const history = Array.isArray(body.history) ? body.history : [];
      const speed = clampSpeed(body.speed);
      const passage = (body.passage || "").trim();
      console.log(`[tutor] request mode=${mode} lang=${nativeLang || "en"} speed=${speed} audioLen=${body.audio_base64 ? body.audio_base64.length : 0} passageLen=${passage.length}`);

      // ---- "read" mode: tutor reads a passage aloud (no ASR / brain, just TTS) ----
      if (mode === "read") {
        const text = (body.text || "").trim();
        if (!text) return jsonResponse({ error: "No text provided" }, 400, headers);
        const segments: Segment[] = [{ text, lang: "en" }];
        const { audio_base64, warnings } = await ttsSegments(env, segments, speed);
        return jsonResponse(
          { mode, segments, audio_base64, tts_warning: warnings.length ? warnings.join(" | ") : null },
          200,
          headers
        );
      }

      // ---- original text ----
      let original = (body.text || "").trim();
      if (mode === "text") {
        if (!original) return jsonResponse({ error: "No text provided" }, 400, headers);
      } else {
        if (!body.audio_base64) return jsonResponse({ error: "No audio provided" }, 400, headers);
        original = await togetherTranscribe(env, body.audio_base64, body.audio_format || "");
        console.log(`[tutor] asr ok: "${(original || "").slice(0, 120)}"`);
        if (!original) return jsonResponse({ error: "Could not transcribe audio" }, 422, headers);
      }

      // ---- brain: correction + language-tagged segments ----
      const { correction, segments } = await togetherBrain(env, mode, original, nativeLang, history, passage);
      console.log(`[tutor] brain ok: correction="${(correction || "").slice(0, 80)}" segments=${segments.length}`);

      // ---- TTS (voice mode only) ----
      const result: TutorResult = { mode, original, correction, segments };
      if (mode === "voice") {
        const { audio_base64, warnings } = await ttsSegments(env, segments, speed);
        result.audio_base64 = audio_base64;
        result.tts_warning = warnings.length ? warnings.join(" | ") : null;
        console.log(`[tutor] tts ok: audioLen=${audio_base64 ? audio_base64.length : 0} warnings=${warnings.length}`);
      }

      return jsonResponse(result, 200, headers);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Internal server error";
      return jsonResponse({ error: msg }, 500, headers);
    }
  },
};
