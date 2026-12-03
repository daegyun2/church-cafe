# ☕ 첨단겨자씨교회 라오카페 스마트 주문 · POS · 전광판

<p align="center">
  <img src="./public/chiikawa/chiikawa.png" width="85" alt="치이카와" />
  <img src="./public/chiikawa/hachiware.png" width="85" alt="하치와레" />
  <img src="./public/chiikawa/usagi.png" width="85" alt="우사기" />
  <img src="./public/chiikawa/momonga.png" width="85" alt="모몽가" />
  <img src="./public/chiikawa/shisa.png" width="85" alt="시사" />
</p>

<p align="center">
  <b>손님 스마트폰(QR)</b> · <b>4층 라오카페 카운터 태블릿(POS)</b> · <b>2층 청년부실 TV(전광판)</b> · <b>운영진 정산 대시보드</b>가<br/>
  <b>유지비 0원(Vercel Hobby + Supabase Free)</b>으로 실시간 연동되는 보안 강화형 교회 카페 웹 시스템입니다.
</p>

---

## 🗺️ 한눈에 보는 시스템 및 보안 아키텍처

```mermaid
flowchart LR
  subgraph Client["📱 브라우저 화면"]
    ORDER["/order<br/>손님 QR 주문 + Web Push"]
    BOARD["/board<br/>2층 TV 전광판 (이름 마스킹)"]
    POS["/pos<br/>4층 카운터 태블릿 POS"]
    ADMIN["/admin<br/>운영진 정산 (60일 이력)"]
  end

  subgraph Server["🛡️ Next.js 서버 API (Vercel)"]
    PUB["/api/public/*<br/>공개 설정 · 대기열 · 전광판"]
    GUEST["/api/orders* · /api/push/subscribe<br/>guest_access_token 소유권 검증"]
    ADMAPI["/api/admin/* · /api/push/send<br/>HttpOnly 세션 쿠키 검증"]
    CRON["/api/keep-alive<br/>CRON_SECRET 인증"]
  end

  subgraph DB["🗄️ Supabase PostgreSQL (RLS 잠금)"]
    SIG[("realtime_signals<br/>SELECT 전용 · 개인정보 0%")]
    LOCKED[("orders · order_items · cafe_settings<br/>push_subscriptions · login_attempts<br/>anon 차단 · service_role 전용")]
  end

  ORDER --> PUB
  ORDER --> GUEST
  BOARD --> PUB
  POS --> ADMAPI
  ADMIN --> ADMAPI
  Client -. "⚡ 실시간 변경 신호 (0.3초)" .-> SIG
  PUB --> LOCKED
  GUEST --> LOCKED
  ADMAPI --> LOCKED
  CRON --> LOCKED
  LOCKED -. "DB Trigger" .-> SIG
```

---

## 🖥️ 화면 구성 (4개 주소)

| 주소 | 사용 위치 | 핵심 기능 |
| :--- | :--- | :--- |
| **`/order`** | 📱 **손님 스마트폰** | • 딥 파인 그린 겨울 테마 + 3초 웰컴 스플래시 & 로컬 캐시로 초기 깜빡임 제거<br/>• 모달 없는 인라인 아코디언 **`ICE / HOT` `+ / -` 동시 수량 선택**<br/>• **무료 백그라운드 푸시 알림(Web Push + PWA)**: 화면을 끄거나 카톡을 봐도 완성 시 상단 팝업 수신<br/>• 계좌이체(코드 고정 잠금 계좌 원클릭 복사) / 현금 / 라오카페 쿠폰 결제<br/>• 타인 개인정보·주문 ID가 전혀 포함되지 않는 공개 대기열 & 토큰 기반 본인 주문 추적 |
| **`/pos`** | 📋 **4층 카운터 태블릿** | • 서버 `HttpOnly` 세션 쿠키 인증 (5회 연속 실패 시 5분 자동 차단)<br/>• 신규 주문 시 *"주문이 들어왔어요"* 음성 반복 알림 + 남은 제조 잔수 요약<br/>• 실수 방지 **`[수령완료 (꾹)]` 0.85초 길게 누르기 + 7초 즉시 되돌리기(Undo)** & `1.1초 꾹 눌러 취소`<br/>• 카운터 현장 직접 주문, 원자적 주문 수정, 토스 스타일 메뉴·카테고리·품절·주문마감 관리<br/>• **화면 꺼짐 방지(Wake Lock)** + 5초 백업 폴링 + 절전 복귀 시 즉시 재동기화 |
| **`/board`** | 📺 **2층 청년부실 TV** | • **성함 마스킹(`김*혜`)** 표시 *(현장 직접 주문 `현장 1번`은 그대로 표시)* · 전화번호/결제/매출 완전 비노출<br/>• 제조 중(`오~!! 👀`) / 완료(`가져가세요~ 👋`) **산타 치이카와 8종** 인터랙티브 애니메이션<br/>• 크리스마스 벨소리 3종 (`🎄오르골` · `🔔핸드벨` · `✨윈터하프`) & **화면 꺼짐 방지(Wake Lock)** |
| **`/admin`** | 📊 **운영진 정산 화면** | • POS 로그인 여부와 무관하게 **진입 시마다 4자리 PIN 서버 재인증**<br/>• 오늘 및 **최근 60일 과거 영업일(저번주·저저번주 등)** 일일 정산 아카이브<br/>• 결제수단별 매출 집계, 카카오톡 보고 텍스트 복사, **CSV 수식 인젝션 방어** 엑셀 다운로드<br/>• PIN 재확인 기반 당일 주문 기록 안전 초기화 (과거 정산 기록 보존) |

