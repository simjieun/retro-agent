import type { Period } from './types.js';

export class PeriodParseError extends Error {
  constructor(text: string) {
    super(
      `기간을 해석하지 못했어요: "${text}". 예) "이번 주", "지난주", "이번 달", "지난달", "3월", "1분기", "지난 분기", "올해", "작년", "2026년", "생일", "마흔하나 회고", "인생"`,
    );
    this.name = 'PeriodParseError';
  }
}

const TENS = ['', '열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔'];
const ONES = ['', '하나', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟', '아홉'];

export function koreanAge(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 99) return String(n);
  if (n === 20) return '스무';
  return TENS[Math.floor(n / 10)] + ONES[n % 10];
}

const MIN_AGE_WORD = 20; // '열'(10) 같은 짧은 단어는 일반 낱말과 겹치므로 스무 살부터만 받는다

/** "마흔하나 회고"처럼 한글 나이 + 회고. 긴 단어부터 맞춰 '마흔'이 '마흔하나'를 가로채지 않게 한다. */
function ageWord(text: string, maxAge: number): number | undefined {
  const ages = Array.from({ length: Math.max(0, 99 - MIN_AGE_WORD + 1) }, (_, i) => MIN_AGE_WORD + i)
    .sort((a, b) => koreanAge(b).length - koreanAge(a).length);
  for (const n of ages) {
    if (new RegExp(`(?:^|[^가-힣])${koreanAge(n)}(?:\\s*살)?(?:\\s*생일)?\\s*회고`).test(text)) {
      if (n > maxAge) throw new PeriodParseError(text);
      return n;
    }
  }
  return undefined;
}

const pad = (n: number) => String(n).padStart(2, '0');
const toDate = (s: string) => new Date(s + 'T00:00:00Z');
const fmt = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => {
  const d = toDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
};
const lastDay = (y: number, m: number) => fmt(new Date(Date.UTC(y, m, 0))); // m: 1-12
const make = (kind: Period['kind'], start: string, end: string, label: string): Period => ({
  kind, start, end, label, key: `${kind}:${start}`,
});

function week(monday: string): Period {
  const d = toDate(monday);
  return make('week', monday, addDays(monday, 4), `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 주`);
}
function month(y: number, m: number): Period {
  return make('month', `${y}-${pad(m)}-01`, lastDay(y, m), `${y}년 ${m}월`);
}
function quarter(y: number, q: number): Period {
  const m0 = (q - 1) * 3 + 1;
  return make('quarter', `${y}-${pad(m0)}-01`, lastDay(y, m0 + 2), `${y}년 ${q}분기`);
}
function year(y: number): Period {
  return make('year', `${y}-01-01`, `${y}-12-31`, `${y}년`);
}

/** birthDate: 생년월일 YYYY-MM-DD (RETRO_BIRTHDAY). 생일·나이·인생 기간 계산에 쓴다. */
export function parsePeriod(text: string, today: string, birthDate: string): Period {
  const t = text;
  const BIRTH = birthDate;
  const BIRTH_YEAR = Number(birthDate.slice(0, 4));
  const BIRTH_MD = birthDate.slice(5);
  const [ty, tm] = today.split('-').map(Number);
  const dow = toDate(today).getUTCDay(); // 0=Sun
  const monday = addDays(today, -((dow + 6) % 7));

  if (/지난\s*주/.test(t)) return week(addDays(monday, -7));
  if (/이번\s*주/.test(t)) return week(monday);
  if (/지난\s*달/.test(t)) return tm === 1 ? month(ty - 1, 12) : month(ty, tm - 1);
  if (/이번\s*달/.test(t)) return month(ty, tm);
  if (/지난\s*분기/.test(t)) {
    const q = Math.ceil(tm / 3);
    return q === 1 ? quarter(ty - 1, 4) : quarter(ty, q - 1);
  }
  const yr = t.match(/(?<!\d)(\d{4})\s*년/);
  const q = t.match(/(?<!\d)([1-4])\s*분기/);
  if (q) {
    const n = Number(q[1]);
    const y = yr ? Number(yr[1]) : `${ty}-${pad((n - 1) * 3 + 1)}-01` > today ? ty - 1 : ty;
    return quarter(y, n);
  }
  const mo = t.match(/(?<!\d)(\d{1,2})\s*월/);
  if (mo && Number(mo[1]) >= 1 && Number(mo[1]) <= 12) {
    const m = Number(mo[1]);
    const y = yr ? Number(yr[1]) : `${ty}-${pad(m)}-01` > today ? ty - 1 : ty;
    return month(y, m);
  }
  if (yr) return year(Number(yr[1]));
  if (/올해/.test(t)) return year(ty);
  if (/작년/.test(t)) return year(ty - 1);
  const lastBirthdayYear = today >= `${ty}-${BIRTH_MD}` ? ty : ty - 1;
  const birthday = (end: number) =>
    make('birthday', `${end - 1}-${BIRTH_MD}`, addDays(`${end}-${BIRTH_MD}`, -1), koreanAge(end - BIRTH_YEAR));
  const age = ageWord(t, lastBirthdayYear - BIRTH_YEAR);
  if (age !== undefined) return birthday(BIRTH_YEAR + age);
  if (/생일/.test(t)) return birthday(lastBirthdayYear); // 가장 최근 생일까지의 1년
  if (/인생|여태|살아온/.test(t)) return make('life', BIRTH, today, '인생');
  throw new PeriodParseError(text);
}
