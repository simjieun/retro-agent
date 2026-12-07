# retro

6F 회고를 대화형 MCP 서버로 돌리는 도구. 질문 → 초안 → 저장 흐름으로 Obsidian 볼트의 주간·월간 회고 노트를 채운다. 볼트는 **사용자가 확인한 초안만** 쓴다.

## 요구 사항

- Node.js 22 이상
- Tailscale (VPS 배포 시 서버는 Tailscale IP에만 bind)
- `ANTHROPIC_API_KEY`

## 환경 변수

| 이름 | 필수 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `RETRO_VAULT` | 예 | - | 회고를 저장할 Obsidian 볼트 경로 |
| `RETRO_BIND` | 예 | - | bind할 IP. VPS에서는 Tailscale IP. 루프백(`127.0.0.0/8`, `::1`)과 Tailscale(`100.64.0.0/10`, `fd7a:115c:a1e0::/48`) IP만 받고 나머지는 거부한다 |
| `RETRO_BIRTHDAY` | 예 | - | 생년월일 (`YYYY-MM-DD`). 생일·인생 회고 기간, 한글 나이, 마흔 회고 노트 경로(`Calendar/Records/<출생 연도 + 40>-<MM-DD> 마흔 회고.md`)를 정한다 |
| `RETRO_PORT` | 아니오 | `8787` | 포트 |
| `RETRO_STATE_DIR` | 아니오 | `~/.retro/sessions` | 세션 상태 저장 폴더 |
| `RETRO_MODEL` | 아니오 | `claude-opus-5-5` | 인터뷰에 쓸 모델 |
| `RETRO_TODAY` | 아니오 | - | 테스트용 오늘 날짜 (`YYYY-MM-DD`) |
| `TZ` | 아니오 | - | '오늘'은 항상 Asia/Seoul 기준으로 계산한다. systemd 유닛은 로그 시각도 맞추려고 `Environment=TZ=Asia/Seoul`을 둔다 |
| `ANTHROPIC_API_KEY` | 예 | - | API 키. VPS에서는 `/etc/retro.env`에만 둔다 |

## 엔드포인트와 도구

- 서버는 `POST /mcp`(Streamable HTTP, stateless)만 받는다. `GET /mcp`는 405, 그 외 경로는 404.
- MCP 도구: `retro_start`, `retro_answer`, `retro_finish`(action `save` 또는 `revise`), `retro_status`.

## 로컬 개발

```bash
npm ci
npm run build      # tsc → dist/
npm test           # vitest run (API 호출 없음)
RETRO_VAULT=/path/to/vault-copy RETRO_BIND=127.0.0.1 RETRO_BIRTHDAY=YYYY-MM-DD npm start
```

실제 API로 끝까지 도는 평가(`npm run eval`)는 **API 비용이 든다.** 원본 볼트가 아닌 복사본에서 돌린다. 자세한 절차는 [eval/README.md](eval/README.md)를 본다.

## VPS 설치

1. 저장소 클론: `git clone <repo> /opt/retro && cd /opt/retro`
2. 빌드: `npm ci && npm run build`
3. 환경 파일 작성 후 권한 제한:
   ```bash
   sudo install -m 600 /dev/null /etc/retro.env
   sudo tee /etc/retro.env >/dev/null <<'EOF'
   RETRO_VAULT=/home/<계정>/vault
   RETRO_BIND=<VPS Tailscale IP>
   RETRO_BIRTHDAY=<YYYY-MM-DD>
   ANTHROPIC_API_KEY=<키>
   EOF
   ```
4. 유닛 설치: `deploy/retro.service`의 `User=`를 볼트를 동기화하는 계정으로 고친 뒤 복사한다.
   ```bash
   sudo cp deploy/retro.service /etc/systemd/system/retro.service
   sudo systemctl daemon-reload
   ```
5. 실행: `sudo systemctl enable --now retro`
6. 확인:
   ```bash
   systemctl status retro --no-pager                              # active (running)
   TS_IP=<VPS Tailscale IP>
   curl -s -o /dev/null -w '%{http_code}' http://$TS_IP:8787/mcp   # 405 이면 서버 정상
   curl --max-time 5 http://<공인IP>:8787/mcp                      # 연결 거부되어야 함
   ```

## 연결

**Hermes (VPS)**: `~/.hermes/config.yaml`의 `mcp_servers`에 추가하고 게이트웨이를 재시작한다.

```yaml
mcp_servers:
  retro:
    url: "http://$TS_IP:8787/mcp"   # $TS_IP 자리에 VPS Tailscale IP를 직접 적는다
```

**Claude Code (Mac)**:

```bash
claude mcp add --transport http --scope user retro http://<vps-tailscale-name>:8787/mcp
```

## 끝까지 확인 (Steps 3–5)

1. Slack에서 Hermes에게 "이번 주 회고 해줘"라고 요청한다. 질문이 그대로 표시되는지 확인한다.
2. Mac 터미널에서 같은 주 회고를 부른다. Slack에서 시작한 세션이 이어지는지 확인한다.
3. 회고를 끝까지 진행해 저장한다. 금요일 노트에 내용이 들어갔는지 확인하고, Obsidian Sync로 Mac에도 반영되는지 본다.

## 보안

- 접근은 Tailscale 네트워크로만 한다. 공인 IP에는 포트를 열지 않는다.
- API 키는 `/etc/retro.env`(권한 600)에만 두고 저장소에 커밋하지 않는다. `.env`는 `.gitignore`에 있다.
- 볼트는 사용자가 초안을 확인(`save`)한 뒤에만 쓴다. 확인 전에는 파일을 건드리지 않는다.