---

## 🔄 주문 상태 흐름

```mermaid
stateDiagram-v2
  [*] --> 접수대기: 손님 QR 주문 (/order, 매일 #1 초기화)
  [*] --> 제조중: 카운터 현장 주문 (/pos)
  접수대기 --> 제조중: POS [접수] 터치 (TV에 '오~!! 👀' 표시)
  제조중 --> 픽업대기: POS [호출] 터치 (TV 벨소리 + 손님 백그라운드 푸시 팝업)
  픽업대기 --> 전달완료: POS [수령완료 (꾹)] 0.85초 홀드 (7초 Undo 가능 · 정산 반영)
  접수대기 --> 취소됨: POS [취소 (꾹)] 1.1초 홀드
  제조중 --> 취소됨: POS [취소 (꾹)] 1.1초 홀드
```

---

## 🛡️ 보안 및 안정성 설계 요약

| 영역 | 적용 기술 및 방어 내용 |
| :--- | :--- |
| **관리자 인증 & Brute Force** | HMAC-SHA256 서명 `HttpOnly` 세션 쿠키(`SameSite=Lax`), Same-Origin 검사, `admin_pin` 및 마스터 비상 PIN(`MASTER_ADMIN_PIN`) 서버 전용 격리, DB 기반 **5회 실패 시 5분 차단** |
| **DB RLS 잠금 & 실시간성** | `orders`, `order_items`, `cafe_settings`, `push_subscriptions`, `admin_login_attempts`는 `anon` 전면 차단(`service_role` 서버 API 전용). 개인정보가 없는 3행짜리 `realtime_signals` 테이블 + DB 트리거로 실시간 반영 유지 |
| **IDOR & 개인정보 보호** | 주문 생성 시 48자 랜덤 `guest_access_token` 발급(본인 주문 조회·푸시 구독 시 서버 검증), `/order` 대기열에서 타인 UUID 제거, `/board` 성함 마스킹 및 전화번호·매출·결제정보 완전 제거 |
| **원자적 DB 트랜잭션 & 로직 방어** | `create_order_atomic` (KST 매일 `#1`번 초기화 락, `menu_id` 존재 및 DB 가격·품절 강제 검증, 수량 `1~30`·이름 `1~30자` 제한, `client_request_id` 중복 방지, IP 분당 속도 제한) & `update_order_details_atomic` (행 잠금 단일 트랜잭션 주문 수정) |
| **내부 API & 계좌·엑셀 보호** | `/api/push/send`(관리자 쿠키 + DB 실데이터 발송), `/api/push/subscribe`(소유권 토큰 + 공식 FCM/APNs/Mozilla/WNS 도메인 화이트리스트), `/api/keep-alive`(`CRON_SECRET` Bearer 검증), 입금 계좌 코드 고정 잠금(`LOCKED_BANK_ACCOUNT`), CSV 수식 인젝션 방어(`'` 접두사) |
| **HTTP 보안 헤더** | `next.config.ts`에 `Content-Security-Policy`(Next.js 및 Supabase HTTPS/`wss://*.supabase.co` 허용), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `HSTS` 적용 |

---

## 🧰 기술 스택 및 주요 구조

- **Framework**: Next.js 15 (App Router) · React 19 · TypeScript · Tailwind CSS
- **Database & Realtime**: Supabase (PostgreSQL, PL/pgSQL RPC, RLS, Realtime)
- **Notifications**: Web Push API (`web-push` + VAPID + Service Worker) · Web Audio API · SpeechSynthesis
- **Hosting & Keep-Alive**: Vercel (Hobby) + Vercel Cron (`/api/keep-alive`, 매일 1회 Supabase 7일 정지 방지)

