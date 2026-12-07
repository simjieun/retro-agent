import { test, expect } from 'vitest';
import { parsePeriod, koreanAge, PeriodParseError } from '../src/period.js';

const B = '1987-03-14'; // 가상의 생년월일 (RETRO_BIRTHDAY)

const T = '2026-12-13'; // 일요일
test('이번 주 on Sunday', () => expect(parsePeriod('이번 주 회고 해줘', T, B)).toMatchObject({ kind: 'week', start: '2026-12-07', end: '2026-12-11', key: 'week:2026-12-07' }));
test('지난주', () => expect(parsePeriod('지난주', T, B)).toMatchObject({ start: '2026-11-30', end: '2026-12-04' }));
test('이번 달 / 지난달', () => {
  expect(parsePeriod('이번 달', T, B)).toMatchObject({ kind: 'month', start: '2026-12-01', end: '2026-12-31' });
  expect(parsePeriod('지난달', T, B)).toMatchObject({ kind: 'month', start: '2026-11-01', end: '2026-11-30' });
});
test('N월 in future → last year', () => expect(parsePeriod('3월 회고', '2027-02-10', B)).toMatchObject({ kind: 'month', start: '2026-03-01', end: '2026-03-31' }));
test('1분기', () => expect(parsePeriod('1분기', '2027-04-02', B)).toMatchObject({ kind: 'quarter', start: '2027-01-01', end: '2027-03-31', label: '2027년 1분기' }));
test('지난 분기', () => expect(parsePeriod('지난 분기', '2027-01-15', B)).toMatchObject({ kind: 'quarter', start: '2026-10-01', end: '2026-12-31' }));
test('올해', () => expect(parsePeriod('올해 회고', '2027-12-30', B)).toMatchObject({ kind: 'year', start: '2027-01-01', end: '2027-12-31' }));
test('작년 / YYYY년', () => {
  expect(parsePeriod('작년', '2027-05-01', B)).toMatchObject({ kind: 'year', start: '2026-01-01', end: '2026-12-31' });
  expect(parsePeriod('2025년', T, B)).toMatchObject({ kind: 'year', start: '2025-01-01', end: '2025-12-31' });
});
test('생일', () => expect(parsePeriod('생일 회고', '2028-03-15', B)).toMatchObject({ kind: 'birthday', start: '2027-03-14', end: '2028-03-13', label: '마흔하나' }));
test('인생', () => expect(parsePeriod('여태 살아온 내 인생', T, B)).toMatchObject({ kind: 'life', start: '1987-03-14', end: T }));
test('unparseable', () => expect(() => parsePeriod('그냥', T, B)).toThrow(/이번 주/));
test('koreanAge', () => { expect(koreanAge(40)).toBe('마흔'); expect(koreanAge(41)).toBe('마흔하나'); expect(koreanAge(50)).toBe('쉰'); expect(koreanAge(59)).toBe('쉰아홉'); });
test('explicit year + month/quarter', () => {
  expect(parsePeriod('2026년 10월 회고', '2026-11-02', B)).toMatchObject({ kind: 'month', start: '2026-10-01', end: '2026-10-31' });
  expect(parsePeriod('2025년 3분기', '2027-01-05', B)).toMatchObject({ kind: 'quarter', start: '2025-07-01', end: '2025-09-30', label: '2025년 3분기' });
  expect(parsePeriod('2026년', '2026-11-02', B)).toMatchObject({ kind: 'year', start: '2026-01-01' });
});
test('11분기 is not 1분기', () => expect(() => parsePeriod('11분기', T, B)).toThrow());
test('birthday on the day', () => expect(parsePeriod('생일', '2028-03-14', B)).toMatchObject({ start: '2027-03-14', end: '2028-03-13', label: '마흔하나' }));
test('birthday day before', () => expect(parsePeriod('생일', '2028-03-13', B)).toMatchObject({ start: '2026-03-14', end: '2027-03-13', label: '마흔' }));
test('지난달 in January', () => expect(parsePeriod('지난달', '2027-01-10', B)).toMatchObject({ start: '2026-12-01', end: '2026-12-31' }));

test('M5 Korean age word → that birthday period', () => {
  const p = parsePeriod('마흔하나 회고', '2028-04-01', B);
  expect(p).toEqual(parsePeriod('생일 회고', '2028-04-01', B));
  expect(p).toMatchObject({ kind: 'birthday', start: '2027-03-14', end: '2028-03-13', label: '마흔하나', key: 'birthday:2027-03-14' });
  // 지난 나이도: 마흔(더 짧은 단어)은 마흔하나와 헷갈리지 않는다
  expect(parsePeriod('마흔 회고', '2028-04-01', B)).toMatchObject({ kind: 'birthday', start: '2026-03-14', end: '2027-03-13', label: '마흔' });
  expect(parsePeriod('서른아홉 회고', '2028-04-01', B)).toMatchObject({ kind: 'birthday', start: '2025-03-14', end: '2026-03-13', label: '서른아홉' });
});
test('M5 future age is not a period', () => expect(() => parsePeriod('마흔둘 회고', '2028-04-01', B)).toThrow(PeriodParseError));
