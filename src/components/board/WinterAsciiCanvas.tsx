'use client';

import React, { useEffect, useRef } from 'react';
import { PublicBoardOrder } from '@/types/cafe';

interface CharacterSpriteDef {
  id: string;
  name: string;
  src: string;
  idleSpeech: string;
  preparingSpeech: string;
  readySpeech: string;
  laneY: number;
  startX: number;
  dir: 1 | -1;
  speed: number;
  size: number;
  bobSpeed: number;
  bobPhase: number;
  assignedZone: 'left' | 'right';
}

const CHARACTER_DEFS: CharacterSpriteDef[] = [
  {
    id: 'chiikawa',
    name: '치이카와',
    src: '/chiikawa/chiikawa.png',
    idleSpeech: '메리 크리스마스...!! 🎄',
    preparingSpeech: '오~!! 맛있겠다...!! 👀',
    readySpeech: '와아!! 나왔어요 가져가세요~!! 👋',
    laneY: 0.32,
    startX: 0.18,
    dir: 1,
    speed: 0.044,
    size: 138,
    bobSpeed: 7.5,
    bobPhase: 0.2,
    assignedZone: 'left',
  },
  {
    id: 'hachiware',
    name: '하치와레',
    src: '/chiikawa/hachiware.png',
    idleSpeech: '따뜻한 커피 어때~? ☕',
    preparingSpeech: '오오~ 열심히 만드는 중이네!! ✨',
    readySpeech: '여기 픽업 대기 중이에요~!! 👋',
    laneY: 0.34,
    startX: 0.74,
    dir: -1,
    speed: 0.048,
    size: 140,
    bobSpeed: 8.0,
    bobPhase: 1.5,
    assignedZone: 'right',
  },
  {
    id: 'usagi',
    name: '우사기',
    src: '/chiikawa/usagi.png',
    idleSpeech: '우라!! 야하~!! ★',
    preparingSpeech: '우라?! 오오~~!! 👀',
    readySpeech: '야하!! 빨리 가져가~!! 👋★',
    laneY: 0.56,
    startX: 0.62,
    dir: 1,
    speed: 0.068,
    size: 146,
    bobSpeed: 10.2,
    bobPhase: 2.8,
    assignedZone: 'right',
  },
  {
    id: 'momonga',
    name: '모몽가',
    src: '/chiikawa/momonga.png',
    idleSpeech: '파르페 맛있어!! 🍨',
    preparingSpeech: '오~ 내 건가?! 빨리빨리!! 👀',
    readySpeech: '다 됐잖아!! 얼른 가져가라구~ 👋',
    laneY: 0.78,
    startX: 0.22,
    dir: 1,
    speed: 0.052,
    size: 144,
    bobSpeed: 8.8,
    bobPhase: 4.1,
    assignedZone: 'left',
  },
  {
    id: 'kurimanju',
    name: '쿠리만주',
    src: '/chiikawa/kurimanju.png',
    idleSpeech: '하아ㅡ!! ☕',
    preparingSpeech: '오오... 향이 좋구만~ ☕',
    readySpeech: '크으~ 완성됐으니 가져가시오! 👋',
    laneY: 0.26,
    startX: 0.36,
    dir: -1,
    speed: 0.038,
    size: 132,
    bobSpeed: 6.8,
    bobPhase: 3.3,
    assignedZone: 'left',
  },
  {
    id: 'shisa',
    name: '시사',
    src: '/chiikawa/shisa.png',
    idleSpeech: '음료 정성껏 만들고 있어요~!',
    preparingSpeech: '오~ 정성 듬뿍 제조 중입니다!! ✨',
    readySpeech: '손님~ 음료 완성됐어요 가져가세요!! 👋',
    laneY: 0.58,
    startX: 0.14,
    dir: 1,
    speed: 0.044,
    size: 136,
    bobSpeed: 7.9,
    bobPhase: 5.0,
    assignedZone: 'left',
  },
  {
    id: 'rakko',
    name: '랏코',
    src: '/chiikawa/rakko.png',
    idleSpeech: '달콤한 게 최고군... ✦',
    preparingSpeech: '오... 기대되는 메뉴군 👀',
    readySpeech: '완성이다! 식기 전에 가져가라구 👋',
    laneY: 0.54,
    startX: 0.86,
    dir: -1,
    speed: 0.046,
    size: 142,
    bobSpeed: 7.4,
    bobPhase: 0.9,
    assignedZone: 'right',
  },
  {
    id: 'kani',
    name: '카니(후루야)',
    src: '/chiikawa/kani.png',
    idleSpeech: '4층 라오카페로 오세요~ ♡',
    preparingSpeech: '와아~ 오오...!! 맛있겠다 ♡',
    readySpeech: '얼른 픽업해 가세요~!! 👋♡',
    laneY: 0.79,
    startX: 0.78,
    dir: -1,
    speed: 0.042,
    size: 142,
    bobSpeed: 7.7,
    bobPhase: 2.2,
    assignedZone: 'right',
  },
];

