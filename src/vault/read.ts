import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { AREAS, type Area, type Source } from '../types.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function tryRead(vault: string, rel: string): string | undefined {
  const abs = join(vault, rel);
  try {
    return statSync(abs).isFile() ? readFileSync(abs, 'utf8') : undefined;
  } catch {
    return undefined;
  }
}

function listMd(vault: string, relDir: string): string[] {
  const abs = join(vault, relDir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs).filter(f => f.endsWith('.md')).sort();
}

function dayRange(start: string, end: string): string[] {
  const out: string[] = [];
  const d = new Date(start + 'T00:00:00Z');
  const last = new Date(end + 'T00:00:00Z');
  for (; d <= last; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

export function readFile(vault: string, rel: string): Source | undefined {
  const content = tryRead(vault, rel);
  return content === undefined ? undefined : { path: rel, content };
}

export function readDailyNotes(vault: string, start: string, end: string): Source[] {
  return dayRange(start, end)
    .map(d => readFile(vault, `Calendar/Days/${d}.md`))
    .filter((s): s is Source => !!s);
}

export function readLogEntries(vault: string, start: string, end: string): Source[] {
  const out: Source[] = [];
  for (const f of listMd(vault, 'Calendar/Logs')) {
    const rel = `Calendar/Logs/${f}`;
    const text = tryRead(vault, rel);
    if (!text) continue;
    const blocks = text.split(/^(?=#### \[\[\d{4}-\d{2}-\d{2}\]\])/m);
    for (const b of blocks) {
      const date = b.match(/^#### \[\[(\d{4}-\d{2}-\d{2})\]\]/)?.[1];
      if (date && date >= start && date <= end) out.push({ path: `${rel}#${date}`, content: b.trimEnd() });
    }
  }
  return out;
}

export function readRecords(vault: string, start: string, end: string): Source[] {
  return listMd(vault, 'Calendar/Records')
    .filter(f => {
      const d = f.match(/^(\d{4}-\d{2}-\d{2}) /)?.[1];
      return !!d && d >= start && d <= end;
    })
    .map(f => readFile(vault, `Calendar/Records/${f}`))
    .filter((s): s is Source => !!s);
}

export function readOldWeeklyNotes(vault: string): Source[] {
  return listMd(vault, 'Calendar/Days')
    .filter(f => !DATE.test(f.slice(0, -3)))
    .map(f => readFile(vault, `Calendar/Days/${f}`))
    .filter((s): s is Source => !!s);
}

function walkMd(abs: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    const p = join(abs, e.name);
    if (e.isDirectory()) out.push(...walkMd(p));
    else if (e.name.endsWith('.md')) out.push(p);
  }
  return out;
}

export function readAreaMap(vault: string): Record<string, Area[]> {
  const root = join(vault, 'Efforts');
  const map: Record<string, Area[]> = {};
  if (!existsSync(root)) return map;
  for (const file of walkMd(root).sort()) {
    const fm = readFileSync(file, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
    const up = fm?.match(/^up:\s*\r?\n((?:[ \t]+-.*(?:\r?\n|$))*)/m)?.[1];
    if (!up) continue;
    const areas: Area[] = [];
    for (const line of up.split(/\r?\n/)) {
      const name = line.match(/^\s*-\s*"?(?:\[\[)?♳ ([^\]"]+?)(?:\]\])?"?\s*$/)?.[1];
      if (name && (AREAS as readonly string[]).includes(name)) areas.push(name as Area);
    }
    if (areas.length) map[basename(file, '.md')] = areas;
  }
  return map;
}
