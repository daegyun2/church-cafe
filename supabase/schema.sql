-- ============================================================================
-- 첨단겨자씨교회 라오카페 웹 기반 주문 및 POS 시스템 - Supabase DB 스키마 (보안 강화판)
-- 실행 방법: Supabase Dashboard -> SQL Editor -> New Query 에 붙여넣고 Run 실행
-- ============================================================================

-- 1. 확장 활성화 (UUID + 보안 랜덤 토큰 생성용 pgcrypto)
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2. 카페 기본 설정 테이블 (cafe_settings)
CREATE TABLE IF NOT EXISTS public.cafe_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  cafe_name TEXT NOT NULL DEFAULT '첨단겨자씨교회 라오카페',
  bank_name TEXT NOT NULL DEFAULT '하나은행',
  account_number TEXT NOT NULL DEFAULT '724-910029-89904',
  account_holder TEXT NOT NULL DEFAULT '첨단겨자씨교회',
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

-- 기존 cafe_settings 테이블 신규 컬럼 자동 추가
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
VALUES ('default', '첨단겨자씨교회 라오카페', '하나은행', '724-910029-89904', '첨단겨자씨교회', '1234')
ON CONFLICT (id) DO NOTHING;

-- 3. 메뉴 테이블 (menus)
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
  client_request_id TEXT,
  guest_access_token TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

-- 기존 orders 테이블 마이그레이션 안전 스크립트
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

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'client_request_id'
  ) THEN
    ALTER TABLE public.orders ADD COLUMN client_request_id TEXT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'guest_access_token'
  ) THEN
    ALTER TABLE public.orders ADD COLUMN guest_access_token TEXT;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client_request_id
  ON public.orders(client_request_id)
  WHERE client_request_id IS NOT NULL;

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

-- 6. 손님 스마트폰 백그라운드 Web Push 구독 테이블 (push_subscriptions)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, endpoint)
);

