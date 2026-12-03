'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CATEGORY_LABELS,
  formatCurrency,
  formatPhoneNumber,
  isValidPhoneNumber,
  ORDER_LIMITS,
} from '@/lib/config';
import {
  playStatusAlertSound,
  triggerCustomerPhoneAlert,
  unlockAudioOnUserGesture,
} from '@/lib/notifications';
import {
  getWebPushStatus,
  subscribeOrdersToWebPush,
  syncExistingPushSubscription,
  WebPushSupportState,
} from '@/lib/webPush';
import {
  createOrder,
  fetchCafeSettings,
  fetchMenus,
  fetchPublicWaitingQueue,
  getCachedCafeSettings,
  getKstStartOfDay,
  subscribeCafeRealtime,
  trackGuestOrders,
} from '@/lib/store';
import {
  CafeSettings,
  CartItem,
  MenuCategory,
  MenuItem,
  Order,
  OrderStatus,
  PaymentMethod,
  PublicQueueOrder,
  TempOption,
  TrackedOrderRef,
} from '@/types/cafe';
import {
  Bell,
  BellRing,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coffee,
  Copy,
  Flame,
  Minus,
  Plus,
  ShoppingBag,
  Snowflake,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';

const ACTIVE_ORDER_REFS_STORAGE_KEY = 'church_cafe_active_guest_order_refs_v2';
const GUEST_PROFILE_STORAGE_KEY = 'church_cafe_guest_profile';

function loadSavedOrderRefs(): TrackedOrderRef[] {
  if (typeof window === 'undefined') return [];
  try {
    const rawList = localStorage.getItem(ACTIVE_ORDER_REFS_STORAGE_KEY);
    if (!rawList) return [];
    const parsed = JSON.parse(rawList);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is TrackedOrderRef =>
        Boolean(item) &&
        typeof item.orderId === 'string' &&
        typeof item.token === 'string' &&
        item.orderId.trim().length > 0 &&
        item.token.trim().length > 0
    );
  } catch {
    return [];
  }
}

function saveOrderRefsToStorage(refs: TrackedOrderRef[]): void {
  if (typeof window === 'undefined') return;
  const dedupMap = new Map<string, TrackedOrderRef>();
  for (const ref of refs) {
    if (ref.orderId && ref.token) {
      dedupMap.set(ref.orderId, { orderId: ref.orderId, token: ref.token });
    }
  }
  const unique = Array.from(dedupMap.values()).slice(-20);
  localStorage.setItem(ACTIVE_ORDER_REFS_STORAGE_KEY, JSON.stringify(unique));
}