```text
├── public/
│   ├── chiikawa/               # 산타 치이카와 8종 캐릭터 스프라이트
│   ├── manifest.json           # PWA 매니페스트 (iOS 홈 화면 추가 · 푸시 지원)
│   └── sw.js                   # 백그라운드 Web Push Service Worker
├── supabase/
│   └── schema.sql              # 테이블 · 트리거 · 원자적 RPC · RLS 잠금 통합 스키마
├── src/
│   ├── app/
│   │   ├── order/              # 손님 QR 모바일 주문
│   │   ├── pos/                # 4층 카운터 태블릿 POS
│   │   ├── board/              # 2층 TV 전광판 (이름 마스킹)
│   │   ├── admin/              # 운영진 정산 대시보드 (60일 이력 + CSV)
│   │   └── api/
│   │       ├── admin/          # 관리자 인증(login/logout/me/pin) · 주문 · 메뉴 · 설정 API
│   │       ├── public/         # 공개 설정 · 대기열 · 마스킹 전광판 API
│   │       ├── orders/         # 손님 QR 주문 생성 · 토큰 기반 본인 주문 추적 API
│   │       ├── push/           # Web Push 구독(토큰/도메인 검증) · 발송(관리자 전용) API
│   │       └── keep-alive/     # Supabase 일시정지 방지 크론 API (CRON_SECRET 검증)
│   ├── components/             # POS 관리·주문수정·취소 모달, 치이카와 TV 캔버스
│   └── lib/                    # supabaseAdmin, adminAuth, security, store, config, webPush, wakeLock
├── next.config.ts              # 보안 HTTP 헤더 및 CSP 설정
└── vercel.json                 # 매일 자정 keep-alive Cron 스케줄
```

---

## 🔑 환경 변수 설정 (`.env.local` 및 Vercel)

`.env.example`을 참고하여 로컬 `.env.local`과 Vercel **Project → Environments → Production**에 아래 9개 변수를 등록합니다.  
*(⚠️ 비밀 키에는 절대 `NEXT_PUBLIC_` 접두사를 붙이지 마세요. `.env.local`은 `.gitignore`로 Git 추적에서 제외되어 있습니다.)*

| 변수명 | 공개 여부 | 설명 |
| :--- | :---: | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | 공개 (`Config`) | Supabase 프로젝트 URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 공개 (`Config`) | Supabase `anon` 공개 키 (메뉴판 읽기 · `realtime_signals` 구독 전용) |
| `SUPABASE_SERVICE_ROLE_KEY` | **비밀 (`Secret`)** | Supabase `service_role` 키 (서버 API가 RLS 잠금 DB에 접근할 때만 사용) |
| `MASTER_ADMIN_PIN` | **비밀 (`Secret`)** | DB 비밀번호 분실 시 비상 해제용 서버 전용 4자리 PIN |
| `ADMIN_SESSION_SECRET` | **비밀 (`Secret`)** | `HttpOnly` 관리자 세션 쿠키 HMAC 서명용 32바이트 이상 랜덤 문자열 |
| `CRON_SECRET` | **비밀 (`Secret`)** | Vercel Cron(`/api/keep-alive`) 자동 인증용 32바이트 이상 랜덤 문자열 |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | 공개 (`Config`) | Web Push VAPID 공개 키 |
| `VAPID_PRIVATE_KEY` | **비밀 (`Secret`)** | Web Push VAPID 비밀 키 (서버 발송 전용) |
| `VAPID_SUBJECT` | 공개 (`Config`) | Web Push 연락용 식별자 (예: `mailto:cafe@church-mission.local`) |

---

## 🚀 로컬 실행 및 배포 방법

### 1. 로컬 실행
```bash
npm install
npm run dev
```
- 브라우저에서 `http://localhost:3000` 접속
- `.env.local` 미설정 시에도 브라우저 로컬 스토리지 기반 데모 모드로 테스트할 수 있습니다.

### 2. 프로덕션 배포 순서 (Vercel + Supabase)
1. **Vercel 환경 변수 등록**: 위 표의 9개 환경 변수를 Vercel `Production` 환경에 등록합니다.
2. **Vercel 배포**: GitHub `main` 브랜치에 푸시하여 자동 빌드·배포(`Ready`)를 확인합니다.
3. **Supabase 스키마 적용**: Supabase Dashboard → **SQL Editor**에서 [`supabase/schema.sql`](./supabase/schema.sql) 전체를 1회 실행합니다.

### 3. 주일 현장 운영 팁
- **QR 안내 문구**: 카카오톡 인앱 브라우저는 웹 푸시가 제한되므로 QR 안내판에 **"휴대폰 기본 카메라로 스캔해 주세요"** 안내를 권장합니다. (아이폰은 `공유(↑) → 홈 화면에 추가` 후 알림 허용 가능)
- **TV 전광판 알림음**: 주일 아침 `/board`를 켠 뒤 브라우저 오디오 자동재생 해제를 위해 **화면을 한 번 클릭**해 주세요.
- **안정적 네트워크**: 예배 직후 혼잡 시에도 끊김이 없도록 4층 POS 태블릿과 2층 TV는 가급적 손님용 Wi-Fi와 분리된 네트워크를 권장합니다.
