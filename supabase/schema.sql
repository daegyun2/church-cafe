-- ============================================================================
-- 교회 선교카페 웹 기반 주문 및 POS 시스템 - Supabase DB 스키마 및 초기 데이터
-- 실행 방법: Supabase Dashboard -> SQL Editor -> New Query 에 붙여넣고 Run 실행
-- ============================================================================

-- 1. UUID 확장 활성화
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 2. 카페 기본 설정 테이블 (cafe_settings)
-- POS 화면에서 관리자가 카페 이름, 입금 계좌번호, 예금주, 정산용 4자리 PIN 번호 및 카테고리 목록을 실시간 수정 가능
CREATE TABLE IF NOT EXISTS public.cafe_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  cafe_name TEXT NOT NULL DEFAULT '첨단겨자씨교회 선교카페',
  bank_name TEXT NOT NULL DEFAULT '카카오뱅크',
  account_number TEXT NOT NULL DEFAULT '3333-01-2345678',
  account_holder TEXT NOT NULL DEFAULT '첨단겨자씨교회 선교카페',
  admin_pin TEXT NOT NULL DEFAULT '1234',
  categories JSONB NOT NULL DEFAULT '[
    {"id": "coffee", "name": "커피 (Coffee)", "is_visible": true},
    {"id": "non-coffee", "name": "논커피 라떼", "is_visible": true},
    {"id": "tea-ade", "name": "티 & 에이드", "is_visible": true},
    {"id": "dessert", "name": "디저트", "is_visible": true}
  ]'::jsonb,
  is_qr_order_enabled BOOLEAN NOT NULL DEFAULT true,
  qr_pause_message TEXT NOT NULL DEFAULT '현재 예배 시간(또는 재료 준비 중)으로 모바일 QR 주문을 잠시 멈추었습니다. 잠시 후 다시 이용해 주세요!',
  allow_transfer BOOLEAN NOT NULL DEFAULT true,
  allow_cash BOOLEAN NOT NULL DEFAULT true,
  allow_coupon BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 기존 cafe_settings 테이블에 신규 컬럼들이 없는 경우 자동 추가
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'cafe_settings' AND column_name = 'categories'
  ) THEN
    ALTER TABLE public.cafe_settings ADD COLUMN categories JSONB NOT NULL DEFAULT '[
      {"id": "coffee", "name": "커피 (Coffee)", "is_visible": true},
      {"id": "non-coffee", "name": "논커피 라떼", "is_visible": true},
      {"id": "tea-ade", "name": "티 & 에이드", "is_visible": true},
      {"id": "dessert", "name": "디저트", "is_visible": true}
    ]'::jsonb;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'cafe_settings' AND column_name = 'is_qr_order_enabled'
  ) THEN
    ALTER TABLE public.cafe_settings ADD COLUMN is_qr_order_enabled BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE public.cafe_settings ADD COLUMN qr_pause_message TEXT NOT NULL DEFAULT '현재 예배 시간(또는 재료 준비 중)으로 모바일 QR 주문을 잠시 멈추었습니다. 잠시 후 다시 이용해 주세요!';
    ALTER TABLE public.cafe_settings ADD COLUMN allow_transfer BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE public.cafe_settings ADD COLUMN allow_cash BOOLEAN NOT NULL DEFAULT true;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'cafe_settings' AND column_name = 'allow_coupon'
  ) THEN
    ALTER TABLE public.cafe_settings ADD COLUMN allow_coupon BOOLEAN NOT NULL DEFAULT true;
  END IF;
END $$;

INSERT INTO public.cafe_settings (id, cafe_name, bank_name, account_number, account_holder, admin_pin)
VALUES ('default', '첨단겨자씨교회 선교카페', '카카오뱅크', '3333-01-2345678', '첨단겨자씨교회 선교카페', '1234')
ON CONFLICT (id) DO NOTHING;

