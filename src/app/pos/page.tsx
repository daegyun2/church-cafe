'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CATEGORY_LABELS,
  formatCurrency,
  formatPhoneNumber,
  ORDER_LIMITS,
} from '@/lib/config';
import {
  AdminAuthError,
  checkAdminSession,
  createMenu,
  createOrder,
  deleteMenu,
  fetchCafeSettings,
  fetchMenus,
  fetchTodayOrders,
  getCachedCafeSettings,
  loginAdminWithPin,
  logoutAdmin,
  reorderMenus,
  subscribeCafeRealtime,
  toggleMenuSoldOut,
  updateCafeSettings,
  updateMenu,
  updateOrderDetails,
  updateOrderStatus,
} from '@/lib/store';
import { isSupabaseConfigured } from '@/lib/supabase';
import {
  CafeSettings,
  CartItem,
  MenuCategory,
  MenuItem,
  Order,
  OrderStatus,
  PaymentMethod,
  TempOption,
} from '@/types/cafe';
import CancelConfirmModal from '@/components/pos/CancelConfirmModal';
import MenuManageModal from '@/components/pos/MenuManageModal';
import OrderEditModal from '@/components/pos/OrderEditModal';
import {
  playPosIncomingOrderAlert,
  stopPosIncomingOrderAlert,
  unlockAudioOnUserGesture,
} from '@/lib/notifications';
import { useWakeLock } from '@/lib/useWakeLock';
import { sendOrderStatusWebPush } from '@/lib/webPush';
import {
  BarChart3,
  BellRing,
  Building2,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  Delete,
  Edit3,
  ExternalLink,
  Flame,
  Lock,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  Snowflake,
  Square,
  Trash2,
  UserPlus,
  Volume2,
  VolumeX,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';

export default function CounterPosPage() {
  const [cafeSettings, setCafeSettings] = useState<CafeSettings>(() =>
    getCachedCafeSettings()
  );
  // POS 앱 관리자 잠금 상태 (서버 HttpOnly 쿠키 세션 기반)
  const [isPosUnlocked, setIsPosUnlocked] = useState<boolean>(false);
  const [checkingPosSession, setCheckingPosSession] = useState<boolean>(true);
  const [posPinInput, setPosPinInput] = useState<string>('');
  const [posPinError, setPosPinError] = useState<boolean>(false);
  const [posPinErrorMsg, setPosPinErrorMsg] = useState<string | null>(null);
  const [verifyingPosPin, setVerifyingPosPin] = useState<boolean>(false);

  const [menus, setMenus] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedCat, setSelectedCat] = useState<MenuCategory | 'all'>('all');

  // 좌측 카운터 직접 주문 상태
  const [posCart, setPosCart] = useState<CartItem[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // 좌측 카운터 직접 주문 패드 열림/숨김 상태 (기본: 옆으로 숨김 처리하여 대기열을 넓게 표시)
  const [isDirectOrderOpen, setIsDirectOrderOpen] = useState<boolean>(false);
  // 신규 주문 음성/벨소리 알림 켜짐 여부
  const [isSoundEnabled, setIsSoundEnabled] = useState<boolean>(true);
  // 대기 경과 시간 게이지 실시간 갱신용 타임스탬프
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 20000);
    return () => clearInterval(timer);
  }, []);

  // 우측 대기열 필터 탭 ('active' | 'completed' | 'cancelled')
  const [queueTab, setQueueTab] = useState<'active' | 'completed' | 'cancelled'>(
    'active'
  );
  // 주문 카드 크기 조절 ('compact': 작게 모아보기 | 'normal': 보통 | 'large': 크게 확대)
  const [cardScale, setCardScale] = useState<'compact' | 'normal' | 'large'>(
    'normal'
  );
  // 주문 일괄 선택(체크박스 & 드래그) 및 일괄 상태 변경
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [isDragSelecting, setIsDragSelecting] = useState(false);
  const [dragSelectTargetState, setDragSelectTargetState] = useState(true);
  const [bulkUpdating, setBulkUpdating] = useState(false);

  // 상단 요약 바 메뉴 하이라이트 필터
  const [highlightedMenuKey, setHighlightedMenuKey] = useState<string | null>(
    null
  );

  // 취소 버튼 롱프레스(누르고 있으면 테두리 한 바퀴 돌고 즉시 취소) 상태
  const [isHoldingCancel, setIsHoldingCancel] = useState(false);
  const cancelHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // [방법 1] 완료(수령 완료) 버튼 롱프레스(0.85초간 누르고 있으면 테두리 한 바퀴 돌고 완료 처리) 상태
  const [isHoldingComplete, setIsHoldingComplete] = useState(false);
  const completeHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  // [방법 2] 실수로 완료를 눌렀을 때 그 자리에서 1초 만에 다시 호출됨(ready)으로 되돌리는 Undo 토스트
  const [recentCompletedSnapshot, setRecentCompletedSnapshot] = useState<{
    orders: { id: string; orderNumber: number; customerName: string; prevStatus: OrderStatus }[];
  } | null>(null);
  const undoCompletedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  // 모달 상태
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [cancellingOrder, setCancellingOrder] = useState<Order | null>(null);
  const [manageModalTab, setManageModalTab] = useState<
    'menus' | 'settings' | null
  >(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedScale = localStorage.getItem('church_cafe_pos_card_scale');
      if (
        savedScale === 'compact' ||
        savedScale === 'normal' ||
        savedScale === 'large'
      ) {
        setCardScale(savedScale);
      }
      const savedDirectPad = localStorage.getItem(
        'church_cafe_pos_direct_order_open'
      );
      if (savedDirectPad === 'true') {
        setIsDirectOrderOpen(true);
      }
      const savedSound = localStorage.getItem('church_cafe_pos_sound_enabled');
      if (savedSound === 'false') {
        setIsSoundEnabled(false);
      }
      // 구버전 클라이언트 sessionStorage 잠금 플래그 잔여 정리
      sessionStorage.removeItem('church_cafe_pos_unlocked');
    }

    // 서버 HttpOnly 세션 쿠키 검증 및 공개 카페 설정(카페명) 조회
    fetchCafeSettings().then(setCafeSettings).catch(() => {});
    checkAdminSession()
      .then((authed) => {
        if (authed) {
          setIsPosUnlocked(true);
        }
      })
      .finally(() => {
        setCheckingPosSession(false);
      });
  }, []);

  const toggleSoundEnabled = () => {
    unlockAudioOnUserGesture();
    setIsSoundEnabled((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        localStorage.setItem('church_cafe_pos_sound_enabled', String(next));
      }
      if (!next) {
        stopPosIncomingOrderAlert();
      }
      return next;
    });
  };

  const handlePosPinDigit = async (digit: string) => {
    unlockAudioOnUserGesture();
    if (verifyingPosPin) return;
    setPosPinError(false);
    setPosPinErrorMsg(null);
    if (posPinInput.length >= 4) return;
    const nextPin = posPinInput + digit;
    setPosPinInput(nextPin);

    if (nextPin.length === 4) {
      setVerifyingPosPin(true);
      try {
        const res = await loginAdminWithPin(nextPin);
        if (res.ok) {
          setIsPosUnlocked(true);
          setPosPinInput('');
          setPosPinError(false);
          setPosPinErrorMsg(null);
        } else {
          setPosPinError(true);
          setPosPinErrorMsg(
            res.error || '비밀번호가 일치하지 않습니다. 다시 눌러주세요.'
          );
          setTimeout(() => setPosPinInput(''), 500);
        }
      } finally {
        setVerifyingPosPin(false);
      }
    }
  };

  const handlePosPinBackspace = () => {
    if (verifyingPosPin) return;
    setPosPinError(false);
    setPosPinErrorMsg(null);
    setPosPinInput((prev) => prev.slice(0, -1));
  };

  const handleLockPos = async () => {
    await logoutAdmin();
    setIsPosUnlocked(false);
    setOrders([]);
    setPosPinInput('');
    setPosPinError(false);
    setPosPinErrorMsg(null);
  };

  const toggleDirectOrderPad = (nextState?: boolean) => {
    setIsDirectOrderOpen((prev) => {
      const target = typeof nextState === 'boolean' ? nextState : !prev;
      if (typeof window !== 'undefined') {
        localStorage.setItem(
          'church_cafe_pos_direct_order_open',
          String(target)
        );
      }
      return target;
    });
  };

  const handleChangeCardScale = (scale: 'compact' | 'normal' | 'large') => {
    setCardScale(scale);
    if (typeof window !== 'undefined') {
      localStorage.setItem('church_cafe_pos_card_scale', scale);
    }
  };

  // POS 태블릿 화면 절전(꺼짐) 방지: 잠금 해제된 동안 화면을 자동으로 깨워둠
  useWakeLock(isPosUnlocked);

  // 카운터 직접 주문 중복 접수 방지용 요청 ID
  const posRequestIdRef = useRef<string | null>(null);
  useEffect(() => {
    posRequestIdRef.current = null;
  }, [posCart, paymentMethod]);

  const loadAllData = useCallback(async () => {
    try {
      const [settingsData, menuList, todayOrders] = await Promise.all([
        fetchCafeSettings(),
        fetchMenus(),
        fetchTodayOrders(),
      ]);
      setCafeSettings(settingsData);
      setMenus(menuList);
      setOrders(todayOrders);
    } catch (err) {
      if (err instanceof AdminAuthError) {
        setIsPosUnlocked(false);
        setOrders([]);
      }
    }
  }, []);

  const loadOrdersOnly = useCallback(async () => {
    try {
      const todayOrders = await fetchTodayOrders();
      setOrders(todayOrders);
    } catch (err) {
      if (err instanceof AdminAuthError) {
        setIsPosUnlocked(false);
        setOrders([]);
      }
    }
  }, []);

  // 로그인 완료(isPosUnlocked === true) 이후에만 주문 데이터 조회 + Realtime + 5초 백업 폴링
  useEffect(() => {
    if (!isPosUnlocked) return;

    loadAllData();

    const unsubscribe = subscribeCafeRealtime(
      (changedTable) => {
        if (changedTable === 'orders' || changedTable === 'order_items') {
          loadOrdersOnly();
        } else {
          loadAllData();
        }
      },
      { debounceMs: 250 }
    );

    const pollInterval = setInterval(() => {
      if (!document.hidden) {
        loadOrdersOnly();
      }
    }, 5000);

    const handleVisibility = () => {
      if (!document.hidden) loadAllData();
    };
    const handleOnline = () => {
      loadAllData();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);

    return () => {
      unsubscribe();
      clearInterval(pollInterval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [isPosUnlocked, loadAllData, loadOrdersOnly]);

  const visibleCategories = cafeSettings.categories.filter(
    (c) => c.is_visible !== false
  );
  const visibleCatIds = new Set(visibleCategories.map((c) => c.id));

  const visibleMenus = menus.filter(
    (m) =>
      m.is_visible &&
      visibleCatIds.has(m.category) &&
      (selectedCat === 'all' || m.category === selectedCat)
  );

  const addMenuToPosCart = (menu: MenuItem, temp: TempOption) => {
    if (menu.is_sold_out) return;
    const finalTemp: TempOption = menu.has_temp_option ? temp : menu.default_temp;
    const cartKey = `${menu.id}-${finalTemp}`;

    setPosCart((prev) => {
      const idx = prev.findIndex((i) => i.cartKey === cartKey);
      if (idx > -1) {
        const updated = [...prev];
        updated[idx] = {
          ...updated[idx],
          quantity: Math.min(
            ORDER_LIMITS.MAX_QUANTITY_PER_ITEM,
            updated[idx].quantity + 1
          ),
        };
        return updated;
      }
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
          temp_option: finalTemp,
          quantity: 1,
        },
      ];
    });
  };

  const updatePosCartQty = (cartKey: string, delta: number) => {
    setPosCart((prev) =>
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

  const posTotalAmount = posCart.reduce(
    (sum, item) => sum + item.menu.price * item.quantity,
    0
  );

  const handleCreatePosOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingOrder) return;
    if (posCart.length === 0) {
      alert('주문할 메뉴를 먼저 선택해 주세요.');
      return;
    }
    const todayPosCount = orders.filter((o) => o.order_source === 'pos').length;
    const finalName = `현장 ${todayPosCount + 1}번`;
    const finalPhone = '010-0000-0000';

    if (!posRequestIdRef.current) {
      posRequestIdRef.current =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `pos-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    }

    setSubmittingOrder(true);
    try {
      await createOrder({
        customer_name: finalName,
        phone: finalPhone,
        payment_method: paymentMethod,
        order_source: 'pos',
        client_request_id: posRequestIdRef.current,
        items: posCart.map((c) => ({
          menu_id: c.menu.id,
          menu_name: c.menu.name,
          temp_option: c.temp_option,
          quantity: c.quantity,
          unit_price: c.menu.price,
        })),
      });
      posRequestIdRef.current = null;
      setPosCart([]);
      setQueueTab('active');
      await loadAllData();
    } catch (err) {
      console.error(err);
      const message =
        err instanceof Error && err.message
          ? err.message
          : '카운터 주문 생성 중 오류가 발생했습니다.';
      alert(message);
      await loadAllData();
    } finally {
      setSubmittingOrder(false);
    }
  };

  // 진행 중 대기열: pending(접수) + preparing(제조중) + ready(제조완료/호출됨)
  const pendingOrders = orders.filter((o) => o.status === 'pending');
  const activeOrders = orders.filter(
    (o) =>
      o.status === 'pending' || o.status === 'preparing' || o.status === 'ready'
  );
  const completedOrders = orders
    .filter((o) => o.status === 'completed')
    .slice()
    .reverse();
  const cancelledOrders = orders
    .filter((o) => o.status === 'cancelled')
    .slice()
    .reverse();

  // 신규 접수(pending) 주문이 있으면 수락할 때까지 "띵~ 띵~ 주문이 들어왔어요 받아주세요" 반복 알림
  useEffect(() => {
    if (!isPosUnlocked || !isSoundEnabled || pendingOrders.length === 0) {
      stopPosIncomingOrderAlert();
      return;
    }

    playPosIncomingOrderAlert();
    const intervalId = setInterval(() => {
      playPosIncomingOrderAlert();
    }, 5500);

    return () => {
      clearInterval(intervalId);
      stopPosIncomingOrderAlert();
    };
  }, [isPosUnlocked, isSoundEnabled, pendingOrders.length]);

  const handleAcceptAllPendingOrders = async () => {
    if (pendingOrders.length === 0 || bulkUpdating) return;
    unlockAudioOnUserGesture();
    stopPosIncomingOrderAlert();
    setBulkUpdating(true);
    try {
      for (const order of pendingOrders) {
        await updateOrderStatus(order.id, 'preparing');
      }
      await loadAllData();
    } finally {
      setBulkUpdating(false);
    }
  };

  const displayedOrders =
    queueTab === 'active'
      ? activeOrders
      : queueTab === 'completed'
        ? completedOrders
        : cancelledOrders;

  const displayedOrderIds = displayedOrders.map((o) => o.id);
  const validSelectedIds = selectedOrderIds.filter((id) =>
    displayedOrderIds.includes(id)
  );
  const isAllDisplayedSelected =
    displayedOrders.length > 0 &&
    validSelectedIds.length === displayedOrders.length;

  useEffect(() => {
    const stopDrag = () => setIsDragSelecting(false);
    window.addEventListener('pointerup', stopDrag);
    return () => window.removeEventListener('pointerup', stopDrag);
  }, []);

  const toggleOrderSelection = (orderId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(orderId)
        ? prev.filter((id) => id !== orderId)
        : [...prev, orderId]
    );
  };

  // 현재 만들어야 할 남은 음료(pending + preparing 주문) 메뉴별 총합
  const remainingDrinksSummary = React.useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        menuName: string;
        tempOption: TempOption;
        quantity: number;
      }
    >();
    for (const order of activeOrders) {
      if (order.status === 'ready') continue; // 이미 호출된 주문은 제조 완료된 상태이므로 제외
      for (const item of order.items) {
        const key = `${item.temp_option}|${item.menu_name}`;
        const existing = map.get(key);
        if (existing) {
          existing.quantity += item.quantity;
        } else {
          map.set(key, {
            key,
            menuName: item.menu_name,
            tempOption: item.temp_option,
            quantity: item.quantity,
          });
        }
      }
    }
    return Array.from(map.values());
  }, [activeOrders]);

  const totalRemainingCups = remainingDrinksSummary.reduce(
    (sum, d) => sum + d.quantity,
    0
  );

  const handleToggleSelectAll = () => {
    if (isAllDisplayedSelected) {
      setSelectedOrderIds([]);
    } else {
      setSelectedOrderIds(displayedOrderIds);
    }
  };

  const handleBulkUpdateStatus = async (targetStatus: OrderStatus) => {
    if (validSelectedIds.length === 0 || bulkUpdating) return;

    unlockAudioOnUserGesture();
    stopPosIncomingOrderAlert();

    // 완료('completed') 처리 직전, 실수 시 즉시 되돌릴 수 있도록 이전 상태 스냅샷 저장 (7초간 Undo 토스트 노출)
    if (targetStatus === 'completed') {
      const targetOrders = orders
        .filter((o) => validSelectedIds.includes(o.id))
        .map((o) => ({
          id: o.id,
          orderNumber: o.order_number,
          customerName: o.customer_name,
          prevStatus:
            o.status === 'pending' || o.status === 'preparing' || o.status === 'ready'
              ? o.status
              : ('ready' as OrderStatus),
        }));

      if (targetOrders.length > 0) {
        setRecentCompletedSnapshot({ orders: targetOrders });
        if (undoCompletedTimerRef.current) {
          clearTimeout(undoCompletedTimerRef.current);
        }
        undoCompletedTimerRef.current = setTimeout(() => {
          setRecentCompletedSnapshot(null);
          undoCompletedTimerRef.current = null;
        }, 7000);
      }
    }

    setBulkUpdating(true);
    try {
      const targetOrdersMap = new Map(orders.map((o) => [o.id, o]));
      for (const id of validSelectedIds) {
        await updateOrderStatus(id, targetStatus);
        // 픽업 호출('ready') 시 손님 스마트폰으로 백그라운드 Web Push 발송 (서버가 DB에서 번호·성함 조회)
        if (targetStatus === 'ready') {
          const ord = targetOrdersMap.get(id);
          if (ord) {
            sendOrderStatusWebPush({
              orderId: ord.id,
              status: 'ready',
            });
          }
        }
      }
      setSelectedOrderIds([]);
      await loadAllData();
    } finally {
      setBulkUpdating(false);
    }
  };

  const handleUndoRecentCompleted = async () => {
    if (!recentCompletedSnapshot || bulkUpdating) return;
    const snapshot = recentCompletedSnapshot.orders;
    if (undoCompletedTimerRef.current) {
      clearTimeout(undoCompletedTimerRef.current);
      undoCompletedTimerRef.current = null;
    }
    setRecentCompletedSnapshot(null);
    setBulkUpdating(true);
    try {
      for (const item of snapshot) {
        // 다시 픽업 대기('ready') 또는 직전 상태로 즉시 되돌림 -> 2층 TV 전광판에도 즉시 복구됨!
        await updateOrderStatus(
          item.id,
          item.prevStatus === 'pending' ? 'preparing' : item.prevStatus
        );
      }
      await loadAllData();
    } finally {
      setBulkUpdating(false);
    }
  };

  const stopHoldComplete = () => {
    if (completeHoldTimerRef.current) {
      clearTimeout(completeHoldTimerRef.current);
      completeHoldTimerRef.current = null;
    }
    setIsHoldingComplete(false);
  };

  const startHoldComplete = () => {
    if (validSelectedIds.length === 0 || bulkUpdating) return;
    stopHoldComplete();
    setIsHoldingComplete(true);
    completeHoldTimerRef.current = setTimeout(() => {
      completeHoldTimerRef.current = null;
      setIsHoldingComplete(false);
      handleBulkUpdateStatus('completed');
    }, 850);
  };

  const stopHoldCancel = () => {
    if (cancelHoldTimerRef.current) {
      clearTimeout(cancelHoldTimerRef.current);
      cancelHoldTimerRef.current = null;
    }
    setIsHoldingCancel(false);
  };

  const startHoldCancel = () => {
    if (validSelectedIds.length === 0 || bulkUpdating) return;
    stopHoldCancel();
    setIsHoldingCancel(true);
    cancelHoldTimerRef.current = setTimeout(() => {
      cancelHoldTimerRef.current = null;
      setIsHoldingCancel(false);
      handleBulkUpdateStatus('cancelled');
    }, 1100);
  };

  useEffect(() => {
    return () => {
      if (cancelHoldTimerRef.current) {
        clearTimeout(cancelHoldTimerRef.current);
      }
      if (completeHoldTimerRef.current) {
        clearTimeout(completeHoldTimerRef.current);
      }
      if (undoCompletedTimerRef.current) {
        clearTimeout(undoCompletedTimerRef.current);
      }
    };
  }, []);

  if (checkingPosSession) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F2F4F6] p-6 text-[#191F28]">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 animate-spin rounded-full border-4 border-[#E5E8EB] border-t-[#3182F6]" />
          <p className="text-sm font-bold text-[#8B95A1]">세션 확인 중...</p>
        </div>
      </div>
    );
  }

  // ==========================================================================
  // POS 관리자 잠금 화면 (PIN 4자리 입력 - 어르신들도 누르기 쉬운 대형 숫자 패드)
  // ==========================================================================
  if (!isPosUnlocked) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F2F4F6] p-6 text-[#191F28]">
        <div className="w-full max-w-md rounded-[32px] bg-white p-8 shadow-[0_4px_24px_rgba(0,0,0,0.06)]">
          <div className="text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#E8F3FF] text-[#3182F6]">
              <Lock className="h-8 w-8" />
            </div>
            <h1 className="text-2xl font-black text-[#191F28]">
              {cafeSettings.cafe_name} POS
            </h1>
            <p className="mt-1.5 text-sm font-bold text-[#4E5968]">
              포스기 시작을 위해 4자리 비밀번호를 눌러주세요
            </p>
          </div>

          <div className="my-7 flex justify-center gap-5">
            {[0, 1, 2, 3].map((idx) => {
              const filled = idx < posPinInput.length;
              return (
                <div
                  key={idx}
                  className={`h-4 w-4 rounded-full transition-all ${
                    posPinError
                      ? 'bg-[#F04452] scale-110'
                      : filled
                        ? 'bg-[#3182F6] scale-110'
                        : 'bg-[#E5E8EB]'
                  }`}
                />
              );
            })}
          </div>

          {posPinError && (
            <p className="mb-4 text-center text-sm font-extrabold text-[#F04452]">
              {posPinErrorMsg || '비밀번호가 일치하지 않습니다. 다시 눌러주세요.'}
            </p>
          )}

          <div className="grid grid-cols-3 gap-3">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handlePosPinDigit(digit)}
                className="rounded-2xl bg-[#F2F4F6] py-5 text-2xl font-black text-[#191F28] transition hover:bg-[#E5E8EB] active:scale-95"
              >
                {digit}
              </button>
            ))}
            <Link
              href="/"
              className="flex items-center justify-center rounded-2xl bg-[#F2F4F6] py-5 text-base font-extrabold text-[#4E5968] hover:bg-[#E5E8EB] hover:text-[#191F28]"
            >
              홈으로
            </Link>
            <button
              type="button"
              onClick={() => handlePosPinDigit('0')}
              className="rounded-2xl bg-[#F2F4F6] py-5 text-2xl font-black text-[#191F28] transition hover:bg-[#E5E8EB] active:scale-95"
            >
              0
            </button>
            <button
              type="button"
              onClick={handlePosPinBackspace}
              className="flex items-center justify-center rounded-2xl bg-[#F2F4F6] py-5 text-[#4E5968] hover:bg-[#E5E8EB] active:scale-95"
            >
              <Delete className="h-7 w-7" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#F2F4F6] text-[#191F28]">
      {/* 상단 POS 헤더 바 (Toss Bank 스타일: 화이트 & 블루/그레이 명도 대비 테마) */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#E5E8EB] bg-white px-4 py-3 sm:px-5">
        {/* 좌측: 카페 브랜드 & 직접 주문 버튼 */}
        <div className="flex items-center gap-2.5">
          <Link
            href="/"
            className="flex items-center gap-2 whitespace-nowrap rounded-2xl bg-[#F2F4F6] px-4 py-2.5 text-sm font-black text-[#191F28] transition hover:bg-[#E5E8EB]"
          >
            <Coffee className="h-5 w-5 shrink-0 text-[#3182F6]" />
            <span className="hidden sm:inline">{cafeSettings.cafe_name}</span>
            <span className="sm:hidden">홈</span>
          </Link>

          <button
            type="button"
            onClick={() => toggleDirectOrderPad()}
            className={`inline-flex items-center gap-2 whitespace-nowrap rounded-2xl px-4 py-2.5 text-sm sm:text-base font-black transition active:scale-95 ${
              isDirectOrderOpen
                ? 'bg-[#3182F6] text-white shadow-xs'
                : 'bg-[#E8F3FF] text-[#3182F6] hover:bg-[#D4E8FF]'
            }`}
          >
            {isDirectOrderOpen ? (
              <PanelLeftClose className="h-5 w-5 shrink-0" />
            ) : (
              <UserPlus className="h-5 w-5 shrink-0" />
            )}
            <span>{isDirectOrderOpen ? '직접주문 닫기' : '+ 직접주문'}</span>
            {posCart.length > 0 && !isDirectOrderOpen && (
              <span className="rounded-full bg-[#3182F6] px-2 py-0.5 text-xs font-black text-white">
                {posCart.reduce((s, i) => s + i.quantity, 0)}
              </span>
            )}
          </button>
        </div>

        {/* 우측: 화이트 & 블루/그레이 톤온톤 운영 버튼 */}
        <div className="flex flex-wrap items-center gap-2">
          {/* 1. 알림음 ON/OFF 고정 라벨 + 슬라이드 토글 스위치 */}
          <button
            type="button"
            role="switch"
            aria-checked={isSoundEnabled}
            onClick={toggleSoundEnabled}
            title={
              isSoundEnabled
                ? '현재 알림음 켜짐 (누르면 꺼집니다)'
                : '현재 알림음 꺼짐 (누르면 켜집니다)'
            }
            className={`inline-flex items-center gap-2.5 whitespace-nowrap rounded-2xl border px-3.5 py-2 text-sm font-extrabold transition active:scale-95 ${
              isSoundEnabled
                ? pendingOrders.length > 0
                  ? 'animate-pulse border-[#F59E0B] bg-[#FFF9EB] text-[#D97706]'
                  : 'border-[#D4E8FF] bg-[#F4F8FF] text-[#191F28]'
                : 'border-transparent bg-[#F2F4F6] text-[#8B95A1]'
            }`}
          >
            <span>알림음</span>
            <span
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
                isSoundEnabled
                  ? pendingOrders.length > 0
                    ? 'bg-[#F59E0B]'
                    : 'bg-[#3182F6]'
                  : 'bg-[#D1D6DB]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform duration-200 ${
                  isSoundEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </span>
          </button>

          {/* 2. 주문접수 ON/OFF 고정 라벨 + 슬라이드 토글 스위치 */}
          <button
            type="button"
            role="switch"
            aria-checked={cafeSettings.is_qr_order_enabled !== false}
            onClick={async () => {
              const nextState = cafeSettings.is_qr_order_enabled === false;
              try {
                const updated = await updateCafeSettings({
                  ...cafeSettings,
                  is_qr_order_enabled: nextState,
                });
                setCafeSettings(updated);
                await loadAllData();
              } catch (err) {
                if (err instanceof AdminAuthError) {
                  setIsPosUnlocked(false);
                  setOrders([]);
                  return;
                }
                console.error(err);
                alert(
                  err instanceof Error && err.message
                    ? err.message
                    : '주문접수 상태 변경 중 오류가 발생했습니다.'
                );
              }
            }}
            title={
              cafeSettings.is_qr_order_enabled !== false
                ? '현재 모바일 주문접수 켜짐 (누르면 주문을 마감합니다)'
                : '현재 모바일 주문접수 마감됨 (누르면 다시 주문을 받습니다)'
            }
            className={`inline-flex items-center gap-2.5 whitespace-nowrap rounded-2xl border px-3.5 py-2 text-sm font-extrabold transition active:scale-95 ${
              cafeSettings.is_qr_order_enabled !== false
                ? 'border-[#D4E8FF] bg-[#F4F8FF] text-[#191F28]'
                : 'border-transparent bg-[#F2F4F6] text-[#8B95A1]'
            }`}
          >
            <span>주문접수</span>
            <span
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
                cafeSettings.is_qr_order_enabled !== false
                  ? 'bg-[#3182F6]'
                  : 'bg-[#D1D6DB]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform duration-200 ${
                  cafeSettings.is_qr_order_enabled !== false
                    ? 'translate-x-5'
                    : 'translate-x-0'
                }`}
              />
            </span>
          </button>

          {/* 3. 메뉴·품절 관리 */}
          <button
            type="button"
            onClick={() => setManageModalTab('menus')}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#F2F4F6] px-4 py-2.5 text-sm font-extrabold text-[#333D4B] transition hover:bg-[#E5E8EB] active:scale-95"
          >
            <Settings2 className="h-4 w-4 shrink-0 text-[#3182F6]" />
            <span>메뉴·품절</span>
            {menus.some((m) => m.is_sold_out) && (
              <span className="rounded-full bg-[#3182F6] px-2 py-0.5 text-xs font-black text-white">
                {menus.filter((m) => m.is_sold_out).length}
              </span>
            )}
          </button>

          {/* 4. 카페 설정 */}
          <button
            type="button"
            onClick={() => setManageModalTab('settings')}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#F2F4F6] px-3.5 py-2.5 text-sm font-extrabold text-[#4E5968] transition hover:bg-[#E5E8EB] hover:text-[#191F28] active:scale-95"
          >
            <Building2 className="h-4 w-4 shrink-0 text-[#3182F6]" />
            <span>설정</span>
          </button>

          {/* 5. 일일 정산 */}
          <Link
            href="/admin"
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#E8F3FF] px-4 py-2.5 text-sm font-extrabold text-[#3182F6] transition hover:bg-[#D4E8FF] active:scale-95"
          >
            <BarChart3 className="h-4 w-4 shrink-0" />
            <span>정산</span>
          </Link>

          {/* 6. 잠금 */}
          <button
            type="button"
            onClick={handleLockPos}
            title="POS 화면 잠금"
            className="inline-flex items-center justify-center rounded-2xl bg-[#F2F4F6] p-2.5 text-[#4E5968] transition hover:bg-[#E5E8EB] hover:text-[#191F28]"
          >
            <Lock className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* 메인 분할 레이아웃: 직접 주문 패드가 닫혀있으면 대기열이 전체 12컬럼을 시원하게 차지 */}
      <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-12">
        {/* ==================================================================
            [좌측 영역 - 5 cols] 카운터 직접 주문 입력 패드 (글씨/버튼 대형화 & 이름 입력 생략 가능)
        ================================================================== */}
        {isDirectOrderOpen && (
          <section className="flex flex-col overflow-hidden border-r border-[#E5E8EB] bg-white lg:col-span-5 shadow-sm transition-all duration-300">
            <div className="border-b border-[#F2F4F6] px-4 pt-3.5 pb-3">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-black text-[#191F28]">
                  <UserPlus className="h-5 w-5 text-[#3182F6]" />
                  직접 주문
                </h2>
                <div className="flex items-center gap-2">
                  {posCart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPosCart([])}
                      className="rounded-xl bg-[#F2F4F6] px-3 py-1.5 text-xs font-extrabold text-[#4E5968] hover:bg-[#E5E8EB]"
                    >
                      비우기
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleDirectOrderPad(false)}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#F2F4F6] px-3 py-1.5 text-xs font-extrabold text-[#4E5968] hover:bg-[#E5E8EB]"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    닫기
                  </button>
                </div>
              </div>

              <div className="flex gap-2 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedCat('all')}
                  className={`shrink-0 rounded-2xl px-4 py-2.5 text-sm font-extrabold transition ${
                    selectedCat === 'all'
                      ? 'bg-[#3182F6] text-white shadow-2xs'
                      : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                  }`}
                >
                  전체
                </button>
                {visibleCategories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCat(cat.id)}
                    className={`shrink-0 rounded-2xl px-4 py-2.5 text-sm font-extrabold transition ${
                      selectedCat === cat.id
                        ? 'bg-[#3182F6] text-white shadow-2xs'
                        : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            </div>

            {/* 메뉴 그리드 (어른들이 누르기 쉽게 큼직한 2열 카드 & 큰 ICE/HOT 버튼) */}
            <div className="flex-1 overflow-y-auto bg-[#F9FAFB] p-3.5">
              <div className="grid grid-cols-2 gap-3">
                {visibleMenus.map((menu) => {
                  const isSoldOut = menu.is_sold_out;
                  return (
                    <div
                      key={menu.id}
                      className={`flex flex-col justify-between rounded-2xl border-2 p-4 transition ${
                        isSoldOut
                          ? 'border-[#E5E8EB] bg-[#F2F4F6] opacity-60'
                          : 'border-[#E5E8EB] bg-white shadow-[0_2px_10px_rgba(0,0,0,0.03)]'
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-1">
                          <span
                            className={`text-base sm:text-lg font-black leading-snug ${
                              isSoldOut
                                ? 'line-through text-[#8B95A1]'
                                : 'text-[#191F28]'
                            }`}
                          >
                            {menu.name}
                          </span>
                          {menu.is_new && !isSoldOut && (
                            <span className="shrink-0 rounded-lg bg-[#E8F3FF] px-2 py-0.5 text-[11px] font-black text-[#3182F6]">
                              NEW
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-sm font-extrabold text-[#4E5968]">
                          {formatCurrency(menu.price)}
                        </p>
                      </div>

                      <div className="mt-3.5">
                        {isSoldOut ? (
                          <div className="w-full rounded-xl bg-[#F2F4F6] py-3 text-center text-sm font-extrabold text-[#8B95A1]">
                            품절됨
                          </div>
                        ) : menu.has_temp_option ? (
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => addMenuToPosCart(menu, 'ICE')}
                              className="flex items-center justify-center gap-1 rounded-xl bg-[#E8F3FF] py-3 text-sm font-black text-[#3182F6] transition hover:bg-[#3182F6] hover:text-white active:scale-95"
                            >
                              <Snowflake className="h-4 w-4" /> ICE
                            </button>
                            <button
                              type="button"
                              onClick={() => addMenuToPosCart(menu, 'HOT')}
                              className="flex items-center justify-center gap-1 rounded-xl bg-[#FFEEEE] py-3 text-sm font-black text-[#F04452] transition hover:bg-[#F04452] hover:text-white active:scale-95"
                            >
                              <Flame className="h-4 w-4" /> HOT
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              addMenuToPosCart(menu, menu.default_temp)
                            }
                            className={`flex w-full items-center justify-center gap-1 rounded-xl py-3 text-sm font-black transition active:scale-95 ${
                              menu.default_temp === 'HOT'
                                ? 'bg-[#FFEEEE] text-[#F04452] hover:bg-[#F04452] hover:text-white'
                                : menu.default_temp === 'ICE'
                                  ? 'bg-[#E8F3FF] text-[#3182F6] hover:bg-[#3182F6] hover:text-white'
                                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#333D4B] hover:text-white'
                            }`}
                          >
                            {menu.default_temp === 'HOT' && (
                              <Flame className="h-4 w-4" />
                            )}
                            {menu.default_temp === 'ICE' && (
                              <Snowflake className="h-4 w-4" />
                            )}
                            <span>
                              + 담기 (
                              {menu.default_temp === 'NONE'
                                ? '단품'
                                : menu.default_temp}
                              )
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 좌측 하단: 담긴 메뉴 & 결제수단 선택 */}
            <form
              onSubmit={handleCreatePosOrder}
              className="border-t-2 border-[#E5E8EB] bg-white p-4"
            >
              {posCart.length > 0 ? (
                <div className="mb-3 max-h-40 space-y-2 overflow-y-auto rounded-2xl bg-[#F2F4F6] p-3">
                  {posCart.map((item) => (
                    <div
                      key={item.cartKey}
                      className="flex items-center justify-between rounded-xl bg-white px-3 py-2 shadow-2xs"
                    >
                      <div className="flex items-center gap-2">
                        {item.temp_option !== 'NONE' && (
                          <span
                            className={`rounded-lg px-2 py-0.5 text-xs font-black ${
                              item.temp_option === 'HOT'
                                ? 'bg-[#FFEEEE] text-[#F04452]'
                                : 'bg-[#E8F3FF] text-[#3182F6]'
                            }`}
                          >
                            {item.temp_option}
                          </span>
                        )}
                        <span className="text-sm sm:text-base font-black text-[#191F28]">
                          {item.menu.name}
                        </span>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <div className="flex items-center rounded-xl bg-[#F2F4F6] p-0.5">
                          <button
                            type="button"
                            onClick={() => updatePosCartQty(item.cartKey, -1)}
                            className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-[#191F28] shadow-2xs active:scale-95"
                          >
                            <Minus className="h-4 w-4" />
                          </button>
                          <span className="w-7 text-center text-base font-black text-[#191F28]">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updatePosCartQty(item.cartKey, 1)}
                            className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-[#191F28] shadow-2xs active:scale-95"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>
                        <span className="w-16 text-right text-sm font-extrabold text-[#191F28]">
                          {formatCurrency(item.menu.price * item.quantity)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updatePosCartQty(item.cartKey, -item.quantity)
                          }
                          className="p-1 text-[#8B95A1] hover:text-[#4E5968]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mb-3 rounded-2xl bg-[#F2F4F6] py-3.5 text-center text-sm font-bold text-[#8B95A1]">
                  메뉴를 선택해 주세요
                </div>
              )}

              {/* 결제수단 3버튼 (Toss 블루 & 화이트 톤온톤) */}
              <div className="mb-2.5 grid grid-cols-3 gap-2 rounded-2xl bg-[#F2F4F6] p-1.5">
                <button
                  type="button"
                  onClick={() => setPaymentMethod('cash')}
                  className={`rounded-xl py-3 text-base font-black transition ${
                    paymentMethod === 'cash'
                      ? 'bg-[#3182F6] text-white shadow-xs'
                      : 'bg-white text-[#4E5968] hover:bg-[#E8F3FF] hover:text-[#3182F6]'
                  }`}
                >
                  현금
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('transfer')}
                  className={`rounded-xl py-3 text-base font-black transition ${
                    paymentMethod === 'transfer'
                      ? 'bg-[#3182F6] text-white shadow-xs'
                      : 'bg-white text-[#4E5968] hover:bg-[#E8F3FF] hover:text-[#3182F6]'
                  }`}
                >
                  계좌
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('coupon')}
                  className={`rounded-xl py-3 text-base font-black transition ${
                    paymentMethod === 'coupon'
                      ? 'bg-[#3182F6] text-white shadow-xs'
                      : 'bg-white text-[#4E5968] hover:bg-[#E8F3FF] hover:text-[#3182F6]'
                  }`}
                >
                  쿠폰
                </button>
              </div>

              <button
                type="submit"
                disabled={submittingOrder || posCart.length === 0}
                className="flex w-full items-center justify-between rounded-2xl bg-[#3182F6] px-6 py-4 text-lg font-black text-white shadow-md transition hover:bg-[#1B64DA] active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-[#E5E8EB] disabled:text-[#8B95A1]"
              >
                <span>
                  접수 ({posCart.reduce((s, i) => s + i.quantity, 0)}잔)
                </span>
                <span className="text-xl font-black text-white">
                  {formatCurrency(posTotalAmount)}
                </span>
              </button>
            </form>
          </section>
        )}

        {/* ==================================================================
            [우측 영역] 실시간 주문 대기열 & 손님 알림 전송 (어르신 맞춤형 큼직한 글씨·버튼)
        ================================================================== */}
        <section
          className={`relative flex flex-col overflow-hidden bg-[#F2F4F6] transition-all duration-300 ${
            isDirectOrderOpen ? 'lg:col-span-7' : 'lg:col-span-12'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E5E8EB] bg-white px-5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-2xl bg-[#F2F4F6] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setQueueTab('active');
                    setSelectedOrderIds([]);
                  }}
                  className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm sm:text-base font-black transition ${
                    queueTab === 'active'
                      ? 'bg-white text-[#191F28] shadow-2xs'
                      : 'text-[#8B95A1] hover:text-[#4E5968]'
                  }`}
                >
                  <Clock className="h-4 w-4 text-[#3182F6]" />
                  대기열
                  <span className="rounded-full bg-[#3182F6] px-2.5 py-0.5 text-xs font-black text-white">
                    {activeOrders.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setQueueTab('completed');
                    setSelectedOrderIds([]);
                  }}
                  className={`flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm sm:text-base font-black transition ${
                    queueTab === 'completed'
                      ? 'bg-white text-[#3182F6] shadow-2xs'
                      : 'text-[#8B95A1] hover:text-[#4E5968]'
                  }`}
                >
                  <CheckCircle2 className="h-4 w-4" />
                  완료 ({completedOrders.length})
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setQueueTab('cancelled');
                    setSelectedOrderIds([]);
                  }}
                  className={`flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm sm:text-base font-black transition ${
                    queueTab === 'cancelled'
                      ? 'bg-white text-[#3182F6] shadow-2xs'
                      : 'text-[#8B95A1] hover:text-[#4E5968]'
                  }`}
                >
                  <XCircle className="h-4 w-4" />
                  취소 ({cancelledOrders.length})
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {/* 주문 카드 크기 조절 스위치 */}
              <div className="flex items-center gap-1 rounded-2xl bg-[#F2F4F6] p-1">
                {(
                  [
                    { key: 'compact', label: '작게' },
                    { key: 'normal', label: '기본' },
                    { key: 'large', label: '크게' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => handleChangeCardScale(opt.key)}
                    className={`rounded-xl px-3 py-1.5 text-xs sm:text-sm font-extrabold transition ${
                      cardScale === opt.key
                        ? 'bg-white text-[#3182F6] shadow-2xs'
                        : 'text-[#8B95A1] hover:text-[#4E5968]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="hidden text-right text-sm font-bold text-[#4E5968] xl:block">
                매출:{' '}
                <strong className="text-base font-black text-[#3182F6]">
                  {formatCurrency(
                    completedOrders.reduce((s, o) => s + o.total_amount, 0)
                  )}
                </strong>
              </div>
            </div>
          </div>

          {/* 상단 실시간 제조 요약 바: 지금 만들어야 할 전체 남은 음료를 메뉴별로 합산 표시 (터치 시 해당 주문 하이라이트) */}
          {queueTab === 'active' && remainingDrinksSummary.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-[#E5E8EB] bg-[#F8FAFC] px-5 py-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#3182F6] px-3 py-1.5 text-xs sm:text-sm font-black text-white shadow-2xs">
                <Coffee className="h-4 w-4" />
                남은 제조 {totalRemainingCups}잔
              </span>

              <div className="flex flex-wrap items-center gap-1.5">
                {remainingDrinksSummary.map((drink) => {
                  const isHighlighted = highlightedMenuKey === drink.key;
                  return (
                    <button
                      key={drink.key}
                      type="button"
                      onClick={() =>
                        setHighlightedMenuKey((prev) =>
                          prev === drink.key ? null : drink.key
                        )
                      }
                      title="누르면 이 메뉴가 포함된 주문 블록만 강조됩니다"
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs sm:text-sm font-black transition active:scale-95 ${
                        isHighlighted
                          ? 'border-[#3182F6] bg-[#3182F6] text-white shadow-xs'
                          : 'border-[#D1D6DB] bg-white text-[#191F28] hover:border-[#3182F6] hover:bg-[#E8F3FF]'
                      }`}
                    >
                      {drink.tempOption !== 'NONE' && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[11px] font-black ${
                            isHighlighted
                              ? 'bg-white/20 text-white'
                              : drink.tempOption === 'HOT'
                                ? 'bg-[#FFEEEE] text-[#F04452]'
                                : 'bg-[#E8F3FF] text-[#3182F6]'
                          }`}
                        >
                          {drink.tempOption}
                        </span>
                      )}
                      <span>{drink.menuName}</span>
                      <span
                        className={`rounded-lg px-2 py-0.5 text-xs sm:text-sm font-black ${
                          isHighlighted
                            ? 'bg-white text-[#3182F6]'
                            : 'bg-[#E8F3FF] text-[#3182F6]'
                        }`}
                      >
                        {drink.quantity}
                      </span>
                    </button>
                  );
                })}

                {highlightedMenuKey && (
                  <button
                    type="button"
                    onClick={() => setHighlightedMenuKey(null)}
                    className="rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 text-xs font-extrabold text-[#6B7684] hover:bg-[#E5E8EB]"
                  >
                    필터 해제
                  </button>
                )}
              </div>
            </div>
          )}

          {/* [방법 2] 완료 처리 직후 7초간 상단에 뜨는 즉시 되돌리기(Undo) 안전망 배너 */}
          {recentCompletedSnapshot && (
            <div className="pointer-events-none absolute inset-x-0 top-16 z-40 flex justify-center px-4">
              <div className="pointer-events-auto flex flex-wrap items-center gap-3 rounded-2xl border-2 border-[#3182F6] bg-[#191F28]/95 px-5 py-3 text-white shadow-[0_12px_32px_rgba(0,0,0,0.28)] backdrop-blur-md">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-[#00C471]" />
                <span className="text-sm sm:text-base font-extrabold">
                  {recentCompletedSnapshot.orders.length === 1
                    ? `#${recentCompletedSnapshot.orders[0].orderNumber} ${recentCompletedSnapshot.orders[0].customerName}님 주문이 수령 완료 처리되었습니다.`
                    : `${recentCompletedSnapshot.orders.length}건의 주문이 수령 완료 처리되었습니다.`}
                </span>
                <button
                  type="button"
                  onClick={handleUndoRecentCompleted}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#3182F6] px-4 py-2 text-sm font-black text-white shadow-xs transition hover:bg-[#1B64DA] active:scale-95"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>실수예요! 다시 대기열로 되돌리기</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRecentCompletedSnapshot(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                  title="닫기"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* 하단 고정 플로팅 컨트롤 독: [전체 선택]과 일괄 처리 버튼들이 한곳에 모여 손가락 동선이 겹치지 않음 */}
          {displayedOrders.length > 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-5 z-30 flex justify-center px-4">
              <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 rounded-[28px] border border-[#D1D6DB] bg-white/95 px-4 py-3 text-[#191F28] shadow-[0_14px_40px_rgba(25,31,40,0.14)] backdrop-blur-md">
                {/* 1. 전체 선택 / 전체 해제 버튼 (항상 하단 독 좌측에 고정) */}
                <button
                  type="button"
                  onClick={handleToggleSelectAll}
                  className={`inline-flex items-center gap-2 rounded-2xl px-4 py-3 text-base font-black transition active:scale-95 ${
                    isAllDisplayedSelected
                      ? 'bg-[#E8F3FF] text-[#3182F6]'
                      : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                  }`}
                >
                  {isAllDisplayedSelected ? (
                    <CheckSquare className="h-5 w-5 text-[#3182F6]" />
                  ) : (
                    <Square className="h-5 w-5 text-[#8B95A1]" />
                  )}
                  <span>{isAllDisplayedSelected ? '전체 해제' : '전체 선택'}</span>
                </button>

                {/* 신규 접수(pending) 주문이 있고 아직 선택 전일 때 바로 옆에 주황색 수락 버튼 표시 */}
                {pendingOrders.length > 0 && validSelectedIds.length === 0 && (
                  <button
                    type="button"
                    disabled={bulkUpdating}
                    onClick={handleAcceptAllPendingOrders}
                    className="inline-flex items-center gap-1.5 rounded-2xl bg-[#F59E0B] px-5 py-3 text-base font-black text-white shadow-xs transition hover:bg-[#D97706] active:scale-95 disabled:opacity-50 animate-pulse"
                  >
                    <BellRing className="h-5 w-5" />
                    <span>신규 {pendingOrders.length}건 수락</span>
                  </button>
                )}

                {/* 2. 선택된 주문이 있을 때 바로 옆에 일괄 액션 버튼 노출 */}
                {validSelectedIds.length > 0 && (
                  <>
                    <div className="mx-1 h-7 w-[1.5px] bg-[#E5E8EB]" />

                    <span className="rounded-xl bg-[#E8F3FF] px-3.5 py-2 text-base font-black text-[#3182F6]">
                      {validSelectedIds.length}건
                    </span>

                    {queueTab === 'active' ? (
                      <>
                        <button
                          type="button"
                          disabled={bulkUpdating}
                          onClick={() => handleBulkUpdateStatus('preparing')}
                          className="inline-flex items-center gap-1.5 rounded-2xl bg-[#E8F3FF] px-5 py-3 text-base font-black text-[#3182F6] transition hover:bg-[#D4E8FF] active:scale-95 disabled:opacity-50"
                        >
                          <Play className="h-4 w-4" />
                          제조
                        </button>
                        <button
                          type="button"
                          disabled={bulkUpdating}
                          onClick={() => handleBulkUpdateStatus('ready')}
                          className="inline-flex items-center gap-1.5 rounded-2xl bg-[#E8FAF0] px-5 py-3 text-base font-black text-[#00A859] transition hover:bg-[#D1F5E1] active:scale-95 disabled:opacity-50"
                        >
                          <BellRing className="h-4 w-4" />
                          호출
                        </button>
                        {/* [방법 1] 수령 완료 버튼: 실수로 툭 눌러서 전광판에서 사라지는 것을 방지하기 위해 0.85초간 꾹 누르면 테두리가 한 바퀴 돌고 완료됨 */}
                        <button
                          type="button"
                          disabled={bulkUpdating}
                          onPointerDown={(e) => {
                            e.preventDefault();
                            startHoldComplete();
                          }}
                          onPointerUp={stopHoldComplete}
                          onPointerLeave={stopHoldComplete}
                          onPointerCancel={stopHoldComplete}
                          onContextMenu={(e) => e.preventDefault()}
                          title="손님이 음료를 받아갈 때 0.8초간 꾹 누르고 있으면 완료 처리됩니다"
                          className={`relative inline-flex select-none items-center gap-1.5 overflow-hidden rounded-2xl px-5 py-3 text-base font-black text-white shadow-xs transition disabled:opacity-50 ${
                            isHoldingComplete
                              ? 'scale-95 bg-[#1B64DA]'
                              : 'bg-[#3182F6] hover:bg-[#1B64DA]'
                          }`}
                        >
                          <svg
                            className="pointer-events-none absolute inset-0 h-full w-full"
                            aria-hidden="true"
                          >
                            <rect
                              x="1.5"
                              y="1.5"
                              width="calc(100% - 3px)"
                              height="calc(100% - 3px)"
                              rx="14"
                              ry="14"
                              fill="none"
                              stroke="#FDE047"
                              strokeWidth="3.5"
                              strokeLinecap="round"
                              pathLength={100}
                              strokeDasharray={100}
                              strokeDashoffset={isHoldingComplete ? 0 : 100}
                              style={{
                                transition: isHoldingComplete
                                  ? 'stroke-dashoffset 850ms linear'
                                  : 'stroke-dashoffset 150ms ease-out',
                              }}
                            />
                          </svg>
                          <CheckCircle2 className="h-4 w-4" />
                          <span>수령완료 (꾹)</span>
                        </button>
                        {validSelectedIds.length === 1 && (
                          <button
                            type="button"
                            disabled={bulkUpdating}
                            onClick={() => {
                              const targetOrder = displayedOrders.find(
                                (o) => o.id === validSelectedIds[0]
                              );
                              if (targetOrder) setEditingOrder(targetOrder);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-2xl bg-[#F2F4F6] px-4 py-3 text-base font-black text-[#4E5968] transition hover:bg-[#E5E8EB] active:scale-95 disabled:opacity-50"
                          >
                            <Edit3 className="h-4 w-4" />
                            수정
                          </button>
                        )}
                        {/* 취소 버튼: 길게 누르고 있으면(1.1초) 버튼 테두리가 한 바퀴 돌고 즉시 취소 */}
                        <button
                          type="button"
                          disabled={bulkUpdating}
                          onPointerDown={(e) => {
                            e.preventDefault();
                            startHoldCancel();
                          }}
                          onPointerUp={stopHoldCancel}
                          onPointerLeave={stopHoldCancel}
                          onPointerCancel={stopHoldCancel}
                          onContextMenu={(e) => e.preventDefault()}
                          title="길게 누르고 있으면 테두리가 한 바퀴 돌면서 주문이 취소됩니다"
                          className={`relative inline-flex select-none items-center gap-1.5 overflow-hidden rounded-2xl px-4 py-3 text-base font-black transition disabled:opacity-50 ${
                            isHoldingCancel
                              ? 'scale-95 bg-[#FFEEEE] text-[#F04452]'
                              : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                          }`}
                        >
                          {/* 버튼을 누르고 있을 때 테두리를 따라 한 바퀴 도는 SVG 프로그레스 링 */}
                          <svg
                            className="pointer-events-none absolute inset-0 h-full w-full"
                            aria-hidden="true"
                          >
                            <rect
                              x="1.5"
                              y="1.5"
                              width="calc(100% - 3px)"
                              height="calc(100% - 3px)"
                              rx="14"
                              ry="14"
                              fill="none"
                              stroke="#F04452"
                              strokeWidth="3"
                              strokeLinecap="round"
                              pathLength={100}
                              strokeDasharray={100}
                              strokeDashoffset={isHoldingCancel ? 0 : 100}
                              style={{
                                transition: isHoldingCancel
                                  ? 'stroke-dashoffset 1100ms linear'
                                  : 'stroke-dashoffset 150ms ease-out',
                              }}
                            />
                          </svg>
                          <XCircle className="h-4 w-4" />
                          <span>취소</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={bulkUpdating}
                        onClick={() => handleBulkUpdateStatus('preparing')}
                        className="inline-flex items-center gap-2 rounded-2xl bg-[#3182F6] px-5 py-3 text-base font-black text-white transition hover:bg-[#1B64DA] active:scale-95 disabled:opacity-50"
                      >
                        <RotateCcw className="h-4 w-4" />
                        복구
                      </button>
                    )}

                    {!isAllDisplayedSelected && (
                      <button
                        type="button"
                        onClick={() => setSelectedOrderIds([])}
                        className="inline-flex items-center gap-1 rounded-2xl bg-[#F2F4F6] px-4 py-3 text-base font-extrabold text-[#6B7684] hover:bg-[#E5E8EB]"
                      >
                        <X className="h-4 w-4" />
                        해제
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* 대기열 카드 리스트 */}
          <div className="flex-1 overflow-y-auto p-4 pb-28 select-none">
            {displayedOrders.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center rounded-[28px] bg-white p-12 text-center shadow-[0_4px_20px_rgba(0,0,0,0.03)]">
                <div className="flex h-20 w-20 items-center justify-center rounded-3xl bg-[#F2F4F6] text-[#8B95A1]">
                  <Coffee className="h-10 w-10" />
                </div>
                <p className="mt-4 text-xl font-black text-[#4E5968]">
                  {queueTab === 'active'
                    ? '현재 대기 중인 주문이 없습니다'
                    : queueTab === 'completed'
                      ? '아직 완료된 주문이 없습니다'
                      : '취소된 주문이 없습니다'}
                </p>
                <p className="mt-2 text-sm font-bold text-[#8B95A1]">
                  손님이 QR로 주문하거나 상단 [+ 카운터 직접 주문]을 눌러 접수하면 여기에 크게 표시됩니다
                </p>
              </div>
            ) : (
              <div
                className={`grid ${
                  isDirectOrderOpen
                    ? cardScale === 'compact'
                      ? 'grid-cols-2 gap-2.5 xl:grid-cols-3'
                      : cardScale === 'large'
                        ? 'grid-cols-1 gap-5'
                        : 'grid-cols-1 gap-4 xl:grid-cols-2'
                    : cardScale === 'compact'
                      ? 'grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5'
                      : cardScale === 'large'
                        ? 'grid-cols-1 gap-5 md:grid-cols-2'
                        : 'grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'
                }`}
              >
                {displayedOrders.map((order, idx) => {
                  const isActive =
                    order.status === 'pending' ||
                    order.status === 'preparing' ||
                    order.status === 'ready';
                  const isPending = order.status === 'pending';
                  const isReadyGreen = order.status === 'ready';
                  const isSelected = validSelectedIds.includes(order.id);

                  const elapsedMins = Math.max(
                    0,
                    Math.floor(
                      (nowMs - new Date(order.created_at).getTime()) / 60000
                    )
                  );

                  // 상단 요약 바에서 특정 메뉴를 클릭했을 때 해당 메뉴가 포함된 주문인지 여부
                  const hasHighlightedMenu =
                    !highlightedMenuKey ||
                    order.items.some(
                      (i) =>
                        `${i.temp_option}|${i.menu_name}` === highlightedMenuKey
                    );

                  // 1. 접수가 필요한 신규 주문(pending) -> 주황 테마
                  // 2. 제조완료/호출됨(ready 또는 모든 음료 체크 완료) -> 초록 테마
                  // 3. 제조 중(preparing) -> 토스 화이트 & 블루 테마
                  const cardContainerStyle = isPending
                    ? isSelected
                      ? 'border-[#D97706] bg-[#FFF3C4] shadow-[0_10px_28px_rgba(245,158,11,0.25)] ring-2 ring-[#F59E0B]/40'
                      : 'border-[#F59E0B] bg-[#FFF9EB] shadow-[0_8px_24px_rgba(245,158,11,0.18)] ring-2 ring-[#F59E0B]/20'
                    : isReadyGreen
                      ? isSelected
                        ? 'border-[#00A859] bg-[#D1F5E1] shadow-[0_10px_28px_rgba(0,196,113,0.22)] ring-2 ring-[#00C471]/40'
                        : 'border-[#00C471] bg-[#ECFDF5] shadow-[0_6px_20px_rgba(0,196,113,0.14)] ring-1 ring-[#00C471]/20'
                      : isSelected
                        ? 'border-[#3182F6] bg-[#F4F8FF] shadow-[0_10px_28px_rgba(49,130,246,0.18)] ring-2 ring-[#3182F6]/25'
                        : !isActive
                          ? 'border-transparent bg-white opacity-85 shadow-[0_2px_12px_rgba(0,0,0,0.03)]'
                          : idx === 0
                            ? 'border-[#3182F6] bg-white shadow-[0_8px_24px_rgba(49,130,246,0.14)] ring-1 ring-[#3182F6]/20'
                            : 'border-[#E5E8EB] bg-white shadow-[0_2px_12px_rgba(0,0,0,0.03)]';

                  const highlightFilterStyle =
                    highlightedMenuKey && isActive
                      ? hasHighlightedMenu
                        ? 'ring-4 ring-[#3182F6]'
                        : 'opacity-35'
                      : '';

                  const numberBadgeStyle = isPending
                    ? 'bg-[#F59E0B] text-white'
                    : isReadyGreen
                      ? 'bg-[#00C471] text-white'
                      : !isActive
                        ? 'bg-[#F2F4F6] text-[#6B7684]'
                        : idx === 0
                          ? 'bg-[#3182F6] text-white'
                          : 'bg-[#E8F3FF] text-[#1B64DA]';

                  return (
                    <div
                      key={order.id}
                      onClick={(e) => {
                        const target = e.target as HTMLElement;
                        if (target.closest('button')) return;
                        toggleOrderSelection(order.id);
                      }}
                      onPointerEnter={() => {
                        if (!isDragSelecting) return;
                        setSelectedOrderIds((prev) => {
                          if (dragSelectTargetState) {
                            return prev.includes(order.id)
                              ? prev
                              : [...prev, order.id];
                          }
                          return prev.filter((id) => id !== order.id);
                        });
                      }}
                      className={`relative overflow-hidden cursor-pointer flex flex-col justify-between border-2 transition-all ${
                        cardScale === 'compact'
                          ? 'rounded-2xl p-2.5'
                          : cardScale === 'large'
                            ? 'rounded-[28px] p-6'
                            : 'rounded-[24px] p-4'
                      } ${cardContainerStyle} ${highlightFilterStyle}`}
                    >
                      <div>
                        <div
                          className={`flex items-start justify-between gap-1.5 border-b ${
                            isPending
                              ? 'border-[#FDE68A]'
                              : isReadyGreen
                                ? 'border-[#A7F3D0]'
                                : 'border-[#F2F4F6]'
                          } ${
                            cardScale === 'compact'
                              ? 'pb-2'
                              : cardScale === 'large'
                                ? 'pb-4'
                                : 'pb-3'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {/* 체크박스 */}
                              <button
                                type="button"
                                onPointerDown={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const nextState = !isSelected;
                                  setIsDragSelecting(true);
                                  setDragSelectTargetState(nextState);
                                  toggleOrderSelection(order.id);
                                }}
                                onClick={(e) => e.stopPropagation()}
                                title="체크박스를 누르거나 카드 빈 영역을 터치해 선택"
                                className={`flex shrink-0 items-center justify-center border-2 transition ${
                                  cardScale === 'compact'
                                    ? 'h-5 w-5 rounded-md'
                                    : cardScale === 'large'
                                      ? 'h-8 w-8 rounded-xl'
                                      : 'h-7 w-7 rounded-xl'
                                } ${
                                  isSelected
                                    ? isPending
                                      ? 'border-[#D97706] bg-[#D97706] text-white shadow-2xs'
                                      : isReadyGreen
                                        ? 'border-[#00A859] bg-[#00A859] text-white shadow-2xs'
                                        : 'border-[#3182F6] bg-[#3182F6] text-white shadow-2xs'
                                    : isPending
                                      ? 'border-[#F59E0B] bg-white text-transparent hover:border-[#D97706]'
                                      : isReadyGreen
                                        ? 'border-[#00C471] bg-white text-transparent hover:border-[#00A859]'
                                        : 'border-[#D1D6DB] bg-white text-transparent hover:border-[#3182F6]'
                                }`}
                              >
                                <Check
                                  className={`${
                                    cardScale === 'compact'
                                      ? 'h-3.5 w-3.5'
                                      : 'h-4 w-4'
                                  } stroke-[3]`}
                                />
                              </button>

                              {/* 직관적인 순서 / 접수필요 / 제조완료 배지 */}
                              {isActive && (
                                <span
                                  className={`rounded-lg font-black ${
                                    cardScale === 'compact'
                                      ? 'px-1.5 py-0.5 text-[11px]'
                                      : cardScale === 'large'
                                        ? 'px-3.5 py-1.5 text-base rounded-xl'
                                        : 'px-2.5 py-1 text-xs rounded-xl'
                                  } ${
                                    isPending
                                      ? 'bg-[#F59E0B] text-white animate-pulse'
                                      : isReadyGreen
                                        ? 'bg-[#00C471] text-white'
                                        : idx === 0
                                          ? 'bg-[#3182F6] text-white'
                                          : idx === 1
                                            ? 'bg-[#D4E8FF] text-[#1B64DA]'
                                            : 'bg-[#F2F4F6] text-[#4E5968]'
                                  }`}
                                >
                                  {isPending
                                    ? cardScale === 'compact'
                                      ? '접수필요'
                                      : '🔔 접수 필요'
                                    : isReadyGreen
                                      ? order.status === 'ready'
                                        ? '호출됨'
                                        : '제조완료'
                                      : idx === 0
                                        ? cardScale === 'compact'
                                          ? '1순위'
                                          : '1순위 · 먼저'
                                        : idx === 1
                                          ? cardScale === 'compact'
                                            ? '2순위'
                                            : '2순위 · 다음'
                                          : `${idx + 1}순위`}
                                </span>
                              )}

                              {/* 주문번호 */}
                              <span
                                className={`rounded-lg font-black transition-colors ${numberBadgeStyle} ${
                                  cardScale === 'compact'
                                    ? 'px-1.5 py-0.5 text-xs'
                                    : cardScale === 'large'
                                      ? 'px-3.5 py-1.5 text-lg rounded-xl'
                                      : 'px-2.5 py-1 text-sm rounded-xl'
                                }`}
                              >
                                #{order.order_number}
                              </span>

                              {/* 현재 제조 상태 (초록/신규가 아닐 때만 표시) */}
                              {!isPending && !isReadyGreen && (
                                <span
                                  className={`rounded-lg font-black ${
                                    cardScale === 'compact'
                                      ? 'px-1.5 py-0.5 text-[10px]'
                                      : cardScale === 'large'
                                        ? 'px-3 py-1.5 text-sm rounded-xl'
                                        : 'px-2 py-0.5 text-xs rounded-xl'
                                  } ${
                                    order.status === 'preparing'
                                      ? 'bg-[#F2F4F6] text-[#4E5968]'
                                      : 'bg-[#F2F4F6] text-[#8B95A1]'
                                  }`}
                                >
                                  {order.status === 'preparing' && '제조중'}
                                  {order.status === 'completed' && '완료'}
                                  {order.status === 'cancelled' && '취소'}
                                </span>
                              )}

                              {/* 경과 시간 */}
                              {isActive && elapsedMins >= 1 && (
                                <span
                                  className={`font-extrabold ${
                                    cardScale === 'compact'
                                      ? 'text-[10px]'
                                      : 'text-xs'
                                  } ${
                                    isPending
                                      ? 'text-[#D97706]'
                                      : isReadyGreen
                                        ? 'text-[#00A859]'
                                        : 'text-[#8B95A1]'
                                  }`}
                                >
                                  {elapsedMins}분
                                </span>
                              )}
                            </div>

                            {/* 주문자 이름 + 휴대폰 번호 */}
                            <h3
                              className={`truncate font-black text-[#191F28] ${
                                cardScale === 'compact'
                                  ? 'mt-1 text-sm'
                                  : cardScale === 'large'
                                    ? 'mt-3 text-2xl sm:text-3xl'
                                    : 'mt-2 text-lg sm:text-xl'
                              }`}
                            >
                              {order.customer_name}
                            </h3>
                            {cardScale !== 'compact' &&
                              order.phone &&
                              order.phone !== '010-0000-0000' && (
                                <div className="mt-0.5 flex items-center gap-2">
                                  <span
                                    className={`font-mono font-bold text-[#6B7684] ${
                                      cardScale === 'large'
                                        ? 'text-lg'
                                        : 'text-xs sm:text-sm'
                                    }`}
                                  >
                                    {order.phone}
                                  </span>
                                </div>
                              )}
                          </div>

                          <div className="shrink-0 text-right">
                            {/* 결제수단 배지 */}
                            <span
                              className={`inline-block rounded-lg bg-[#F2F4F6] font-black text-[#4E5968] ${
                                cardScale === 'compact'
                                  ? 'px-1.5 py-0.5 text-[10px]'
                                  : cardScale === 'large'
                                    ? 'px-3.5 py-1.5 text-base rounded-xl'
                                    : 'px-2.5 py-0.5 text-xs rounded-xl'
                              }`}
                            >
                              {order.payment_method === 'transfer'
                                ? '계좌'
                                : order.payment_method === 'coupon'
                                  ? '쿠폰'
                                  : '현금'}
                            </span>
                            <p
                              className={`font-black text-[#191F28] ${
                                cardScale === 'compact'
                                  ? 'mt-0.5 text-sm'
                                  : cardScale === 'large'
                                    ? 'mt-2 text-2xl sm:text-3xl'
                                    : 'mt-1 text-lg sm:text-xl'
                              }`}
                            >
                              {formatCurrency(order.total_amount)}
                            </p>
                          </div>
                        </div>

                        {/* 제조할 메뉴 및 수량 (개별 음료 체크 제거 -> 어디를 눌러도 주문 블록 선택) */}
                        <div
                          className={
                            cardScale === 'compact' ? 'mt-2' : 'mt-3'
                          }
                        >
                          <ul
                            className={
                              cardScale === 'compact'
                                ? 'space-y-1'
                                : 'space-y-1.5'
                            }
                          >
                            {order.items.map((item) => {
                              const isItemHighlighted =
                                highlightedMenuKey ===
                                `${item.temp_option}|${item.menu_name}`;
                              return (
                                <li
                                  key={item.id}
                                  className={`flex items-center justify-between border transition ${
                                    cardScale === 'compact'
                                      ? 'rounded-xl px-2 py-1'
                                      : cardScale === 'large'
                                        ? 'rounded-2xl px-4 py-3.5'
                                        : 'rounded-2xl px-3 py-2'
                                  } ${
                                    isReadyGreen
                                      ? 'border-[#A7F3D0] bg-white/80'
                                      : isItemHighlighted
                                        ? 'border-[#3182F6] bg-[#E8F3FF]/60'
                                        : 'border-[#E5E8EB]/80 bg-[#F9FAFB]'
                                  }`}
                                >
                                  <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                                    {item.temp_option !== 'NONE' && (
                                      <span
                                        className={`inline-flex shrink-0 items-center font-black ${
                                          cardScale === 'compact'
                                            ? 'rounded-md px-1.5 py-0.2 text-[10px]'
                                            : cardScale === 'large'
                                              ? 'rounded-xl px-3 py-1.5 text-base'
                                              : 'rounded-lg px-2 py-0.5 text-xs'
                                        } ${
                                          item.temp_option === 'HOT'
                                            ? 'bg-[#FFEEEE] text-[#F04452]'
                                            : 'bg-[#E8F3FF] text-[#3182F6]'
                                        }`}
                                      >
                                        {item.temp_option}
                                      </span>
                                    )}
                                    <span
                                      className={`truncate font-black text-[#191F28] ${
                                        cardScale === 'compact'
                                          ? 'text-xs sm:text-sm'
                                          : cardScale === 'large'
                                            ? 'text-xl sm:text-2xl'
                                            : 'text-base sm:text-lg'
                                      }`}
                                    >
                                      {item.menu_name}
                                    </span>
                                  </div>
                                  <span
                                    className={`ml-1 shrink-0 font-black ${
                                      isReadyGreen
                                        ? 'bg-[#D1F5E1] text-[#00A859]'
                                        : 'bg-[#E8F3FF] text-[#3182F6]'
                                    } ${
                                      cardScale === 'compact'
                                        ? 'rounded-lg px-2 py-0.5 text-xs'
                                        : cardScale === 'large'
                                          ? 'rounded-xl px-4 py-1.5 text-2xl'
                                          : 'rounded-xl px-2.5 py-1 text-base sm:text-lg'
                                    }`}
                                  >
                                    {item.quantity}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 모달 */}
      {editingOrder && (
        <OrderEditModal
          order={editingOrder}
          menus={menus}
          onClose={() => setEditingOrder(null)}
          onSave={async (orderId, updates) => {
            await updateOrderDetails(orderId, updates);
            await loadAllData();
          }}
        />
      )}

      {cancellingOrder && (
        <CancelConfirmModal
          order={cancellingOrder}
          onClose={() => setCancellingOrder(null)}
          onConfirmCancel={async (orderId) => {
            stopPosIncomingOrderAlert();
            await updateOrderStatus(orderId, 'cancelled');
            setSelectedOrderIds((prev) => prev.filter((id) => id !== orderId));
            await loadAllData();
          }}
        />
      )}

      {manageModalTab && (
        <MenuManageModal
          initialTab={manageModalTab}
          menus={menus}
          cafeSettings={cafeSettings}
          onClose={() => setManageModalTab(null)}
          onToggleSoldOut={async (menuId, isSoldOut) => {
            await toggleMenuSoldOut(menuId, isSoldOut);
            await loadAllData();
          }}
          onCreateMenu={async (input) => {
            await createMenu(input);
            await loadAllData();
          }}
          onUpdateMenu={async (menuId, updates) => {
            await updateMenu(menuId, updates);
            await loadAllData();
          }}
          onDeleteMenu={async (menuId) => {
            await deleteMenu(menuId);
            await loadAllData();
          }}
          onReorderMenus={async (orderedIds) => {
            await reorderMenus(orderedIds);
            await loadAllData();
          }}
          onUpdateSettings={async (newSettings) => {
            await updateCafeSettings(newSettings);
            await loadAllData();
          }}
        />
      )}
    </div>
  );
}
