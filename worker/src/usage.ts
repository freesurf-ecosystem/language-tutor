import { DurableObject } from "cloudflare:workers";

/**
 * One small ledger per learner device, per IP address, and one for the whole app.
 * It counts what was used today (UTC) and keeps the device's consent history.
 */
export class UsageLedger extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS used (day TEXT, kind TEXT, amount INTEGER, PRIMARY KEY (day, kind))");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS consent (at TEXT, type TEXT, version TEXT)");
  }

  /** Adds `amount` to today's count, unless that would pass `limit`. */
  take(kind: string, amount: number, limit: number): boolean {
    const sql = this.ctx.storage.sql;
    const day = new Date().toISOString().slice(0, 10);
    const row = sql.exec("SELECT amount FROM used WHERE day = ? AND kind = ?", day, kind).toArray()[0];
    const next = Number(row?.amount ?? 0) + amount;
    if (next > limit) return false;
    sql.exec("DELETE FROM used WHERE day < ?", day);
    sql.exec("INSERT INTO used VALUES (?, ?, ?) ON CONFLICT (day, kind) DO UPDATE SET amount = excluded.amount", day, kind, next);
    return true;
  }

  recordConsent(type: string, version: string): void {
    this.ctx.storage.sql.exec("INSERT INTO consent VALUES (?, ?, ?)", new Date().toISOString(), type, version);
  }
}

export type LedgerNamespace = DurableObjectNamespace<UsageLedger>;

// Daily ceilings. Speech ($20 per 1M characters) is nearly all of the cost, so it has its own.
// The "app" speech ceiling caps the whole app at about $10 of speech a day.
const DAILY = {
  message: { device: 100, ip: 600, app: 20_000 },
  // Characters. The device figure leaves room for all 100 replies to be spoken, even long ones.
  speech: { device: 20_000, ip: 120_000, app: 500_000 },
  consent: { device: 20, ip: 200, app: 20_000 },
};

export function deviceIdOf(request: Request): string {
  const id = request.headers.get("X-Device-Id")?.trim() ?? "";
  return /^[\w-]{8,64}$/.test(id) ? id : "";
}

export async function withinDailyLimit(
  ledgers: LedgerNamespace,
  request: Request,
  kind: keyof typeof DAILY,
  amount: number
): Promise<boolean> {
  const limits = DAILY[kind];
  const device = deviceIdOf(request); // absent in app versions before the chat
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const checks: [string, number][] = [[`ip:${ip}`, limits.ip], ["app", limits.app]];
  if (device) checks.unshift([`device:${device}`, limits.device]);
  for (const [name, limit] of checks) {
    if (!(await ledgers.get(ledgers.idFromName(name)).take(kind, amount, limit))) {
      console.log(`[tutor] daily ${kind} limit reached for ${name.split(":")[0]}`);
      return false;
    }
  }
  return true;
}