-- 7. 관리자 PIN 무차별 대입(Brute Force) 방어용 로그인 시도 기록 테이블
CREATE TABLE IF NOT EXISTS public.admin_login_attempts (
  ip_hash TEXT PRIMARY KEY,
  failed_count INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. 개인정보 0% 경량 실시간 동기화 신호 테이블 (RLS 잠금 후에도 POS/TV/Order Realtime 유지)
CREATE TABLE IF NOT EXISTS public.realtime_signals (
  id TEXT PRIMARY KEY,
  version BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.realtime_signals (id, version)
VALUES ('orders', 1), ('menus', 1), ('settings', 1)
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.bump_realtime_signal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_signal_id TEXT;
BEGIN
  v_signal_id := TG_ARGV[0];
  INSERT INTO public.realtime_signals (id, version, updated_at)
  VALUES (v_signal_id, 1, NOW())
  ON CONFLICT (id) DO UPDATE
    SET version = public.realtime_signals.version + 1,
        updated_at = NOW();
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_realtime_signal ON public.orders;
CREATE TRIGGER trg_orders_realtime_signal
  AFTER INSERT OR UPDATE OR DELETE ON public.orders
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.bump_realtime_signal('orders');

DROP TRIGGER IF EXISTS trg_order_items_realtime_signal ON public.order_items;
CREATE TRIGGER trg_order_items_realtime_signal
  AFTER INSERT OR UPDATE OR DELETE ON public.order_items
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.bump_realtime_signal('orders');

DROP TRIGGER IF EXISTS trg_menus_realtime_signal ON public.menus;
CREATE TRIGGER trg_menus_realtime_signal
  AFTER INSERT OR UPDATE OR DELETE ON public.menus
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.bump_realtime_signal('menus');

DROP TRIGGER IF EXISTS trg_settings_realtime_signal ON public.cafe_settings;
CREATE TRIGGER trg_settings_realtime_signal
  AFTER INSERT OR UPDATE OR DELETE ON public.cafe_settings
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.bump_realtime_signal('settings');

-- ============================================================================
-- 9. 원자적(Atomic) 주문 생성 RPC (강화판: menu_id/존재 필수 + 수량/길이 제한 + 토큰 발급 + 매일 #1 초기화)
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
SET search_path = public, extensions
AS $$
DECLARE
  v_existing_id UUID;
  v_existing_num INTEGER;
  v_existing_token TEXT;
  v_clean_name TEXT;
  v_clean_phone TEXT;
  v_kst_today_date DATE;
  v_kst_start_utc TIMESTAMPTZ;
  v_lock_key BIGINT;
  v_next_order_number INTEGER;
  v_initial_status TEXT;
  v_order_id UUID;
  v_guest_token TEXT;
  v_total_amount INTEGER := 0;
  v_item JSONB;
  v_menu_id UUID;
  v_menu_rec RECORD;
  v_qty INTEGER;
  v_temp_option TEXT;
  v_subtotal INTEGER;
  v_qr_enabled BOOLEAN;
BEGIN
  -- 1) Idempotency 체크: 동일 client_request_id 재요청 시 기존 주문 + 토큰 반환
  IF p_client_request_id IS NOT NULL AND length(trim(p_client_request_id)) > 0 THEN
    SELECT id, order_number, guest_access_token
    INTO v_existing_id, v_existing_num, v_existing_token
    FROM public.orders
    WHERE client_request_id = trim(p_client_request_id)
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'id', v_existing_id,
        'order_number', v_existing_num,
        'guest_access_token', v_existing_token,
        'deduplicated', true
      );
    END IF;
  END IF;

  -- 2) 기본 입력값 검증 (주문자명 1~30자, 연락처 뒷 4자리, 결제수단, 주문경로)
  v_clean_name := trim(COALESCE(p_customer_name, ''));
  v_clean_phone := trim(COALESCE(p_phone, ''));

  IF length(v_clean_name) < 1 OR length(v_clean_name) > 30 THEN
    RAISE EXCEPTION 'INVALID_NAME:주문자 이름은 1~30자 이내로 입력해 주세요.';
  END IF;

  IF length(regexp_replace(v_clean_phone, '\D', '', 'g')) NOT BETWEEN 10 AND 11 OR length(v_clean_phone) > 20 THEN
    RAISE EXCEPTION 'INVALID_PHONE:휴대폰 번호 전체(예: 010-1234-5678)를 정확히 입력해 주세요.';
  END IF;

  IF p_payment_method NOT IN ('transfer', 'cash', 'coupon') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT:유효하지 않은 결제 수단입니다.';
  END IF;

  IF p_order_source NOT IN ('qr', 'pos') THEN
    RAISE EXCEPTION 'INVALID_SOURCE:유효하지 않은 주문 경로입니다.';
  END IF;

  -- 3) 모바일 QR 주문인 경우 주문 열림 상태 검증
  IF p_order_source = 'qr' THEN
    SELECT is_qr_order_enabled INTO v_qr_enabled
    FROM public.cafe_settings
    WHERE id = 'default'
    LIMIT 1;

    IF v_qr_enabled = false THEN
      RAISE EXCEPTION 'QR_ORDER_PAUSED:현재 모바일 주문이 마감되었습니다.';
    END IF;
  END IF;

  -- 4) 주문 품목 배열 개수 검증 (1~20개)
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_ITEMS:주문할 메뉴가 없습니다.';
  END IF;

  IF jsonb_array_length(p_items) > 20 THEN
    RAISE EXCEPTION 'TOO_MANY_ITEMS:한 번에 최대 20종류까지만 주문할 수 있습니다.';
  END IF;

  -- 5) KST 기준 오늘 자정 계산 + 동시 주문 순번 충돌 방지용 트랜잭션 락
  v_kst_today_date := (NOW() AT TIME ZONE 'Asia/Seoul')::DATE;
  v_kst_start_utc := (v_kst_today_date::TIMESTAMP AT TIME ZONE 'Asia/Seoul');
  v_lock_key := ('x' || substr(md5('church-cafe-seq-' || v_kst_today_date::TEXT), 1, 15))::BIT(60)::BIGINT;
  PERFORM pg_advisory_xact_lock(v_lock_key);

  SELECT COALESCE(MAX(order_number), 0) + 1
  INTO v_next_order_number
  FROM public.orders
  WHERE created_at >= v_kst_start_utc;

  v_initial_status := CASE WHEN p_order_source = 'pos' THEN 'preparing' ELSE 'pending' END;
  v_guest_token := encode(gen_random_bytes(24), 'hex');

  -- 6) 주문 마스터 생성
  INSERT INTO public.orders (
    order_number,
    customer_name,
    phone,
    payment_method,
    status,
    order_source,
    total_amount,
    client_request_id,
    guest_access_token
  )
  VALUES (
    v_next_order_number,
    v_clean_name,
    v_clean_phone,
    p_payment_method,
    v_initial_status,
    p_order_source,
    0,
    NULLIF(trim(COALESCE(p_client_request_id, '')), ''),
    v_guest_token
  )
  RETURNING id INTO v_order_id;

  -- 7) 각 품목별 menu_id 필수 검증 + DB 메뉴 존재/품절 확인 + 수량(1~30) 제한 + DB 가격 강제 적용
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF NULLIF(trim(COALESCE(v_item->>'menu_id', '')), '') IS NULL THEN
      RAISE EXCEPTION 'INVALID_MENU:유효하지 않은 메뉴입니다.';
    END IF;

    BEGIN
      v_menu_id := trim(v_item->>'menu_id')::UUID;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'INVALID_MENU:유효하지 않은 메뉴 ID입니다.';
    END;

    SELECT id, name, price, is_sold_out, is_visible, has_temp_option, default_temp
    INTO v_menu_rec
    FROM public.menus
    WHERE id = v_menu_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_MENU:존재하지 않는 메뉴가 포함되어 있습니다.';
    END IF;

    IF v_menu_rec.is_sold_out = true OR v_menu_rec.is_visible = false THEN
      RAISE EXCEPTION 'SOLD_OUT:%', v_menu_rec.name;
    END IF;

    BEGIN
      v_qty := (v_item->>'quantity')::INTEGER;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'INVALID_QUANTITY:수량은 1~30 사이여야 합니다.';
    END;

    IF v_qty IS NULL OR v_qty < 1 OR v_qty > 30 THEN
      RAISE EXCEPTION 'INVALID_QUANTITY:품목당 수량은 1~30개까지만 주문할 수 있습니다.';
    END IF;

    v_temp_option := COALESCE(NULLIF(trim(v_item->>'temp_option'), ''), v_menu_rec.default_temp);
    IF v_temp_option NOT IN ('HOT', 'ICE', 'NONE') THEN
      v_temp_option := v_menu_rec.default_temp;
    END IF;
    IF v_menu_rec.has_temp_option = false THEN
      v_temp_option := v_menu_rec.default_temp;
    END IF;

    v_subtotal := v_menu_rec.price * v_qty;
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
      v_menu_rec.id,
      v_menu_rec.name,
      v_temp_option,
      v_qty,
      v_menu_rec.price,
      v_subtotal
    );
  END LOOP;

  -- 8) 최종 검증된 총액 반영
  UPDATE public.orders
  SET total_amount = v_total_amount
  WHERE id = v_order_id;

  RETURN jsonb_build_object(
    'id', v_order_id,
    'order_number', v_next_order_number,
    'total_amount', v_total_amount,
    'guest_access_token', v_guest_token,
    'deduplicated', false
  );
