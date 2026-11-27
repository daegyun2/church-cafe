import { OrderStatus } from '@/types/cafe';

let sharedAudioCtx: AudioContext | null = null;
let posSpeechTimeoutId: ReturnType<typeof setTimeout> | null = null;

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * 모바일(특히 아이폰 Safari) 및 태블릿 자동재생 차단 해제를 위해 사용자 터치 시점에 호출
 */
export function unlockAudioOnUserGesture(): void {
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx) {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const silentUtterance = new SpeechSynthesisUtterance('');
      silentUtterance.volume = 0;
      window.speechSynthesis.speak(silentUtterance);
    }
  } catch {
    // Ignore
  }
}

/**
 * POS 신규 주문 접수 알림 ("띵~ 띵~" 벨소리 + "주문이 들어왔어요 받아주세요" 음성 안내)
 */
export function playPosIncomingOrderAlert(): void {
  if (typeof window === 'undefined') return;

  // 1. Web Audio API로 선명한 "띵~ 띵~" 2연타 벨소리 재생
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx) {
      const now = ctx.currentTime;
      const playDing = (freq: number, startOffset: number, duration: number) => {
        const osc = ctx.createOscillator();
        const harmonic = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);

        // 배음을 살짝 섞어 맑은 차임벨("띵~") 질감 구현
        harmonic.type = 'triangle';
        harmonic.frequency.setValueAtTime(freq * 2, now + startOffset);

        const harmonicGain = ctx.createGain();
        harmonicGain.gain.setValueAtTime(0.08, now + startOffset);
        harmonicGain.gain.exponentialRampToValueAtTime(
          0.001,
          now + startOffset + duration * 0.6
        );

        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.38, now + startOffset + 0.02);
        gain.gain.exponentialRampToValueAtTime(
          0.001,
          now + startOffset + duration
        );

        osc.connect(gain);
        harmonic.connect(harmonicGain);
        harmonicGain.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + startOffset);
        harmonic.start(now + startOffset);
        osc.stop(now + startOffset + duration);
        harmonic.stop(now + startOffset + duration);
      };

      // "띵~ 띵~~" (솔#5 - 라5 또는 밝은 2연타 벨)
      playDing(880, 0, 0.32); // 첫 번째 "띵~" (A5)
      playDing(1046.5, 0.34, 0.55); // 두 번째 "띵~~" (C6)
    }
  } catch {
    // 오디오 컨텍스트 제한 시 무시
  }

  // 2. "띵~ 띵~" 직후 한국어 음성(TTS)으로 "주문이 들어왔어요 받아주세요" 재생
  if (posSpeechTimeoutId) {
    clearTimeout(posSpeechTimeoutId);
    posSpeechTimeoutId = null;
  }

  posSpeechTimeoutId = setTimeout(() => {
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(
          '주문이 들어왔어요. 받아주세요.'
        );
        utterance.lang = 'ko-KR';
        utterance.rate = 1.05;
        utterance.pitch = 1.05;
        utterance.volume = 1;

        const voices = window.speechSynthesis.getVoices();
        const koVoice = voices.find(
          (v) => v.lang.includes('ko') || v.lang.includes('KR')
        );
        if (koVoice) {
          utterance.voice = koVoice;
        }

        window.speechSynthesis.speak(utterance);
      }
    } catch {
      // TTS 미지원 환경 무시
    }
  }, 750);
}

/**
 * POS에서 주문을 수락(제조 시작)하거나 알림을 끌 때 즉시 소리/음성 중단
 */
export function stopPosIncomingOrderAlert(): void {
  if (posSpeechTimeoutId) {
    clearTimeout(posSpeechTimeoutId);
    posSpeechTimeoutId = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
}

/**
 * 별도의 외부 오디오 파일 없이 Web Audio API로 카페 알림 차임벨 소리 재생
 */
export function playStatusAlertSound(status: OrderStatus): void {
  if (typeof window === 'undefined') return;
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);

      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.25, now + startOffset + 0.03);
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        now + startOffset + duration
      );

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration);
    };

    if (status === 'ready') {
      // 제조 완료 (픽업 호출): 경쾌한 3음 차임벨 (도 - 미 - 솔 - 높은도)
      playTone(523.25, 0, 0.22); // C5
      playTone(659.25, 0.18, 0.22); // E5
      playTone(783.99, 0.36, 0.25); // G5
      playTone(1046.5, 0.56, 0.55); // C6
    } else if (status === 'preparing') {
      // 수신 확인 / 제조 시작: 부드러운 2음 알림 (도 - 솔)
      playTone(523.25, 0, 0.2);
      playTone(783.99, 0.18, 0.35);
    } else if (status === 'cancelled') {
      playTone(440, 0, 0.25);
      playTone(330, 0.22, 0.35);
    }
  } catch {
    // 브라우저 자동재생 정책 등으로 차단된 경우 무시
  }
}

