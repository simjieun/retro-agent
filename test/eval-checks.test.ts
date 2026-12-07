import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { weeklyLabelCheck } from '../eval/checks.js';

const L = (...ls: string[]) => ls.map(l => `- **${l}:** x`).join('\n');

test('M7 weekly label check is relative to the pre-save note', () => {
  expect(weeklyLabelCheck(L('끝낸 것', '즐거웠던 순간'), L('끝낸 것', '즐거웠던 순간')).ok).toBe(true);
  const lost = weeklyLabelCheck(L('끝낸 것', '즐거웠던 순간'), L('끝낸 것'));
  expect(lost.ok).toBe(false);
  expect(lost.detail).toContain('즐거웠던 순간');
  // 레거시 '결과물' 라벨은 '다음 주 가장 중요한 것'으로 친다
  expect(weeklyLabelCheck(L('다음 주 가장 중요한 결과물'), L('다음 주 가장 중요한 결과물')).ok).toBe(true);
});

test('M7 weekly label check fails when no label is present after save (no vacuous pass)', () => {
  expect(weeklyLabelCheck('', '').ok).toBe(false);
  expect(weeklyLabelCheck('# 메모\n- 아무거나', '# 메모\n- 아무거나').ok).toBe(false);
  expect(weeklyLabelCheck('', L('즐거웠던 순간')).ok).toBe(false); // 새 노트면 4개 모두 있어야 한다
  expect(weeklyLabelCheck('', L('끝낸 것', '즐거웠던 순간', '이번 주 후회한 말', '다음 주 가장 중요한 것')).ok).toBe(true);
});

test('M7 eval README says the label check is relative to the pre-save note', () => {
  expect(readFileSync(join(import.meta.dirname, '../eval/README.md'), 'utf8')).toMatch(/저장 전 노트/);
});
