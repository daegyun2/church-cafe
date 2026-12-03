import { CafeSettings, CategoryItem, MenuItem } from '@/types/cafe';

// 보안 고정 계좌 상수: 웹 UI나 DB(Supabase)가 변조되더라도 손님에게 노출되는 입금 계좌는 코드 레벨에서 고정
export const LOCKED_BANK_ACCOUNT = {
  bankName: '하나은행',
  accountNumber: '724-910029-89904',
  accountHolder: '첨단겨자씨교회',
} as const;

export const CAFE_CONFIG = {
  cafeName: '첨단겨자씨교회 라오카페',
  bankName: LOCKED_BANK_ACCOUNT.bankName,
  accountNumber: LOCKED_BANK_ACCOUNT.accountNumber,
  accountHolder: LOCKED_BANK_ACCOUNT.accountHolder,
};

export const ORDER_LIMITS = {
  MAX_CUSTOMER_NAME_LENGTH: 30,
  MAX_ITEMS_PER_ORDER: 20,
  MAX_QUANTITY_PER_ITEM: 30,
} as const;

export const DEFAULT_CATEGORIES: CategoryItem[] = [
  { id: 'coffee', name: '커피 (Coffee)', is_visible: true },
  { id: 'non-coffee', name: '논커피 라떼', is_visible: true },
  { id: 'tea-ade', name: '티 & 에이드', is_visible: true },
  { id: 'dessert', name: '디저트', is_visible: true },
];

export const DEFAULT_CAFE_SETTINGS: CafeSettings = {
  cafe_name: CAFE_CONFIG.cafeName,
  bank_name: CAFE_CONFIG.bankName,
  account_number: CAFE_CONFIG.accountNumber,
  account_holder: CAFE_CONFIG.accountHolder,
  categories: DEFAULT_CATEGORIES,
  is_qr_order_enabled: true,
  qr_pause_message:
    '현재 예배 시간(또는 재료 준비 중)으로 모바일 QR 주문을 잠시 멈추었습니다. 잠시 후 다시 이용해 주세요!',
  allow_transfer: true,
  allow_cash: true,
  allow_coupon: true,
};

export const CATEGORY_LABELS: Record<string, string> = {
  all: '전체 메뉴',
  coffee: '커피 (Coffee)',
  'non-coffee': '논커피 라떼',
  'tea-ade': '티 & 에이드',
  dessert: '디저트',
};

export function getCategoryLabel(
  categories: CategoryItem[] | undefined,
  categoryId: string
): string {
  if (categoryId === 'all') return '전체 메뉴';
  const found = (categories || DEFAULT_CATEGORIES).find(
    (c) => c.id === categoryId
  );
  return found ? found.name : CATEGORY_LABELS[categoryId] || categoryId;
}

export const INITIAL_SAMPLE_MENUS: MenuItem[] = [
  {
    id: 'menu-1',
    name: '아메리카노',
    category: 'coffee',
    price: 2000,
    has_temp_option: true,
    default_temp: 'ICE',
    is_sold_out: false,
    is_new: false,
    is_visible: true,
    sort_order: 10,
  },
  {
    id: 'menu-2',
    name: '헤이즐넛 아메리카노',
    category: 'coffee',
    price: 2500,
    has_temp_option: true,
    default_temp: 'ICE',
    is_sold_out: false,
    is_new: false,
    is_visible: true,
    sort_order: 20,
  },
  {
    id: 'menu-3',
    name: '카페라떼',
    category: 'coffee',
    price: 2500,
    has_temp_option: true,
    default_temp: 'ICE',
    is_sold_out: false,
    is_new: false,
    is_visible: true,
    sort_order: 30,
  },
  {
    id: 'menu-4',
    name: '바닐라라떼',
    category: 'coffee',
    price: 3000,
    has_temp_option: true,
    default_temp: 'ICE',
    is_sold_out: false,
    is_new: true,
    is_visible: true,
    sort_order: 40,
  },
  {
    id: 'menu-5',
    name: '카라멜 마끼아또',
    category: 'coffee',
    price: 3000,
    has_temp_option: true,
    default_temp: 'ICE',
    is_sold_out: false,
    is_new: false,
    is_visible: true,
    sort_order: 50,
  },
  {
    id: 'menu-6',
    name: '초코라떼',
    category: 'non-coffee',
    price: 2500,
    has_temp_option: true,
    default_temp: 'ICE',
    is_sold_out: false,
    is_new: false,
    is_visible: true,
    sort_order: 60,
  },
  {
    id: 'menu-7',
    name: '고구마라떼',
    category: 'non-coffee',
    price: 3000,
    has_temp_option: true,
    default_temp: 'HOT',
    is_sold_out: false,
    is_new: false,
    is_visible: true,
    sort_order: 70,
  },
  {
    id: 'menu-8',
    name: '딸기라떼',
    category: 'non-coffee',
    price: 3000,
    has_temp_option: false,
    default_temp: 'ICE',
    is_sold_out: false,
    is_new: true,
    is_visible: true,
    sort_order: 80,
  },
  {
    id: 'menu-9',
    name: '복숭아 아이스티',
    category: 'tea-ade',
    price: 2000,
    has_temp_option: false,
    default_temp: 'ICE',
    is_sold_out: false,
    is_new: false,
    is_visible: true,
    sort_order: 90,
  },
  {
    id: 'menu-10',
    name: '유자차',
    category: 'tea-ade',
    price: 2500,
    has_temp_option: true,
    default_temp: 'HOT',
    is_sold_out: false,
    is_new: false,
    is_visible: true,
    sort_order: 100,
  },
  {
    id: 'menu-11',
    name: '레몬에이드',
    category: 'tea-ade',
    price: 3000,
    has_temp_option: false,
    default_temp: 'ICE',
    is_sold_out: false,
    is_new: false,
    is_visible: true,
    sort_order: 110,
  },
  {
    id: 'menu-12',
    name: '캐모마일 허브티',
    category: 'tea-ade',
    price: 2500,
    has_temp_option: true,
    default_temp: 'HOT',
    is_sold_out: false,
    is_new: false,
    is_visible: true,
    sort_order: 120,
  },
  {
    id: 'menu-13',
    name: '수제 쿠키',
    category: 'dessert',
    price: 1500,
    has_temp_option: false,
    default_temp: 'NONE',
    is_sold_out: false,
    is_new: false,
    is_visible: true,
    sort_order: 130,
  },
];

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('ko-KR').format(amount) + '원';
}

/**
 * 휴대폰 번호 전체 자동 하이픈 포맷팅 (예: 010-1234-5678)
 */
export function formatPhoneNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 7) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7, 11)}`;
}

/**
 * 휴대폰 번호 전체 유효성 검증 (숫자 10~11자리)
 */
export function isValidPhoneNumber(phone: string): boolean {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 11;
}

/**
 * TV 전광판(/board)용 성함 마스킹
 * - POS 현장 직접 주문 라벨('현장 1번' 등)은 개인 성함이 아니므로 그대로 표시
 * - 3글자 이상: 첫 글자 + 중간 '*' + 마지막 글자 (예: 김은혜 -> 김*혜, 남궁은혜 -> 남**혜)
 * - 1~2글자: 첫 글자 + '*' (예: 김철 -> 김*)
 */
export function maskCustomerName(rawName: string): string {
  const name = rawName.trim();
  if (!name) return '손님';
  if (name.startsWith('현장 ') || name.startsWith('카운터')) {
    return name;
  }
  const chars = Array.from(name);
  if (chars.length <= 1) return `${chars[0]}*`;
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${'*'.repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}
