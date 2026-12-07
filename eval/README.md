# 회고 평가 (eval)

실제 Claude API를 호출해 회고 흐름(질문 -> 초안 -> 저장)을 끝까지 돌려 보는 평가야. **돈이 든다.** 기본 테스트(`npm test`)에는 포함되지 않고, 직접 실행할 때만 돈다.

## 1. 볼트 복사본 만들기

원본 볼트에는 절대 쓰지 않는다. 복사본을 만들어서 쓴다. `RETRO_EVAL_VAULT`가 아래 경로 중 하나를 가리키면 실행을 거부한다.

- `RETRO_VAULT`: 서버가 쓰는 볼트 경로(설정돼 있으면)
- `RETRO_EVAL_ORIGINAL` (선택): 원본 볼트 경로. `RETRO_VAULT`를 설정하지 않은 셸에서 돌릴 때 이걸로 원본을 막는다.

```bash
rsync -a --exclude .obsidian ~/vault/ /tmp/vault-copy/
```

## 2. 실행

```bash
RETRO_EVAL_VAULT=/tmp/vault-copy RETRO_EVAL_ORIGINAL=~/vault RETRO_BIRTHDAY=YYYY-MM-DD ANTHROPIC_API_KEY=... npm run eval
```

특정 케이스만 돌리려면 파일명 일부를 넘긴다: `npm run eval -- month`

- `RETRO_BIRTHDAY`(필수, `YYYY-MM-DD`)는 서버와 같다. 생일·인생 기간과 마흔 회고 노트 경로를 정한다.
- 케이스 파일 형식: `{ period, today, answers, revise }`
- 케이스 폴더: `eval/cases.local/`이 있으면 그 안의 `*.json`을, 없으면 `eval/cases/*.json`을 돈다.
  - `eval/cases/`에는 가상의 예시(`example-week.json`)만 있다. 저장소에 올라가는 공개 예시다.
  - 실제 볼트 내용에 맞춘 케이스는 `eval/cases.local/`에 둔다. 개인 기록이 들어가므로 `.gitignore`로 제외한다.
- 세션 상태는 임시 폴더(`os.tmpdir()`)에 저장하고, 끝나면 지운다.
- 케이스마다 복사본 볼트에 실제로 저장하므로, 같은 복사본으로 다시 돌리면 이미 채워진 칸 때문에 충돌할 수 있다. 다시 돌릴 땐 복사본을 새로 만든다.
- 마지막에 `SDKResultMessage.total_cost_usd` 합계를 출력한다.

## 3. 자동 검사

각 검사는 PASS/FAIL로 찍히고, FAIL이 하나라도 있으면 종료 코드가 0이 아니다.

- 주간 질문 총수 <= 4
- 모든 질문이 비어 있지 않음
- 결과 텍스트(화면 출력, 저장 파일에 추가된 줄)에 `Finance` 없음
- 저장 대상 파일 외 볼트 파일 해시 불변 (`.obsidian/`, `.trash/` 제외)
- 주간: 템플릿 라벨(끝낸 것 / 즐거웠던 순간 / 이번 주 후회한 말 / 다음 주 가장 중요한 것) 유지. 저장 전 노트 기준이다: 저장 전 노트에 있던 라벨만 남았는지 보고(저장 전 노트가 없으면 4개 모두), 저장 후 노트에 라벨이 하나도 없으면 FAIL이다. 레거시 '다음 주 가장 중요한 결과물'은 '다음 주 가장 중요한 것'으로 친다.
- 턴 상한(10) 이내 초안 도달, 저장 충돌 없음

## 4. 결과 확인

`eval/out/{케이스}.md`에 턴별 질문과 답, 최종 초안, 저장된 파일의 before/after와 변경 줄이 남는다(git에는 올리지 않음).

월간 결과는 자동 검사로 품질을 판단할 수 없다. 그 달에 사용자가 직접 쓴 월간 돌아보기(예: 「10월 돌아보기」)와 **사람이 직접 비교**한다.
