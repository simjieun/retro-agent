import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readDailyNotes, readLogEntries, readRecords, readOldWeeklyNotes, readAreaMap, readFile } from '../src/vault/read.js';
import { extractSection, labeledValue } from '../src/vault/markdown.js';

const V = join(import.meta.dirname, 'fixtures/vault');
const read = (p: string) => readFileSync(join(V, p), 'utf8');

test('skips missing days', () => expect(readDailyNotes(V, '2026-12-07', '2026-12-11').map(s => s.path)).toEqual(['Calendar/Days/2026-12-07.md','Calendar/Days/2026-12-08.md','Calendar/Days/2026-12-10.md','Calendar/Days/2026-12-11.md']));
test('log entries in range', () => { const e = readLogEntries(V, '2026-12-07', '2026-12-11'); expect(e).toHaveLength(1); expect(e[0].path).toBe('Calendar/Logs/📆 수영 레슨.md#2026-12-08'); expect(e[0].content).toContain('자유형'); });
test('area map', () => { const m = readAreaMap(V); expect(m['주 3회 수영 강습']).toEqual(['Fitness']); expect(m['2027 연간 목표']).toEqual(['Family','Figurehead','Fitness','Work']); });
test('old weekly notes', () => expect(readOldWeeklyNotes(V).map(s => s.path)).toEqual(['Calendar/Days/2026-W17.md']));
test('records in range', () => { expect(readRecords(V, '2027-03-01', '2027-03-31').map(s => s.path)).toEqual(['Calendar/Records/2027-03-14 마흔 회고.md']); expect(readRecords(V, '2026-12-07', '2026-12-11')).toEqual([]); });
test('readFile', () => { expect(readFile(V, 'Kit/Templates/dailynote.md')?.path).toBe('Kit/Templates/dailynote.md'); expect(readFile(V, 'nope.md')).toBeUndefined(); });
test('labeledValue old label', () => expect(labeledValue(extractSection(read('Calendar/Days/2026-12-04.md'), '# 이번 주 돌아보기')!, '다음 주 가장 중요한 결과물')).toBe('ABC-123 마무리'));