export default function GuestOrderPage() {
  const [cafeSettings, setCafeSettings] = useState<CafeSettings>(() =>
    getCachedCafeSettings()
  );
  const [menus, setMenus] = useState<MenuItem[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<MenuCategory | 'all'>('all');
  const [cart, setCart] = useState<CartItem[]>([]);
  // 모달 대신 메뉴 카드를 누르면 바로 그 카드 아래가 펼쳐지는 인라인 아코디언 상태
  const [expandedMenuId, setExpandedMenuId] = useState<string | null>(null);

  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('010-');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('transfer');
  const [submitting, setSubmitting] = useState(false);

  // 한 스마트폰에서 여러 건 주문 시 모든 내 주문을 동시에 추적
  const [myOrders, setMyOrders] = useState<Order[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [isViewingMenu, setIsViewingMenu] = useState<boolean>(false);
  // 우측 상단 [내 주문내역] 영수증 리스트 & 상세 영수증 모달 상태
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);
  const [selectedReceiptOrder, setSelectedReceiptOrder] =
    useState<Order | null>(null);
  // 대기 화면 상단 [내 주문 (~건) ▾] 접이식 목록 열림 상태 (기본 숨김)
  const [isOrderListExpanded, setIsOrderListExpanded] =
    useState<boolean>(false);
  // 처음 /order 접속 시 2.9초간 보여주는 크리스마스 웰컴 오프닝 스플래시 화면 상태
  const [showWelcomeSplash, setShowWelcomeSplash] = useState<boolean>(true);
  const [isSplashFadingOut, setIsSplashFadingOut] = useState<boolean>(false);

  const [activeQueueOrders, setActiveQueueOrders] = useState<PublicQueueOrder[]>(
    []
  );
  const [copied, setCopied] = useState(false);
  const [liveAlertBanner, setLiveAlertBanner] = useState<string | null>(null);
  const [pushState, setPushState] = useState<WebPushSupportState>('unsupported');
  const [enablingPush, setEnablingPush] = useState<boolean>(false);

  const prevStatusMapRef = useRef<Record<string, OrderStatus>>({});
  // 더블 클릭 / 불안정한 네트워크 재시도 시 중복 주문을 막는 Idempotency Key
  const pendingRequestIdRef = useRef<string | null>(null);

  useEffect(() => {
    pendingRequestIdRef.current = null;
  }, [cart, paymentMethod]);

  // 5초 뒤 자동 메뉴판 이동 기능 제거: 손님이 직접 [메뉴판으로 돌아가기 / 추가 주문]을 누르기 전까지 주문 상태 화면 유지
  const completedOrder =
    !isViewingMenu && myOrders.length > 0
      ? myOrders.find((o) => o.id === selectedOrderId) ||
      myOrders[myOrders.length - 1]
      : null;

  // 메뉴판/설정 조회 (메뉴나 카페 설정이 바뀔 때만 호출 -> 트래픽 절감)
  const loadCatalog = useCallback(async () => {
    const [settingsData, data] = await Promise.all([
      fetchCafeSettings(),
      fetchMenus(),
    ]);
    setCafeSettings(settingsData);
    setPaymentMethod((prev) => {
      if (prev === 'transfer' && settingsData.allow_transfer !== false) return prev;
      if (prev === 'cash' && settingsData.allow_cash !== false) return prev;
      if (prev === 'coupon' && settingsData.allow_coupon !== false) return prev;
      if (settingsData.allow_transfer !== false) return 'transfer';
      if (settingsData.allow_cash !== false) return 'cash';
      return 'coupon';
    });
    setMenus(data.filter((m) => m.is_visible));
  }, []);

  // 공개 대기열 조회 (다른 손님의 이름·전화번호를 전혀 포함하지 않는 경량 조회)
  const loadQueue = useCallback(async () => {
    const waitingList = await fetchPublicWaitingQueue();
    setActiveQueueOrders(waitingList);
  }, []);

  const loadMenus = useCallback(async () => {
    await Promise.all([loadCatalog(), loadQueue()]);
  }, [loadCatalog, loadQueue]);

  // 내 모든 주문들을 소유권 토큰(guest_access_token) 검증 후 실시간 조회 및 상태 변경 감지
  const refreshMyTrackedOrders = useCallback(async () => {
    const savedRefs = loadSavedOrderRefs();
    if (savedRefs.length === 0) {
      setMyOrders([]);
      return;
    }

    const validOrders = await trackGuestOrders(savedRefs);

    for (const latest of validOrders) {
      const prevStatus = prevStatusMapRef.current[latest.id];
      if (prevStatus && prevStatus !== latest.status) {
        triggerCustomerPhoneAlert(
          latest.order_number,
          latest.customer_name,
          latest.status
        );

        if (latest.status === 'pending') {
          setLiveAlertBanner(
            `🔄 [주문 #${latest.order_number}] 카운터에서 주문이 대기열로 다시 복구되었습니다!`
          );
          setSelectedOrderId(latest.id);
          setIsViewingMenu(false);
          setIsHistoryOpen(false);
        } else if (latest.status === 'preparing') {
          setLiveAlertBanner(
            `🔔 [주문 #${latest.order_number}] 카운터에서 주문을 확인하고 음료 제조를 시작했습니다!`
          );
          setSelectedOrderId(latest.id);
          setIsViewingMenu(false);
        } else if (latest.status === 'ready') {
          setLiveAlertBanner(
            `🎉 [주문 #${latest.order_number}] 음료 제조가 완료되었습니다! 카운터에서 픽업해 주세요!`
          );
          setSelectedOrderId(latest.id);
          setIsViewingMenu(false);
        } else if (latest.status === 'completed') {
          setLiveAlertBanner(
            `✅ [주문 #${latest.order_number}] 음료 전달 및 수령이 완료되었습니다. 감사합니다!`
          );
        } else if (latest.status === 'cancelled') {
          setLiveAlertBanner(
            `⚠️ [주문 #${latest.order_number}] 주문이 카운터에서 취소되었습니다.`
          );
        }
      }
      prevStatusMapRef.current[latest.id] = latest.status;
    }

    setMyOrders(validOrders);
  }, []);

  useEffect(() => {
    getWebPushStatus().then(setPushState);

    // 내 스마트폰에 저장된 주문자 이름 & 휴대폰 뒷 4자리 자동 불러오기
    if (typeof window !== 'undefined') {
      try {
        const savedProfile = localStorage.getItem(GUEST_PROFILE_STORAGE_KEY);
        if (savedProfile) {
          const parsed = JSON.parse(savedProfile) as {
            name?: string;
            phone?: string;
          };
          if (parsed.name) {
            setCustomerName(
              parsed.name.slice(0, ORDER_LIMITS.MAX_CUSTOMER_NAME_LENGTH)
            );
          }
          if (parsed.phone) {
            const formatted = formatPhoneNumber(parsed.phone);
            if (isValidPhoneNumber(formatted)) {
              setPhone(formatted);
            } else {
              setPhone('010-');
            }
          }
        }
      } catch {
        // Ignore
      }
    }

    // 새로고침 시 오늘(KST 기준) 내가 주문한 내역 복원 (토큰 검증 기반)
    const savedRefs = loadSavedOrderRefs();
    if (savedRefs.length > 0) {
      trackGuestOrders(savedRefs).then((list) => {
        const todayStart = getKstStartOfDay();
        const validToday = list.filter(
          (o) => new Date(o.created_at) >= todayStart
        );
        const validIdSet = new Set(validToday.map((o) => o.id));
        validToday.forEach((o) => {
          prevStatusMapRef.current[o.id] = o.status;
        });
        saveOrderRefsToStorage(
          savedRefs.filter((ref) => validIdSet.has(ref.orderId))
        );
        setMyOrders(validToday);

        const activeOnes = validToday.filter(
          (o) => o.status !== 'completed' && o.status !== 'cancelled'
        );
        if (activeOnes.length > 0) {
          setSelectedOrderId(activeOnes[activeOnes.length - 1].id);
          setIsViewingMenu(false);
        } else {
          setIsViewingMenu(true);
        }
      });
    }
  }, []);

  // 웰컴 스플래시: 약 2.9초 동안 여유 있게 보여준 뒤 부드럽게 페이드아웃
  useEffect(() => {
    const fadeTimer = setTimeout(() => {
      setIsSplashFadingOut(true);
    }, 2500);
    const hideTimer = setTimeout(() => {
      setShowWelcomeSplash(false);
    }, 3000);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(hideTimer);
    };
  }, []);

  // 테이블별 분리 구독 + 디바운스·지터 적용 (피크타임 50+명 동시 쿼리 폭발 방지)
  // + 화면 깨어남/네트워크 복구 시 즉시 동기화 + 진행 중 주문 8초 경량 폴링 백업
  const hasActiveGuestOrder = myOrders.some(
    (o) =>
      o.status === 'pending' || o.status === 'preparing' || o.status === 'ready'
  );

  useEffect(() => {
    loadMenus();

    // 1) 메뉴/설정 변경 시에만 카탈로그 재조회
    const unsubCatalog = subscribeCafeRealtime(
      () => {
        loadCatalog();
      },
      { tables: ['menus', 'cafe_settings'], debounceMs: 400, jitterMs: 400 }
    );

    // 2) 주문 변경 시 대기열 + 내 주문만 경량 재조회 (450~1000ms 랜덤 분산으로 Thundering Herd 차단)
    const unsubOrders = subscribeCafeRealtime(
      () => {
        loadQueue();
        refreshMyTrackedOrders();
      },
      { tables: ['orders'], debounceMs: 450, jitterMs: 550 }
    );

    const handleVisibility = () => {
      if (!document.hidden) {
        loadQueue();
        refreshMyTrackedOrders();
      }
    };
    const handleOnline = () => {
      loadMenus();
      refreshMyTrackedOrders();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);

    return () => {
      unsubCatalog();
      unsubOrders();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [loadMenus, loadCatalog, loadQueue, refreshMyTrackedOrders]);

  // 진행 중인 내 주문이 있을 때만 8초 간격 백업 폴링 (모바일 브라우저 백그라운드 복귀/소켓 끊김 대비)
  useEffect(() => {
    if (!hasActiveGuestOrder) return;
    const pollId = setInterval(() => {
      if (!document.hidden) {
        loadQueue();
        refreshMyTrackedOrders();
      }
    }, 8000);
    return () => clearInterval(pollId);
  }, [hasActiveGuestOrder, loadQueue, refreshMyTrackedOrders]);

  // 장바구니 품절 메뉴 자동 정리
  useEffect(() => {
    if (menus.length === 0 || cart.length === 0) return;
    const soldOutIds = new Set(menus.filter((m) => m.is_sold_out).map((m) => m.id));
    if (cart.some((c) => soldOutIds.has(c.menu.id))) {
      setCart((prev) => prev.filter((c) => !soldOutIds.has(c.menu.id)));
    }
  }, [menus, cart]);

  // 이미 알림을 허용한 손님이 새 주문을 넣으면 자동으로 백그라운드 푸시 구독에 (orderId + token) 연결
  useEffect(() => {
    const activeIdSet = new Set(
      myOrders
        .filter(
          (o) =>
            o.status === 'pending' ||
            o.status === 'preparing' ||
            o.status === 'ready'
        )
        .map((o) => o.id)
    );
    const activeRefs = loadSavedOrderRefs().filter((ref) =>
      activeIdSet.has(ref.orderId)
    );
    if (activeRefs.length > 0) {
      syncExistingPushSubscription(activeRefs);
    }
  }, [myOrders]);

  const handleEnableBackgroundPush = async () => {
    if (enablingPush) return;
    unlockAudioOnUserGesture();
    setEnablingPush(true);
    try {
      const activeIdSet = new Set(
        myOrders
          .filter(
            (o) =>
              o.status === 'pending' ||
              o.status === 'preparing' ||
              o.status === 'ready'
          )
          .map((o) => o.id)
      );
      const targetRefs = loadSavedOrderRefs().filter((ref) =>
        activeIdSet.has(ref.orderId)
      );
      const res = await subscribeOrdersToWebPush(targetRefs);
      setPushState(res.state);
      if (res.ok) {
        playStatusAlertSound('preparing');
      } else if (res.message) {
        alert(res.message);
      }
    } finally {
      setEnablingPush(false);
    }
  };

  const visibleCategories = cafeSettings.categories.filter(
    (c) => c.is_visible !== false
  );
  const visibleCatIds = new Set(visibleCategories.map((c) => c.id));
  const pauseBannerRef = useRef<HTMLDivElement | null>(null);

  const isQrOrderPaused = cafeSettings.is_qr_order_enabled === false;

  const visibleMenus = menus.filter(
    (m) =>
      visibleCatIds.has(m.category) &&
      (selectedCategory === 'all' || m.category === selectedCategory)
  );

  const totalCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const totalAmount = cart.reduce(
    (sum, item) => sum + item.menu.price * item.quantity,
    0
  );

  const getCartQtyForMenuTemp = (menuId: string, temp: TempOption): number => {
    const cartKey = `${menuId}-${temp}`;
    return cart.find((item) => item.cartKey === cartKey)?.quantity ?? 0;
  };

  const adjustDirectMenuTempQty = (
    menu: MenuItem,
    temp: TempOption,
    delta: number
  ) => {
    if (menu.is_sold_out) return;
    if (isQrOrderPaused) {
      if (pauseBannerRef.current) {
        pauseBannerRef.current.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      } else if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }

    const cartKey = `${menu.id}-${temp}`;
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.cartKey === cartKey);
      if (idx > -1) {
        const nextQty = Math.min(
          ORDER_LIMITS.MAX_QUANTITY_PER_ITEM,
          prev[idx].quantity + delta
        );
        if (nextQty <= 0) {
          return prev.filter((i) => i.cartKey !== cartKey);
        }
        const updated = [...prev];
        updated[idx] = { ...updated[idx], quantity: nextQty };
        return updated;
      }
      if (delta <= 0) return prev;
      if (prev.length >= ORDER_LIMITS.MAX_ITEMS_PER_ORDER) {
        alert(
          `한 번에 최대 ${ORDER_LIMITS.MAX_ITEMS_PER_ORDER}종류까지만 담을 수 있습니다.`
        );
        return prev;
      }
      return [
        ...prev,
        {
          cartKey,
          menu,
          temp_option: temp,
          quantity: Math.min(ORDER_LIMITS.MAX_QUANTITY_PER_ITEM, delta),
        },
      ];
    });
  };

  const handleMenuClick = (menu: MenuItem) => {
    if (menu.is_sold_out) return;
    if (isQrOrderPaused) {
      if (pauseBannerRef.current) {
        pauseBannerRef.current.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      } else if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }
    setExpandedMenuId((prev) => (prev === menu.id ? null : menu.id));
  };

  const updateCartQty = (cartKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) =>
          item.cartKey === cartKey
            ? {
                ...item,
                quantity: Math.min(
                  ORDER_LIMITS.MAX_QUANTITY_PER_ITEM,
                  Math.max(0, item.quantity + delta)
                ),
              }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    unlockAudioOnUserGesture();
    if (cart.length === 0) return;
    const trimmedName = customerName.trim();
    if (
      !trimmedName ||
      trimmedName.length > ORDER_LIMITS.MAX_CUSTOMER_NAME_LENGTH
    ) {
      alert(
        `주문자 성함을 1~${ORDER_LIMITS.MAX_CUSTOMER_NAME_LENGTH}자 이내로 입력해 주세요.`
      );
      return;
    }
    const formattedPhone = formatPhoneNumber(phone);
    if (!isValidPhoneNumber(formattedPhone)) {
      alert('휴대폰 번호 전체(예: 010-1234-5678)를 정확히 입력해 주세요.');
      return;
    }

    if (!pendingRequestIdRef.current) {
      pendingRequestIdRef.current =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `qr-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    }

    setSubmitting(true);
    try {
      const created = await createOrder({
        customer_name: trimmedName,
        phone: formattedPhone,
        payment_method: paymentMethod,
        order_source: 'qr',
        client_request_id: pendingRequestIdRef.current,
        items: cart.map((c) => ({
          menu_id: c.menu.id,
          menu_name: c.menu.name,
          temp_option: c.temp_option,
          quantity: c.quantity,
          unit_price: c.menu.price,
        })),
      });
      pendingRequestIdRef.current = null;
      prevStatusMapRef.current[created.id] = created.status;
      const updatedOrders = [
        ...myOrders.filter((o) => o.id !== created.id),
        created,
      ];
      setMyOrders(updatedOrders);
      setSelectedOrderId(created.id);
      setIsViewingMenu(false);
      setLiveAlertBanner(null);
      if (created.guest_access_token) {
        const prevRefs = loadSavedOrderRefs();
        saveOrderRefsToStorage([
          ...prevRefs,
          { orderId: created.id, token: created.guest_access_token },
        ]);
      }
      if (typeof window !== 'undefined') {
        localStorage.setItem(
          GUEST_PROFILE_STORAGE_KEY,
          JSON.stringify({
            name: trimmedName,
            phone: formattedPhone,
          })
        );
      }
      setCart([]);
      setIsCheckoutOpen(false);
      await loadQueue();
    } catch (err) {
      console.error(err);
      const message =
        err instanceof Error && err.message
          ? err.message
          : '주문 접수 중 오류가 발생했습니다. 다시 시도해 주세요.';
      alert(message);
      // 품절 등 상태 변경 반영을 위해 최신 메뉴판 즉시 재조회
      await loadCatalog();
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyAccount = async () => {
    const textToCopy = `${cafeSettings.bank_name} ${cafeSettings.account_number}`;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = textToCopy;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  // ==========================================================================
  // 주문 완료 및 실시간 상태 알림 화면 (접수 -> 제조중 -> 제조완료 알람)
  // ==========================================================================
  if (completedOrder) {
    const statusSteps: {
      key: OrderStatus;
      label: string;
    }[] = [
        { key: 'pending', label: '주문 접수' },
        { key: 'preparing', label: '제조 중' },
        { key: 'ready', label: '제조 완료' },
        { key: 'completed', label: '수령 완료' },
      ];

    const currentStepIdx = statusSteps.findIndex(
      (s) => s.key === completedOrder.status
    );

    const ordersAhead = activeQueueOrders.filter(
      (o) =>
        o.order_number < completedOrder.order_number &&
        (o.status === 'pending' || o.status === 'preparing')
    );
    const teamsAheadCount = ordersAhead.length;
    const cupsAheadCount = ordersAhead.reduce(
      (sum, o) => sum + o.total_cups,
      0
    );
    const myCupsCount = completedOrder.items.reduce(
      (s, i) => s + i.quantity,
      0
    );
    const isMyOrderWaiting =
      completedOrder.status === 'pending' ||
      completedOrder.status === 'preparing';
    const isOrderFinished =
      completedOrder.status === 'completed' ||
      completedOrder.status === 'cancelled';

    // 대기열 진행률 (앞 대기 팀이 줄어들수록 게이지가 채워짐)
    const queueProgressPercent =
      teamsAheadCount === 0
        ? 92
        : Math.max(18, Math.round((1 / (teamsAheadCount + 1)) * 90));

    // 상태별 전체 화면 모드 테마 (IT 대기업 핀테크/사이렌오더 감성: 쿨 그레이 #F2F4F6 베이스 + 딥 파인 그린 #0F4C3A 포인트)
    const isReadyMode = completedOrder.status === 'ready';
    const isPreparingMode = completedOrder.status === 'preparing';
    const isPendingMode = completedOrder.status === 'pending';

    const pageBgClass = isReadyMode
      ? 'bg-gradient-to-b from-[#0A3628] via-[#0F4C3A] to-[#08241B]'
      : isPreparingMode
        ? 'bg-gradient-to-b from-[#191F28] via-[#1E293B] to-[#F2F4F6] to-52%'
        : isPendingMode
          ? 'bg-gradient-to-b from-[#0F4C3A] via-[#145E48] to-[#F2F4F6] to-50%'
          : 'bg-[#F2F4F6]';

    return (
      <div
        className={`relative mx-auto flex min-h-screen max-w-md flex-col justify-between p-4 sm:p-5 text-[#191F28] transition-colors duration-500 ${pageBgClass}`}
      >
        <div className="space-y-3.5 pt-1">
          {/* 상단 미니 컨트롤 바: 평소에는 목록을 숨겨두고 우측 '내 주문 (N건) ▾' 버튼을 눌렀을 때만 펼쳐짐 */}
          <div className="relative">
            <div className="flex items-center justify-between px-0.5">
              <button
                type="button"
                onClick={() => setIsViewingMenu(true)}
                className="inline-flex items-center gap-1 rounded-full bg-white/95 px-3.5 py-2 text-xs font-extrabold text-[#191F28] shadow-[0_4px_14px_rgba(0,0,0,0.08)] transition hover:bg-white active:scale-95"
              >
                <Plus className="h-3.5 w-3.5 text-[#0F4C3A]" />
                추가 주문
              </button>

              <button
                type="button"
                onClick={() => setIsOrderListExpanded((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-extrabold shadow-[0_4px_14px_rgba(0,0,0,0.08)] transition ${isOrderListExpanded
                    ? 'bg-[#0F4C3A] text-white'
                    : 'bg-white/95 text-[#191F28] hover:bg-white'
                  }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${isOrderListExpanded ? 'bg-white' : 'bg-[#0F4C3A]'
                    }`}
                />
                <span>내 주문 ({myOrders.length}건)</span>
                {isOrderListExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-[#8B95A1]" />
                )}
              </button>
            </div>

            {isOrderListExpanded && (
              <div className="mt-2.5 rounded-[24px] bg-white p-3.5 shadow-[0_8px_28px_rgba(0,0,0,0.08)]">
                <div className="mb-2 flex items-center justify-between px-1">
                  <span className="text-[11px] font-bold text-[#8B95A1]">
                    확인할 주문을 선택하세요
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsOrderListExpanded(false)}
                    className="rounded-lg p-1 text-[#8B95A1] hover:bg-[#F2F4F6] hover:text-[#191F28]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="max-h-52 space-y-2 overflow-y-auto pr-0.5">
                  {myOrders
                    .slice()
                    .reverse()
                    .map((ord) => {
                      const isSelected = ord.id === completedOrder.id;
                      const ordCups = ord.items.reduce(
                        (s, i) => s + i.quantity,
                        0
                      );
                      const firstItem = ord.items[0]?.menu_name || '메뉴';
                      const menuSummary =
                        ord.items.length > 1
                          ? `${firstItem} 외 ${ord.items.length - 1}건`
                          : firstItem;

                      const statusMeta =
                        ord.status === 'ready'
                          ? {
                            label: '제조완료 · 픽업대기 🎉',
                            badgeClass: 'bg-[#00C471] text-white',
                          }
                          : ord.status === 'preparing'
                            ? {
                              label: '제조 중 ☕',
                              badgeClass: 'bg-[#FFF8E6] text-[#D97706]',
                            }
                            : ord.status === 'pending'
                              ? {
                                label: '주문 접수',
                                badgeClass: 'bg-[#E8F3FF] text-[#3182F6]',
                              }
                              : ord.status === 'completed'
                                ? {
                                  label: '전달 완료 ✓',
                                  badgeClass: 'bg-[#F2F4F6] text-[#8B95A1]',
                                }
                                : {
                                  label: '주문 취소',
                                  badgeClass: 'bg-[#FFEEEE] text-[#F04452]',
                                };

                      return (
                        <button
                          key={ord.id}
                          type="button"
                          onClick={() => {
                            setSelectedOrderId(ord.id);
                            setIsOrderListExpanded(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-2xl border-2 px-3.5 py-2.5 text-left transition ${isSelected
                              ? 'border-[#165B33] bg-emerald-50/70'
                              : 'border-transparent bg-[#F9FAFB] hover:bg-[#F2F4F6]'
                            }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className={`shrink-0 rounded-xl px-2.5 py-1 font-mono text-sm font-black ${isSelected
                                  ? 'bg-[#3182F6] text-white'
                                  : 'bg-white text-[#191F28] shadow-2xs'
                                }`}
                            >
                              #{ord.order_number}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-extrabold text-[#191F28]">
                                {menuSummary}{' '}
                                <span className="text-[#8B95A1]">
                                  ({ordCups}잔)
                                </span>
                              </p>
                              <p className="text-[11px] font-bold text-[#4E5968]">
                                {formatCurrency(ord.total_amount)}
                              </p>
                            </div>
                          </div>

                          <span
                            className={`ml-2 shrink-0 rounded-xl px-2.5 py-1 text-[11px] font-extrabold ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                        </button>
                      );
                    })}
                </div>
              </div>
            )}
          </div>

          {/* 실시간 상태 변경 알림 팝업 배너 */}
          {liveAlertBanner && (
            <div
              className={`flex items-center justify-between gap-2 rounded-2xl p-3.5 text-sm font-extrabold shadow-md transition-all ${completedOrder.status === 'ready'
                  ? 'animate-bounce bg-[#00C471] text-white'
                  : completedOrder.status === 'preparing'
                    ? 'bg-[#3182F6] text-white'
                    : completedOrder.status === 'cancelled'
                      ? 'bg-[#F04452] text-white'
                      : 'bg-[#191F28] text-white'
                }`}
            >
              <span>{liveAlertBanner}</span>
              <button
                type="button"
                onClick={() => setLiveAlertBanner(null)}
                className="rounded-lg p-1 opacity-80 hover:opacity-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* ================================================================
              상태별 몰입형 대형 히어로 카드 (IT 대기업 미니멀 다크 파인 & 에메랄드 시스템)
              - ready (제조 완료): 딥 파인 그린 풀스크린 픽업 호출 모드 + 초대형 번호
              - preparing (제조 중): 슬레이트 네이비 제조 중 모드 + 대형 주문번호
              - pending (주문 접수): 파인 그린 접수 확인 모드 + 대형 주문번호
          ================================================================ */}
          {isReadyMode ? (
            <div className="relative overflow-hidden rounded-[32px] bg-white p-7 text-center shadow-[0_20px_50px_rgba(0,0,0,0.28)]">
              <div className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-[#00A859] px-4 py-1.5 text-xs font-extrabold text-white shadow-xs">
                <BellRing className="h-3.5 w-3.5" />
                PICKUP READY · 픽업 안내
              </div>

              <div className="mt-5 flex items-center justify-center">
                <div className="inline-flex items-baseline justify-center gap-1 rounded-[28px] bg-[#ECFDF5] px-10 py-4 ring-2 ring-[#00A859]/25">
                  <span className="text-3xl font-black text-[#0F4C3A]">#</span>
                  <span className="font-mono text-6xl font-black tracking-tight text-[#0F4C3A]">
                    {completedOrder.order_number}
                  </span>
                </div>
              </div>

              <h1 className="mt-4 text-2xl font-black tracking-tight text-[#191F28]">
                {completedOrder.customer_name}님, 음료가 준비되었어요
              </h1>
              <p className="mt-1.5 text-sm font-bold text-[#4E5968]">
                4층 라오카페 픽업대에서 주문번호{' '}
                <strong className="text-[#0F4C3A]">
                  #{completedOrder.order_number}
                </strong>
                번을 말씀해 주세요
              </p>

              {/* 심플 4단계 진행 바 */}
              <div className="mt-5 grid grid-cols-4 gap-1.5 rounded-2xl bg-[#F2F4F6] p-1.5">
                {statusSteps.map((step, idx) => {
                  const isActive = idx === currentStepIdx;
                  const isDone = idx < currentStepIdx;
                  return (
                    <div
                      key={step.key}
                      className={`flex items-center justify-center rounded-xl py-2.5 text-center text-xs font-extrabold transition ${isActive
                          ? 'bg-[#0F4C3A] text-white shadow-xs'
                          : isDone
                            ? 'bg-white text-[#0F4C3A]'
                            : 'text-[#8B95A1]'
                        }`}
                    >
                      {step.label}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="relative overflow-hidden rounded-[32px] bg-white p-6 text-center shadow-[0_12px_36px_rgba(15,23,42,0.08)]">
              {/* 상단 상태 배지 */}
              <div
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-extrabold ${isPreparingMode
                    ? 'bg-[#FFF8E6] text-[#D97706]'
                    : 'bg-[#ECFDF5] text-[#0F4C3A]'
                  }`}
              >
                <span
                  className={`h-2 w-2 animate-ping rounded-full ${isPreparingMode ? 'bg-[#F59E0B]' : 'bg-[#00A859]'
                    }`}
                />
                {isPendingMode && '카운터로 주문이 전송되었어요'}
                {isPreparingMode && '카운터에서 주문을 확인하고 제조 중이에요'}
                {completedOrder.status === 'completed' && '음료 수령 완료'}
                {completedOrder.status === 'cancelled' && '주문 취소'}
              </div>

              <div className="mt-4 flex items-center justify-center">
                <div className="inline-flex items-baseline justify-center gap-1 rounded-[26px] bg-[#F2F4F6] px-8 py-3.5">
                  <span className="text-2xl font-black text-[#0F4C3A]">#</span>
                  <span className="font-mono text-6xl font-black tracking-tight text-[#191F28]">
                    {completedOrder.order_number}
                  </span>
                </div>
              </div>

              <h1 className="mt-4 text-2xl font-black tracking-tight text-[#191F28]">
                {completedOrder.status === 'pending' &&
                  '주문이 정상 접수되었어요'}
                {completedOrder.status === 'preparing' &&
                  '음료를 정성껏 만들고 있어요 ☕'}
                {completedOrder.status === 'completed' &&
                  '음료 전달이 완료되었어요'}
                {completedOrder.status === 'cancelled' && '주문이 취소되었어요'}
              </h1>

              <p className="mt-1 text-xs font-semibold text-[#6B7684]">
                {completedOrder.status === 'pending' &&
                  '잠시만 기다려 주시면 카운터에서 확인 후 제조를 시작합니다'}
                {completedOrder.status === 'preparing' &&
                  '음료가 완성되면 화면이 픽업 안내 모드로 바뀌며 알림이 울려요'}
                {completedOrder.status === 'completed' &&
                  '추가 주문을 원하시면 아래 버튼을 눌러 메뉴판으로 이동할 수 있어요'}
              </p>

              {/* 심플 4단계 진행 바 */}
              {completedOrder.status !== 'cancelled' && (
                <div className="mt-5 grid grid-cols-4 gap-1.5 rounded-2xl bg-[#F2F4F6] p-1.5">
                  {statusSteps.map((step, idx) => {
                    const isActive = idx === currentStepIdx;
                    const isDone = idx < currentStepIdx;
                    return (
                      <div
                        key={step.key}
                        className={`flex items-center justify-center rounded-xl py-2.5 text-center text-xs font-extrabold transition ${isActive
                            ? 'bg-[#0F4C3A] text-white shadow-xs'
                            : isDone
                              ? 'bg-white text-[#0F4C3A]'
                              : 'text-[#8B95A1]'
                          }`}
                      >
                        {step.label}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 백그라운드 완성 알림(Web Push) 원터치 켜기 배너 */}
          {isMyOrderWaiting && pushState !== 'unsupported' && (
            <div
              className={`rounded-[24px] p-4 shadow-[0_4px_20px_rgba(0,0,0,0.04)] ${pushState === 'subscribed'
                  ? 'border border-[#00A859]/25 bg-[#ECFDF5]'
                  : 'bg-white'
                }`}
            >
              {pushState === 'subscribed' ? (
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0F4C3A] text-white">
                    <BellRing className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-black text-[#0F4C3A]">
                      백그라운드 완성 알림이 켜져 있어요
                    </p>
                    <p className="mt-0.5 text-[11px] font-semibold text-[#4E5968]">
                      카톡을 보거나 화면을 꺼두셔도 음료 완성 시 팝업으로 알려드려요
                    </p>
                  </div>
                </div>
              ) : pushState === 'ios-needs-pwa' ? (
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#F2F4F6] text-[#0F4C3A]">
                    <Bell className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-extrabold text-[#191F28]">
                      아이폰에서도 화면 끄고 완성 알림 받기
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed font-semibold text-[#6B7684]">
                      하단 <strong className="text-[#191F28]">공유(↑) → 홈 화면에 추가</strong>로 열어두시면 매주일 앱처럼 백그라운드 알림을 받을 수 있어요.
                    </p>
                  </div>
                </div>
              ) : pushState === 'denied' ? (
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#FFEEEE] text-[#F04452]">
                    <Bell className="h-5 w-5" />
                  </div>
                  <p className="text-[11px] font-semibold text-[#6B7684]">
                    브라우저 알림 권한이 차단되어 있어요. 설정에서 허용하면 화면을 꺼도 완성 알림이 옵니다.
                  </p>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#ECFDF5] text-[#0F4C3A]">
                      <Bell className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-black text-[#191F28]">
                        화면 꺼도 완성 알림 받기
                      </p>
                      <p className="mt-0.5 text-[11px] font-semibold text-[#6B7684]">
                        카톡 보거나 화면을 잠가도 완성 시 팝업이 떠요
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={enablingPush}
                    onClick={handleEnableBackgroundPush}
                    className="shrink-0 rounded-2xl bg-[#0F4C3A] px-3.5 py-2.5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A3628] active:scale-95 disabled:opacity-50"
                  >
                    {enablingPush ? '켜는 중...' : '알림 켜기'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 세련된 실시간 대기 순서 트래커 UI (Toss 카드 톤) */}
          {isMyOrderWaiting && (
            <div className="overflow-hidden rounded-[28px] bg-white p-5 shadow-[0_4px_20px_rgba(0,0,0,0.04)]">
              {/* 상단 요약 헤더 */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#E8F3FF] text-[#3182F6]">
                    <Coffee className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-xs font-bold text-[#8B95A1]">
                      실시간 내 순서
                    </p>
                    <p className="mt-0.5 text-base font-extrabold text-[#191F28]">
                      {teamsAheadCount === 0 ? (
                        <span className="text-[#00A859]">
                          내 앞 대기 없음 · 바로 제조 차례!
                        </span>
                      ) : (
                        <>
                          내 앞에{' '}
                          <span className="text-[#3182F6]">
                            {teamsAheadCount}팀
                          </span>{' '}
                          <span className="text-sm font-bold text-[#8B95A1]">
                            ({cupsAheadCount}잔)
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                <div className="rounded-2xl bg-[#F2F4F6] px-3.5 py-2 text-right">
                  <span className="block text-[10px] font-bold text-[#8B95A1]">
                    대기 순번
                  </span>
                  <span className="text-xs font-extrabold text-[#3182F6]">
                    {teamsAheadCount === 0
                      ? '1번째 (내 차례)'
                      : `${teamsAheadCount + 1}번째 순서`}
                  </span>
                </div>
              </div>

              {/* 진행 게이지 바 */}
              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[#F2F4F6]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#3182F6] to-[#00C471] transition-all duration-500"
                  style={{ width: `${queueProgressPercent}%` }}
                />
              </div>

              {/* 연결형 타임라인 대기열 카드 트랙 */}
              <div className="relative mt-4">
                <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
                  {/* 1. 카운터 제조 바 */}
                  <div className="flex shrink-0 flex-col items-center justify-center rounded-2xl bg-[#191F28] px-3.5 py-2.5 text-white">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#3182F6]/20 text-[#64A8FF]">
                      <Coffee className="h-3.5 w-3.5" />
                    </span>
                    <span className="mt-1 text-[11px] font-extrabold text-white">
                      제조 바
                    </span>
                    <span className="text-[9px] font-bold text-[#8B95A1]">
                      카운터
                    </span>
                  </div>

                  {/* 2. 내 앞 대기 주문 카드들 */}
                  {ordersAhead.length <= 3 ? (
                    ordersAhead.map((aheadOrder) => {
                      const cupCnt = aheadOrder.total_cups;
                      const isPrep = aheadOrder.status === 'preparing';
                      return (
                        <div
                          key={aheadOrder.order_number}
                          className={`flex shrink-0 flex-col items-center justify-between rounded-2xl px-3.5 py-2 ${isPrep ? 'bg-[#FFF8E6]' : 'bg-[#F2F4F6]'
                            }`}
                        >
                          <span
                            className={`rounded-full px-2 py-0.5 text-[9px] font-extrabold ${isPrep
                                ? 'bg-[#F59E0B] text-white'
                                : 'bg-white text-[#8B95A1]'
                              }`}
                          >
                            {isPrep ? '제조중' : '대기'}
                          </span>
                          <span className="mt-1 font-mono text-xs font-black text-[#191F28]">
                            #{aheadOrder.order_number}
                          </span>
                          <span className="text-[10px] font-bold text-[#4E5968]">
                            {cupCnt}잔
                          </span>
                        </div>
                      );
                    })
                  ) : (
                    <>
                      {(() => {
                        const first = ordersAhead[0];
                        const firstCups = first.total_cups;
                        const isPrep = first.status === 'preparing';
                        return (
                          <div
                            className={`flex shrink-0 flex-col items-center justify-between rounded-2xl px-3.5 py-2 ${isPrep ? 'bg-[#FFF8E6]' : 'bg-[#F2F4F6]'
                              }`}
                          >
                            <span
                              className={`rounded-full px-2 py-0.5 text-[9px] font-extrabold ${isPrep
                                  ? 'bg-[#F59E0B] text-white'
                                  : 'bg-white text-[#8B95A1]'
                                }`}
                            >
                              {isPrep ? '제조중' : '대기'}
                            </span>
                            <span className="mt-1 font-mono text-xs font-black text-[#191F28]">
                              #{first.order_number}
                            </span>
                            <span className="text-[10px] font-bold text-[#4E5968]">
                              {firstCups}잔
                            </span>
                          </div>
                        );
                      })()}

                      <div className="flex shrink-0 flex-col items-center justify-center rounded-2xl bg-[#F2F4F6] px-3 py-2">
                        <span className="text-[11px] font-extrabold text-[#4E5968]">
                          +{ordersAhead.length - 2}팀
                        </span>
                        <span className="text-[9px] font-semibold text-[#8B95A1]">
                          대기 중
                        </span>
                      </div>

                      {(() => {
                        const prev = ordersAhead[ordersAhead.length - 1];
                        const prevCups = prev.total_cups;
                        return (
                          <div className="flex shrink-0 flex-col items-center justify-between rounded-2xl bg-[#F2F4F6] px-3.5 py-2">
                            <span className="rounded-full bg-white px-2 py-0.5 text-[9px] font-extrabold text-[#8B95A1]">
                              내 앞팀
                            </span>
                            <span className="mt-1 font-mono text-xs font-black text-[#191F28]">
                              #{prev.order_number}
                            </span>
                            <span className="text-[10px] font-bold text-[#4E5968]">
                              {prevCups}잔
                            </span>
                          </div>
                        );
                      })()}
                    </>
                  )}

                  {/* 3. 내 주문 하이라이트 카드 */}
                  <div className="flex shrink-0 flex-col items-center justify-between rounded-2xl border-2 border-[#3182F6] bg-[#E8F3FF] px-4 py-2">
                    <span className="rounded-full bg-[#3182F6] px-2 py-0.5 text-[9px] font-extrabold text-white">
                      내 주문
                    </span>
                    <span className="mt-1 font-mono text-sm font-black text-[#3182F6]">
                      #{completedOrder.order_number}
                    </span>
                    <span className="text-[10px] font-extrabold text-[#1B64DA]">
                      {myCupsCount}잔
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 총 결제 금액 + 입금 계좌번호 통합 블록 (Toss 송금 카드 디자인) */}
          <div className="overflow-hidden rounded-[28px] bg-white p-5 shadow-[0_4px_20px_rgba(0,0,0,0.04)]">
            {/* 상단: 총 결제 금액 및 주문자 정보 */}
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-bold text-[#8B95A1]">
                  총 결제 금액
                </span>
                <p className="mt-1 text-3xl font-black tracking-tight text-[#191F28]">
                  {formatCurrency(completedOrder.total_amount)}
                </p>
                <p className="mt-1 text-xs font-semibold text-[#4E5968]">
                  {completedOrder.customer_name} · {completedOrder.phone}
                </p>
              </div>
              <span
                className={`rounded-xl px-3 py-1.5 text-xs font-extrabold ${completedOrder.payment_method === 'transfer'
                    ? 'bg-[#E8F3FF] text-[#3182F6]'
                    : completedOrder.payment_method === 'coupon'
                      ? 'bg-[#F3E8FF] text-[#7E22CE]'
                      : 'bg-[#E8FAF0] text-[#00A859]'
                  }`}
              >
                {completedOrder.payment_method === 'transfer'
                  ? '계좌이체'
                  : completedOrder.payment_method === 'coupon'
                    ? '쿠폰사용'
                    : '현금결제'}
              </span>
            </div>

            {/* 하단: 쿠폰사용 안내 또는 입금 계좌 안내 및 원클릭 복사 */}
            {completedOrder.payment_method === 'coupon' ? (
              <div className="mt-4 rounded-2xl bg-[#F3E8FF]/70 p-4 text-center">
                <p className="text-sm font-extrabold text-[#7E22CE]">
                  🎟️ 라오카페 쿠폰 사용 주문
                </p>
                <p className="mt-1 text-xs font-semibold text-[#6B21A8]">
                  음료 픽업 시 카운터에 라오카페 쿠폰을 전달해 주세요!
                </p>
              </div>
            ) : (
              <div className="mt-4 rounded-2xl bg-[#F2F4F6] p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-extrabold text-[#0F4C3A]">
                    입금 계좌 · {cafeSettings.bank_name}
                  </span>
                  <span className="font-semibold text-[#4E5968]">
                    예금주: {cafeSettings.account_holder}
                  </span>
                </div>

                <p className="mt-1.5 font-mono text-xl font-black tracking-wider text-[#191F28]">
                  {cafeSettings.account_number}
                </p>

                <button
                  type="button"
                  onClick={handleCopyAccount}
                  className={`mt-3.5 flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-extrabold shadow-xs transition active:scale-[0.99] ${copied
                      ? 'bg-[#00A859] text-white'
                      : 'bg-[#0F4C3A] text-white hover:bg-[#0A3628]'
                    }`}
                >
                  {copied ? (
                    <>
                      <Check className="h-4 w-4" />
                      계좌번호가 복사되었어요!
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      계좌번호 복사하기
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* 주문 상세 내역 요약 */}
          <div className="rounded-[28px] bg-white p-5 shadow-[0_4px_20px_rgba(0,0,0,0.04)]">
            <h3 className="mb-3 text-xs font-extrabold text-[#8B95A1]">
              주문한 메뉴
            </h3>
            <ul className="divide-y divide-[#F2F4F6] text-sm">
              {completedOrder.items.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between py-2.5 font-semibold text-[#191F28]"
                >
                  <span>
                    {item.menu_name}{' '}
                    {item.temp_option !== 'NONE' && (
                      <span
                        className={`ml-1 rounded-md px-1.5 py-0.5 text-[11px] font-extrabold ${item.temp_option === 'HOT'
                            ? 'bg-[#FFEEEE] text-[#F04452]'
                            : 'bg-[#E8F3FF] text-[#3182F6]'
                          }`}
                      >
                        {item.temp_option}
                      </span>
                    )}
                  </span>
                  <span className="font-extrabold text-[#191F28]">
                    {item.quantity}개 · {formatCurrency(item.subtotal)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="space-y-2 pt-4">
          {/* 기존 주문을 절대 삭제하지 않고 메뉴판으로 전환 */}
          <button
            type="button"
            onClick={() => {
              setIsViewingMenu(true);
            }}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#191F28] py-4 text-sm font-extrabold text-white shadow-sm transition hover:bg-[#333D4B]"
          >
            <Plus className="h-4 w-4 text-[#64A8FF]" />
            {isOrderFinished
              ? '메뉴판으로 돌아가기'
              : '추가 주문하기 (메뉴판 보기)'}
          </button>
        </div>
      </div>
    );
  }

  const myActiveOrders = myOrders.filter(
    (o) => o.status !== 'completed' && o.status !== 'cancelled'
  );

  // ==========================================================================
  // 기본 메뉴 선택 화면 (모바일 세로형 - IT 대기업 핀테크/사이렌오더 미니멀 윈터 에디션)
  // ==========================================================================
  return (
    <div className="relative mx-auto flex min-h-screen max-w-md flex-col bg-[#F2F4F6] pb-28 text-[#191F28]">
      {/* 처음 /order 웹페이지 열릴 때 3초간 반겨주는 미니멀 지오메트릭 윈터 트리 스플래시 화면 */}
      {showWelcomeSplash && (
        <div
          onClick={() => setShowWelcomeSplash(false)}
          className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0B1F17] px-6 text-center text-white transition-opacity duration-500 ${isSplashFadingOut ? 'pointer-events-none opacity-0' : 'opacity-100'
            }`}
        >
          {/* 은은한 에메랄드/골드 앰비언트 글로우 */}
          <div
            className="pointer-events-none absolute h-72 w-72 rounded-full bg-[#10B981]/15 blur-3xl"
            aria-hidden="true"
          />

          {/* 미니멀 라인아트 & 글래스모피즘 크리스마스 트리 */}
          <div className="relative flex items-center justify-center">
            <svg
              viewBox="0 0 200 220"
              className="h-40 w-40 drop-shadow-[0_12px_28px_rgba(16,185,129,0.2)]"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="treeGradTop" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#34D399" />
                  <stop offset="100%" stopColor="#059669" />
                </linearGradient>
                <linearGradient id="treeGradMid" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10B981" />
                  <stop offset="100%" stopColor="#047857" />
                </linearGradient>
                <linearGradient id="treeGradBot" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#059669" />
                  <stop offset="100%" stopColor="#064E3B" />
                </linearGradient>
              </defs>

              {/* 미니멀 기둥 */}
              <rect
                x="91"
                y="174"
                width="18"
                height="24"
                rx="4"
                fill="#A16207"
                opacity="0.85"
              />

              {/* 지오메트릭 3단 트리 실루엣 (깔끔한 무테 그라데이션 레이어) */}
              <path
                d="M100 84 L40 176 Q100 184 160 176 Z"
                fill="url(#treeGradBot)"
              />
              <path
                d="M100 54 L52 136 Q100 144 148 136 Z"
                fill="url(#treeGradMid)"
              />
              <path
                d="M100 26 L66 94 Q100 100 134 94 Z"
                fill="url(#treeGradTop)"
              />

              {/* 미니멀 골드 라이트 도트 */}
              <circle cx="88" cy="74" r="3" fill="#FDE68A" />
              <circle cx="114" cy="82" r="2.5" fill="#FFFFFF" opacity="0.9" />
              <circle cx="78" cy="118" r="3" fill="#FFFFFF" opacity="0.9" />
              <circle cx="106" cy="114" r="3.5" fill="#FDE68A" />
              <circle cx="126" cy="126" r="2.5" fill="#FDE68A" />
              <circle cx="66" cy="158" r="3.5" fill="#FDE68A" />
              <circle cx="102" cy="160" r="3" fill="#FFFFFF" opacity="0.9" />
              <circle cx="134" cy="156" r="3.5" fill="#FDE68A" />

              {/* 미니멀 4각 다이아몬드 스타 */}
              <path
                d="M100 6 L104 18 L116 22 L104 26 L100 38 L96 26 L84 22 L96 18 Z"
                fill="#FDE68A"
              />
            </svg>
          </div>

          <span className="mt-4 rounded-full border border-white/15 bg-white/5 px-3.5 py-1 text-[11px] font-bold tracking-[0.18em] text-emerald-300/90">
            WINTER SEASON ORDER
          </span>
          <h1 className="mt-3 text-2xl font-black tracking-tight text-white">
            {cafeSettings.cafe_name}
          </h1>
          <p className="mt-1.5 text-xs font-medium text-slate-300">
            따뜻한 교제와 향기로운 음료가 있는 곳
          </p>

          {/* 2.5초 동안 차오르는 슬림 프로그레스 바 */}
          <div className="mt-8 h-1 w-36 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-emerald-400"
              style={{
                animation: 'christmasSplashBar 2.5s ease-out forwards',
              }}
            />
          </div>
          <style>{`
            @keyframes christmasSplashBar {
              0% { width: 8%; }
              100% { width: 100%; }
            }
          `}</style>
        </div>
      )}

      {/* 진행 중인 내 주문이 있을 때 언제든 다시 대기 화면으로 돌아갈 수 있는 상단 고정 바 */}
      {myActiveOrders.length > 0 && (
        <div className="sticky top-0 z-30 bg-[#0F4C3A] px-4 py-3 text-white shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 overflow-hidden">
              <span className="flex h-2 w-2 shrink-0 animate-ping rounded-full bg-emerald-300" />
              <span className="truncate text-xs font-extrabold">
                진행 중 내 주문 {myActiveOrders.length}건 (
                {myActiveOrders.map((o) => `#${o.order_number}`).join(', ')})
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedOrderId(
                  myActiveOrders[myActiveOrders.length - 1].id
                );
                setIsViewingMenu(false);
              }}
              className="shrink-0 rounded-xl bg-white px-3 py-1.5 text-xs font-black text-[#0F4C3A] shadow-2xs hover:bg-emerald-50"
            >
              주문 상태 보기 →
            </button>
          </div>
        </div>
      )}

      {/* 상단 헤더 (토스/사이렌오더 스타일: 화이트 글래스모피즘 + 딥 파인 그린 포인트) */}
      <header className="sticky top-0 z-20 border-b border-[#E5E8EB] bg-white/95 backdrop-blur-md">
        <div className="flex items-center justify-between px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[#0F4C3A] text-white shadow-2xs">
              <Coffee className="h-4 w-4" />
            </div>
            <h1 className="text-base font-extrabold tracking-tight text-[#191F28]">
              {cafeSettings.cafe_name}
            </h1>
          </div>

          {/* 오늘 내가 주문한 내역(영수증 리스트) 열기 버튼 */}
          {myOrders.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedReceiptOrder(null);
                setIsHistoryOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-2xl bg-[#F2F4F6] px-3 py-1.5 text-xs font-extrabold text-[#333D4B] transition hover:bg-[#E5E8EB]"
            >
              🧾 내 주문내역 ({myOrders.length})
            </button>
          )}
        </div>

        {/* 카테고리 탭 (세련된 모노톤 & 딥 파인 액티브 캡슐) */}
        <div className="flex gap-1.5 overflow-x-auto px-4 pb-3 pt-0.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`shrink-0 rounded-2xl px-3.5 py-1.5 text-xs font-extrabold transition ${selectedCategory === 'all'
                ? 'bg-[#0F4C3A] text-white shadow-2xs'
                : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
              }`}
          >
            전체 메뉴
          </button>
          {visibleCategories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.id)}
              className={`shrink-0 rounded-2xl px-3.5 py-1.5 text-xs font-extrabold transition ${selectedCategory === cat.id
                  ? 'bg-[#0F4C3A] text-white shadow-2xs'
                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </header>

      {/* QR 주문 마감(예배시간/준비중) 전체 화면 오버레이 배너 (임팩트 있는 안내) */}
      {isQrOrderPaused && (
        <div
          ref={pauseBannerRef}
          className="mx-4 mt-4 overflow-hidden rounded-[28px] border-2 border-[#F04452] bg-white p-5 text-center shadow-[0_8px_30px_rgba(240,68,82,0.12)] scroll-mt-20 animate-pulse"
        >
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FFEEEE] text-[#F04452]">
            <BellRing className="h-7 w-7 animate-bounce" />
          </div>
          <span className="mt-3 inline-block rounded-full bg-[#FFEEEE] px-3 py-1 text-xs font-black text-[#F04452]">
            주문 접수 일시 마감
          </span>
          <h2 className="mt-2 text-lg font-black text-[#191F28]">
            지금은 모바일 주문을 받지 않고 있어요
          </h2>
          <p className="mt-1.5 text-xs font-bold leading-relaxed text-[#4E5968]">
            {cafeSettings.qr_pause_message ||
              '예배 시간 또는 재료 준비 중입니다. 잠시 후 다시 확인해 주시거나 카운터로 문의해 주세요.'}
          </p>
        </div>
      )}

      {/* 주문 전 메뉴판 상단: 현재 카페 실시간 대기 현황 그래픽 */}
      {!isQrOrderPaused &&
        (() => {
          const totalWaitingTeams = activeQueueOrders.length;
          const totalWaitingCups = activeQueueOrders.reduce(
            (sum, o) => sum + o.total_cups,
            0
          );
          const congestion =
            totalWaitingTeams === 0
              ? {
                label: '바로 제조',
                dotClass: 'bg-[#00C471]',
                badgeClass: 'bg-[#E8FAF0] text-[#00A859]',
              }
              : totalWaitingTeams <= 2
                ? {
                  label: '여유',
                  dotClass: 'bg-[#00C471]',
                  badgeClass: 'bg-[#E8FAF0] text-[#00A859]',
                }
                : totalWaitingTeams <= 5
                  ? {
                    label: '보통',
                    dotClass: 'bg-[#F59E0B]',
                    badgeClass: 'bg-[#FFF8E6] text-[#D97706]',
                  }
                  : {
                    label: '혼잡',
                    dotClass: 'bg-[#F04452]',
                    badgeClass: 'bg-[#FFEEEE] text-[#F04452]',
                  };

          return (
            <div className="mx-4 mt-3.5 rounded-[24px] bg-white p-4 shadow-[0_4px_20px_rgba(0,0,0,0.03)]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#ECFDF5] text-[#0F4C3A]">
                    <Coffee className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`h-2 w-2 rounded-full ${congestion.dotClass}`}
                      />
                      <span className="text-[11px] font-bold text-[#8B95A1]">
                        실시간 매장 대기 현황
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs font-extrabold text-[#191F28]">
                      {totalWaitingTeams === 0 ? (
                        <span className="text-[#0F4C3A]">
                          대기 없음 · 주문 즉시 제조 시작!
                        </span>
                      ) : (
                        <>
                          현재 대기{' '}
                          <span className="text-[#0F4C3A]">
                            {totalWaitingTeams}팀
                          </span>{' '}
                          <span className="text-[#8B95A1]">
                            (총 {totalWaitingCups}잔)
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                <span
                  className={`shrink-0 rounded-xl px-2.5 py-1 text-[11px] font-extrabold ${congestion.badgeClass}`}
                >
                  {congestion.label}
                </span>
              </div>

              {/* 대기 중인 주문이 있을 때만 깔끔한 카드 트랙 표시 */}
              {totalWaitingTeams > 0 && (
                <div className="mt-3 flex items-center gap-1.5 overflow-x-auto rounded-2xl bg-[#F2F4F6] p-2">
                  {activeQueueOrders.slice(0, 3).map((o) => {
                    const cupCnt = o.total_cups;
                    const isPrep = o.status === 'preparing';
                    return (
                      <div
                        key={o.order_number}
                        className={`flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-extrabold ${isPrep
                            ? 'bg-[#FFF8E6] text-[#D97706]'
                            : 'bg-white text-[#4E5968]'
                          }`}
                      >
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[9px] font-extrabold ${isPrep
                              ? 'bg-[#F59E0B] text-white'
                              : 'bg-[#F2F4F6] text-[#8B95A1]'
                            }`}
                        >
                          {isPrep ? '제조중' : '대기'}
                        </span>
                        <span className="font-mono text-[#191F28]">
                          #{o.order_number}
                        </span>
                        <span className="text-[10px] font-bold text-[#8B95A1]">
                          {cupCnt}잔
                        </span>
                      </div>
                    );
                  })}

                  {activeQueueOrders.length > 3 && (
                    <span className="shrink-0 rounded-xl bg-white px-2.5 py-1.5 text-[10px] font-extrabold text-[#4E5968]">
                      +{activeQueueOrders.length - 3}팀
                    </span>
                  )}

                  <div className="ml-auto flex shrink-0 items-center gap-1 rounded-xl bg-[#0F4C3A] px-2.5 py-1.5 text-[10px] font-extrabold text-white">
                    지금 주문 시 {totalWaitingTeams + 1}번째
                  </div>
                </div>
              )}
            </div>
          );
        })()}

      {/* 메뉴 리스트 (팝업 모달 없이 카드를 누르면 그 자리에서 아래로 열려 ICE/HOT 수량을 즉시 올리고 내리는 인라인 UX) */}
      <main className="flex-1 space-y-2.5 p-4">
        {visibleMenus.map((menu) => {
          const isSoldOut = menu.is_sold_out;
          const iceInCart = getCartQtyForMenuTemp(menu.id, 'ICE');
          const hotInCart = getCartQtyForMenuTemp(menu.id, 'HOT');
          const noneInCart = getCartQtyForMenuTemp(menu.id, 'NONE');
          const totalMenuInCart = iceInCart + hotInCart + noneInCart;
          // 카드를 터치해 펼쳐두었거나 이미 1잔 이상 담겨 있으면 인라인 수량 조절 바를 보여줌
          const isExpanded =
            !isSoldOut && (expandedMenuId === menu.id || totalMenuInCart > 0);

          return (
            <div
              key={menu.id}
              className={`overflow-hidden rounded-[22px] bg-white transition-all ${isSoldOut
                  ? 'opacity-60'
                  : totalMenuInCart > 0
                    ? 'ring-2 ring-[#0F4C3A] shadow-[0_6px_20px_rgba(15,76,58,0.1)]'
                    : isExpanded
                      ? 'ring-1 ring-[#191F28]/15 shadow-[0_6px_20px_rgba(0,0,0,0.06)]'
                      : 'shadow-[0_2px_12px_rgba(0,0,0,0.03)]'
                }`}
            >
              {/* 상단 메뉴 헤더 영역 (터치 시 아래 수량 조절 패널만 열림/닫힘 — 누른다고 바로 1잔이 담기지 않고 펼쳐진 뒤 +로 올림) */}
              <div
                role="button"
                tabIndex={isSoldOut ? -1 : 0}
                onClick={() => {
                  if (isSoldOut) return;
                  handleMenuClick(menu);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleMenuClick(menu);
                  }
                }}
                className={`flex w-full items-center justify-between p-4 text-left select-none ${isSoldOut ? 'cursor-not-allowed' : 'cursor-pointer'
                  }`}
              >
                <div className="min-w-0 flex-1 pr-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`text-base font-extrabold ${isSoldOut
                          ? 'text-[#8B95A1] line-through'
                          : 'text-[#191F28]'
                        }`}
                    >
                      {menu.name}
                    </span>
                    {menu.is_new && !isSoldOut && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-extrabold text-[#0F4C3A]">
                        <Sparkles className="h-2.5 w-2.5" /> NEW
                      </span>
                    )}
                    {isSoldOut && (
                      <span className="rounded-lg bg-[#FFEEEE] px-2 py-0.5 text-[11px] font-extrabold text-[#F04452]">
                        품절
                      </span>
                    )}
                  </div>

                  {/* 온도 안내 및 현재 담긴 수량 배지 */}
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                    {menu.has_temp_option ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-[#8B95A1]">
                        <span className="font-bold text-[#3182F6]">ICE</span> /{' '}
                        <span className="font-bold text-[#F04452]">HOT</span> 선택
                      </span>
                    ) : menu.default_temp !== 'NONE' ? (
                      <span
                        className={`font-bold ${menu.default_temp === 'HOT'
                            ? 'text-[#F04452]'
                            : 'text-[#3182F6]'
                          }`}
                      >
                        {menu.default_temp} 전용
                      </span>
                    ) : (
                      <span className="text-[#8B95A1]">디저트/단품</span>
                    )}

                    {/* 현재 담긴 수량 요약 칩 */}
                    {iceInCart > 0 && (
                      <span className="rounded-md bg-[#E8F3FF] px-1.5 py-0.5 text-[11px] font-black text-[#3182F6]">
                        ICE {iceInCart}
                      </span>
                    )}
                    {hotInCart > 0 && (
                      <span className="rounded-md bg-[#FFEEEE] px-1.5 py-0.5 text-[11px] font-black text-[#F04452]">
                        HOT {hotInCart}
                      </span>
                    )}
                    {noneInCart > 0 && (
                      <span className="rounded-md bg-[#ECFDF5] px-1.5 py-0.5 text-[11px] font-black text-[#0F4C3A]">
                        {noneInCart}개 담김
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 text-right">
                  <div>
                    <span
                      className={`text-base font-black ${isSoldOut ? 'text-[#8B95A1]' : 'text-[#191F28]'
                        }`}
                    >
                      {formatCurrency(menu.price)}
                    </span>
                    {!isSoldOut && (
                      <div className="mt-0.5 flex items-center justify-end gap-0.5 text-[11px] font-extrabold text-[#0F4C3A]">
                        <span>
                          {totalMenuInCart > 0
                            ? `${totalMenuInCart}잔 담김`
                            : isExpanded
                              ? '접기'
                              : '+ 선택'}
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* 하단 인라인 펼침 영역: 박스를 누른다고 올라가지 않고 + / - 버튼으로만 정확하게 수량 조절 */}
              {isExpanded && (
                <div className="border-t border-[#F2F4F6] bg-[#F9FAFB] px-3.5 py-3">
                  {menu.has_temp_option ? (
                    <div className="grid grid-cols-2 gap-2.5">
                      {/* 1. 시원한 ICE 인라인 카운터 (+ 버튼으로만 추가) */}
                      <div
                        className={`flex items-center justify-between rounded-2xl border-2 px-3 py-2.5 transition select-none ${iceInCart > 0
                            ? 'border-[#3182F6] bg-[#E8F3FF]'
                            : 'border-slate-200 bg-white'
                          }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <Snowflake className="h-4 w-4 shrink-0 text-[#3182F6]" />
                          <span className="text-xs font-black text-[#1B64DA]">
                            ICE
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={iceInCart === 0}
                            onClick={() =>
                              adjustDirectMenuTempQty(menu, 'ICE', -1)
                            }
                            className="flex h-8 w-8 items-center justify-center rounded-xl bg-white text-[#191F28] shadow-2xs transition active:scale-90 disabled:opacity-30"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span
                            className={`w-5 text-center text-base font-black ${iceInCart > 0
                                ? 'text-[#3182F6]'
                                : 'text-[#8B95A1]'
                              }`}
                          >
                            {iceInCart}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              adjustDirectMenuTempQty(menu, 'ICE', 1)
                            }
                            className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#3182F6] text-white shadow-2xs transition active:scale-90"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* 2. 따뜻한 HOT 인라인 카운터 (+ 버튼으로만 추가) */}
                      <div
                        className={`flex items-center justify-between rounded-2xl border-2 px-3 py-2.5 transition select-none ${hotInCart > 0
                            ? 'border-[#F04452] bg-[#FFEEEE]'
                            : 'border-slate-200 bg-white'
                          }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <Flame className="h-4 w-4 shrink-0 text-[#F04452]" />
                          <span className="text-xs font-black text-[#D92D3A]">
                            HOT
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={hotInCart === 0}
                            onClick={() =>
                              adjustDirectMenuTempQty(menu, 'HOT', -1)
                            }
                            className="flex h-8 w-8 items-center justify-center rounded-xl bg-white text-[#191F28] shadow-2xs transition active:scale-90 disabled:opacity-30"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span
                            className={`w-5 text-center text-base font-black ${hotInCart > 0
                                ? 'text-[#F04452]'
                                : 'text-[#8B95A1]'
                              }`}
                          >
                            {hotInCart}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              adjustDirectMenuTempQty(menu, 'HOT', 1)
                            }
                            className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F04452] text-white shadow-2xs transition active:scale-90"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* 단일 온도(ICE 전용 / HOT 전용 / 디저트) 인라인 수량 조절 바 */
                    <div className="flex items-center justify-between rounded-2xl border border-[#E5E8EB] bg-white px-4 py-2.5">
                      <span className="text-xs font-extrabold text-[#191F28]">
                        {menu.default_temp === 'ICE'
                          ? '❄️ 시원한 ICE 전용'
                          : menu.default_temp === 'HOT'
                            ? '🔥 따뜻한 HOT 전용'
                            : '수량 선택'}
                      </span>

                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          disabled={totalMenuInCart === 0}
                          onClick={() =>
                            adjustDirectMenuTempQty(
                              menu,
                              menu.default_temp,
                              -1
                            )
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#191F28] transition active:scale-90 disabled:opacity-30"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-6 text-center text-base font-black text-[#0F4C3A]">
                          {totalMenuInCart}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            adjustDirectMenuTempQty(
                              menu,
                              menu.default_temp,
                              1
                            )
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0F4C3A] text-white transition active:scale-90"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </main>

      {/* 하단 고정 장바구니 바 (IT 대기업 핀테크/사이렌오더 딥 파인 그린 CTA Bar) */}
      {totalCount > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-30 mx-auto max-w-md border-t border-[#E5E8EB] bg-white/95 p-4 backdrop-blur-md">
          <button
            type="button"
            onClick={() => setIsCheckoutOpen(true)}
            className="flex w-full items-center justify-between rounded-2xl bg-[#0F4C3A] px-5 py-4 text-white shadow-[0_10px_28px_rgba(15,76,58,0.25)] transition hover:bg-[#0A3628] active:scale-[0.99]"
          >
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-xs font-black text-[#0F4C3A]">
                {totalCount}
              </div>
              <span className="text-base font-extrabold">주문하기</span>
            </div>
            <span className="text-lg font-black">
              {formatCurrency(totalAmount)}
            </span>
          </button>
        </div>
      )}

      {/* 주문자 정보 입력 및 최종 주문 바텀시트 (전체 테마와 완벽히 통일된 딥 파인 그린 시스템) */}
      {isCheckoutOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-xs sm:items-center">
          <div className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] bg-white shadow-2xl sm:rounded-[28px]">
            <div className="flex items-center justify-between border-b border-[#F2F4F6] px-6 py-4">
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-[#191F28]">
                <ShoppingBag className="h-5 w-5 text-[#0F4C3A]" />
                주문 확인
              </h2>
              <button
                type="button"
                onClick={() => setIsCheckoutOpen(false)}
                className="rounded-full bg-[#F2F4F6] p-1.5 text-[#4E5968]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={handlePlaceOrder}
              className="flex-1 space-y-5 overflow-y-auto p-6"
            >
              {/* 담긴 메뉴 리스트 */}
              <div className="space-y-2">
                <label className="block text-xs font-extrabold text-[#8B95A1]">
                  선택한 메뉴 ({totalCount}개)
                </label>
                <div className="divide-y divide-white rounded-2xl bg-[#F2F4F6] px-4">
                  {cart.map((item) => (
                    <div
                      key={item.cartKey}
                      className="flex items-center justify-between py-3"
                    >
                      <div>
                        <span className="text-sm font-extrabold text-[#191F28]">
                          {item.menu.name}
                        </span>
                        {item.temp_option !== 'NONE' && (
                          <span
                            className={`ml-1.5 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${item.temp_option === 'HOT'
                                ? 'bg-[#FFEEEE] text-[#F04452]'
                                : 'bg-[#E8F3FF] text-[#3182F6]'
                              }`}
                          >
                            {item.temp_option}
                          </span>
                        )}
                        <p className="text-xs font-semibold text-[#4E5968]">
                          {formatCurrency(item.menu.price * item.quantity)}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.cartKey, -1)}
                          className="rounded-lg bg-white p-1.5 text-[#4E5968] shadow-2xs"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-5 text-center text-sm font-black text-[#191F28]">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.cartKey, 1)}
                          className="rounded-lg bg-white p-1.5 text-[#4E5968] shadow-2xs"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateCartQty(item.cartKey, -item.quantity)
                          }
                          className="ml-1 text-[#F04452]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 주문자 이름 & 휴대폰 번호 전체 입력 */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-extrabold text-[#4E5968]">
                    주문자 이름 *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={ORDER_LIMITS.MAX_CUSTOMER_NAME_LENGTH}
                    placeholder="예: 홍길동"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="mt-1.5 w-full rounded-2xl border border-[#E5E8EB] bg-[#F9FAFB] px-4 py-3.5 text-base font-bold text-[#191F28] focus:border-[#0F4C3A] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-[#4E5968]">
                    휴대폰 번호 *
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={13}
                    required
                    placeholder="010-1234-5678"
                    value={phone}
                    onChange={(e) => setPhone(formatPhoneNumber(e.target.value))}
                    className="mt-1.5 w-full rounded-2xl border border-[#E5E8EB] bg-[#F9FAFB] px-4 py-3.5 text-lg font-black tracking-wider text-[#191F28] focus:border-[#0F4C3A] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* 결제 예정 수단 선택 (딥 파인 그린 통일 테마) */}
              <div>
                <label className="block text-xs font-extrabold text-[#4E5968]">
                  결제 수단 *
                </label>
                <div className="mt-1.5 flex gap-2">
                  {cafeSettings.allow_transfer !== false && (
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('transfer')}
                      className={`flex-1 rounded-2xl border-2 py-3.5 text-xs sm:text-sm font-extrabold transition ${paymentMethod === 'transfer'
                          ? 'border-[#0F4C3A] bg-[#ECFDF5] text-[#0F4C3A]'
                          : 'border-transparent bg-[#F2F4F6] text-[#8B95A1]'
                        }`}
                    >
                      계좌이체
                    </button>
                  )}
                  {cafeSettings.allow_cash !== false && (
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('cash')}
                      className={`flex-1 rounded-2xl border-2 py-3.5 text-xs sm:text-sm font-extrabold transition ${paymentMethod === 'cash'
                          ? 'border-[#0F4C3A] bg-[#ECFDF5] text-[#0F4C3A]'
                          : 'border-transparent bg-[#F2F4F6] text-[#8B95A1]'
                        }`}
                    >
                      현금결제
                    </button>
                  )}
                  {cafeSettings.allow_coupon !== false && (
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('coupon')}
                      className={`flex-1 rounded-2xl border-2 py-3.5 text-xs sm:text-sm font-extrabold transition ${paymentMethod === 'coupon'
                          ? 'border-[#0F4C3A] bg-[#ECFDF5] text-[#0F4C3A]'
                          : 'border-transparent bg-[#F2F4F6] text-[#8B95A1]'
                        }`}
                    >
                      쿠폰사용
                    </button>
                  )}
                </div>
              </div>

              {/* 총 결제 금액 & 주문 완료 버튼 */}
              <div className="border-t border-[#F2F4F6] pt-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-bold text-[#4E5968]">
                    총 결제 금액
                  </span>
                  <span className="text-2xl font-black text-[#0F4C3A]">
                    {formatCurrency(totalAmount)}
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={submitting || cart.length === 0}
                  className="w-full rounded-2xl bg-[#0F4C3A] py-4 text-base font-extrabold text-white shadow-[0_8px_20px_rgba(15,76,58,0.22)] transition hover:bg-[#0A3628] disabled:bg-[#E5E8EB]"
                >
                  {submitting ? '주문 전송 중...' : '주문 접수하기'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 내 주문 내역 (과거 주문 리스트 & 영수증 보기 모달 - 5초 자동 닫힘 없음) */}
      {isHistoryOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-xs sm:items-center">
          <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] bg-white shadow-2xl sm:rounded-[28px]">
            <div className="flex items-center justify-between border-b border-[#F2F4F6] px-5 py-4">
              <div className="flex items-center gap-2">
                {selectedReceiptOrder && (
                  <button
                    type="button"
                    onClick={() => setSelectedReceiptOrder(null)}
                    className="rounded-xl bg-[#F2F4F6] px-2.5 py-1 text-xs font-extrabold text-[#4E5968] hover:bg-[#E5E8EB]"
                  >
                    ← 목록
                  </button>
                )}
                <h2 className="text-base font-extrabold text-[#191F28]">
                  {selectedReceiptOrder
                    ? `주문 #${selectedReceiptOrder.order_number} 영수증`
                    : `내 주문 내역 (${myOrders.length}건)`}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsHistoryOpen(false);
                  setSelectedReceiptOrder(null);
                }}
                className="rounded-full bg-[#F2F4F6] p-1.5 text-[#4E5968] hover:bg-[#E5E8EB]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {selectedReceiptOrder ? (
                /* 상세 영수증 화면 */
                <div className="rounded-3xl bg-[#F2F4F6] p-5">
                  <div className="border-b border-dashed border-[#D1D6DB] pb-3.5 text-center">
                    <p className="text-xs font-bold text-[#8B95A1]">
                      {cafeSettings.cafe_name}
                    </p>
                    <p className="mt-1 font-mono text-2xl font-black text-[#191F28]">
                      주문번호 #{selectedReceiptOrder.order_number}
                    </p>
                    <p className="mt-1 text-[11px] font-semibold text-[#8B95A1]">
                      {new Date(selectedReceiptOrder.created_at).toLocaleString(
                        'ko-KR',
                        {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        }
                      )}
                    </p>
                  </div>

                  {/* 주문자 요약 */}
                  <div className="space-y-1.5 border-b border-dashed border-[#D1D6DB] py-3 text-xs">
                    <div className="flex justify-between">
                      <span className="font-semibold text-[#8B95A1]">주문자</span>
                      <span className="font-extrabold text-[#191F28]">
                        {selectedReceiptOrder.customer_name} (
                        {selectedReceiptOrder.phone})
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-semibold text-[#8B95A1]">
                        결제방식
                      </span>
                      <span className="font-extrabold text-[#191F28]">
                        {selectedReceiptOrder.payment_method === 'transfer'
                          ? '계좌이체'
                          : selectedReceiptOrder.payment_method === 'coupon'
                            ? '쿠폰사용'
                            : '현금결제'}
                      </span>
                    </div>
                  </div>

                  {/* 품목 내역 */}
                  <div className="divide-y divide-[#E5E8EB] py-2">
                    {selectedReceiptOrder.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between py-2.5 text-sm"
                      >
                        <div>
                          <span className="font-extrabold text-[#191F28]">
                            {item.menu_name}
                          </span>
                          {item.temp_option !== 'NONE' && (
                            <span className="ml-1.5 rounded-md bg-white px-1.5 py-0.5 text-[10px] font-bold text-[#4E5968]">
                              {item.temp_option}
                            </span>
                          )}
                          <span className="ml-1.5 text-xs font-bold text-[#8B95A1]">
                            × {item.quantity}
                          </span>
                        </div>
                        <span className="font-mono font-extrabold text-[#191F28]">
                          {formatCurrency(item.subtotal)}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* 합계 */}
                  <div className="mt-2 flex items-center justify-between border-t-2 border-[#191F28] pt-3.5">
                    <span className="text-sm font-extrabold text-[#191F28]">
                      총 합계 (
                      {selectedReceiptOrder.items.reduce(
                        (s, i) => s + i.quantity,
                        0
                      )}
                      개)
                    </span>
                    <span className="text-xl font-black text-[#3182F6]">
                      {formatCurrency(selectedReceiptOrder.total_amount)}
                    </span>
                  </div>
                </div>
              ) : (
                /* 과거 주문 기록 줄줄이 리스트 */
                <div className="space-y-2.5">
                  {myOrders
                    .slice()
                    .reverse()
                    .map((ord) => {
                      const totalCups = ord.items.reduce(
                        (s, i) => s + i.quantity,
                        0
                      );
                      const firstItemName =
                        ord.items[0]?.menu_name || '주문 메뉴';
                      const summaryTitle =
                        ord.items.length > 1
                          ? `${firstItemName} 외 ${ord.items.length - 1}건`
                          : firstItemName;
                      const timeStr = new Date(
                        ord.created_at
                      ).toLocaleTimeString('ko-KR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      });

                      const statusBadge =
                        ord.status === 'ready'
                          ? {
                            label: '제조완료 · 픽업대기 🎉',
                            cls: 'bg-[#00C471] text-white',
                          }
                          : ord.status === 'preparing'
                            ? {
                              label: '제조 중 ☕',
                              cls: 'bg-[#FFF8E6] text-[#D97706]',
                            }
                            : ord.status === 'pending'
                              ? {
                                label: '주문 접수',
                                cls: 'bg-[#E8F3FF] text-[#3182F6]',
                              }
                              : ord.status === 'completed'
                                ? {
                                  label: '수령 완료 ✓',
                                  cls: 'bg-[#E5E8EB] text-[#4E5968]',
                                }
                                : {
                                  label: '취소됨',
                                  cls: 'bg-[#FFEEEE] text-[#F04452]',
                                };

                      return (
                        <button
                          key={ord.id}
                          type="button"
                          onClick={() => setSelectedReceiptOrder(ord)}
                          className="flex w-full items-center justify-between rounded-2xl bg-[#F2F4F6] p-4 text-left transition hover:bg-[#E5E8EB]/70"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-lg bg-[#191F28] px-2.5 py-0.5 font-mono text-xs font-black text-white">
                                #{ord.order_number}
                              </span>
                              <span className="text-xs font-semibold text-[#8B95A1]">
                                {timeStr}
                              </span>
                              <span
                                className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold ${statusBadge.cls}`}
                              >
                                {statusBadge.label}
                              </span>
                            </div>
                            <p className="mt-1.5 truncate text-sm font-extrabold text-[#191F28]">
                              {summaryTitle}{' '}
                              <span className="text-xs font-bold text-[#8B95A1]">
                                (총 {totalCups}개)
                              </span>
                            </p>
                          </div>

                          <div className="ml-3 shrink-0 text-right">
                            <p className="text-base font-black text-[#191F28]">
                              {formatCurrency(ord.total_amount)}
                            </p>
                            <span className="text-[11px] font-extrabold text-[#3182F6]">
                              영수증 보기 →
                            </span>
                          </div>
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
