# ☕ 첨단겨자씨교회 선교카페 주문 · POS · 전광판

<p align="center">
  <img src="./public/chiikawa/chiikawa.png" width="85" alt="치이카와" />
  <img src="./public/chiikawa/hachiware.png" width="85" alt="하치와레" />
  <img src="./public/chiikawa/usagi.png" width="85" alt="우사기" />
  <img src="./public/chiikawa/momonga.png" width="85" alt="모몽가" />
  <img src="./public/chiikawa/shisa.png" width="85" alt="시사" />
</p>

<p align="center">
  <b>손님 스마트폰(QR)</b> · <b>4층 카운터 태블릿(POS)</b> · <b>2층 청년부실 TV(전광판)</b>가 실시간으로 연결되는 웹 카페 시스템
</p>

---

## 🗺️ 한눈에 보는 시스템 흐름

```mermaid
flowchart LR
  subgraph F2["📱 손님 & 2층 청년부실"]
    ORDER["/order<br/>손님 QR 주문"]
    BOARD["/board<br/>2층 청년부실 TV 전광판"]
  end

  subgraph DB["⚡ 실시간 서버"]
    SUPA[("Supabase<br/>Realtime DB")]
  end

  subgraph F4["☕ 4층 선교카페 카운터"]
    POS["/pos<br/>태블릿 통합 POS"]
    ADMIN["/admin<br/>일일 정산"]
  end

  ORDER -- "1. QR 주문 접수" --> SUPA
  SUPA -- "2. 띵~띵~ 음성 알림" --> POS
  POS -- "3. 제조 시작 / 픽업 호출" --> SUPA
  SUPA -- "4. 오르골 벨소리 & 치이카와 알림" --> BOARD
  SUPA -- "5. 내 폰에서도 완료 확인" --> ORDER
  POS -- "6. 전달 완료 집계" --> ADMIN
```

---

## 🖥️ 화면 구성 (4개 주소)

| 주소 | 어디서 쓰나요? | 핵심 포인트 |
| :--- | :--- | :--- |
| **`/order`** | 📱 **손님 스마트폰** | • ICE / HOT 수량 한 번에 동시 담기<br/>• 계좌이체(원클릭 복사) / 현금 / 쿠폰 결제 |
| **`/pos`** | 📋 **4층 카운터 태블릿** | • 새 주문 시 *"주문이 들어왔어요"* 음성 반복 알림<br/>• 제조할 음료 총잔수 요약 & 실수 방지 `1.1초 꾹 눌러 취소` |
| **`/board`** | 📺 **2층 청년부실 TV** | • 제조 중(`오~!! 👀`) / 완료(`가져가세요~ 👋`) 치이카와 리액션<br/>• 크리스마스 벨소리 3종 (`🎄오르골` · `🔔핸드벨` · `✨윈터하프`) |
| **`/admin`** | 📊 **운영진 정산 화면** | • PIN(`1234`) 잠금 · 계좌이체/현금/쿠폰 자동 정산 & QR 리포트 |

---

## 🔄 주문 상태 변화

```mermaid
stateDiagram-v2
  [*] --> 접수대기: 손님 QR 주문 (/order)
  [*] --> 제조중: 카운터 현장 주문 (/pos)
  접수대기 --> 제조중: POS [제조] 터치 (TV에 '오~!! 👀' 표시)
  제조중 --> 픽업대기: POS [호출] 터치 (TV 벨소리 + '가져가세요 👋')
  픽업대기 --> 전달완료: POS [완료] 터치 (매출 정산 반영)
```

---

## 🚀 바로 실행하기

```bash
npm install
npm run dev
```

- 브라우저에서 `http://localhost:3000` 접속
- `.env.local`에 Supabase 키를 넣으면 실시간 연동되며, 설정 전에도 브라우저 탭끼리 바로 테스트됩니다.
