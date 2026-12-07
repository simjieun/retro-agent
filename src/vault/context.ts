import type { Period, RetroContext, Source } from '../types.js';
import { emptyOwnSections, extractSection, labeledValue } from './markdown.js';
import { readAreaMap, readDailyNotes, readFile, readLogEntries, readOldWeeklyNotes, readRecords } from './read.js';

/** 마흔 회고 노트 경로: 마흔 번째 생일 날짜로 만든다. birthday 는 YYYY-MM-DD (RETRO_BIRTHDAY). */
export const fortyPath = (birthday: string): string =>
  `Calendar/Records/${Number(birthday.slice(0, 4)) + 40}-${birthday.slice(5)} 마흔 회고.md`;
export const GOALS_PATH = 'Efforts/On/2027 연간 목표.md';

export function fortyEmptySections(md: string): string[] {
  return emptyOwnSections(md);
}

const addDays = (s: string, n: number) => {
  const d = new Date(s + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const isFriday = (date: string) => new Date(date + 'T00:00:00Z').getUTCDay() === 5;
const compact = (xs: (Source | undefined)[]): Source[] => xs.filter((s): s is Source => !!s);
const dedupe = (xs: Source[]): Source[] => {
  const seen = new Set<string>();
  return xs.filter(s => !seen.has(s.path) && !!seen.add(s.path));
};
const fridayNotes = (vault: string, p: Period): Source[] =>
  readDailyNotes(vault, p.start, p.end).filter(s => isFriday(s.path.slice(-13, -3)));
/** 해당 날짜로 시작하는 '회고' 기록 */
const recordOn = (vault: string, date: string): Source[] =>
  readRecords(vault, date, date).filter(s => s.path.includes('회고'));

function previousPromise(vault: string, p: Period): string | undefined {
  const note = readFile(vault, `Calendar/Days/${addDays(p.start, -3)}.md`);
  const sec = note && extractSection(note.content, '# 이번 주 돌아보기');
  if (!sec) return undefined;
  return (labeledValue(sec, '다음 주 가장 중요한 것') ?? labeledValue(sec, '다음 주 가장 중요한 결과물')) || undefined;
}

export function buildContext(vault: string, period: Period, today: string, birthday: string): RetroContext {
  const FORTY_PATH = fortyPath(birthday);
  const areaMap = readAreaMap(vault);
  const base = { period, areaMap, birthday };
  const year = period.end.slice(0, 4);
  const record = (end: string) => `Calendar/Records/${end} ${period.label} 회고.md`;

  switch (period.kind) {
    case 'week':
      return {
        ...base,
        draftTool: 'weekly',
        sources: [...readDailyNotes(vault, period.start, period.end), ...readLogEntries(vault, period.start, period.end)],
        previousPromise: previousPromise(vault, period),
        targetPath: `Calendar/Days/${period.end}.md`,
      };
    case 'month':
      return {
        ...base,
        draftTool: 'document',
        sources: [
          ...readDailyNotes(vault, period.start, period.end),
          ...readLogEntries(vault, period.start, period.end),
          ...recordOn(vault, addDays(period.start, -1)),
        ],
        targetPath: record(period.end),
      };
    case 'quarter':
      return {
        ...base,
        draftTool: 'document',
        sources: dedupe([
          ...readRecords(vault, period.start, period.end),
          ...readDailyNotes(vault, period.start, period.end),
          ...compact([readFile(vault, GOALS_PATH)]),
          ...recordOn(vault, addDays(period.start, -1)),
        ]),
        targetPath: record(period.end),
      };
    case 'year':
      return {
        ...base,
        draftTool: 'document',
        sources: dedupe([
          ...readRecords(vault, period.start, period.end),
          ...fridayNotes(vault, period),
          ...compact([readFile(vault, GOALS_PATH)]),
          ...readOldWeeklyNotes(vault),
        ]),
        targetPath: `Calendar/Records/${period.end.slice(0, 4)}-12-31 ${period.label} 회고.md`,
      };
    case 'birthday': {
      const prev = recordOn(vault, period.start);
      const sources = dedupe([
        ...readRecords(vault, period.start, period.end),
        ...fridayNotes(vault, period),
        ...(prev.length ? prev : compact([readFile(vault, FORTY_PATH)])),
      ]);
      const targetPath = record(`${year}-${birthday.slice(5)}`);
      if (targetPath === FORTY_PATH) {
        // 마흔 생일 회고 = 손으로 쓰는 마흔 회고 노트. 문서로 새로 쓰지 않고 빈 섹션만 채운다.
        // 빈 섹션이 없으면(또는 노트가 없으면) emptySections 가 비어 있고, 서비스가 시작을 거절한다.
        const forty = readFile(vault, FORTY_PATH);
        return { ...base, draftTool: 'forty', sources, targetPath, emptySections: forty ? fortyEmptySections(forty.content) : [] };
      }
      return { ...base, draftTool: 'document', sources, targetPath };
    }
    case 'life': {
      const forty = readFile(vault, FORTY_PATH);
      const empty = forty ? fortyEmptySections(forty.content) : [];
      const isForty = empty.length > 0;
      return {
        ...base,
        draftTool: isForty ? 'forty' : 'document',
        sources: dedupe([
          ...compact([forty]),
          ...readRecords(vault, '0000-01-01', '9999-12-31'),
          ...readOldWeeklyNotes(vault),
        ]),
        targetPath: isForty ? FORTY_PATH : `Calendar/Records/${today} 인생 회고.md`,
        ...(isForty ? { emptySections: empty } : {}),
      };
    }
  }
}
