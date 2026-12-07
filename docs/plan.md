# 6F 회고 인터뷰 에이전트 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 기간 문장("이번 주", "1분기", "생일 회고", "인생")을 받아 볼트 기록을 읽고, 인터뷰한 뒤, 6F 틀의 회고록 초안을 만들어 확인을 받고 볼트에 저장하는 에이전트를 MCP 서버로 제공한다.

**Architecture:** 결정적인 일(기간 해석, 볼트 읽기, 저장 위치·형식, 덮어쓰기 방지, 세션 상태)은 일반 TypeScript 코드로 만들고 단위 테스트한다. 판단하는 일(질문 만들기, 초안 쓰기)은 Claude Agent SDK `query()`가 맡는다. 에이전트는 in-process 커스텀 도구 `ask_questions` / `submit_*_draft`를 호출해 결과를 구조화해서 내놓는다. 바깥에는 `@modelcontextprotocol/sdk`의 Streamable HTTP MCP 서버로 `retro_start` · `retro_answer` · `retro_finish` · `retro_status`를 내놓고, Hermes(Slack)와 Claude Code(터미널)는 중계만 한다.

**Tech Stack:** Node 22 이상(로컬 v24), TypeScript(ESM), `@anthropic-ai/claude-agent-sdk`, `@modelcontextprotocol/sdk`, `zod`, `vitest`.

**Spec:** [`docs/design.md`](design.md) (승인됨, 2026-12-07)

## Global Constraints

- 6F 영역은 `Family`, `Figurehead`, `Fitness`, `Friends`, `Fun`, `Work` 여섯 개다. **Finance는 어디에도 나오면 안 된다.**
- 기본 모델은 `claude-opus-5-5`이고 `RETRO_MODEL` 환경 변수로 바꿀 수 있다.
- 질문은 한 묶음에 1~3개다. 주간 회고는 질문이 **총 4개 이하**다.
- 저장은 사용자가 초안을 확인(`retro_finish` action `save`)한 뒤에만 한다.
- 쓰기 범위: 금요일 노트는 `# 이번 주 돌아보기` 섹션만, Records는 에이전트가 만든 파일과 마흔 회고의 빈 템플릿 줄·`[!question]` 콜아웃·`[!tip] 쓰는 법`만 바꾼다. `<!-- jira:start -->`~`<!-- jira:end -->` 블록은 읽기만 한다.
- 손으로 채운 칸이 있으면 `overwrite: true` 없이는 쓰지 않는다.
- 저장 직전에 대상 파일을 다시 읽는다.
- 말투는 사용자 어투를 살린 1인칭 반말이다. 감정·의미·평가는 사용자 답에 있는 것만 쓰고, 없으면 빈 문자열로 둔다.
- 나이는 `RETRO_BIRTHDAY`(생년월일 `YYYY-MM-DD`, 필수) 기준이고 한글 나이 표기(마흔, 마흔하나…)를 쓴다.
- 마흔 회고 경로: `Calendar/Records/<출생 연도 + 40>-<MM-DD> 마흔 회고.md`(`fortyPath(birthday)`). 목표 노트 경로: `Efforts/On/2027 연간 목표.md`.
- 세션 파일은 볼트 밖 `RETRO_STATE_DIR`(기본 `~/.retro/sessions`)에 둔다.
- HTTP 서버는 `RETRO_BIND`(Tailscale IP) 한 곳에만 바인딩한다. 공개 인터페이스(`0.0.0.0`)는 거부한다.
- 비밀값(`ANTHROPIC_API_KEY`)은 환경 변수로만 받는다. 저장소에 넣지 않는다.
- 이 저장소는 개인 저장소라 별도 커밋 규칙이 없다. 커밋 메시지는 `feat: …` / `test: …` / `chore: …` 형식을 쓴다.

## Review Focus

1. **회고 도중 같은 기간으로 다시 시작:** Slack에서 "이번 주 회고"를 시작하고 터미널에서 다시 "이번 주 회고"를 부르면 새 세션이 아니라 같은 세션을 이어야 한다. → Task 8 `start resumes unfinished session for same period key`
2. **금요일 노트가 아직 없음:** 목요일이나 주말에 주간 회고를 하면 금요일 노트가 없다. 템플릿 기준으로 만들되 `## 업무` 아래 빈 `- [ ] `를 남겨 jira-today가 나중에 쓸 수 있어야 한다. → Task 5 `creates Friday note from template keeping empty 업무 line`
3. **손으로 이미 채운 돌아보기 칸:** 사용자가 Mac에서 직접 쓴 내용을 덮어쓰지 않고 `conflict`를 돌려줘야 한다. → Task 5 `returns conflict when a target field is already filled`
4. **주말이나 공휴일이 낀 기간:** 데일리노트가 없는 날이 있어도 에러 없이 있는 날만 읽어야 한다. 일요일에 "이번 주"라고 하면 그 주 월~금이다. → Task 2 `이번 주 on Sunday`, Task 3 `skips missing days`
5. **에이전트가 질문 한도를 넘김:** 주간 회고에서 모델이 질문을 5개 이상 하려 하면 도구가 거부해야 한다. → Task 7 `ask_questions rejects beyond weekly limit of 4`