-- 3. 메뉴 테이블 (menus)
-- category는 관리자가 자유롭게 추가/삭제할 수 있도록 고정 CHECK 제약을 두지 않음
CREATE TABLE IF NOT EXISTS public.menus (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0),
  has_temp_option BOOLEAN NOT NULL DEFAULT true,
  default_temp TEXT NOT NULL DEFAULT 'ICE' CHECK (default_temp IN ('HOT', 'ICE', 'NONE')),
  is_sold_out BOOLEAN NOT NULL DEFAULT false,
  is_new BOOLEAN NOT NULL DEFAULT false,
  is_visible BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 기존 menus 테이블에 고정 카테고리 CHECK 제약이 있다면 제거 (자유로운 카테고리 추가 허용)
ALTER TABLE public.menus DROP CONSTRAINT IF EXISTS menus_category_check;

-- 4. 주문 마스터 테이블 (orders)
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_number SERIAL,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('transfer', 'cash', 'coupon')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'preparing', 'ready', 'completed', 'cancelled')),
  order_source TEXT NOT NULL DEFAULT 'qr' CHECK (order_source IN ('qr', 'pos')),
  total_amount INTEGER NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

-- 기존 테이블에 대한 마이그레이션 안전 스크립트
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'phone_last4'
  ) THEN
    ALTER TABLE public.orders RENAME COLUMN phone_last4 TO phone;
  END IF;

  ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_phone_last4_check;
  ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
  ALTER TABLE public.orders ADD CONSTRAINT orders_payment_method_check
    CHECK (payment_method IN ('transfer', 'cash', 'coupon'));
  ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_status_check;
  ALTER TABLE public.orders ADD CONSTRAINT orders_status_check
    CHECK (status IN ('pending', 'preparing', 'ready', 'completed', 'cancelled'));

  -- 더블 클릭 / 네트워크 재시도 중복 주문 방지용 Idempotency Key 컬럼 추가
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'client_request_id'
  ) THEN
    ALTER TABLE public.orders ADD COLUMN client_request_id TEXT;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client_request_id
  ON public.orders(client_request_id)
  WHERE client_request_id IS NOT NULL;