END;
$$;

-- ============================================================================
-- 10. 원자적(Atomic) 주문 수정 RPC (관리자 전용: 행 잠금 + 삭제/재삽입/총액 재계산 단일 트랜잭션)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_order_details_atomic(
  p_order_id UUID,
  p_payment_method TEXT,
  p_customer_name TEXT,
  p_phone TEXT,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_existing_id UUID;
  v_clean_name TEXT;
  v_clean_phone TEXT;
  v_item JSONB;
  v_menu_id UUID;
  v_menu_rec RECORD;
  v_qty INTEGER;
  v_unit_price INTEGER;
  v_menu_name TEXT;
  v_temp_option TEXT;
  v_subtotal INTEGER;
  v_total_amount INTEGER := 0;
BEGIN
  -- 1) 대상 주문 행 잠금 (동시 수정 경합 차단)
  SELECT id INTO v_existing_id
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND:수정할 주문을 찾을 수 없습니다.';
  END IF;

  -- 2) 기본 입력값 검증
  v_clean_name := trim(COALESCE(p_customer_name, ''));
  v_clean_phone := trim(COALESCE(p_phone, ''));

  IF length(v_clean_name) < 1 OR length(v_clean_name) > 30 THEN
    RAISE EXCEPTION 'INVALID_NAME:주문자 이름은 1~30자 이내로 입력해 주세요.';
  END IF;

  IF length(regexp_replace(v_clean_phone, '\D', '', 'g')) NOT BETWEEN 10 AND 11 OR length(v_clean_phone) > 20 THEN
    RAISE EXCEPTION 'INVALID_PHONE:휴대폰 번호 전체(예: 010-1234-5678)를 정확히 입력해 주세요.';
  END IF;

  IF p_payment_method NOT IN ('transfer', 'cash', 'coupon') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT:유효하지 않은 결제 수단입니다.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_ITEMS:최소 1개 이상의 메뉴가 필요합니다.';
  END IF;

  IF jsonb_array_length(p_items) > 20 THEN
    RAISE EXCEPTION 'TOO_MANY_ITEMS:최대 20종류까지만 저장할 수 있습니다.';
  END IF;

  -- 3) 기존 품목 삭제 후 새 품목 원자적 재삽입 + 총액 재계산
  DELETE FROM public.order_items WHERE order_id = p_order_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    BEGIN
      v_qty := (v_item->>'quantity')::INTEGER;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'INVALID_QUANTITY:수량은 1~30 사이여야 합니다.';
    END;

    IF v_qty IS NULL OR v_qty < 1 OR v_qty > 30 THEN
      RAISE EXCEPTION 'INVALID_QUANTITY:품목당 수량은 1~30개까지만 설정할 수 있습니다.';
    END IF;

    v_temp_option := COALESCE(NULLIF(trim(v_item->>'temp_option'), ''), 'ICE');
    IF v_temp_option NOT IN ('HOT', 'ICE', 'NONE') THEN
      v_temp_option := 'ICE';
    END IF;

    v_menu_id := NULL;
    IF NULLIF(trim(COALESCE(v_item->>'menu_id', '')), '') IS NOT NULL THEN
      BEGIN
        v_menu_id := trim(v_item->>'menu_id')::UUID;
      EXCEPTION WHEN OTHERS THEN
        v_menu_id := NULL;
      END;
    END IF;

    IF v_menu_id IS NOT NULL THEN
      SELECT id, name, price INTO v_menu_rec
      FROM public.menus
      WHERE id = v_menu_id;

      IF FOUND THEN
        v_menu_name := v_menu_rec.name;
        v_unit_price := v_menu_rec.price;
      ELSE
        -- 삭제된 과거 메뉴를 유지하는 경우에만 안전 범위 내 기존 단가 허용
        v_menu_id := NULL;
        v_menu_name := left(trim(COALESCE(v_item->>'menu_name', '메뉴')), 50);
        v_unit_price := LEAST(500000, GREATEST(0, COALESCE((v_item->>'unit_price')::INTEGER, 0)));
      END IF;
    ELSE
      v_menu_name := left(trim(COALESCE(v_item->>'menu_name', '메뉴')), 50);
      v_unit_price := LEAST(500000, GREATEST(0, COALESCE((v_item->>'unit_price')::INTEGER, 0)));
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
      p_order_id,
      v_menu_id,
      v_menu_name,
      v_temp_option,
      v_qty,
      v_unit_price,
      v_subtotal
    );
  END LOOP;

  -- 4) 주문 마스터 정보 및 총액 일괄 갱신
  UPDATE public.orders
  SET payment_method = p_payment_method,
      customer_name = v_clean_name,
      phone = v_clean_phone,
      total_amount = v_total_amount
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'id', p_order_id,
    'total_amount', v_total_amount
  );