export type ChristmasBoardSoundStyle = 'musicbox' | 'handbell' | 'winterharp';

export const CHRISTMAS_BOARD_SOUND_OPTIONS: {
  id: ChristmasBoardSoundStyle;
  label: string;
  desc: string;
}[] = [
  {
    id: 'musicbox',
    label: '🎄 오르골 캐롤',
    desc: '영롱한 오르골 & 첼레스타 캐롤 모티프 (We Wish You a Merry Christmas)',
  },
  {
    id: 'handbell',
    label: '🔔 골든 핸드벨',
    desc: '따뜻한 교회 황동 핸드벨 화음과 은은한 썰매 방울 여운',
  },
  {
    id: 'winterharp',
    label: '✨ 윈터 하프',
    desc: '마법 같은 겨울 하프 글리산도와 크리스탈 스타 차임',
  },
];

/**
 * 2층 청년부실 대형 TV(/board) 전용 고급 크리스마스 픽업 알림 사운드 3종
 * 외부 음원 파일 없이 Web Audio API 배음·잔향·썰매방울 노이즈 합성으로 구현
 */
export function playChristmasBoardSound(
  style: ChristmasBoardSoundStyle = 'musicbox'
): void {
  if (typeof window === 'undefined') return;
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 은은한 썰매 방울(Sleigh Bell) 고역 쉬머 사운드 합성 헬퍼
    const playSleighBellShimmer = (
      startOffset: number,
      duration: number,
      volume = 0.06
    ) => {
      const sampleRate = ctx.sampleRate;
      const frameCount = Math.max(1, Math.floor(sampleRate * duration));
      const buffer = ctx.createBuffer(1, frameCount, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < frameCount; i++) {
        // 금속성 방울 질감을 위해 고주파 사인 변조 + 화이트 노이즈 결합
        const t = i / sampleRate;
        const metallic =
          Math.sin(2 * Math.PI * 4200 * t) * 0.5 +
          Math.sin(2 * Math.PI * 6350 * t) * 0.35;
        data[i] = (Math.random() * 2 - 1) * 0.45 + metallic * 0.55;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(5200, now + startOffset);
      filter.Q.setValueAtTime(3.2, now + startOffset);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(
        volume,
        now + startOffset + 0.025
      );
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        now + startOffset + duration
      );

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      noise.start(now + startOffset);
      noise.stop(now + startOffset + duration);
    };

    if (style === 'musicbox') {
      // [1. 오르골 & 첼레스타 캐롤 차임]
      // "We Wish You a Merry Christmas" 첫 구절 (솔 - 도 - 도레도시는 - 라 - 도~) + 따뜻한 Fmaj7/Cmaj7 오르골 배음
      const playCelestaNote = (
        freq: number,
        startOffset: number,
        duration: number,
        peakGain = 0.24
      ) => {
        const fundamental = ctx.createOscillator();
        const overtone1 = ctx.createOscillator();
        const chimeTransient = ctx.createOscillator();

        const mainGain = ctx.createGain();
        const overtoneGain = ctx.createGain();
        const transientGain = ctx.createGain();

        fundamental.type = 'sine';
        fundamental.frequency.setValueAtTime(freq, now + startOffset);

        // 오르골 특유의 2배음 + 3배음 금속 타건음
        overtone1.type = 'triangle';
        overtone1.frequency.setValueAtTime(freq * 2, now + startOffset);

        chimeTransient.type = 'sine';
        chimeTransient.frequency.setValueAtTime(freq * 4, now + startOffset);

        mainGain.gain.setValueAtTime(0.0001, now + startOffset);
        mainGain.gain.exponentialRampToValueAtTime(
          peakGain,
          now + startOffset + 0.015
        );
        mainGain.gain.exponentialRampToValueAtTime(
          0.0001,
          now + startOffset + duration
        );

        overtoneGain.gain.setValueAtTime(peakGain * 0.28, now + startOffset);
        overtoneGain.gain.exponentialRampToValueAtTime(
          0.0001,
          now + startOffset + duration * 0.45
        );

        transientGain.gain.setValueAtTime(peakGain * 0.14, now + startOffset);
        transientGain.gain.exponentialRampToValueAtTime(
          0.0001,
          now + startOffset + 0.09
        );

        fundamental.connect(mainGain);
        overtone1.connect(overtoneGain);
        chimeTransient.connect(transientGain);

        mainGain.connect(ctx.destination);
        overtoneGain.connect(ctx.destination);
        transientGain.connect(ctx.destination);

        fundamental.start(now + startOffset);
        overtone1.start(now + startOffset);
        chimeTransient.start(now + startOffset);

        fundamental.stop(now + startOffset + duration);
        overtone1.stop(now + startOffset + duration);
        chimeTransient.stop(now + startOffset + 0.1);
      };

      // 캐롤 멜로디 (G5 - C6 - C6 - D6 - C6 - B5 - C6/E6/G6 화음)
      playCelestaNote(783.99, 0.0, 0.55, 0.22); // G5 (We)
      playCelestaNote(1046.5, 0.24, 0.65, 0.26); // C6 (wish)
      // 따뜻한 왼손 반주 (E5 + G5)
      playCelestaNote(659.25, 0.24, 1.1, 0.11);

      playCelestaNote(1046.5, 0.52, 0.4, 0.22); // C6 (you)
      playCelestaNote(1174.66, 0.68, 0.4, 0.23); // D6 (a)
      playCelestaNote(1046.5, 0.84, 0.4, 0.22); // C6 (Mer-)
      playCelestaNote(987.77, 1.0, 0.45, 0.21); // B5 (-ry)

      // 마지막 풍성한 크리스마스 Cmaj9 피날레 화음 (C5 + E5 + G5 + B5 + D6 + E6)
      playCelestaNote(523.25, 1.18, 1.45, 0.13);
      playCelestaNote(659.25, 1.2, 1.45, 0.14);
      playCelestaNote(783.99, 1.22, 1.45, 0.15);
      playCelestaNote(1318.51, 1.24, 1.55, 0.25); // E6 탑노트
      playSleighBellShimmer(1.22, 0.55, 0.045);
    } else if (style === 'handbell') {
      // [2. 골든 핸드벨 & 은은한 썰매 방울]
      // 따뜻한 황동 핸드벨 공명(Tubular Bell) + 비브라토 + 썰매 방울 2연타
      const playHandbell = (
        freq: number,
        startOffset: number,
        duration: number,
        peakGain = 0.26
      ) => {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const subOsc = ctx.createOscillator();
        const gain = ctx.createGain();

        // 두 오실레이터를 미세하게 디튠(+1.8Hz)하여 실제 핸드벨의 따뜻한 맥놀이(Chorus/Vibrato) 재현
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(freq, now + startOffset);

        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(freq + 1.8, now + startOffset);

        subOsc.type = 'sine';
        subOsc.frequency.setValueAtTime(freq * 0.5, now + startOffset);

        const osc2Gain = ctx.createGain();
        osc2Gain.gain.setValueAtTime(0.25, now + startOffset);

        const subGain = ctx.createGain();
        subGain.gain.setValueAtTime(0.18, now + startOffset);

        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(
          peakGain,
          now + startOffset + 0.03
        );
        gain.gain.exponentialRampToValueAtTime(
          0.0001,
          now + startOffset + duration
        );

        osc1.connect(gain);
        osc2.connect(osc2Gain);
        osc2Gain.connect(gain);
        subOsc.connect(subGain);
        subGain.connect(gain);
        gain.connect(ctx.destination);

        osc1.start(now + startOffset);
        osc2.start(now + startOffset);
        subOsc.start(now + startOffset);

        osc1.stop(now + startOffset + duration);
        osc2.stop(now + startOffset + duration);
        subOsc.stop(now + startOffset + duration);
      };

      // 품격 있는 성탄 핸드벨 진행 (솔4 - 도5 - 미5 - 솔5 - 도6 + 화음)
      playHandbell(392.0, 0.0, 0.9, 0.22); // G4
      playSleighBellShimmer(0.0, 0.22, 0.05);

      playHandbell(523.25, 0.26, 0.95, 0.24); // C5
      playHandbell(659.25, 0.52, 1.0, 0.25); // E5
      playSleighBellShimmer(0.52, 0.22, 0.05);

      // 마지막 골든 핸드벨 화음 (C5 + E5 + G5 + C6) + 썰매 방울 여운
      playHandbell(523.25, 0.82, 1.65, 0.14);
      playHandbell(659.25, 0.82, 1.65, 0.15);
      playHandbell(783.99, 0.82, 1.65, 0.16);
      playHandbell(1046.5, 0.82, 1.75, 0.26);
      playSleighBellShimmer(0.82, 0.32, 0.065);
      playSleighBellShimmer(1.12, 0.45, 0.045);
    } else {
      // [3. 윈터 하프 & 스타더스트 차임]
      // 마법 같은 Cmaj9 하프 글리산도(도-레-미-솔-시-도-레-미-솔) + 꼭대기 크리스탈 스타 벨
      const harpNotes = [
        523.25, // C5
        587.33, // D5
        659.25, // E5
        783.99, // G5
        987.77, // B5
        1046.5, // C6
        1174.66, // D6
        1318.51, // E6
        1567.98, // G6
      ];

      harpNotes.forEach((freq, idx) => {
        const startOffset = idx * 0.075;
        const isTop = idx === harpNotes.length - 1;
        const duration = isTop ? 1.5 : 0.95;
        const peak = isTop ? 0.26 : 0.16 + idx * 0.008;

        const osc = ctx.createOscillator();
        const shimmer = ctx.createOscillator();
        const gain = ctx.createGain();
        const shimmerGain = ctx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + startOffset);

        shimmer.type = 'sine';
        shimmer.frequency.setValueAtTime(freq * 2, now + startOffset);

        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(
          peak,
          now + startOffset + 0.02
        );
        gain.gain.exponentialRampToValueAtTime(
          0.0001,
          now + startOffset + duration
        );

        shimmerGain.gain.setValueAtTime(peak * 0.25, now + startOffset);
        shimmerGain.gain.exponentialRampToValueAtTime(
          0.0001,
          now + startOffset + duration * 0.5
        );

        osc.connect(gain);
        shimmer.connect(shimmerGain);
        gain.connect(ctx.destination);
        shimmerGain.connect(ctx.destination);

        osc.start(now + startOffset);
        shimmer.start(now + startOffset);
        osc.stop(now + startOffset + duration);
        shimmer.stop(now + startOffset + duration);
      });

      // 하프 글리산도 끝에 반짝이는 스타더스트 썰매 방울
      playSleighBellShimmer(0.58, 0.55, 0.055);
    }
  } catch {
    // Ignore audio context restriction
  }
}

