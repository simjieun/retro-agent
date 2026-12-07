import { test, expect } from 'vitest';
import { extractSection, isEmptyTemplateLine, labeledValue } from '../src/vault/markdown.js';

test('extractSection stops at same-or-higher heading', () => {
  const md = '# A\na\n## B\nb\n# C\nc';
  expect(extractSection(md, '# A')).toBe('a\n## B\nb');
  expect(extractSection(md, '## B')).toBe('b');
  expect(extractSection(md, '# Z')).toBeUndefined();
});
test('labeledValue', () => {
  expect(labeledValue('- **끝낸 것:** 일 하나 \n- **x:** y', '끝낸 것')).toBe('일 하나');
  expect(labeledValue('- **끝낸 것:**\n  - 하위\n- **x:** y', '끝낸 것')).toBe('- 하위');
  expect(labeledValue('- **x:** y', '없음')).toBeUndefined();
});
test('isEmptyTemplateLine', () => {
  expect(isEmptyTemplateLine('- **끝낸 것:** ')).toBe(true);
  expect(isEmptyTemplateLine('- 감사한 것: ')).toBe(true);
  expect(isEmptyTemplateLine('- [ ] ')).toBe(true);
  expect(isEmptyTemplateLine('- ')).toBe(true);
  expect(isEmptyTemplateLine('- 감사한 것: 다 뿌듯하다')).toBe(false);
});