-- ============================================================================
-- 4-1. 원자적(Atomic) 주문 생성 RPC 함수 (트랜잭션 + 매일 #1번 순번 초기화 + 서버 가격/품절 검증 + 중복 방지)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_order_atomic(
  p_customer_name TEXT,
  p_phone TEXT,
  p_payment_method TEXT,
  p_order_source TEXT,
  p_items JSONB,
  p_client_request_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_existing_id UUID;
  v_existing_num INTEGER;
  v_kst_today_date DATE;
  v_kst_start_utc TIMESTAMPTZ;
  v_lock_key BIGINT;
  v_next_order_number INTEGER;
  v_initial_status TEXT;
  v_order_id UUID;
  v_total_amount INTEGER := 0;
  v_item JSONB;
  v_menu_id UUID;
  v_menu_rec RECORD;
  v_qty INTEGER;
  v_unit_price INTEGER;
  v_menu_name TEXT;
  v_temp_option TEXT;
  v_subtotal INTEGER;
  v_qr_enabled BOOLEAN;
BEGIN
  -- 1) Idempotency 체크: 동일한 client_request_id가 이미 접수된 경우 중복 생성 없이 기존 주문 반환
  IF p_client_request_id IS NOT NULL AND length(trim(p_client_request_id)) > 0 THEN
    SELECT id, order_number INTO v_existing_id, v_existing_num
    FROM public.orders
    WHERE client_request_id = trim(p_client_request_id)
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'id', v_existing_id,
        'order_number', v_existing_num,
        'deduplicated', true
      );
    END IF;
  END IF;

  -- 2) 모바일 QR 주문인 경우 현재 주문 열림 상태인지 최종 검증
  IF p_order_source = 'qr' THEN
    SELECT is_qr_order_enabled INTO v_qr_enabled
    FROM public.cafe_settings
    WHERE id = 'default'
    LIMIT 1;

    IF v_qr_enabled = false THEN
      RAISE EXCEPTION 'QR_ORDER_PAUSED:현재 모바일 주문이 마감되었습니다.';
    END IF;
  END IF;

  -- 3) 주문 품목 유효성 검증
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_ITEMS:주문할 메뉴가 없습니다.';
  END IF;

  -- 4) KST(한국 시간) 기준 오늘 자정 계산 + 동시 주문 순번 충돌 방지용 트랜잭션 락
  v_kst_today_date := (NOW() AT TIME ZONE 'Asia/Seoul')::DATE;
  v_kst_start_utc := (v_kst_today_date::TIMESTAMP AT TIME ZONE 'Asia/Seoul');
  v_lock_key := ('x' || substr(md5('church-cafe-seq-' || v_kst_today_date::TEXT), 1, 15))::BIT(60)::BIGINT;
  PERFORM pg_advisory_xact_lock(v_lock_key);

  -- 매일 00:00(KST) 기준 #1번부터 새로 시작하는 일일 주문번호 발급
  SELECT COALESCE(MAX(order_number), 0) + 1
  INTO v_next_order_number
  FROM public.orders
  WHERE created_at >= v_kst_start_utc;

  v_initial_status := CASE WHEN p_order_source = 'pos' THEN 'preparing' ELSE 'pending' END;

  -- 5) 주문 마스터 임시 생성 (품목 검증 및 진짜 가격 합산 후 total_amount 확정)
  INSERT INTO public.orders (
    order_number,
    customer_name,
    phone,
    payment_method,
    status,
    order_source,
    total_amount,
    client_request_id
  )
  VALUES (
    v_next_order_number,
    trim(p_customer_name),
    trim(p_phone),
    p_payment_method,
    v_initial_status,
    p_order_source,
    0,
    NULLIF(trim(COALESCE(p_client_request_id, '')), '')
  )
  RETURNING id INTO v_order_id;

  -- 6) 각 품목별 서버 측 품절 여부 검증 & DB 기준 진짜 가격 재계산
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := GREATEST(1, COALESCE((v_item->>'quantity')::INTEGER, 1));
    v_temp_option := COALESCE(NULLIF(v_item->>'temp_option', ''), 'ICE');
    v_menu_name := COALESCE(v_item->>'menu_name', '메뉴');
    v_unit_price := GREATEST(0, COALESCE((v_item->>'unit_price')::INTEGER, 0));
    v_menu_id := NULL;

    IF NULLIF(v_item->>'menu_id', '') IS NOT NULL THEN
      BEGIN
        v_menu_id := (v_item->>'menu_id')::UUID;
      EXCEPTION WHEN OTHERS THEN
        v_menu_id := NULL;
      END;
    END IF;

    IF v_menu_id IS NOT NULL THEN
      SELECT id, name, price, is_sold_out, is_visible
      INTO v_menu_rec
      FROM public.menus
      WHERE id = v_menu_id;

      IF FOUND THEN
        IF v_menu_rec.is_sold_out = true OR v_menu_rec.is_visible = false THEN
          RAISE EXCEPTION 'SOLD_OUT:%', v_menu_rec.name;
        END IF;
        -- 클라이언트 조작 방지: 반드시 DB의 메뉴 가격과 이름 사용
        v_unit_price := v_menu_rec.price;
        v_menu_name := v_menu_rec.name;
      END IF;
    END IF;

    v_subtotal := v_unit_price * v_qty;
    v_total_amount := v_total_amount + v_subtotal;

    INSERT INTO public.order_items (
      order_id,
      menu_id,
      menu_name,
      temp_option,
      quantity,
      unit_price,
      subtotal
    )
    VALUES (
      v_order_id,
      v_menu_id,
      v_menu_name,
      v_temp_option,
      v_qty,
      v_unit_price,
      v_subtotal
    );
  END LOOP;

  -- 7) 최종 검증된 총액 반영
  UPDATE public.orders
  SET total_amount = v_total_amount
  WHERE id = v_order_id;

  RETURN jsonb_build_object(
    'id', v_order_id,
    'order_number', v_next_order_number,
    'total_amount', v_total_amount,
    'deduplicated', false
  );
