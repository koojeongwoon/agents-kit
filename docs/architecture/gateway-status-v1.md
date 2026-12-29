# 회사 도구 연결 점검 v1

Agent Kit 홈의 **회사 연결 점검**이나 `node bin/cli.js gateway-status`로 실행한다. 공통 설정을 읽는 진단이다. 설정을 배포하거나 회사 계정에 로그인하지 않는다. 개인용 자원 관리는 점검 없이 계속 사용할 수 있다.

## 읽는 정보

- 로컬 서버는 세션 토큰이 있는 `POST /api/gateway/status`만 받는다. 대상 URL, 헤더, 명령, 로컬 경로나 쿼리 입력은 허용하지 않는다. CLI도 추가 인자를 받지 않는다.
- 사용자가 실행할 때만 `https://tools-gateway.lynply.com/.well-known/oauth-protected-resource/mcp`에서 공개 정보를 읽는다. 사용자 설정에 적힌 주소를 호출하지 않는다. 쿠키·인증 헤더·설정값은 보내지 않는다. 리다이렉트를 따르지 않으며 4초와 16 KiB를 상한으로 둔다.
- 응답의 `resource`는 `https://tools-gateway.lynply.com/mcp`여야 한다. `tools_gateway`에 `schema_version=1`, `connection_id=tools-gateway`, `device_proof=unsupported`, `authorization=per_request`가 있을 때만 `recognized`로 표시한다. 이때 Gateway에서 본인 권한과 차단 이력을 열 수 있다. 브라우저 SSO는 Gateway가 처리한다.
- 공개 정보가 없는 이전 서버는 `unsupported`, 형식·대상 불일치는 `invalid`, 통신 실패는 `unavailable`이다. CLI 종료 코드 0은 공개 정보 확인만 의미한다. 나머지는 1이다. 사용자 및 기기 등록, 정책 적용과 승인 여부를 이 값으로 결정하지 않는다.

## Codex 설정 판정

| 관측 | 표시 | 다음 조치 |
|---|---|---|
| 검증된 CLI 빌드의 단일 출처 HTTP 설정에서 이름과 주소 일치 | matched | 실제 사용 권한은 Gateway에서 확인 |
| 같은 이름에 다른 URL 또는 명령 | conflict | 사용자 설정을 보존하고 연결 소유자와 확인 |
| 해당 이름이 없거나 꺼짐 | missing / disabled | 배포 대상과 활성화 여부 확인 |
| 헤더 등 추가 옵션, 여러 출처, 플러그인 등 출처 불명 | unverified | 별도 검증 전까지 관리 연결로 승인하지 않음 |
| 확인되지 않은 빌드 또는 데스크톱 | detected / unverified | 설정 흔적과 실제 클라이언트 적용을 구분 |
| 오프라인 | 공개 정보 unavailable | 로컬 설정 판정만 참고하고 다시 조회 |

기존 LM1은 로컬 작업자 연결과 로컬 정책의 사전 검사만 설명한다. 이 점검은 데몬을 호출하지 않는다. 미등록·회수·최초 보고 대기 등은 IAM과 서버의 근거가 없어 미확인으로 둔다. 기기 증명이 필수인 도구는 사용 불가다. 데스크톱이나 플러그인이 실제로 어떤 연결을 사용했는지 CLI 결과로 추정하지 않는다.

[격리된 실제 CLI 검사](../reconstruction/gateway-config-20261229.json)는 macOS arm64 빌드 하나에서 주소 일치·충돌, 설정 부재, 비활성화, 추가 인증 옵션, 프로젝트 비활성화 우선 적용을 확인했다. 재실행은 저장소 루트에서 `node scripts/client-verification/gateway-config-probe.mjs <검토한 CLI SHA-256>`을 사용한다. 임시 홈의 합성 설정으로만 시험하며 모델과 공급자 도구를 호출하지 않는다. 배포 권한이나 데스크톱 지원 근거로 사용하지 않는다.
