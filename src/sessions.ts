import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Period, Session } from './types.js';

export class SessionStore {
  constructor(private dir: string) {
    fs.mkdirSync(dir, { recursive: true });
  }

  private file(id: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('invalid session id');
    return path.join(this.dir, `${id}.json`);
  }

  /** 저장하지 않는 새 세션. 첫 턴이 성공한 뒤 save 한다. */
  build(period: Period): Session {
    const now = new Date().toISOString();
    return {
      id: randomUUID(), periodKey: period.key, period,
      status: 'asking', questionsAsked: 0, createdAt: now, updatedAt: now,
    };
  }

  create(period: Period): Session {
    const s = this.build(period);
    this.save(s);
    return s;
  }

  get(id: string): Session | undefined {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
    try {
      return JSON.parse(fs.readFileSync(this.file(id), 'utf8')) as Session;
    } catch {
      return undefined;
    }
  }

  findOpen(periodKey: string): Session | undefined {
    return this.listOpen().find(s => s.periodKey === periodKey);
  }

  save(s: Session): void {
    const target = this.file(s.id);
    fs.mkdirSync(this.dir, { recursive: true });
    s.updatedAt = new Date().toISOString();
    const tmp = target + `.${randomUUID()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
    fs.renameSync(tmp, target);
  }

  /** status !== 'saved', newest updatedAt first */
  listOpen(): Session[] {
    const out: Session[] = [];
    let files: string[];
    try { files = fs.readdirSync(this.dir); } catch { return out; }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      try {
        const s = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8')) as Session;
        if (typeof s?.status !== 'string' || typeof s.updatedAt !== 'string') continue;
        if (s.status !== 'saved') out.push(s);
      } catch { /* skip unparsable */ }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
}