---

## File Structure

```
retro/                      # ~/projects/retro (볼트 밖). GitHub 원격 저장소는 Task 11에서 사용자 확인 후 만든다
  package.json  tsconfig.json  vitest.config.ts  .env.example  README.md
  src/
    config.ts                     # 환경 변수 → Config
    types.ts                      # Area, Period, Draft, RetroContext, Session, Reply
    period.ts                     # parsePeriod, koreanAge
    vault/
      markdown.ts                 # extractSection, isEmptyTemplateLine 등 문자열 유틸
      read.ts                     # 데일리노트·Logs·Efforts·Records 읽기
      context.ts                  # 기간 종류별 RetroContext 조립, 저장 대상 경로
      write.ts                    # saveDraft: 주간/문서/마흔 저장, 금요일 노트 생성
    sessions.ts                   # 세션 파일 저장소
    agent/
      prompt.ts                   # 시스템 프롬프트, 첫 메시지 조립
      turn.ts                     # runTurn: query() + in-process 도구
    service.ts                    # start/answer/finish/status 오케스트레이션, 미리보기 렌더
    server.ts                     # MCP Streamable HTTP 서버 (진입점)
  test/fixtures/vault/            # 합성 테스트 볼트 (실제 개인 노트를 넣지 않는다)
  test/*.test.ts
  eval/cases/*.json  eval/run.ts  # 실제 API를 쓰는 평가 (opt-in)
  deploy/retro.service      # systemd 유닛
```

---