/**
 * 모바일 진동 + 브라우저 시스템 푸시 알림(Notification API) 호출
 */
export function triggerCustomerPhoneAlert(
  orderNumber: number,
  customerName: string,
  status: OrderStatus
): void {
  if (typeof window === 'undefined') return;

  // 1. 사운드 재생
  playStatusAlertSound(status);

  // 2. 모바일 진동 (안드로이드 Chrome 등 지원 기기)
  if ('vibrate' in navigator) {
    try {
      if (status === 'ready') {
        navigator.vibrate([300, 120, 300, 120, 400]);
      } else {
        navigator.vibrate([200, 100, 200]);
      }
    } catch {
      // Ignore
    }
  }

  // 3. 브라우저 시스템 푸시 알림 (권한 허용 시 상단 알림바 노출)
  if ('Notification' in window && Notification.permission === 'granted') {
    const title =
      status === 'preparing'
        ? `[주문 #${orderNumber}] 음료 제조가 시작되었습니다!`
        : status === 'ready'
          ? `[주문 #${orderNumber}] 음료 제조 완료! 픽업해 주세요 ☕`
          : status === 'completed'
            ? `[주문 #${orderNumber}] 전달이 완료되었습니다. 감사합니다!`
            : `[주문 #${orderNumber}] 주문이 취소되었습니다.`;

    const body =
      status === 'preparing'
        ? `${customerName}님, 주문을 확인하고 정성껏 음료를 제조 중입니다.`
        : status === 'ready'
          ? `${customerName}님, 주문하신 음료가 준비되었습니다. 카운터에서 픽업해 주세요!`
          : `${customerName}님, 이용해 주셔서 감사합니다.`;

    try {
      new Notification(title, {
        body,
        tag: `order-${orderNumber}-${status}`,
      });
    } catch {
      // 모바일 일부 환경에서 Notification 생성자 제한 시 무시
    }
  }
}
