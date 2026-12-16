import { DurableObject } from "cloudflare:workers";
import { diagnose, type Message, type ModelEnv } from "./model";

const DAY = 86_400_000;

export class ChatSession extends DurableObject<ModelEnv> {
  private sql = this.ctx.storage.sql;

  private hasTable() {
    return this.sql.exec("SELECT 1 FROM sqlite_schema WHERE name = 'turns'").toArray().length > 0;
  }

  private takeAttempt() {
    const now = Date.now();
    const kv = this.ctx.storage.kv;
    const recent = (kv.get<number[]>("attempts") ?? []).filter((t) => t > now - 60_000);
    if (recent.length >= 10) return false;
    kv.put("attempts", [...recent, now]);
    return true;
  }

  private async scheduleCleanup() {
    const [first] = this.hasTable()
      ? this.sql.exec<{ created_at: number }>("SELECT created_at FROM turns ORDER BY id LIMIT 1")
      : [];
    const last = this.ctx.storage.kv.get<number[]>("attempts")?.at(-1);
    if (first) await this.ctx.storage.setAlarm(first.created_at + DAY);
    else if (last && last + 60_000 > Date.now()) await this.ctx.storage.setAlarm(last + 60_000);
    else await this.ctx.storage.deleteAll();
  }

  async alarm() {
    if (this.hasTable()) this.sql.exec("DELETE FROM turns WHERE created_at <= ?", Date.now() - DAY);
    await this.scheduleCleanup();
  }

  history(): Message[] {
    if (!this.hasTable()) return [];
    const rows = this.sql.exec<{ question: string; reply: string }>(
      "SELECT question, reply FROM turns WHERE created_at > ? ORDER BY id",
      Date.now() - DAY,
    );
    return rows.toArray().flatMap(({ question, reply }) => [
      { role: "user", content: question },
      { role: "assistant", content: reply },
    ]);
  }

  // A Durable Object can accept another RPC while model I/O is pending.
  private busy = false;

  clear() {
    if (this.busy) return false;
    if (this.hasTable()) this.sql.exec("DELETE FROM turns");
    return true;
  }

  async chat(question: string) {
    if (this.busy) return { status: 409 } as const;
    if (!this.takeAttempt()) return { status: 429 } as const;
    this.busy = true;
    try {
      const context = this.history();
      context.push({ role: "user", content: question });
      while (context.length > 1 && context.reduce((n, m) => n + m.content.length, 0) > 24_000) {
        context.splice(0, 2);
      }
      const reply = await diagnose(this.env, context).catch(() => null);
      if (!reply) {
        await this.scheduleCleanup();
        return { status: 502 } as const;
      }
      this.ctx.storage.transactionSync(() => {
        this.sql.exec(`CREATE TABLE IF NOT EXISTS turns (
          id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, question TEXT NOT NULL, reply TEXT NOT NULL
        )`);
        const now = Date.now();
        this.sql.exec("DELETE FROM turns WHERE created_at <= ?", now - DAY);
        this.sql.exec(
          "INSERT INTO turns (created_at, question, reply) VALUES (?, ?, ?)",
          now,
          question,
          reply,
        );
        this.sql.exec(
          "DELETE FROM turns WHERE id NOT IN (SELECT id FROM turns ORDER BY id DESC LIMIT 6)",
        );
      });
      await this.scheduleCleanup();
      return { status: 200, reply } as const;
    } finally {
      this.busy = false;
    }
  }
}