interface SnowDot {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  speedX: number;
  alpha: number;
  isStar: boolean;
  phase: number;
}

interface WinterAsciiCanvasProps {
  preparingOrders?: PublicBoardOrder[];
  readyOrders?: PublicBoardOrder[];
}

/**
 * 주문 상태(제조 중 / 픽업 대기)에 따라 배경 치이카와 친구들이
 * - 제조 중 블록이 있으면 왼쪽 블록 주위로 모여서 쳐다보며 "오~!!" 리액션을 하고,
 * - 완료(픽업 대기) 블록이 있으면 오른쪽 블록 주위로 달려가 폴짝폴짝 뛰며 손을 흔드는("가져가세요~ 👋") 인터랙티브 캔버스
 */
export default function WinterAsciiCanvas({
  preparingOrders = [],
  readyOrders = [],
}: WinterAsciiCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const countsRef = useRef({
    preparingCount: preparingOrders.length,
    readyCount: readyOrders.length,
    latestPreparingName: preparingOrders[0]?.masked_name ?? '',
    latestReadyName: readyOrders[0]?.masked_name ?? '',
  });

  useEffect(() => {
    countsRef.current = {
      preparingCount: preparingOrders.length,
      readyCount: readyOrders.length,
      latestPreparingName: preparingOrders[0]?.masked_name ?? '',
      latestReadyName: readyOrders[0]?.masked_name ?? '',
    };
  }, [preparingOrders, readyOrders]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let width = 1280;
    let height = 720;

    const updateSize = () => {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const scale = Math.min(1, 1440 / vw, 810 / vh);
      width = Math.max(800, Math.round(vw * scale));
      height = Math.max(450, Math.round(vh * scale));
      canvas.width = width;
      canvas.height = height;
    };
    updateSize();
    window.addEventListener('resize', updateSize);

    const images: Record<string, HTMLImageElement> = {};
    CHARACTER_DEFS.forEach((def) => {
      const img = new Image();
      img.src = def.src;
      images[def.id] = img;
    });

    const actors = CHARACTER_DEFS.map((def, idx) => ({
      ...def,
      x: def.startX,
      y: def.laneY,
      speechOffset: idx * 1.15,
      gatherAnchorX:
        def.assignedZone === 'left'
          ? 0.1 + (idx % 4) * 0.085
          : 0.52 + (idx % 4) * 0.11,
      gatherAnchorY:
        def.assignedZone === 'left'
          ? 0.34 + (idx % 3) * 0.19
          : 0.34 + (idx % 3) * 0.19,
    }));

    const snowDots: SnowDot[] = Array.from({ length: 48 }, (_, i) => ({
      x: ((i * 79) % 100) / 100,
      y: ((i * 47) % 100) / 100,
      radius: 3.5 + (i % 4) * 2.2,
      speedY: 0.015 + (i % 5) * 0.005,
      speedX: ((i % 7) - 3) * 0.003,
      alpha: 0.45 + (i % 4) * 0.14,
      isStar: i % 4 === 0,
      phase: i * 0.7,
    }));

    let animId = 0;
    let lastFrameTime = 0;
    const FRAME_INTERVAL_MS = 1000 / 30;

    const render = (timestamp: number) => {
      animId = requestAnimationFrame(render);
      if (document.hidden) return;
      if (timestamp - lastFrameTime < FRAME_INTERVAL_MS) return;

      const dt = Math.min(0.1, (timestamp - lastFrameTime) / 1000 || 0.033);
      lastFrameTime = timestamp;
      const timeSec = timestamp * 0.001;

      const { preparingCount, readyCount } = countsRef.current;

      ctx.clearRect(0, 0, width, height);

      // 1. 눈송이 & 별 파티클
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < snowDots.length; i++) {
        const s = snowDots[i];
        s.y += s.speedY * dt;
        s.x += s.speedX * dt + Math.sin(timeSec * 0.9 + s.phase) * 0.0003;
        if (s.y > 1.05) {
          s.y = -0.05;
          s.x = (s.x + 0.29) % 1;
        }
        if (s.x < -0.05) s.x = 1.05;
        if (s.x > 1.05) s.x = -0.05;

        const twinkle = 0.7 + 0.3 * Math.sin(timeSec * 2.2 + s.phase);
        ctx.globalAlpha = s.alpha * twinkle;
        ctx.fillStyle = '#FFFFFF';

        if (s.isStar) {
          ctx.font = `bold ${Math.round(s.radius * 3.1)}px sans-serif`;
          ctx.fillText(i % 8 === 0 ? '✦' : '❄', s.x * width, s.y * height);
        } else {
          ctx.beginPath();
          ctx.arc(s.x * width, s.y * height, s.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 2. 캐릭터 이동 및 주문 블록 반응 렌더링
      for (let i = 0; i < actors.length; i++) {
        const actor = actors[i];
        const img = images[actor.id];
        if (!img || !img.complete || img.naturalWidth === 0) continue;

        const isLeftCurious =
          actor.assignedZone === 'left' && preparingCount > 0;
        const isRightWaving =
          actor.assignedZone === 'right' && readyCount > 0;

        let bounceY = 0;
        let tiltAngle = 0;
        let activeSpeech = actor.idleSpeech;
        let showReactionMarks: 'curious' | 'waving' | 'none' = 'none';

        if (isLeftCurious) {
          // [좌측 제조 중 블록 반응]: 제조 중 카드 주위로 슬쩍 모여서 카드를 쳐다보며 "오~!!" 호기심 가득한 리액션
          const targetX =
            actor.gatherAnchorX + Math.sin(timeSec * 1.1 + actor.bobPhase) * 0.025;
          const dx = targetX - actor.x;
          actor.x += dx * Math.min(1, dt * 2.2);
          // 카드 중심(0.22 부근)을 바라보도록 방향 설정
          actor.dir = actor.x < 0.22 ? 1 : -1;

          const curiousCycle = timeSec * 5.2 + actor.bobPhase;
          bounceY = Math.abs(Math.sin(curiousCycle)) * 7;
          // 고개를 갸우뚱하며 쳐다보는 각도
          tiltAngle = Math.sin(curiousCycle * 0.8) * 0.11;
          activeSpeech = actor.preparingSpeech;
          showReactionMarks = 'curious';
        } else if (isRightWaving) {
          // [우측 완료 블록 반응]: 완료 카드 주위에서 신나게 폴짝폴짝 점프하며 양손 흔들기 ("가져가세요~ 👋")
          const targetX =
            actor.gatherAnchorX + Math.sin(timeSec * 1.8 + actor.bobPhase) * 0.035;
          const dx = targetX - actor.x;
          actor.x += dx * Math.min(1, dt * 2.8);
          actor.dir = Math.sin(timeSec * 2.4 + actor.bobPhase) > 0 ? 1 : -1;

          const waveCycle = timeSec * 12.5 + actor.bobPhase;
          bounceY = Math.abs(Math.sin(waveCycle)) * 20;
          tiltAngle = Math.sin(waveCycle) * 0.16;
          activeSpeech = actor.readySpeech;
          showReactionMarks = 'waving';
        } else {
          // 기본 평화로운 산책 모드
          actor.x += actor.dir * actor.speed * dt;
          if (actor.x > 0.92) {
            actor.x = 0.92;
            actor.dir = -1;
          } else if (actor.x < 0.08) {
            actor.x = 0.08;
            actor.dir = 1;
          }
          const walkCycle = timeSec * actor.bobSpeed + actor.bobPhase;
          bounceY = Math.abs(Math.sin(walkCycle)) * 12;
          tiltAngle = Math.sin(walkCycle) * 0.07 * actor.dir;
        }

        const cx = actor.x * width;
        const cy = actor.y * height;

        ctx.save();
        ctx.translate(cx, cy - bounceY);

        // 바닥 그림자
        ctx.save();
        ctx.translate(0, bounceY + actor.size * 0.44);
        ctx.scale(1, 0.26);
        ctx.fillStyle = 'rgba(105, 18, 26, 0.32)';
        ctx.beginPath();
        ctx.arc(0, 0, actor.size * 0.34, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // 캐릭터 본체
        ctx.save();
        ctx.rotate(tiltAngle);
        ctx.scale(actor.dir === 1 ? -1 : 1, 1);
        const aspect = img.naturalWidth / img.naturalHeight;
        const drawH = actor.size;
        const drawW = drawH * aspect;
        ctx.globalAlpha = 0.97;
        ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();

        // 이모티콘 이펙트: 제조 중일 때는 "오~ 👀 ✨", 완료일 때는 흔드는 손 "👋 ♪"
        if (showReactionMarks === 'curious') {
          const floatOffset = Math.sin(timeSec * 4 + actor.bobPhase) * 4;
          ctx.save();
          ctx.font = 'bold 20px sans-serif';
          ctx.fillStyle = '#FEF08A';
          ctx.fillText('👀 ✨', actor.dir * 42, -actor.size * 0.32 + floatOffset);
          ctx.restore();
        } else if (showReactionMarks === 'waving') {
          const waveSwing = Math.sin(timeSec * 14 + actor.bobPhase) * 10;
          ctx.save();
          ctx.font = 'bold 24px sans-serif';
          ctx.fillText('👋', 48 + waveSwing * 0.5, -actor.size * 0.25 - Math.abs(waveSwing));
          ctx.fillText('✨', -48 - waveSwing * 0.4, -actor.size * 0.3);
          ctx.restore();
        }

        // 말풍선 (반응 중일 때는 더 자주/선명하게 노출)
        const speechThreshold =
          showReactionMarks !== 'none' ? -0.15 : 0.38;
        const speechWave = Math.sin(timeSec * 0.85 + actor.speechOffset);
        if (speechWave > speechThreshold) {
          const bubbleAlpha = Math.min(
            1,
            (speechWave - speechThreshold) * 2.5
          );
          ctx.save();
          ctx.globalAlpha = bubbleAlpha * 0.97;
          ctx.font = 'bold 13px sans-serif';
          const textW = ctx.measureText(activeSpeech).width;
          const bw = textW + 24;
          const bh = 28;
          const bx = -bw / 2;
          const by = -actor.size * 0.56 - 22;

          ctx.fillStyle =
            showReactionMarks === 'waving'
              ? '#FEF08A'
              : '#FFFFFF';
          ctx.strokeStyle =
            showReactionMarks === 'curious'
              ? '#E13F4A'
              : '#14532D';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.roundRect(bx, by, bw, bh, 14);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle =
            showReactionMarks === 'curious'
              ? '#B91C1C'
              : '#14532D';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(activeSpeech, 0, by + bh / 2);
          ctx.restore();
        }

        ctx.restore();
      }

      ctx.globalAlpha = 1;
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
      aria-hidden="true"
    />
  );
}
