/** eval 자동 검사 중 순수 함수(테스트 가능). */

export const WEEKLY_LABELS = ['끝낸 것', '즐거웠던 순간', '이번 주 후회한 말', '다음 주 가장 중요한 것'];

/** 라벨이 노트에 있나. 레거시 '다음 주 가장 중요한 결과물'은 '다음 주 가장 중요한 것'으로 친다. */
const hasLabel = (md: string, l: string) =>
  md.includes(`**${l}:**`) || (l === '다음 주 가장 중요한 것' && md.includes('**다음 주 가장 중요한 결과물:**'));

/**
 * 주간 템플릿 라벨 검사. 저장 전 노트 기준이다: 저장 전에 있던 라벨(저장 전 노트가 없으면 4개 모두)은
 * 저장 후에도 남아야 하고, 저장 후 노트에 라벨이 하나도 없으면 실패한다(빈 노트로 통과하지 않게).
 */
export function weeklyLabelCheck(before: string, after: string): { ok: boolean; detail: string } {
  const lost = WEEKLY_LABELS.filter(l => (before === '' || hasLabel(before, l)) && !hasLabel(after, l));
  const present = WEEKLY_LABELS.filter(l => hasLabel(after, l));
  if (present.length === 0) return { ok: false, detail: '저장 후 노트에 템플릿 라벨이 하나도 없음' };
  return { ok: lost.length === 0, detail: `사라진 라벨: ${lost.join(', ')}` };
}