END;
$$;

-- RPC 실행 권한: anon/authenticated 회수 -> 서버(service_role) 전용
REVOKE ALL ON FUNCTION public.create_order_atomic(TEXT, TEXT, TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(TEXT, TEXT, TEXT, TEXT, JSONB, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.update_order_details_atomic(UUID, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_order_details_atomic(UUID, TEXT, TEXT, TEXT, JSONB) TO service_role;

-- 11. 인덱스 생성
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON public.orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_menus_sort_order ON public.menus(sort_order ASC);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_order_id ON public.push_subscriptions(order_id);

-- 12. RLS (Row Level Security) 전면 잠금
ALTER TABLE public.cafe_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menus ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.realtime_signals ENABLE ROW LEVEL SECURITY;

-- 기존 개방형 정책 전면 삭제
DROP POLICY IF EXISTS "Allow public access to cafe_settings" ON public.cafe_settings;
DROP POLICY IF EXISTS "Allow public access to menus" ON public.menus;
DROP POLICY IF EXISTS "Allow public access to orders" ON public.orders;
DROP POLICY IF EXISTS "Allow public access to order_items" ON public.order_items;
DROP POLICY IF EXISTS "Allow public access to push_subscriptions" ON public.push_subscriptions;
DROP POLICY IF EXISTS "Allow public read menus" ON public.menus;
DROP POLICY IF EXISTS "Allow public read realtime_signals" ON public.realtime_signals;

-- 공개 읽기 전용 허용: 메뉴판(menus) & 개인정보 0% 실시간 신호(realtime_signals)만 SELECT 허용
-- cafe_settings(admin_pin 포함), orders, order_items, push_subscriptions, admin_login_attempts는 anon 전면 차단 (service_role 서버 API 전용)
CREATE POLICY "Allow public read menus" ON public.menus
  FOR SELECT USING (true);

CREATE POLICY "Allow public read realtime_signals" ON public.realtime_signals
  FOR SELECT USING (true);

-- 13. Supabase Realtime 설정 (개인정보가 없는 realtime_signals만 공개 브로드캐스트)
ALTER TABLE public.realtime_signals REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'orders'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.orders;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'order_items'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.order_items;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'cafe_settings'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.cafe_settings;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'menus'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.menus;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'realtime_signals'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.realtime_signals;
  END IF;
END $$;

-- 14. 초기 테스트용 샘플 메뉴 데이터 삽입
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
