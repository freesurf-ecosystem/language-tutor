import { Config } from "../config";
import { getDeviceId } from "./store";

export type Segment = { text: string; lang: string };
export type Turn = { role: "tutor" | "learner"; text: string };
export type ChatReply = { original: string; correction: string; segments: Segment[] };

export const CONSENT_VERSION = "2026-12-22";
// Slightly slower than normal speech: this is Slow English.
const SPEECH_SPEED = 0.85;

/** `code` is "network", or what the worker sent: "daily_limit", "not_heard", "too_long". */
export class TutorError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

async function post(path: string, body: unknown): Promise<any> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 40000);
  let res: Response;
  let data: any;
  try {
    res = await fetch(`${Config.workerUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Device-Id": await getDeviceId() },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
    data = await res.json();
  } catch {
    throw new TutorError("network");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new TutorError(data?.code ?? "network");
  return data;
}

export function sendChat(nativeLang: string, history: Turn[], message: { text: string } | { audio_base64: string }): Promise<ChatReply> {
  return post("/api/tutor", { mode: "chat", native_language: nativeLang, history, audio_format: "m4a", ...message });
}

/** Returns the reply as spoken audio (base64 WAV). */
export async function speak(segments: Segment[]): Promise<string> {
  return (await post("/api/tutor", { mode: "speak", segments, speed: SPEECH_SPEED })).audio_base64;
}

/** Best effort: the choice itself is saved on the phone either way. */
export function recordConsent(agreed: boolean): void {
  const types = agreed ? ["terms", "ai_processing"] : ["ai_processing_declined"];
  for (const type of types) post("/api/consent", { type, version: CONSENT_VERSION }).catch(() => {});
}
