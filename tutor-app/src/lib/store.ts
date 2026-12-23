import { documentDirectory, readAsStringAsync, writeAsStringAsync } from "expo-file-system/legacy";

// Small JSON files in the app's private storage.
export async function load<T>(name: string): Promise<T | null> {
  try {
    return JSON.parse(await readAsStringAsync(`${documentDirectory}${name}.json`)) as T;
  } catch {
    return null; // not saved yet
  }
}

export function save(name: string, value: unknown): Promise<void> {
  return writeAsStringAsync(`${documentDirectory}${name}.json`, JSON.stringify(value)).catch(() => {});
}

// A random id for this install: used for daily limits and the consent record, not tied to a person.
let deviceId: Promise<string> | null = null;
export function getDeviceId(): Promise<string> {
  deviceId ??= load<{ id: string }>("device").then((saved) => {
    if (saved?.id) return saved.id;
    const id = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    save("device", { id });
    return id;
  });
  return deviceId;
}