### Task 1: 저장소 뼈대와 설정

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`(`node_modules`, `dist`, `.env`, `eval/out`), `.env.example`, `src/config.ts`, `src/types.ts`
- Test: `test/config.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/types.ts
  export const AREAS = ['Family','Figurehead','Fitness','Friends','Fun','Work'] as const;
  export type Area = typeof AREAS[number];
  export type PeriodKind = 'week'|'month'|'quarter'|'year'|'birthday'|'life';
  export interface Period { kind: PeriodKind; start: string; end: string; label: string; key: string } // 날짜는 YYYY-MM-DD
  export type WeeklyDraft = { kind: 'weekly'; done: Partial<Record<Area, string[]>>; joy: string; regret: string; nextFocus: string };
  export type DocumentDraft = { kind: 'document'; markdown: string; areas: Area[] };
  export type FortyDraft = { kind: 'forty'; sections: { heading: string; body: string }[] };
  export type Draft = WeeklyDraft | DocumentDraft | FortyDraft;
  export type DraftTool = Draft['kind'];
  export interface Source { path: string; content: string }
  export interface RetroContext { period: Period; draftTool: DraftTool; sources: Source[]; previousPromise?: string; targetPath: string; emptySections?: string[]; areaMap: Record<string, Area[]>; birthday?: string }
  export interface Session { id: string; periodKey: string; period: Period; agentSessionId?: string; status: 'asking'|'drafted'|'saved'; questionsAsked: number; lastQuestions?: string[]; draft?: Draft; createdAt: string; updatedAt: string }
  export interface Reply { sessionId: string; state: 'asking'|'drafted'|'saved'|'conflict'; display: string }
  // src/config.ts
  export interface Config { vaultPath: string; stateDir: string; model: string; bind: string; port: number; birthday: string; today?: string }
  export function loadConfig(env?: NodeJS.ProcessEnv): Config
  ```

- [ ] **Step 1:** `git init retro`, `npm init -y`, `"type": "module"`. Install `@anthropic-ai/claude-agent-sdk @modelcontextprotocol/sdk zod` and dev `typescript vitest @types/node tsx`. Scripts: `test: vitest run`, `build: tsc`, `start: node dist/server.js`, `eval: tsx eval/run.ts`. Copy the spec and this plan into `docs/`.
- [ ] **Step 2: Write the failing test** `test/config.test.ts`
  ```ts
  test('defaults', () => {
    const c = loadConfig({ RETRO_VAULT: '/v', RETRO_BIND: '100.64.0.5' });
    expect(c).toMatchObject({ vaultPath: '/v', model: 'claude-opus-5-5', bind: '100.64.0.5', port: 8787 });
    expect(c.stateDir).toMatch(/\.retro\/sessions$/);
  });
  test('requires RETRO_VAULT', () => expect(() => loadConfig({ RETRO_BIND: '100.64.0.5' })).toThrow(/RETRO_VAULT/));
  test('rejects public bind', () => expect(() => loadConfig({ RETRO_VAULT: '/v', RETRO_BIND: '0.0.0.0' })).toThrow(/RETRO_BIND/));
  test('RETRO_TODAY override', () => expect(loadConfig({ RETRO_VAULT: '/v', RETRO_BIND: '127.0.0.1', RETRO_TODAY: '2026-11-02' }).today).toBe('2026-11-02'));
  ```
- [ ] **Step 3:** Run `npx vitest run test/config.test.ts` → FAIL (module not found).
- [ ] **Step 4:** Implement `src/types.ts` exactly as above and `loadConfig`. Env names: `RETRO_VAULT`, `RETRO_STATE_DIR`, `RETRO_MODEL`, `RETRO_BIND`(필수, 기본값 없음, `0.0.0.0`/`::` 거부), `RETRO_PORT`(기본 8787), `RETRO_BIRTHDAY`(필수, `YYYY-MM-DD`), `RETRO_TODAY`.
- [ ] **Step 5:** Run → PASS. Commit `chore: 저장소 뼈대와 설정`.

---

### Task 2: 기간 해석

**Files:**
- Create: `src/period.ts`
- Test: `test/period.test.ts`

**Interfaces:**
- Consumes: `Period` (Task 1)
- Produces: `parsePeriod(text: string, today: string, birthday: string): Period` (해석 불가 시 `PeriodParseError` throw, 메시지에 예시 문장 나열), `koreanAge(n: number): string`

규칙: 주는 월~금, `key`는 `kind:start`. "이번 주"·"지난주"·"이번 달"·"지난달"·"N월"(올해, 단 오늘보다 미래면 작년)·"N분기"·"지난 분기"·"올해"·"작년"·"YYYY년"·"생일"(가장 최근 생일 ≤ today 기준으로, 그 직전 생일부터 이번 생일 전날까지)·"인생"/"여태"/"살아온"(start = 생년월일, end today). 아래 테스트의 생년월일은 가상의 `1987-03-14`다.

- [ ] **Step 1: Write the failing tests**
  ```ts
  const T = '2026-12-13'; // 일요일
  test('이번 주 on Sunday', () => expect(parsePeriod('이번 주 회고 해줘', T)).toMatchObject({ kind: 'week', start: '2026-12-07', end: '2026-12-11', key: 'week:2026-12-07' }));
  test('지난주', () => expect(parsePeriod('지난주', T)).toMatchObject({ start: '2026-11-30', end: '2026-12-04' }));
  test('N월 in future → last year', () => expect(parsePeriod('3월 회고', '2027-02-10')).toMatchObject({ kind: 'month', start: '2026-03-01', end: '2026-03-31' }));
  test('1분기', () => expect(parsePeriod('1분기', '2027-04-02')).toMatchObject({ kind: 'quarter', start: '2027-01-01', end: '2027-03-31', label: '2027년 1분기' }));
  test('올해', () => expect(parsePeriod('올해 회고', '2027-12-30')).toMatchObject({ kind: 'year', start: '2027-01-01', end: '2027-12-31' }));
  test('생일', () => expect(parsePeriod('생일 회고', '2028-03-15', B)).toMatchObject({ kind: 'birthday', start: '2027-03-14', end: '2028-03-13', label: '마흔하나' }));
  test('인생', () => expect(parsePeriod('여태 살아온 내 인생', T, B)).toMatchObject({ kind: 'life', start: '1987-03-14', end: T }));
  test('unparseable', () => expect(() => parsePeriod('그냥', T)).toThrow(/이번 주/));
  test('koreanAge', () => { expect(koreanAge(40)).toBe('마흔'); expect(koreanAge(41)).toBe('마흔하나'); expect(koreanAge(50)).toBe('쉰'); expect(koreanAge(59)).toBe('쉰아홉'); });
  ```
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. 날짜 계산은 UTC 기준 문자열 연산(`new Date(s + 'T00:00:00Z')`)으로 한다. 생일 label은 `koreanAge(이번 생일 연도 - 출생 연도)`.
- [ ] **Step 4:** Run → PASS. Commit `feat: 기간 해석`.

---

### Task 3: 볼트 읽기

**Files:**
- Create: `src/vault/markdown.ts`, `src/vault/read.ts`, `test/fixtures/vault/**`
- Test: `test/read.test.ts`, `test/markdown.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // markdown.ts
  export function extractSection(md: string, heading: string): string | undefined // heading은 '# 이번 주 돌아보기'처럼 # 포함, 다음 같은 수준 이상 제목 전까지
  export function isEmptyTemplateLine(line: string): boolean // /^- (\[ \] )?(\*\*[^*]+:\*\* ?|[^:]+: ?)?\s*$/
  export function labeledValue(section: string, label: string): string | undefined // '- **label:** value'의 value(공백 제거), 하위 들여쓴 줄 포함
  // read.ts
  export function readDailyNotes(vault: string, start: string, end: string): Source[] // Calendar/Days/YYYY-MM-DD.md, 없는 날은 건너뜀
  export function readLogEntries(vault: string, start: string, end: string): Source[] // Calendar/Logs/*.md 안 '#### [[YYYY-MM-DD]]' 항목, path는 '파일#날짜'
  export function readRecords(vault: string, start: string, end: string): Source[] // Calendar/Records/YYYY-MM-DD *.md 중 날짜가 범위 안
  export function readOldWeeklyNotes(vault: string): Source[] // Calendar/Days 중 YYYY-MM-DD 형식이 아닌 .md
  export function readAreaMap(vault: string): Record<string, Area[]> // Efforts/**.md의 frontmatter up에서 '♳ X' → Area, 키는 파일명(확장자 제외)
  export function readFile(vault: string, rel: string): Source | undefined
  ```
- Fixture 볼트(합성 내용): `Calendar/Days/2026-12-07.md`~`2026-12-11.md`(12-09 없음, 12-11은 새 금요일 형식), `2026-12-04.md`(옛 5항목 금요일, "다음 주 가장 중요한 결과물:** ABC-123 마무리"), `Calendar/Logs/📆 수영 레슨.md`(12-08, 11-20 항목), `Calendar/Records/2027-03-14 마흔 회고.md`(마흔 회고 노트 구조를 본뜬 가상의 합성본: Family 채움, Fitness 비어 있음, `[!question]` 콜아웃 있는 30대 선택), `Efforts/On/주 3회 수영 강습.md`(up ♳ Fitness), `Efforts/On/2027 연간 목표.md`, `Kit/Templates/dailynote.md`(실제 템플릿 복사), `Calendar/Days/2026-W17.md`.

- [ ] **Step 1: Write the failing tests**
  ```ts
  test('skips missing days', () => expect(readDailyNotes(V, '2026-12-07', '2026-12-11').map(s => s.path)).toEqual(['Calendar/Days/2026-12-07.md','Calendar/Days/2026-12-08.md','Calendar/Days/2026-12-10.md','Calendar/Days/2026-12-11.md']));
  test('log entries in range', () => { const e = readLogEntries(V, '2026-12-07', '2026-12-11'); expect(e).toHaveLength(1); expect(e[0].path).toBe('Calendar/Logs/📆 수영 레슨.md#2026-12-08'); });
  test('area map', () => expect(readAreaMap(V)['주 3회 수영 강습']).toEqual(['Fitness']));
  test('old weekly notes', () => expect(readOldWeeklyNotes(V).map(s => s.path)).toEqual(['Calendar/Days/2026-W17.md']));
  test('labeledValue old label', () => expect(labeledValue(extractSection(read('Calendar/Days/2026-12-04.md'), '# 이번 주 돌아보기')!, '다음 주 가장 중요한 결과물')).toBe('ABC-123 마무리'));
  test('isEmptyTemplateLine', () => { expect(isEmptyTemplateLine('- **끝낸 것:** ')).toBe(true); expect(isEmptyTemplateLine('- 감사한 것: ')).toBe(true); expect(isEmptyTemplateLine('- [ ] ')).toBe(true); expect(isEmptyTemplateLine('- ')).toBe(true); expect(isEmptyTemplateLine('- 감사한 것: 다 뿌듯하다')).toBe(false); });
  ```
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (frontmatter는 `---` 블록의 `up:` 목록만 정규식으로 읽는다. YAML 라이브러리 불필요). **Step 4:** Run → PASS. **Step 5:** Commit `feat: 볼트 읽기`.

---

### Task 4: 기간별 컨텍스트 조립

**Files:**
- Create: `src/vault/context.ts`
- Test: `test/context.test.ts`

**Interfaces:**
- Consumes: Task 2 `Period`, Task 3 readers
- Produces: `buildContext(vault: string, period: Period, today: string, birthday: string): RetroContext`, `fortyPath(birthday: string): string` (`Calendar/Records/<출생 연도 + 40>-<MM-DD> 마흔 회고.md`), `GOALS_PATH = 'Efforts/On/2027 연간 목표.md'`, `fortyEmptySections(md: string): string[]` (빈 템플릿 줄이 있는 섹션의 제목 줄, `#` 포함 원문)

| kind | sources | draftTool | targetPath |
|---|---|---|---|
| week | 그 주 데일리노트 + Logs | weekly | `Calendar/Days/{금요일}.md` |
| month | 데일리노트 + Logs + 직전 달 Records 회고 | document | `Calendar/Records/{end} {YYYY}년 {M}월 회고.md` |
| quarter | 기간 내 Records + 데일리노트 + 목표 노트 + 직전 분기 회고 | document | `Calendar/Records/{end} {label} 회고.md` |
| year | 기간 내 Records + 금요일 노트들 + 목표 노트 + 옛 주간 노트 | document | `Calendar/Records/{YYYY}-12-31 {YYYY}년 회고.md` |
| birthday | 기간 내 Records + 금요일 노트들 + 직전 생일 회고(없으면 마흔 회고) | document | `Calendar/Records/{YYYY}-{생일 MM-DD} {label} 회고.md` |
| life | 마흔 회고 + 모든 Records + 옛 주간 노트 | 마흔 회고에 빈 섹션 있으면 forty, 없으면 document | forty면 `FORTY_PATH`, 아니면 `Calendar/Records/{today} 인생 회고.md` |

`previousPromise`는 week만: 직전 금요일 노트의 `# 이번 주 돌아보기`에서 `다음 주 가장 중요한 것` 또는 `다음 주 가장 중요한 결과물` 값. 모든 kind에 `areaMap = readAreaMap(vault)`.

- [ ] **Step 1: Write the failing tests**
  ```ts
  test('week context', () => {
    const c = buildContext(V, parsePeriod('이번 주', '2026-12-13'), '2026-12-13');
    expect(c).toMatchObject({ draftTool: 'weekly', targetPath: 'Calendar/Days/2026-12-11.md', previousPromise: 'ABC-123 마무리' });
    expect(c.sources.some(s => s.path.endsWith('#2026-12-08'))).toBe(true);
  });
  test('life uses forty note while it has empty sections', () => {
    const c = buildContext(V, parsePeriod('인생', '2026-12-13'), '2026-12-13');
    expect(c).toMatchObject({ draftTool: 'forty', targetPath: FORTY_PATH });
    expect(c.emptySections).toContain('## [[♳ Fitness]]');
    expect(c.emptySections).not.toContain('## [[♳ Family]]');
  });
  test('birthday target', () => expect(buildContext(V, parsePeriod('생일 회고', '2028-03-15', B), '2028-03-15', B).targetPath).toBe('Calendar/Records/2028-03-14 마흔하나 회고.md'));
  ```
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: 기간별 컨텍스트`.

---

### Task 5: 저장 (주간 · 문서 · 마흔)

**Files:**
- Create: `src/vault/write.ts`
- Test: `test/write.test.ts` (각 테스트는 fixture 볼트를 tmp 디렉터리로 복사해서 쓴다)

**Interfaces:**
- Consumes: Task 3 `extractSection`, `isEmptyTemplateLine`, `labeledValue`; Task 4 `RetroContext`
- Produces:
  ```ts
  export type SaveResult = { ok: true; path: string } | { ok: false; reason: 'filled'; fields: string[] };
  export function saveDraft(vault: string, ctx: RetroContext, draft: Draft, opts: { overwrite?: boolean; today: string }): SaveResult
  export function renderDailyFromTemplate(template: string, date: string): string // Templater 블록 제거 후 금요일이면 첫 번째 tR += 백틱 문자열, 아니면 두 번째
  ```

주간 저장 규칙: 저장 직전에 파일을 다시 읽는다. 라벨 매핑은 `done→끝낸 것`, `joy→즐거웠던 순간`, `regret→이번 주 후회한 말`, `nextFocus→다음 주 가장 중요한 것 | 다음 주 가장 중요한 결과물`. 노트에 있는 라벨만 채운다(옛 5항목 노트는 regret을 버린다). `done`은 라벨 줄을 비우고 그 아래 `\t- {Area}: a, b` 줄로 쓴다. Area 순서는 `AREAS` 순서를 따르고, 빈 Area는 쓰지 않는다. `# 이번 주 돌아보기`가 없으면 파일 끝에 새 4항목 섹션을 덧붙인다. 파일이 없으면 `renderDailyFromTemplate(Kit/Templates/dailynote.md)`로 만든다.

문서 저장 규칙: 파일이 이미 있으면 `filled`를 돌려준다(`overwrite`면 교체). frontmatter는 `up`에 `draft.areas`를 `"[[♳ {Area}]]"`로 쓰고 `created: {today}`를 넣는다.

마흔 저장 규칙: 각 `sections[i].heading` 섹션에서 `[!question]` 콜아웃 블록을 지우고, 빈 템플릿 줄들을 지운 첫 위치에 `body`를 넣는다. 다른 줄은 그대로 둔다. 저장 후 빈 섹션이 하나도 없으면 맨 위 `> [!tip] 쓰는 법` 블록도 지운다. 이미 빈 템플릿 줄이 없는 섹션을 받으면 `filled`.

- [ ] **Step 1: Write the failing tests**
  ```ts
  test('writes weekly fields on new-format Friday', () => {
    const r = saveDraft(tmp, weekCtx, { kind: 'weekly', done: { Figurehead: ['사이드 프로젝트 저장소'], Fitness: ['수영 2회'] }, joy: '동생이랑 카페', regret: '', nextFocus: 'ABC-123 QA' }, { today: '2026-12-11' });
    expect(r).toEqual({ ok: true, path: 'Calendar/Days/2026-12-11.md' });
    const s = extractSection(read(tmp, r.path), '# 이번 주 돌아보기')!;
    expect(s).toContain('- **끝낸 것:**\n\t- Figurehead: 사이드 프로젝트 저장소\n\t- Fitness: 수영 2회');
    expect(s).toContain('- **즐거웠던 순간:** 동생이랑 카페');
    expect(s).toContain('- **다음 주 가장 중요한 것:** ABC-123 QA');
  });
  test('keeps everything outside the section', () => { /* 저장 전후로 '# 이번 주 돌아보기' 앞부분(jira 블록 포함)이 바이트 단위로 같다 */ });
  test('old five-label note keeps its labels', () => { /* 2026-12-04 대상, '다음 주 가장 중요한 결과물:** X' 로 채워지고 '이번 주 후회한 말' 라벨은 생기지 않는다 */ });
  test('returns conflict when a target field is already filled', () => { /* 즐거웠던 순간을 미리 채운 노트 → { ok:false, reason:'filled', fields:['즐거웠던 순간'] }, 파일 변화 없음; overwrite:true면 ok */ });
  test('creates Friday note from template keeping empty 업무 line', () => {
    const r = saveDraft(tmp, ctxFor('2026-12-18'), weekly, { today: '2026-12-16' });
    const md = read(tmp, 'Calendar/Days/2026-12-18.md');
    expect(md).not.toContain('<%*');
    expect(extractSection(md, '## 업무')).toContain('- [ ] ');
    expect(md).toContain('# 이번 주 돌아보기');
  });
  test('document draft writes frontmatter up', () => { /* areas ['Fitness','Family'] → up 두 줄, Finance 없음 */ });
  test('forty fills only empty lines and drops question callout', () => { /* '## [[♳ Fitness]]' body 저장 → 그 섹션의 '> 잠자는 것' 인용줄 유지, '- 감사한 것: ' 빈 줄 사라짐, Family 섹션 불변, 다른 빈 섹션 남아 있으므로 [!tip] 유지 */ });
  test('forty removes tip when last empty section filled', () => { /* 빈 섹션 전부 채우는 draft → '[!tip] 쓰는 법' 없음 */ });
  ```
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: 회고 저장`.

