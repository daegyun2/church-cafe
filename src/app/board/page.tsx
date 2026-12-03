'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import WinterAsciiCanvas from '@/components/board/WinterAsciiCanvas';
import {
  CHRISTMAS_BOARD_SOUND_OPTIONS,
  ChristmasBoardSoundStyle,
  playChristmasBoardSound,
  unlockAudioOnUserGesture,
} from '@/lib/notifications';
import {
  fetchCafeSettings,
  fetchPublicBoardOrders,
  getCachedCafeSettings,
  subscribeCafeRealtime,
} from '@/lib/store';
import { useWakeLock } from '@/lib/useWakeLock';
import { CafeSettings, PublicBoardOrder } from '@/types/cafe';
import {
  BellRing,
  Coffee,
  Music,
  Snowflake,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';

const PREPARING_MASCOTS = [
  {
    src: '/chiikawa/chiikawa.png',
    name: '치이카와',
    reaction: '오~!! 맛있겠다... 👀',
  },
  {
    src: '/chiikawa/shisa.png',
    name: '시사',
    reaction: '오오~ 정성껏 제조 중!! ✨',
  },
  {
    src: '/chiikawa/kurimanju.png',
    name: '쿠리만주',
    reaction: '오~ 향이 좋구만... ☕',
  },
  {
    src: '/chiikawa/momonga.png',
    name: '모몽가',
    reaction: '오~?! 내 건가!! 👀',
  },
];

const READY_MASCOTS = [
  {
    src: '/chiikawa/hachiware.png',
    name: '하치와레',
    reaction: '완성됐어요 가져가세요~!! 👋',
  },
  {
    src: '/chiikawa/usagi.png',
    name: '우사기',
    reaction: '우라!! 얼른 가져가~!! 👋★',
  },
  {
    src: '/chiikawa/kani.png',
    name: '카니',
    reaction: '여기 나왔어요 픽업!! 👋♡',
  },
  {
    src: '/chiikawa/rakko.png',
    name: '랏코',
    reaction: '식기 전에 가져가라구! 👋',
  },
];

export default function YouthRoomTvBoardPage() {
  const [cafeSettings, setCafeSettings] = useState<CafeSettings>(() =>
    getCachedCafeSettings()
  );
  const [orders, setOrders] = useState<PublicBoardOrder[]>([]);
  const [currentTimeStr, setCurrentTimeStr] = useState<string>('');

  // 우측 상단 토글 상태: 1) 알림 소리 ON/OFF, 2) 크리스마스 사운드 스타일 3종, 3) 치이카와 크리스마스 배경 ON/OFF
  const [isSoundEnabled, setIsSoundEnabled] = useState<boolean>(true);
  const [soundStyle, setSoundStyle] =
    useState<ChristmasBoardSoundStyle>('musicbox');
  const [isWinterThemeOn, setIsWinterThemeOn] = useState<boolean>(true);

  // 방금 '완료(픽업 대기, ready)'로 바뀐 주문 번호 -> 6.5초간 대형 강조 애니메이션 표시
  const [recentlyReadyNumbers, setRecentlyReadyNumbers] = useState<number[]>([]);
  const [latestReadyToast, setLatestReadyToast] =
    useState<PublicBoardOrder | null>(null);

  const prevStatusMapRef = useRef<
    Record<number, PublicBoardOrder['status']>
  >({});
  const isInitialLoadRef = useRef<boolean>(true);
  const highlightTimersRef = useRef<
    Record<number, ReturnType<typeof setTimeout>>
  >({});
  const soundEnabledRef = useRef<boolean>(true);
  const soundStyleRef = useRef<ChristmasBoardSoundStyle>('musicbox');

  useEffect(() => {
    soundEnabledRef.current = isSoundEnabled;
  }, [isSoundEnabled]);

  useEffect(() => {
    soundStyleRef.current = soundStyle;
  }, [soundStyle]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedSound = localStorage.getItem('church_cafe_board_sound');
      if (savedSound === 'false') {
        setIsSoundEnabled(false);
        soundEnabledRef.current = false;
      }
      const savedStyle = localStorage.getItem(
        'church_cafe_board_sound_style'
      ) as ChristmasBoardSoundStyle | null;
      if (
        savedStyle === 'musicbox' ||
        savedStyle === 'handbell' ||
        savedStyle === 'winterharp'
      ) {
        setSoundStyle(savedStyle);
        soundStyleRef.current = savedStyle;
      }
      const savedWinter = localStorage.getItem('church_cafe_board_winter');
      if (savedWinter === 'true' || savedWinter === 'false') {
        setIsWinterThemeOn(savedWinter === 'true');
      }
    }
  }, []);

  // 현재 시각 시계 업데이트
  useEffect(() => {
    const updateClock = () => {
      setCurrentTimeStr(
        new Date().toLocaleTimeString('ko-KR', {
          hour: '2-digit',
          minute: '2-digit',
        })
      );
    };
    updateClock();
    const timer = setInterval(updateClock, 10000);
    return () => clearInterval(timer);
  }, []);

  const triggerReadyHighlight = useCallback((order: PublicBoardOrder) => {
    if (soundEnabledRef.current) {
      playChristmasBoardSound(soundStyleRef.current);
    }

    const num = order.order_number;
    setLatestReadyToast(order);
    setRecentlyReadyNumbers((prev) => (prev.includes(num) ? prev : [...prev, num]));

    if (highlightTimersRef.current[num]) {
      clearTimeout(highlightTimersRef.current[num]);
    }
    highlightTimersRef.current[num] = setTimeout(() => {
      delete highlightTimersRef.current[num];
      setRecentlyReadyNumbers((prev) => prev.filter((n) => n !== num));
      setLatestReadyToast((prev) => (prev?.order_number === num ? null : prev));
    }, 6500);
  }, []);

  const loadBoardData = useCallback(async () => {
    try {
      const [settingsData, todayOrders] = await Promise.all([
        fetchCafeSettings(),
        fetchPublicBoardOrders(),
      ]);
      setCafeSettings(settingsData);

      // 상태 변경 감지: 기존 주문이 'ready'로 바뀌었거나 새로 'ready' 주문이 들어온 경우 알림음 & 6.5초 강조
      if (isInitialLoadRef.current) {
        todayOrders.forEach((o) => {
          prevStatusMapRef.current[o.order_number] = o.status;
        });
        isInitialLoadRef.current = false;
      } else {
        for (const o of todayOrders) {
          const prevStatus = prevStatusMapRef.current[o.order_number];
          if (o.status === 'ready' && prevStatus !== 'ready') {
            triggerReadyHighlight(o);
          }
          prevStatusMapRef.current[o.order_number] = o.status;
        }
      }

      setOrders(todayOrders);
    } catch {
      // 네트워크 일시 오류 시 다음 폴링에서 자동 복구
    }
  }, [triggerReadyHighlight]);

  // 2층 청년부실 대형 TV 모니터 화면 절전 방지
  useWakeLock(true);

  // Supabase Realtime 연동(디바운스) + 4초 간격 폴링 백업 + 네트워크/화면 복구 즉시 동기화
  useEffect(() => {
    loadBoardData();
    const unsubscribe = subscribeCafeRealtime(
      () => {
        loadBoardData();
      },
      { tables: ['orders', 'order_items', 'cafe_settings'], debounceMs: 250 }
    );
    const pollInterval = setInterval(() => {
      if (!document.hidden) {
        loadBoardData();
      }
    }, 4000);

    const handleVisibility = () => {
      if (!document.hidden) loadBoardData();
    };
    const handleOnline = () => {
      loadBoardData();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);

    return () => {
      unsubscribe();
      clearInterval(pollInterval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [loadBoardData]);

  useEffect(() => {
    const timers = highlightTimersRef.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
    };
  }, []);

  const handleToggleSound = () => {
    unlockAudioOnUserGesture();
    setIsSoundEnabled((prev) => {
      const next = !prev;
      soundEnabledRef.current = next;
      if (typeof window !== 'undefined') {
        localStorage.setItem('church_cafe_board_sound', String(next));
      }
      if (next) {
        playChristmasBoardSound(soundStyleRef.current);
      }
      return next;
    });
  };

  const handleSelectSoundStyle = (nextStyle: ChristmasBoardSoundStyle) => {
    unlockAudioOnUserGesture();
    setSoundStyle(nextStyle);
    soundStyleRef.current = nextStyle;
    if (!isSoundEnabled) {
      setIsSoundEnabled(true);
      soundEnabledRef.current = true;
      if (typeof window !== 'undefined') {
        localStorage.setItem('church_cafe_board_sound', 'true');
      }
    }
    if (typeof window !== 'undefined') {
      localStorage.setItem('church_cafe_board_sound_style', nextStyle);
    }
    // 버튼 클릭 시 즉시 해당 크리스마스 사운드를 미리듣기로 재생!
    playChristmasBoardSound(nextStyle);
  };

  const handleToggleWinterTheme = () => {
    setIsWinterThemeOn((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        localStorage.setItem('church_cafe_board_winter', String(next));
      }
      return next;
    });
  };

  // 좌측: 제조 중(준비 중) 주문 (pending + preparing, 오래된 순)
  const preparingOrders = orders
    .filter((o) => o.status === 'pending' || o.status === 'preparing')
    .sort((a, b) => a.order_number - b.order_number);

  // 우측: 완료(픽업 대기) 주문 (ready, 방금 완료된 주문이 상단에 오도록 최신순 정렬)
  const readyOrders = orders
    .filter((o) => o.status === 'ready')
    .sort((a, b) => {
      const aRecent = recentlyReadyNumbers.includes(a.order_number) ? 1 : 0;
      const bRecent = recentlyReadyNumbers.includes(b.order_number) ? 1 : 0;
      if (aRecent !== bRecent) return bRecent - aRecent;
      return b.order_number - a.order_number;
    });

  return (
    <div
      onClick={() => unlockAudioOnUserGesture()}
      className="relative flex h-screen w-screen flex-col justify-between overflow-hidden bg-[#E13F4A] text-white select-none"
    >
      {/* 치이카와 리액션 커스텀 키프레임 (쳐다보며 까딱이는 애니메이션 & 손 흔들며 점프하는 애니메이션) */}
      <style>{`
        @keyframes chiikawaPeek {
          0%, 100% { transform: translateY(0px) rotate(-5deg) scale(1); }
          50% { transform: translateY(-6px) rotate(6deg) scale(1.06); }
        }
        @keyframes chiikawaWaveJump {
          0%, 100% { transform: translateY(0px) rotate(-10deg) scale(1.02); }
          25% { transform: translateY(-12px) rotate(12deg) scale(1.1); }
          50% { transform: translateY(-3px) rotate(-12deg) scale(1.05); }
          75% { transform: translateY(-14px) rotate(10deg) scale(1.12); }
        }
        @keyframes handWave {
          0%, 100% { transform: rotate(0deg); }
          25% { transform: rotate(28deg); }
          75% { transform: rotate(-22deg); }
        }
      `}</style>

      {/* 크리스마스 포스터 감성의 따뜻한 레드 그라데이션 & 상단 초록/빨강 스트라이프 어닝 */}
      <div
        className="pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(circle_at_center,_#EE4B56_0%,_#DC3541_60%,_#B9232E_100%)]"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none fixed top-0 right-0 left-0 z-20 h-3.5 opacity-95 shadow-sm"
        style={{
          backgroundImage:
            'repeating-linear-gradient(90deg, #165B33 0px, #165B33 36px, #B91C1C 36px, #B91C1C 72px, #FFFFFF 72px, #FFFFFF 76px)',
        }}
        aria-hidden="true"
      />

      {/* 뒤에서 주문 블록 유무에 따라 모여들어 쳐다보거나 손을 흔드는 8종 산타 치이카와 캔버스 */}
      {isWinterThemeOn && (
        <WinterAsciiCanvas
          preparingOrders={preparingOrders}
          readyOrders={readyOrders}
        />
      )}

      {/* ====================================================================
          상단 헤더 바: 크리스마스 포레스트 그린(#165B33) + 화이트 스티치 테두리
      ==================================================================== */}
      <header className="relative z-10 flex shrink-0 items-center justify-between border-b-4 border-white/90 bg-[#165B33]/92 px-6 pt-5 pb-3.5 shadow-[0_6px_24px_rgba(0,0,0,0.22)] backdrop-blur-sm">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-white bg-[#E13F4A] text-white shadow-md">
            <Coffee className="h-6 w-6" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-black tracking-tight text-white drop-shadow-sm sm:text-2xl">
                🎄 {cafeSettings.cafe_name} 실시간 주문 현황
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-white bg-[#E13F4A] px-3 py-0.5 text-xs font-extrabold text-white shadow-sm">
                <span className="h-2 w-2 animate-ping rounded-full bg-yellow-300" />
                LIVE
              </span>
            </div>
            <p className="text-xs font-bold text-emerald-100 sm:text-sm">
              주문 번호와 성함을 확인하시고 완료 시 4층 라오카페에서 음료를 수령해 주세요
            </p>
          </div>
        </div>

        {/* 새로 완료된 주문이 있을 때 상단 중앙에 눈에 띄는 화이트·그린·레드 호출 토스트 표시 */}
        {latestReadyToast && (
          <div className="hidden animate-bounce items-center gap-3 rounded-2xl border-4 border-[#165B33] bg-white px-5 py-2.5 text-[#165B33] shadow-[0_8px_32px_rgba(0,0,0,0.3)] xl:flex">
            <BellRing className="h-6 w-6 text-[#E13F4A]" />
            <span className="text-lg font-black">
              <span className="text-[#E13F4A]">
                #{latestReadyToast.order_number}
              </span>{' '}
              {latestReadyToast.masked_name}님 음료가 완성되었습니다!
            </span>
          </div>
        )}

        {/* 우측 상단 컨트롤: 치이카와 배경 ON/OFF & 크리스마스 사운드 3종 선택(클릭 시 미리듣기) & 알림 소리 켜기/끄기 + 현재 시각 */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleWinterTheme}
            title="배경에서 산타 치이카와 친구들이 왔다갔다하는 테마를 켜거나 끕니다"
            className={`inline-flex items-center gap-1.5 rounded-xl border-2 px-3 py-2 text-xs font-extrabold transition active:scale-95 sm:text-sm ${
              isWinterThemeOn
                ? 'border-white bg-[#E13F4A] text-white shadow-md'
                : 'border-white/40 bg-black/20 text-white/80 hover:bg-black/30'
            }`}
          >
            <Snowflake className="h-4 w-4" />
            <span>산타 치이카와 {isWinterThemeOn ? 'ON' : 'OFF'}</span>
          </button>

          {/* 크리스마스 사운드 3종 선택 캡슐 (클릭 시 즉시 미리듣기 재생) */}
          <div className="flex items-center gap-1 rounded-xl border-2 border-white/80 bg-[#0F3F23]/90 p-1 shadow-inner">
            <span className="hidden items-center gap-1 px-2 text-xs font-extrabold text-emerald-200 md:inline-flex">
              <Music className="h-3.5 w-3.5 text-yellow-300" />
              벨소리
            </span>
            {CHRISTMAS_BOARD_SOUND_OPTIONS.map((opt) => {
              const active = soundStyle === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSelectSoundStyle(opt.id)}
                  title={`${opt.desc} (클릭하면 소리를 미리 들어봅니다)`}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-black transition active:scale-95 ${
                    active
                      ? 'bg-[#FEF08A] text-[#14532D] shadow-sm'
                      : 'text-white/80 hover:bg-white/15 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleToggleSound}
            title="클릭하여 브라우저 오디오 권한을 활성화하고 알림 소리를 켜거나 끕니다"
            className={`inline-flex items-center gap-1.5 rounded-xl border-2 px-3 py-2 text-xs font-extrabold transition active:scale-95 sm:text-sm ${
              isSoundEnabled
                ? 'border-white bg-white text-[#165B33] shadow-md'
                : 'border-white/50 bg-[#991B1B] text-rose-100'
            }`}
          >
            {isSoundEnabled ? (
              <Volume2 className="h-4 w-4 text-[#E13F4A]" />
            ) : (
              <VolumeX className="h-4 w-4 text-rose-200" />
            )}
            <span>{isSoundEnabled ? '소리 켜짐' : '소리 꺼짐'}</span>
          </button>

          {currentTimeStr && (
            <span className="ml-0.5 hidden rounded-xl border-2 border-white/70 bg-[#0F3F23] px-3 py-2 font-mono text-sm font-black text-white xl:inline-block">
              {currentTimeStr}
            </span>
          )}
        </div>
      </header>

      {/* ====================================================================
          메인 2분할 전광판 영역
      ==================================================================== */}
      <main className="relative z-10 grid flex-1 grid-cols-1 gap-6 overflow-hidden p-6 lg:grid-cols-12">
        {/* ==================================================================
            [좌측 - 5 cols] 제조 중 (준비 중) 주문 영역
            블록이 생기면 치이카와가 블록 옆에 붙어서 쳐다보며 "오~!!" 리액션!
        ================================================================== */}
        <section className="flex flex-col overflow-hidden rounded-[32px] border-4 border-white/85 bg-transparent shadow-[0_8px_32px_rgba(120,16,24,0.28)] lg:col-span-5">
          <div className="flex items-center justify-between border-b-4 border-white/85 bg-white/95 px-6 py-4 text-[#B91C1C]">
            <div className="flex items-center gap-3">
              <span className="flex h-4 w-4 rounded-full bg-[#E13F4A] ring-4 ring-rose-200" />
              <h2 className="text-2xl font-black tracking-tight text-[#991B1B] sm:text-3xl">
                제조 중 <span className="text-lg font-extrabold text-[#E13F4A]">(준비 중)</span>
              </h2>
            </div>
            <span className="rounded-2xl border-2 border-[#E13F4A] bg-[#FFF1F2] px-4 py-1 font-mono text-xl font-black text-[#BE123C]">
              {preparingOrders.length}건
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-5">
            {preparingOrders.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <div className="rounded-3xl border-2 border-white/80 bg-[#991B1B]/45 px-7 py-5 shadow-lg backdrop-blur-[2px]">
                  <Coffee className="mx-auto h-10 w-10 text-white" />
                  <p className="mt-2.5 text-xl font-black text-white drop-shadow">
                    현재 제조 중인 주문이 없습니다
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 pt-4 sm:grid-cols-2">
                {preparingOrders.map((order, idx) => {
                  const totalCups = order.items.reduce(
                    (s, i) => s + i.quantity,
                    0
                  );
                  const isFirst = idx === 0;
                  const mascot =
                    PREPARING_MASCOTS[
                      order.order_number % PREPARING_MASCOTS.length
                    ];

                  return (
                    <div
                      key={order.order_number}
                      className={`relative flex flex-col justify-between rounded-3xl border-4 p-5 pt-6 transition-all ${
                        isFirst
                          ? 'border-[#FDE047] bg-white/95 text-[#191F28] shadow-[0_8px_24px_rgba(0,0,0,0.22)]'
                          : 'border-white/90 bg-white/90 text-[#191F28] shadow-md'
                      }`}
                    >
                      {/* 블록 오른쪽 위에서 안쪽을 들여다보며 "오~!!" 표정을 짓는 치이카와 마스코트 */}
                      {isWinterThemeOn && (
                        <div className="pointer-events-none absolute -top-5 right-3 z-20 flex items-center gap-1.5">
                          <span className="rounded-full border-2 border-[#E13F4A] bg-[#FFF1F2] px-2.5 py-0.5 text-xs font-black text-[#BE123C] shadow-sm">
                            {mascot.reaction}
                          </span>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={mascot.src}
                            alt={mascot.name}
                            className="h-14 w-14 object-contain drop-shadow-md"
                            style={{
                              animation: 'chiikawaPeek 2.1s ease-in-out infinite',
                            }}
                          />
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-3xl font-black tracking-tight text-[#E13F4A] sm:text-4xl">
                          #{order.order_number}
                        </span>
                        <span className="rounded-xl bg-[#FFF1F2] px-3 py-1 text-sm font-black text-[#BE123C]">
                          총 {totalCups}잔
                        </span>
                      </div>

                      <p className="mt-2 truncate text-2xl font-black text-[#191F28]">
                        {order.masked_name}
                      </p>

                      <p className="mt-1.5 truncate text-sm font-extrabold text-[#4E5968]">
                        {order.items
                          .map(
                            (i) =>
                              `${i.temp_option !== 'NONE' ? `${i.temp_option} ` : ''}${i.menu_name} ${i.quantity}`
                          )
                          .join(' · ')}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* ==================================================================
            [우측 - 7 cols] 완료 (픽업 대기) 주문 영역
            블록이 생기면 치이카와 친구들이 신나게 폴짝거리며 "가져가세요~ 👋" 손 흔들기!
        ================================================================== */}
        <section className="flex flex-col overflow-hidden rounded-[32px] border-4 border-white bg-transparent shadow-[0_8px_32px_rgba(120,16,24,0.28)] lg:col-span-7">
          <div className="flex items-center justify-between border-b-4 border-white bg-[#165B33]/95 px-6 py-4">
            <div className="flex items-center gap-3">
              <BellRing className="h-7 w-7 animate-bounce text-yellow-300" />
              <h2 className="text-2xl font-black tracking-tight text-white sm:text-3xl">
                완료 <span className="text-emerald-200">(픽업 대기)</span>
              </h2>
            </div>
            <span className="rounded-2xl border-2 border-white bg-white px-4 py-1 font-mono text-xl font-black text-[#165B33]">
              {readyOrders.length}건
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-6">
            {readyOrders.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <div className="rounded-3xl border-2 border-white/85 bg-[#165B33]/55 px-9 py-6 shadow-lg backdrop-blur-[2px]">
                  <Sparkles className="mx-auto h-12 w-12 text-yellow-300" />
                  <p className="mt-2.5 text-2xl font-black text-white drop-shadow">
                    픽업 대기 중인 음료가 없습니다
                  </p>
                  <p className="mt-1 text-base font-bold text-emerald-100">
                    음료가 완성되면 알림음과 함께 여기에 주문 번호가 크게 표시됩니다
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 pt-4 sm:grid-cols-2">
                {readyOrders.map((order) => {
                  const isNewlyReady = recentlyReadyNumbers.includes(
                    order.order_number
                  );
                  const totalCups = order.items.reduce(
                    (s, i) => s + i.quantity,
                    0
                  );
                  const mascot =
                    READY_MASCOTS[order.order_number % READY_MASCOTS.length];

                  return (
                    <div
                      key={order.order_number}
                      className={`relative flex flex-col justify-between rounded-[28px] border-4 p-6 pt-7 transition-all duration-500 ${
                        isNewlyReady
                          ? 'scale-[1.03] border-[#FDE047] bg-white text-[#191F28] shadow-[0_0_40px_rgba(253,224,71,0.75)] ring-4 ring-[#165B33]'
                          : 'border-[#165B33] bg-white/95 text-[#191F28] shadow-[0_10px_28px_rgba(0,0,0,0.25)]'
                      }`}
                    >
                      {/* 완료 블록 위에서 신나게 뛰며 손을 흔들어 주는 치이카와 마스코트 */}
                      {isWinterThemeOn && (
                        <div className="pointer-events-none absolute -top-6 right-3 z-20 flex items-center gap-1.5">
                          <span className="rounded-full border-2 border-[#165B33] bg-[#FEF08A] px-3 py-1 text-xs font-black text-[#14532D] shadow-md">
                            {mascot.reaction}
                          </span>
                          <div className="relative">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={mascot.src}
                              alt={mascot.name}
                              className="h-16 w-16 object-contain drop-shadow-lg"
                              style={{
                                animation:
                                  'chiikawaWaveJump 1.15s ease-in-out infinite',
                              }}
                            />
                            <span
                              className="absolute -top-1 -right-2 text-xl"
                              style={{
                                display: 'inline-block',
                                transformOrigin: 'bottom right',
                                animation: 'handWave 0.55s ease-in-out infinite',
                              }}
                            >
                              👋
                            </span>
                          </div>
                        </div>
                      )}

                      {isNewlyReady && (
                        <div className="mb-2 inline-flex w-fit items-center gap-1.5 rounded-full bg-[#E13F4A] px-3.5 py-1 text-xs font-black text-white shadow-sm animate-pulse">
                          <BellRing className="h-3.5 w-3.5" />
                          지금 완성됨 · 픽업해 주세요!
                        </div>
                      )}

                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-mono text-5xl font-black tracking-tight text-[#165B33] sm:text-6xl">
                          #{order.order_number}
                        </span>
                        <span className="rounded-2xl border-2 border-[#165B33]/30 bg-emerald-50 px-3.5 py-1.5 text-base font-black text-[#165B33]">
                          총 {totalCups}잔
                        </span>
                      </div>

                      <p className="mt-3 truncate text-3xl font-black text-[#191F28] sm:text-4xl">
                        {order.masked_name}
                      </p>

                      <div className="mt-3 flex flex-wrap gap-1.5 border-t-2 border-slate-100 pt-3">
                        {order.items.map((item, itemIdx) => (
                          <span
                            key={`${order.order_number}-${item.menu_name}-${item.temp_option}-${itemIdx}`}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-base font-extrabold text-[#191F28]"
                          >
                            {item.temp_option !== 'NONE' && (
                              <span
                                className={`rounded-md px-1.5 py-0.5 text-xs font-black text-white ${
                                  item.temp_option === 'HOT'
                                    ? 'bg-[#E13F4A]'
                                    : 'bg-[#2563EB]'
                                }`}
                              >
                                {item.temp_option}
                              </span>
                            )}
                            <span>{item.menu_name}</span>
                            <span className="font-black text-[#165B33]">
                              {item.quantity}
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </main>

      {/* ====================================================================
          하단 TV 고정 안내 바: 포레스트 그린(#165B33) + 화이트 & 옐로우 포인트
      ==================================================================== */}
      <footer className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-4 border-t-4 border-white/90 bg-[#165B33]/95 px-8 py-4 shadow-[0_-6px_24px_rgba(0,0,0,0.2)]">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border-2 border-white bg-[#E13F4A] text-white shadow-sm">
            <BellRing className="h-5 w-5" />
          </span>
          <p className="text-lg font-black tracking-tight text-white sm:text-xl">
            음료가 완성되면 <span className="underline decoration-yellow-300 decoration-2 underline-offset-4 text-yellow-300">4층 라오카페</span>에서 수령해 주세요 ☕🎄
          </p>
        </div>

        <div className="flex items-center gap-4 text-sm font-extrabold text-emerald-100">
          <span>
            제조 중 <strong className="text-yellow-300">{preparingOrders.length}건</strong>
          </span>
          <span>·</span>
          <span>
            픽업 대기 <strong className="text-white">{readyOrders.length}건</strong>
          </span>
        </div>
      </footer>
    </div>
  );
}
