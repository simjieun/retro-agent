import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionStore } from '../src/sessions.js';
import type { Period } from '../src/types.js';

const period: Period = { kind: 'week', start: '2026-12-01', end: '2026-12-07', label: '2026-W49', key: 'week-2026-W49' };
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-sessions-')); });

describe('SessionStore', () => {
  it('create -> get roundtrip', () => {
    const s = new SessionStore(dir).create(period);
    expect(s.status).toBe('asking');
    expect(s.questionsAsked).toBe(0);
    expect(s.periodKey).toBe(period.key);
    expect(new SessionStore(dir).get(s.id)).toEqual(s);
  });
  it('findOpen ignores saved sessions and picks latest', () => {
    const st = new SessionStore(dir);
    const a = st.create(period);
    a.status = 'saved'; st.save(a);
    expect(st.findOpen(period.key)).toBeUndefined();
    const b = st.create(period);
    expect(st.findOpen(period.key)?.id).toBe(b.id);
    expect(st.listOpen().map(x => x.id)).toEqual([b.id]);
  });
  it('survives restart and ignores junk files', () => {
    const s = new SessionStore(dir).create(period);
    fs.writeFileSync(path.join(dir, 'bad.json'), '{oops');
    fs.writeFileSync(path.join(dir, 'note.txt'), 'x');
    const st2 = new SessionStore(dir);
    expect(st2.findOpen(period.key)?.id).toBe(s.id);
    expect(st2.listOpen()).toHaveLength(1);
    expect(st2.get('missing')).toBeUndefined();
  });
  it('rejects path-traversal ids', () => {
    const st = new SessionStore(dir);
    fs.writeFileSync(path.join(dir, '..', 'x.json'), JSON.stringify({ status: 'asking', updatedAt: 'z' }));
    expect(st.get('../x')).toBeUndefined();
    const s = st.create(period);
    expect(() => st.save({ ...s, id: '../../foo' })).toThrow('invalid session id');
    fs.rmSync(path.join(dir, '..', 'x.json'));
  });
  it('findOpen returns the most recently updated open session', () => {
    const st = new SessionStore(dir);
    const a = st.create(period);
    const b = st.create(period);
    const f = (id: string, updatedAt: string) => {
      const p = path.join(dir, `${id}.json`);
      fs.writeFileSync(p, JSON.stringify({ ...JSON.parse(fs.readFileSync(p, 'utf8')), updatedAt }));
    };
    f(a.id, '2030-01-01T00:00:00.000Z');
    f(b.id, '2020-01-01T00:00:00.000Z');
    expect(st.findOpen(period.key)?.id).toBe(a.id);
  });
  it('listOpen tolerates removed dir and malformed entries', () => {
    const st = new SessionStore(dir);
    fs.writeFileSync(path.join(dir, 'm.json'), '{"status":"asking"}');
    fs.writeFileSync(path.join(dir, 'n.json'), 'null');
    expect(st.listOpen()).toEqual([]);
    fs.rmSync(dir, { recursive: true });
    expect(st.listOpen()).toEqual([]);
  });
});