---

### Task 6: 세션 저장소

**Files:**
- Create: `src/sessions.ts`
- Test: `test/sessions.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export class SessionStore {
    constructor(dir: string)
    create(period: Period): Session          // id = randomUUID(), status 'asking', questionsAsked 0
    get(id: string): Session | undefined
    findOpen(periodKey: string): Session | undefined // status !== 'saved' 중 updatedAt 최신
    save(s: Session): void                   // updatedAt 갱신, {dir}/{id}.json 원자적 쓰기(tmp 후 rename)
    listOpen(): Session[]
  }
  ```
- [ ] **Step 1: Write the failing tests:** `create→get` 왕복, `findOpen`은 saved 세션을 무시, 새 `SessionStore` 인스턴스로도 읽힘(재시작 후 이어하기).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: 세션 저장소`.

---

### Task 7: 에이전트 한 턴 실행

**Files:**
- Create: `src/agent/prompt.ts`, `src/agent/turn.ts`
- Test: `test/turn.test.ts`

**Interfaces:**
- Consumes: Task 1 types, `query`/`tool`/`createSdkMcpServer` from `@anthropic-ai/claude-agent-sdk`
- Produces:
  ```ts
  // prompt.ts
  export const SYSTEM_PROMPT: string
  export function firstMessage(ctx: RetroContext): string   // 기간 label, 대상, previousPromise, emptySections, areaMap, sources를 '<source path="...">' 블록으로
  // turn.ts
  export type TurnResult = { type: 'questions'; questions: string[] } | { type: 'draft'; draft: Draft };
  export type QueryFn = typeof import('@anthropic-ai/claude-agent-sdk').query;
  export function buildTools(ctx: RetroContext, session: Session, sink: { result?: TurnResult }): { server: ReturnType<typeof createSdkMcpServer>; tools: SdkMcpToolDefinition<any>[] } // 서버 이름 'retro'
  export async function runTurn(args: { ctx: RetroContext; session: Session; prompt: string; model: string; queryFn?: QueryFn }): Promise<{ result: TurnResult; agentSessionId: string }>
  ```

`SYSTEM_PROMPT`이 반드시 담을 규칙(문장은 구현자가 쓴다): 역할(6F 회고 인터뷰어), 영역 6개와 Finance 금지, 질문은 기록에서 출발하고 한 번에 1~3개, kind별 흐름(설계 문서 5절: 주간 4질문 순서, 월간 「10월 돌아보기」 구성, 분기 마일스톤+분기별 가족 체크(가족 점수), 1년·생일·인생은 영역별 감사·아쉬움·배움을 한두 영역씩), 1인칭 반말, 사실과 감정 분리(감정은 답에 있는 것만, 없으면 빈 문자열), 질문은 반드시 `ask_questions`로만 하고 호출 후 턴을 끝냄, 끝나면 해당 `submit_*` 도구 하나를 호출.

도구(`ctx.draftTool`에 맞는 submit 도구 하나만 등록):
- `ask_questions({ questions: z.array(z.string().min(1)).min(1).max(3) })`: weekly이고 `session.questionsAsked + n > 4`면 `isError` 결과로 거부한다("질문 한도 4개를 넘습니다. submit_weekly_draft를 호출하세요"). 아니면 `sink.result`를 채우고 `session.questionsAsked += n`.
- `submit_weekly_draft`(WeeklyDraft 필드, `done`의 키는 `z.enum(AREAS)`), `submit_document_draft({ markdown, areas })`, `submit_forty_sections({ sections })`: `sections[].heading`은 `ctx.emptySections` 안의 값만 허용한다.

`runTurn` 옵션: `{ model, systemPrompt: SYSTEM_PROMPT, resume: session.agentSessionId, mcpServers: { retro: server }, tools: [], allowedTools: ['mcp__retro__*'], settingSources: [], maxTurns: 10 }`. `tools: []`로 내장 파일·Bash 도구를 끈다. init 메시지의 `session_id`를 돌려준다. 결과 메시지가 error subtype이거나 `sink.result`가 비어 있으면 throw.

- [ ] **Step 1: Write the failing tests** (가짜 `queryFn`: 넘겨받은 `options.mcpServers.retro`의 도구 핸들러를 직접 호출한 뒤 `{type:'system',subtype:'init',session_id:'s1'}`와 `{type:'result',subtype:'success',...}`를 yield)
  ```ts
  test('questions come back via ask_questions', async () => { /* → { result: {type:'questions', questions:[...]}, agentSessionId:'s1' } */ });
  test('ask_questions rejects beyond weekly limit of 4', async () => { /* session.questionsAsked=3, 2개 요청 → 핸들러 isError, sink 비어 runTurn throw */ });
  test('passes resume and disables builtin tools', async () => { /* queryFn이 받은 options.resume === session.agentSessionId, options.tools 길이 0 */ });
  test('forty submit rejects unknown heading', async () => { /* emptySections에 없는 heading → isError */ });
  test('system prompt forbids Finance', () => expect(SYSTEM_PROMPT).toMatch(/Finance/));
  ```
- [ ] **Step 2:** FAIL. **Step 3:** Implement. 가짜 queryFn은 `buildTools`가 돌려준 `tools` 배열의 핸들러를 직접 호출한다. `runTurn`은 턴이 끝나면 `session.agentSessionId`를 init 메시지의 값으로 갱신해 돌려준다(저장은 Task 8 서비스가 한다). **Step 4:** PASS. **Step 5:** Commit `feat: 에이전트 턴 실행`.

---

### Task 8: 회고 서비스

**Files:**
- Create: `src/service.ts`
- Test: `test/service.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 4, 5, 6, 7
- Produces:
  ```ts
  export class RetroService {
    constructor(deps: { config: Config; store: SessionStore; runTurn: typeof runTurn; now?: () => string })
    start(periodText: string): Promise<Reply>
    answer(sessionId: string, answer: string): Promise<Reply>
    finish(sessionId: string, opts: { action: 'save'; overwrite?: boolean } | { action: 'revise'; request: string }): Promise<Reply>
    status(): string
  }
  export function renderPreview(draft: Draft): string
  ```