END;
$$;

-- ============================================================================
-- 4-2. 손님 스마트폰 백그라운드 Web Push 구독 테이블 (push_subscriptions)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_order_id
  ON public.push_subscriptions(order_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public access to push_subscriptions" ON public.push_subscriptions;
CREATE POLICY "Allow public access to push_subscriptions" ON public.push_subscriptions
  FOR ALL USING (true) WITH CHECK (true);

-- 5. 주문 상세 품목 테이블 (order_items)
CREATE TABLE IF NOT EXISTS public.order_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  menu_id UUID REFERENCES public.menus(id) ON DELETE SET NULL,
  menu_name TEXT NOT NULL,
  temp_option TEXT NOT NULL DEFAULT 'ICE' CHECK (temp_option IN ('HOT', 'ICE', 'NONE')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. 인덱스 생성
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON public.orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_menus_sort_order ON public.menus(sort_order ASC);

-- 7. RLS (Row Level Security) 설정
ALTER TABLE public.cafe_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menus ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public access to cafe_settings" ON public.cafe_settings;
CREATE POLICY "Allow public access to cafe_settings" ON public.cafe_settings
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public access to menus" ON public.menus;
CREATE POLICY "Allow public access to menus" ON public.menus
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public access to orders" ON public.orders;
CREATE POLICY "Allow public access to orders" ON public.orders
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public access to order_items" ON public.order_items;
CREATE POLICY "Allow public access to order_items" ON public.order_items
  FOR ALL USING (true) WITH CHECK (true);

-- 8. Supabase Realtime 활성화
ALTER TABLE public.cafe_settings REPLICA IDENTITY FULL;
ALTER TABLE public.menus REPLICA IDENTITY FULL;
ALTER TABLE public.orders REPLICA IDENTITY FULL;
ALTER TABLE public.order_items REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'cafe_settings'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.cafe_settings;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'menus'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.menus;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'orders'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'order_items'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.order_items;
  END IF;
END $$;

-- 9. 초기 테스트용 샘플 메뉴 데이터 삽입
INSERT INTO public.menus (name, category, price, has_temp_option, default_temp, is_sold_out, is_new, is_visible, sort_order)
VALUES
  ('아메리카노', 'coffee', 2000, true, 'ICE', false, false, true, 10),
  ('헤이즐넛 아메리카노', 'coffee', 2500, true, 'ICE', false, false, true, 20),
  ('카페라떼', 'coffee', 2500, true, 'ICE', false, false, true, 30),
  ('바닐라라떼', 'coffee', 3000, true, 'ICE', false, true, true, 40),
  ('카라멜 마끼아또', 'coffee', 3000, true, 'ICE', false, false, true, 50),
  ('초코라떼', 'non-coffee', 2500, true, 'ICE', false, false, true, 60),
  ('고구마라떼', 'non-coffee', 3000, true, 'HOT', false, false, true, 70),
  ('딸기라떼', 'non-coffee', 3000, false, 'ICE', false, true, true, 80),
  ('복숭아 아이스티', 'tea-ade', 2000, false, 'ICE', false, false, true, 90),
  ('유자차', 'tea-ade', 2500, true, 'HOT', false, false, true, 100),
  ('레몬에이드', 'tea-ade', 3000, false, 'ICE', false, false, true, 110),
  ('캐모마일 허브티', 'tea-ade', 2500, true, 'HOT', false, false, true, 120),
  ('수제 쿠키', 'dessert', 1500, false, 'NONE', false, false, true, 130)
ON CONFLICT DO NOTHING;