동작:
- `start`: `parsePeriod(text, config.today ?? now())`. `store.findOpen(key)`가 있으면 새 턴 없이 `lastQuestions` 또는 초안 미리보기를 다시 보여 준다. 없으면 세션을 만들고 `firstMessage(ctx)`로 턴을 실행한다.
- `answer`: `"사용자 답:\n" + answer`로 턴을 실행한다. 질문이면 `asking`, 초안이면 `drafted`를 돌려준다.
- `finish save`: `buildContext`를 다시 하고(파일 재읽기) `saveDraft`를 부른다. `filled`면 state `conflict`와 함께 "이미 채워진 칸: …. 덮어쓰려면 overwrite: true"를 보여 준다.
- `finish revise`: `"수정 요청:\n" + request`로 턴을 실행해 새 초안을 받는다.
- `display`: 질문이면 번호 목록. 초안이면 `renderPreview` 뒤에 "이대로 저장할까? 고칠 점을 말해 줘."를 붙인다.

- [ ] **Step 1: Write the failing tests** (가짜 `runTurn`)
  ```ts
  test('start resumes unfinished session for same period key', async () => { const a = await svc.start('이번 주'); const b = await svc.start('이번 주 회고'); expect(b.sessionId).toBe(a.sessionId); expect(fakeRun).toHaveBeenCalledTimes(1); });
  test('answer → draft → save writes vault', async () => { /* 질문 → 초안 → finish save → state 'saved', 금요일 노트에 joy 반영 */ });
  test('save before draft is rejected', async () => { /* asking 상태에서 finish save → throw /초안/ */ });
  test('conflict surfaces fields', async () => { /* 미리 채운 노트 → state 'conflict', display에 '즐거웠던 순간' */ });
  test('renderPreview weekly never shows Finance', () => expect(renderPreview(weeklyDraft)).not.toMatch(/Finance/));
  ```
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: 회고 서비스`.

---

### Task 9: MCP HTTP 서버

**Files:**
- Create: `src/server.ts`
- Test: `test/server.test.ts`

**Interfaces:**
- Consumes: Task 8 `RetroService`
- Produces: `createApp(service: RetroService): http.Server`(listen하지 않음), 진입점 `main()`에서 `config.bind:config.port`로 listen, 경로 `/mcp`

`McpServer`(`@modelcontextprotocol/sdk/server/mcp.js`)와 `StreamableHTTPServerTransport`(`@modelcontextprotocol/sdk/server/streamableHttp.js`, stateless 모드 `sessionIdGenerator: undefined`)를 쓴다. 정확한 API는 설치된 SDK의 README로 확인한다. 서버 `instructions`와 각 도구 설명에 중계 규칙을 넣는다: **"`display` 텍스트를 바꾸지 말고 그대로 사용자에게 보여 줄 것. 사용자의 답을 요약하거나 고치지 말고 그대로 `answer`에 넣을 것. 사용자가 초안을 승인하면 `retro_finish`의 action `save`, 고칠 점을 말하면 `revise`."** 도구 결과의 text는 `display`이고, 끝에 `\n\n(sessionId: …)`를 붙인다.

| 도구 | 입력 |
|---|---|
| `retro_start` | `{ period: string }` |
| `retro_answer` | `{ sessionId: string, answer: string }` |
| `retro_finish` | `{ sessionId: string, action: 'save'\|'revise', request?: string, overwrite?: boolean }` |
| `retro_status` | `{}` |

- [ ] **Step 1: Write the failing test:** 임시 포트에서 `createApp(fakeService)`를 listen한다. SDK의 `Client` + `StreamableHTTPClientTransport`로 접속해서 `listTools()` 이름 4개를 확인하고, `retro_start`의 설명에 "그대로"가 들어 있는지, `callTool('retro_start', {period:'이번 주'})` 결과 text가 fake display를 포함하는지 확인한다.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** `npm run build` 성공 확인. Commit `feat: MCP 서버`.

---

### Task 10: 평가 (실제 API 사용, opt-in)

**Files:**
- Create: `eval/run.ts`, `eval/cases/example-week.json`(가상의 공개 예시), `eval/README.md`. 실제 볼트에 맞춘 케이스는 `eval/cases.local/`(gitignore)에 둔다

**Interfaces:**
- Consumes: Task 8 `RetroService`(실제 `runTurn`)
- Case 형식: `{ "period": "2026년 10월", "today": "2026-11-02", "answers": ["...", "..."], "revise": null }`

동작: `RETRO_EVAL_VAULT`(실제 볼트의 **복사본** 경로, `RETRO_VAULT`나 `RETRO_EVAL_ORIGINAL`과 같으면 거부)로 서비스를 만든다. 답을 차례로 넣고 초안이 나오면 save한다. `eval/out/{case}.md`에 질문 목록, 초안, 저장된 파일 diff를 남긴다. 자동 검사:
- 주간 질문 총수 ≤ 4
- 결과 텍스트에 `Finance` 없음
- 모든 질문이 비어 있지 않음
- 대상 파일 외 볼트 파일 해시 불변
- 주간은 템플릿 라벨 유지

월간 결과는 사람이 그 달에 직접 쓴 월간 돌아보기와 비교한다.

- [ ] **Step 1:** Write cases (답은 그 기간 기록에 맞는 짧은 문장으로 작성).
- [ ] **Step 2:** Implement `eval/run.ts`.
- [ ] **Step 3:** **사용자 승인 후에만** 실행: `RETRO_EVAL_VAULT=/tmp/vault-copy npm run eval`. Expected: 모든 자동 검사 PASS, `eval/out/` 생성. 비용은 `SDKResultMessage.total_cost_usd` 합계를 출력해 보고한다.
- [ ] **Step 4:** Commit `test: 회고 평가 케이스` (`eval/out`은 커밋하지 않음).

---

### Task 11: VPS 배포와 연결 (사용자와 함께 수동 진행)

**Files:**
- Create: `deploy/retro.service`, `README.md`(설치·연결 절차)

- [ ] **Step 1:** systemd 유닛을 작성한다. `WorkingDirectory=/opt/retro`, `EnvironmentFile=/etc/retro.env`(`RETRO_VAULT`=VPS 볼트 경로, `RETRO_BIND`=VPS Tailscale IP, `ANTHROPIC_API_KEY`), `ExecStart=/usr/bin/node dist/server.js`, `Restart=on-failure`. Commit `chore: 배포 설정`.
- [ ] **Step 2 (VPS):** `git clone` → `npm ci && npm run build` → 유닛 설치 → `systemctl enable --now retro`. Expected: `systemctl status` active, `curl -s http://$TS_IP:8787/mcp`가 응답하고, `curl http://<공인IP>:8787/mcp`는 연결이 거부된다.
- [ ] **Step 3 (VPS Hermes):** `~/.hermes/config.yaml`의 `mcp_servers`에 `retro: { url: "http://$TS_IP:8787/mcp" }`를 추가하고 게이트웨이를 재시작한다. Slack에서 "이번 주 회고 해줘" → 질문이 그대로 표시되는지 확인한다.
- [ ] **Step 4 (Mac):** `claude mcp add --transport http --scope user retro http://<vps-tailscale-name>:8787/mcp`. 터미널에서 같은 주 회고를 부르면 Slack에서 시작한 세션이 이어지는지 확인한다(Review Focus 1).
- [ ] **Step 5:** 실제로 이번 주 회고를 한 번 끝까지 저장하고, Mac의 금요일 노트에 Obsidian Sync로 반영되는지 확인한다.
