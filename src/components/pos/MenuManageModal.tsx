'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_CAFE_SETTINGS,
  DEFAULT_CATEGORIES,
  LOCKED_BANK_ACCOUNT,
  formatCurrency,
  getCategoryLabel,
  isValidAdminOrMasterPin,
} from '@/lib/config';
import {
  CafeSettings,
  CategoryItem,
  CreateMenuInput,
  MenuCategory,
  MenuItem,
  TempOption,
} from '@/types/cafe';
import {
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Coffee,
  CreditCard,
  Edit3,
  Eye,
  EyeOff,
  Flame,
  FolderPlus,
  Lock,
  PauseCircle,
  PlayCircle,
  Plus,
  PlusCircle,
  Save,
  Snowflake,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

interface MenuManageModalProps {
  initialTab?: 'menus' | 'settings';
  menus: MenuItem[];
  cafeSettings: CafeSettings;
  onClose: () => void;
  onToggleSoldOut: (menuId: string, isSoldOut: boolean) => Promise<void>;
  onCreateMenu: (input: CreateMenuInput) => Promise<void>;
  onUpdateMenu: (
    menuId: string,
    updates: Partial<Omit<MenuItem, 'id' | 'created_at'>>
  ) => Promise<void>;
  onDeleteMenu: (menuId: string) => Promise<void>;
  onReorderMenus?: (orderedMenuIds: string[]) => Promise<void>;
  onUpdateSettings: (settings: CafeSettings) => Promise<void>;
}

export default function MenuManageModal({
  initialTab = 'menus',
  menus,
  cafeSettings,
  onClose,
  onToggleSoldOut,
  onCreateMenu,
  onUpdateMenu,
  onDeleteMenu,
  onReorderMenus,
  onUpdateSettings,
}: MenuManageModalProps) {
  const [activeTab, setActiveTab] = useState<'menus' | 'settings'>(initialTab);

  const categories: CategoryItem[] =
    cafeSettings.categories && cafeSettings.categories.length > 0
      ? cafeSettings.categories
      : DEFAULT_CATEGORIES;

  // 카테고리 추가/삭제/이름변경/숨김 관리 패널 상태
  const [isEditingCategories, setIsEditingCategories] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [renamingCatId, setRenamingCatId] = useState<string | null>(null);
  const [renamingCatText, setRenamingCatText] = useState('');

  // 메뉴 관리 폼 상태
  const [editingMenuId, setEditingMenuId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<MenuCategory>(
    categories[0]?.id || 'coffee'
  );
  const [price, setPrice] = useState('2500');
  const [hasTempOption, setHasTempOption] = useState(true);
  const [defaultTemp, setDefaultTemp] = useState<TempOption>('ICE');
  const [isNew, setIsNew] = useState(true);
  const [isVisible, setIsVisible] = useState(true);
  const [submittingMenu, setSubmittingMenu] = useState(false);
  const [filterCat, setFilterCat] = useState<MenuCategory | 'all'>('all');

  // 카페 기본 설정 폼 상태
  const [cafeName, setCafeName] = useState(cafeSettings.cafe_name);
  const [bankName, setBankName] = useState(cafeSettings.bank_name);
  const [accountNumber, setAccountNumber] = useState(
    cafeSettings.account_number
  );
  const [accountHolder, setAccountHolder] = useState(
    cafeSettings.account_holder
  );
  const [isQrOrderEnabled, setIsQrOrderEnabled] = useState(
    cafeSettings.is_qr_order_enabled !== false
  );
  const [qrPauseMessage, setQrPauseMessage] = useState(
    cafeSettings.qr_pause_message || DEFAULT_CAFE_SETTINGS.qr_pause_message || ''
  );
  const [allowTransfer, setAllowTransfer] = useState(
    cafeSettings.allow_transfer !== false
  );
  const [allowCash, setAllowCash] = useState(cafeSettings.allow_cash !== false);
  const [allowCoupon, setAllowCoupon] = useState(
    cafeSettings.allow_coupon !== false
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSavedMsg, setSettingsSavedMsg] = useState(false);

  // 비밀번호(PIN) 보안 변경 전용 상태 (현재 PIN 확인 -> 새 PIN -> 새 PIN 재확인)
  const [isPinChangeOpen, setIsPinChangeOpen] = useState(false);
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmNewPinInput, setConfirmNewPinInput] = useState('');
  const [pinChangeError, setPinChangeError] = useState<string | null>(null);
  const [pinChangeSuccess, setPinChangeSuccess] = useState(false);
  const [savingPin, setSavingPin] = useState(false);

  const resetMenuForm = () => {
    setEditingMenuId(null);
    setName('');
    setCategory(categories[0]?.id || 'coffee');
    setPrice('2500');
    setHasTempOption(true);
    setDefaultTemp('ICE');
    setIsNew(true);
    setIsVisible(true);
  };

  const handleStartEdit = (menu: MenuItem) => {
    setEditingMenuId(menu.id);
    setName(menu.name);
    setCategory(menu.category);
    setPrice(String(menu.price));
    setHasTempOption(menu.has_temp_option);
    setDefaultTemp(menu.default_temp);
    setIsNew(menu.is_new);
    setIsVisible(menu.is_visible);
  };

  // 카테고리 추가 핸들러
  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    if (categories.some((c) => c.name === trimmed)) {
      alert('이미 동일한 이름의 카테고리가 있습니다.');
      return;
    }

    const newCat: CategoryItem = {
      id: `cat-${Date.now()}`,
      name: trimmed,
      is_visible: true,
    };
    const nextCategories = [...categories, newCat];
    await onUpdateSettings({
      ...cafeSettings,
      categories: nextCategories,
    });
    setNewCategoryName('');
    setCategory(newCat.id);
  };

  // 카테고리 일시 숨김 / 노출 토글 핸들러 (삭제하지 않고 그 안의 메뉴들과 함께 잠깐 숨겨두기)
  const handleToggleCategoryVisible = async (cat: CategoryItem) => {
    const nextVisible = cat.is_visible === false ? true : false;
    const visibleCount = categories.filter(
      (c) => (c.id === cat.id ? nextVisible : c.is_visible !== false)
    ).length;

    if (visibleCount === 0) {
      alert('최소 1개 이상의 카테고리는 노출 상태여야 합니다.');
      return;
    }

    const nextCategories = categories.map((c) =>
      c.id === cat.id ? { ...c, is_visible: nextVisible } : c
    );
    await onUpdateSettings({
      ...cafeSettings,
      categories: nextCategories,
    });
  };

  // 카테고리 이름 변경 저장 핸들러
  const handleSaveRenameCategory = async (catId: string) => {
    const trimmed = renamingCatText.trim();
    if (!trimmed) return;
    const nextCategories = categories.map((c) =>
      c.id === catId ? { ...c, name: trimmed } : c
    );
    await onUpdateSettings({
      ...cafeSettings,
      categories: nextCategories,
    });
    setRenamingCatId(null);
    setRenamingCatText('');
  };

  // 카테고리 삭제 핸들러
  const handleDeleteCategory = async (cat: CategoryItem) => {
    if (categories.length <= 1) {
      alert('최소 1개 이상의 카테고리가 있어야 합니다.');
      return;
    }

    const affectedMenus = menus.filter((m) => m.category === cat.id);
    const fallbackCat = categories.find((c) => c.id !== cat.id)!;

    const confirmMsg =
      affectedMenus.length > 0
        ? `'${cat.name}' 카테고리를 완전히 삭제하시겠습니까?\n(잠깐 안 보이게 하려면 삭제 대신 '눈 아이콘(숨김)'을 누르시는 것을 권장합니다.\n삭제 시 속해 있던 ${affectedMenus.length}개 메뉴는 '${fallbackCat.name}' 카테고리로 이동됩니다.)`
        : `'${cat.name}' 카테고리를 삭제하시겠습니까?`;

    if (!confirm(confirmMsg)) return;

    for (const m of affectedMenus) {
      await onUpdateMenu(m.id, { category: fallbackCat.id });
    }

    const nextCategories = categories.filter((c) => c.id !== cat.id);
    await onUpdateSettings({
      ...cafeSettings,
      categories: nextCategories,
    });

    if (filterCat === cat.id) setFilterCat('all');
    if (category === cat.id) setCategory(fallbackCat.id);
  };

  const handleMenuSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericPrice = parseInt(price, 10);
    if (!name.trim() || isNaN(numericPrice) || numericPrice < 0) {
      alert('메뉴명과 올바른 가격을 입력해 주세요.');
      return;
    }

    setSubmittingMenu(true);
    try {
      if (editingMenuId) {
        await onUpdateMenu(editingMenuId, {
          name: name.trim(),
          category,
          price: numericPrice,
          has_temp_option: hasTempOption,
          default_temp: defaultTemp,
          is_new: isNew,
          is_visible: isVisible,
        });
      } else {
        await onCreateMenu({
          name: name.trim(),
          category,
          price: numericPrice,
          has_temp_option: hasTempOption,
          default_temp: defaultTemp,
          is_new: isNew,
          is_visible: isVisible,
          is_sold_out: false,
        });
      }
      resetMenuForm();
    } catch (err) {
      console.error(err);
      alert('메뉴 저장 중 오류가 발생했습니다.');
    } finally {
      setSubmittingMenu(false);
    }
  };

  const handleSettingsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cafeName.trim()) {
      alert('선교카페 이름을 입력해 주세요.');
      return;
    }
    setSavingSettings(true);
    try {
      await onUpdateSettings({
        cafe_name: cafeName.trim(),
        bank_name: LOCKED_BANK_ACCOUNT.bankName,
        account_number: LOCKED_BANK_ACCOUNT.accountNumber,
        account_holder: LOCKED_BANK_ACCOUNT.accountHolder,
        admin_pin: cafeSettings.admin_pin,
        categories,
        is_qr_order_enabled: isQrOrderEnabled,
        qr_pause_message: qrPauseMessage.trim(),
        allow_transfer: true,
        allow_cash: true,
        allow_coupon: true,
      });
      setSettingsSavedMsg(true);
      setTimeout(() => setSettingsSavedMsg(false), 3000);
    } catch (err) {
      console.error(err);
      alert('카페 설정 저장 중 오류가 발생했습니다.');
    } finally {
      setSavingSettings(false);
    }
  };

  // 비밀번호(PIN) 별도 보안 변경 핸들러 (현재 PIN 또는 마스터 비상 PIN으로 인증 가능)
  const handlePinChangeSubmit = async () => {
    setPinChangeError(null);

    if (!isValidAdminOrMasterPin(currentPinInput, cafeSettings.admin_pin)) {
      setPinChangeError('현재 비밀번호가 일치하지 않습니다.');
      return;
    }
    if (newPinInput.length !== 4) {
      setPinChangeError('새 비밀번호는 숫자 4자리로 입력해 주세요.');
      return;
    }
    if (newPinInput !== confirmNewPinInput) {
      setPinChangeError('새 비밀번호와 확인 입력이 서로 일치하지 않습니다.');
      return;
    }
    if (newPinInput === cafeSettings.admin_pin) {
      setPinChangeError('기존 비밀번호와 다른 새로운 4자리 숫자를 입력해 주세요.');
      return;
    }

    setSavingPin(true);
    try {
      await onUpdateSettings({
        ...cafeSettings,
        cafe_name: cafeName.trim() || cafeSettings.cafe_name,
        bank_name: bankName.trim() || cafeSettings.bank_name,
        account_number: accountNumber.trim() || cafeSettings.account_number,
        account_holder: accountHolder.trim() || cafeSettings.account_holder,
        admin_pin: newPinInput,
      });
      setCurrentPinInput('');
      setNewPinInput('');
      setConfirmNewPinInput('');
      setIsPinChangeOpen(false);
      setPinChangeSuccess(true);
      setTimeout(() => setPinChangeSuccess(false), 3500);
    } catch (err) {
      console.error(err);
      setPinChangeError('비밀번호 변경 중 오류가 발생했습니다.');
    } finally {
      setSavingPin(false);
    }
  };

  const hiddenCatIds = new Set(
    categories.filter((c) => c.is_visible === false).map((c) => c.id)
  );

  // 메뉴 순서 드래그 앤 드롭 상태 (3줄 핸들 잡고 위아래 이동)
  const [orderedMenus, setOrderedMenus] = useState<MenuItem[]>(menus);
  const [draggingMenuId, setDraggingMenuId] = useState<string | null>(null);
  const draggingMenuIdRef = useRef<string | null>(null);
  const orderedMenusRef = useRef<MenuItem[]>(menus);
  const didOrderChangeRef = useRef<boolean>(false);

  useEffect(() => {
    if (!draggingMenuIdRef.current) {
      setOrderedMenus(menus);
      orderedMenusRef.current = menus;
    }
  }, [menus]);

  const swapMenuPositions = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const current = [...orderedMenusRef.current];
    const currentFiltered =
      filterCat === 'all'
        ? current
        : current.filter((m) => m.category === filterCat);
    const fromFilteredIdx = currentFiltered.findIndex((m) => m.id === sourceId);
    const toFilteredIdx = currentFiltered.findIndex((m) => m.id === targetId);
    if (fromFilteredIdx === -1 || toFilteredIdx === -1) return;

    const newFiltered = [...currentFiltered];
    const [moved] = newFiltered.splice(fromFilteredIdx, 1);
    newFiltered.splice(toFilteredIdx, 0, moved);

    let nextAll: MenuItem[];
    if (filterCat === 'all') {
      nextAll = newFiltered;
    } else {
      let ptr = 0;
      nextAll = current.map((m) =>
        m.category === filterCat ? newFiltered[ptr++] : m
      );
    }

    didOrderChangeRef.current = true;
    orderedMenusRef.current = nextAll;
    setOrderedMenus(nextAll);
  };

  const handleMoveMenuStep = async (menuId: string, direction: -1 | 1) => {
    const current = [...orderedMenusRef.current];
    const currentFiltered =
      filterCat === 'all'
        ? current
        : current.filter((m) => m.category === filterCat);
    const idx = currentFiltered.findIndex((m) => m.id === menuId);
    const targetIdx = idx + direction;
    if (idx === -1 || targetIdx < 0 || targetIdx >= currentFiltered.length) {
      return;
    }
    swapMenuPositions(menuId, currentFiltered[targetIdx].id);
    if (onReorderMenus) {
      await onReorderMenus(orderedMenusRef.current.map((m) => m.id));
    }
  };

  const handleDragHandlePointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    menuId: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingMenuIdRef.current = menuId;
    didOrderChangeRef.current = false;
    setDraggingMenuId(menuId);
  };

  const handleDragHandlePointerMove = (
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    const activeId = draggingMenuIdRef.current;
    if (!activeId) return;
    const elem = document.elementFromPoint(e.clientX, e.clientY);
    const row = elem?.closest('[data-menu-row-id]') as HTMLElement | null;
    const overId = row?.dataset.menuRowId;
    if (overId && overId !== activeId) {
      swapMenuPositions(activeId, overId);
    }
  };

  const handleDragHandlePointerUp = async (
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    if (!draggingMenuIdRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    draggingMenuIdRef.current = null;
    setDraggingMenuId(null);

    if (didOrderChangeRef.current && onReorderMenus) {
      didOrderChangeRef.current = false;
      await onReorderMenus(orderedMenusRef.current.map((m) => m.id));
    }
  };

  const filteredMenus =
    filterCat === 'all'
      ? orderedMenus
      : orderedMenus.filter((m) => m.category === filterCat);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-5 backdrop-blur-xs">
      <div className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-[28px] bg-[#F2F4F6] text-[#191F28] shadow-[0_20px_60px_rgba(0,0,0,0.2)]">
        {/* 상단 헤더 & 탭 전환 (POS와 100% 통일된 토스 화이트 & 블루 디자인) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E8EB] bg-white px-6 py-4">
          <div className="flex items-center gap-1.5 rounded-2xl bg-[#F2F4F6] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('menus')}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-black transition ${
                activeTab === 'menus'
                  ? 'bg-white text-[#3182F6] shadow-2xs'
                  : 'text-[#6B7684] hover:text-[#191F28]'
              }`}
            >
              <Coffee className="h-4 w-4" />
              메뉴 · 품절 관리
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-black transition ${
                activeTab === 'settings'
                  ? 'bg-white text-[#3182F6] shadow-2xs'
                  : 'text-[#6B7684] hover:text-[#191F28]'
              }`}
            >
              <Building2 className="h-4 w-4" />
              카페 · 계좌 · PIN 설정
            </button>
          </div>

          <button
            onClick={onClose}
            className="rounded-full bg-[#F2F4F6] p-2 text-[#4E5968] transition hover:bg-[#E5E8EB] hover:text-[#191F28]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* ====================================================================
            탭 1: 판매 메뉴 · 가격 · 품절/숨김 관리 (+ 카테고리 추가/숨김/삭제)
        ==================================================================== */}
        {activeTab === 'menus' ? (
          <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-12">
            {/* 좌측: 카테고리 바 + 메뉴 목록 (7 cols) */}
            <div className="flex flex-col overflow-hidden border-b border-[#E5E8EB] bg-white lg:col-span-7 lg:border-r lg:border-b-0">
              <div className="border-b border-[#F2F4F6] bg-white px-5 py-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    <button
                      type="button"
                      onClick={() => setFilterCat('all')}
                      className={`shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-extrabold transition ${
                        filterCat === 'all'
                          ? 'bg-[#3182F6] text-white shadow-2xs'
                          : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                      }`}
                    >
                      전체 ({orderedMenus.length})
                    </button>
                    {categories.map((cat) => {
                      const isCatHidden = cat.is_visible === false;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setFilterCat(cat.id)}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-extrabold transition ${
                            filterCat === cat.id
                              ? 'bg-[#3182F6] text-white shadow-2xs'
                              : isCatHidden
                                ? 'border border-dashed border-[#D1D6DB] bg-[#F9FAFB] text-[#8B95A1]'
                                : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                          }`}
                        >
                          {isCatHidden && <EyeOff className="h-3 w-3" />}
                          <span>{cat.name}</span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsEditingCategories(!isEditingCategories)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-extrabold transition ${
                      isEditingCategories
                        ? 'bg-[#191F28] text-white'
                        : 'bg-[#E8F3FF] text-[#3182F6] hover:bg-[#D4E8FF]'
                    }`}
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    {isEditingCategories ? '편집 닫기' : '카테고리 편집'}
                  </button>
                </div>

                {/* 카테고리 추가 / 일시숨김 / 이름변경 / 삭제 패널 */}
                {isEditingCategories && (
                  <div className="mt-3 rounded-2xl border border-[#D4E8FF] bg-[#F4F8FF] p-3.5">
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-1">
                      <span className="text-xs font-extrabold text-[#191F28]">
                        카테고리 관리 (추가 · 숨김 · 이름 변경 · 삭제)
                      </span>
                      <span className="text-[11px] font-semibold text-[#4E5968]">
                        [노출/숨김]을 누르면 메뉴를 지우지 않고 탭을 감출 수 있어요
                      </span>
                    </div>

                    <div className="mb-3 flex flex-wrap gap-2">
                      {categories.map((cat) => {
                        const isCatHidden = cat.is_visible === false;
                        return (
                          <div
                            key={cat.id}
                            className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 transition ${
                              isCatHidden
                                ? 'border-dashed border-[#D1D6DB] bg-white/70 opacity-70'
                                : 'border-[#E5E8EB] bg-white shadow-2xs'
                            }`}
                          >
                            {renamingCatId === cat.id ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  value={renamingCatText}
                                  onChange={(e) =>
                                    setRenamingCatText(e.target.value)
                                  }
                                  className="w-28 rounded-lg border border-[#3182F6] px-2 py-0.5 text-xs font-bold text-[#191F28] focus:outline-none"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSaveRenameCategory(cat.id)
                                  }
                                  className="rounded-lg bg-[#3182F6] px-2 py-0.5 text-[11px] font-bold text-white"
                                >
                                  저장
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRenamingCatId(null)}
                                  className="text-xs text-[#8B95A1] hover:text-[#4E5968]"
                                >
                                  취소
                                </button>
                              </div>
                            ) : (
                              <>
                                <span
                                  className={`text-xs font-extrabold ${
                                    isCatHidden
                                      ? 'line-through text-[#8B95A1]'
                                      : 'text-[#191F28]'
                                  }`}
                                >
                                  {cat.name}
                                </span>

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleToggleCategoryVisible(cat)
                                  }
                                  title={
                                    isCatHidden
                                      ? '클릭하여 다시 화면에 노출하기'
                                      : '삭제하지 않고 잠깐 숨겨두기'
                                  }
                                  className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold transition ${
                                    isCatHidden
                                      ? 'bg-[#4E5968] text-white'
                                      : 'bg-[#E8F3FF] text-[#3182F6] hover:bg-[#D4E8FF]'
                                  }`}
                                >
                                  {isCatHidden ? (
                                    <>
                                      <EyeOff className="h-3 w-3" /> 숨김
                                    </>
                                  ) : (
                                    <>
                                      <Eye className="h-3 w-3" /> 노출
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenamingCatId(cat.id);
                                    setRenamingCatText(cat.name);
                                  }}
                                  title="카테고리 이름 바꾸기"
                                  className="rounded p-0.5 text-[#8B95A1] hover:bg-[#F2F4F6] hover:text-[#191F28]"
                                >
                                  <Edit3 className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCategory(cat)}
                                  title="카테고리 삭제"
                                  className="rounded p-0.5 text-[#F04452] hover:bg-[#FFEEEE]"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <form
                      onSubmit={handleAddCategory}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        placeholder="새 카테고리 이름 (예: 시즌 음료, 디저트)"
                        value={newCategoryName}
                        onChange={(e) => setNewCategoryName(e.target.value)}
                        className="flex-1 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-xs font-bold text-[#191F28] focus:border-[#3182F6] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!newCategoryName.trim()}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#3182F6] px-3.5 py-2 text-xs font-extrabold text-white hover:bg-[#1B64DA] disabled:bg-[#D1D6DB]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        추가
                      </button>
                    </form>
                  </div>
                )}
              </div>

              {/* 메뉴 리스트 (한 줄에 가격·카테고리가 꺾이지 않고 행 클릭 시 바로 우측 수정 연결) */}
              <div className="flex-1 divide-y divide-[#F2F4F6] overflow-y-auto px-4 py-2">
                {filteredMenus.length === 0 ? (
                  <div className="py-16 text-center text-xs font-semibold text-[#8B95A1]">
                    등록된 메뉴가 없습니다. 오른쪽에서 새 메뉴를 추가해 보세요!
                  </div>
                ) : (
                  filteredMenus.map((menu) => {
                    const isCatHidden = hiddenCatIds.has(menu.category);
                    const isEffectivelyHidden = !menu.is_visible || isCatHidden;
                    const isDragging = draggingMenuId === menu.id;
                    const isEditingThis = editingMenuId === menu.id;

                    return (
                      <div
                        key={menu.id}
                        data-menu-row-id={menu.id}
                        onClick={() => handleStartEdit(menu)}
                        className={`group flex cursor-pointer items-center justify-between gap-3 rounded-2xl px-3 py-3 transition ${
                          isDragging
                            ? 'z-10 scale-[1.01] bg-[#E8F3FF] shadow-md ring-2 ring-[#3182F6]'
                            : isEditingThis
                              ? 'bg-[#F4F8FF] ring-2 ring-[#3182F6]'
                              : isEffectivelyHidden
                                ? 'opacity-55 hover:bg-[#F9FAFB]'
                                : 'hover:bg-[#F9FAFB]'
                        }`}
                      >
                        {/* 좌측: 깔끔한 3줄 드래그 핸들 */}
                        <button
                          type="button"
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) =>
                            handleDragHandlePointerDown(e, menu.id)
                          }
                          onPointerMove={handleDragHandlePointerMove}
                          onPointerUp={handleDragHandlePointerUp}
                          onPointerCancel={handleDragHandlePointerUp}
                          title="길게 눌러 위·아래로 순서를 이동합니다"
                          className={`flex h-9 w-8 shrink-0 cursor-grab touch-none select-none flex-col items-center justify-center gap-[3.5px] rounded-xl transition active:cursor-grabbing ${
                            isDragging
                              ? 'bg-[#3182F6] text-white'
                              : 'bg-[#F2F4F6] text-[#8B95A1] hover:bg-[#E5E8EB] hover:text-[#4E5968]'
                          }`}
                        >
                          <span className="h-[2px] w-3.5 rounded-full bg-current" />
                          <span className="h-[2px] w-3.5 rounded-full bg-current" />
                          <span className="h-[2px] w-3.5 rounded-full bg-current" />
                        </button>

                        {/* 중앙: 메뉴명 + 한 줄 메타 정보 (줄바꿈 방지 whitespace-nowrap) */}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-black text-[#191F28]">
                              {menu.name}
                            </span>
                            {menu.is_new && (
                              <span className="rounded-full bg-[#E8F3FF] px-2 py-0.5 text-[10px] font-extrabold text-[#3182F6]">
                                NEW
                              </span>
                            )}
                            {!menu.is_visible && (
                              <span className="rounded-md bg-[#4E5968] px-1.5 py-0.5 text-[10px] font-bold text-white">
                                숨김
                              </span>
                            )}
                            {isCatHidden && (
                              <span className="rounded-md bg-[#E5E8EB] px-1.5 py-0.5 text-[10px] font-bold text-[#4E5968]">
                                분류숨김
                              </span>
                            )}
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="whitespace-nowrap font-extrabold text-[#3182F6]">
                              {formatCurrency(menu.price)}
                            </span>
                            <span className="text-[#D1D6DB]">·</span>
                            <span className="whitespace-nowrap font-semibold text-[#6B7684]">
                              {getCategoryLabel(categories, menu.category)}
                            </span>
                            <span className="text-[#D1D6DB]">·</span>
                            {menu.has_temp_option ? (
                              <span className="inline-flex items-center gap-1">
                                <span className="rounded bg-[#E8F3FF] px-1.5 py-0.5 text-[10px] font-black text-[#3182F6]">
                                  ICE
                                </span>
                                <span className="rounded bg-[#FFEEEE] px-1.5 py-0.5 text-[10px] font-black text-[#F04452]">
                                  HOT
                                </span>
                              </span>
                            ) : menu.default_temp === 'ICE' ? (
                              <span className="whitespace-nowrap rounded bg-[#E8F3FF] px-1.5 py-0.5 text-[10px] font-black text-[#3182F6]">
                                ICE 전용
                              </span>
                            ) : menu.default_temp === 'HOT' ? (
                              <span className="whitespace-nowrap rounded bg-[#FFEEEE] px-1.5 py-0.5 text-[10px] font-black text-[#F04452]">
                                HOT 전용
                              </span>
                            ) : (
                              <span className="whitespace-nowrap text-[11px] font-medium text-[#8B95A1]">
                                단품
                              </span>
                            )}
                          </div>
                        </div>

                        {/* 우측: 간결한 액션 컨트롤 (판매중/품절 토글 + 노출 아이콘 + 삭제 아이콘) */}
                        <div
                          className="flex shrink-0 items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {/* 1. 판매중 / 품절 원터치 스위치 */}
                          <button
                            type="button"
                            onClick={() =>
                              onToggleSoldOut(menu.id, !menu.is_sold_out)
                            }
                            className={`inline-flex h-9 w-[74px] shrink-0 items-center justify-center rounded-xl text-xs font-extrabold transition active:scale-95 ${
                              menu.is_sold_out
                                ? 'bg-[#FFEEEE] text-[#F04452] ring-1 ring-[#F04452]/30 hover:bg-[#FFD9DC]'
                                : 'bg-[#E8F3FF] text-[#3182F6] hover:bg-[#D4E8FF]'
                            }`}
                          >
                            {menu.is_sold_out ? '품절됨' : '판매중'}
                          </button>

                          {/* 2. 숨김/노출 아이콘 버튼 */}
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateMenu(menu.id, {
                                is_visible: !menu.is_visible,
                              })
                            }
                            title={
                              menu.is_visible
                                ? '메뉴판에서 잠깐 숨기기'
                                : '다시 메뉴판에 노출하기'
                            }
                            className={`flex h-9 w-9 items-center justify-center rounded-xl transition ${
                              menu.is_visible
                                ? 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                                : 'bg-[#4E5968] text-white'
                            }`}
                          >
                            {menu.is_visible ? (
                              <Eye className="h-4 w-4" />
                            ) : (
                              <EyeOff className="h-4 w-4" />
                            )}
                          </button>

                          {/* 3. 삭제 아이콘 버튼 */}
                          <button
                            type="button"
                            onClick={async () => {
                              if (
                                confirm(
                                  `'${menu.name}' 메뉴를 삭제하시겠습니까?\n(잠깐 감추려면 눈 아이콘[숨김]을 사용해보세요)`
                                )
                              ) {
                                await onDeleteMenu(menu.id);
                                if (editingMenuId === menu.id) resetMenuForm();
                              }
                            }}
                            title="메뉴 영구 삭제"
                            className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#8B95A1] transition hover:bg-[#FFEEEE] hover:text-[#F04452]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 우측: 신메뉴 등록 / 선택한 메뉴 수정 폼 (5 cols) */}
            <div className="flex flex-col overflow-y-auto bg-[#F9FAFB] p-6 lg:col-span-5">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-base font-black text-[#191F28]">
                  {editingMenuId ? (
                    <>
                      <Edit3 className="h-5 w-5 text-[#3182F6]" />
                      메뉴 정보 수정
                    </>
                  ) : (
                    <>
                      <PlusCircle className="h-5 w-5 text-[#3182F6]" />
                      새 메뉴 추가
                    </>
                  )}
                </h3>
                {editingMenuId && (
                  <button
                    type="button"
                    onClick={resetMenuForm}
                    className="rounded-xl bg-[#E8F3FF] px-3 py-1.5 text-xs font-extrabold text-[#3182F6] hover:bg-[#D4E8FF]"
                  >
                    + 새 메뉴 추가로 전환
                  </button>
                )}
              </div>

              <form onSubmit={handleMenuSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-extrabold text-[#4E5968]">
                    메뉴명 *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="예: 아메리카노 / 청포도 에이드"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1.5 w-full rounded-2xl border border-[#E5E8EB] bg-white px-4 py-3 text-sm font-bold text-[#191F28] focus:border-[#3182F6] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-extrabold text-[#4E5968]">
                      카테고리 *
                    </label>
                    <select
                      value={category}
                      onChange={(e) =>
                        setCategory(e.target.value as MenuCategory)
                      }
                      className="mt-1.5 w-full rounded-2xl border border-[#E5E8EB] bg-white px-3.5 py-3 text-sm font-bold text-[#191F28] focus:border-[#3182F6] focus:outline-none"
                    >
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}{' '}
                          {cat.is_visible === false ? '(숨김)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-extrabold text-[#4E5968]">
                      판매 가격 (원) *
                    </label>
                    <input
                      type="number"
                      step={100}
                      min={0}
                      required
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      className="mt-1.5 w-full rounded-2xl border border-[#E5E8EB] bg-white px-4 py-3 text-sm font-black text-[#191F28] focus:border-[#3182F6] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                  {[1500, 2000, 2500, 3000, 3500, 4000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setPrice(String(preset))}
                      className={`rounded-xl py-2 text-xs font-extrabold transition ${
                        price === String(preset)
                          ? 'bg-[#3182F6] text-white shadow-2xs'
                          : 'bg-white text-[#4E5968] ring-1 ring-[#E5E8EB] hover:bg-[#F2F4F6]'
                      }`}
                    >
                      {preset.toLocaleString()}
                    </button>
                  ))}
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                  {(() => {
                    const isIceSelected =
                      hasTempOption || defaultTemp === 'ICE';
                    const isHotSelected =
                      hasTempOption || defaultTemp === 'HOT';
                    const isNoneSelected =
                      !hasTempOption && defaultTemp === 'NONE';

                    const badgeStyle = hasTempOption
                      ? 'bg-gradient-to-r from-[#E8F3FF] to-[#FFEEEE] text-[#191F28] border border-slate-200'
                      : isIceSelected
                        ? 'bg-[#E8F3FF] text-[#3182F6]'
                        : isHotSelected
                          ? 'bg-[#FFEEEE] text-[#F04452]'
                          : 'bg-slate-100 text-slate-600';

                    const badgeText = hasTempOption
                      ? '❄️ ICE + 🔥 HOT 모두 판매'
                      : isIceSelected
                        ? '❄️ ICE 전용 메뉴'
                        : isHotSelected
                          ? '🔥 HOT 전용 메뉴'
                          : '옵션 없음 (단일 메뉴)';

                    return (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-slate-800">
                            온도 옵션 선택
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${badgeStyle}`}
                          >
                            {badgeText}
                          </span>
                        </div>

                        <p className="mt-1 text-[11px] font-medium text-slate-500">
                          판매할 온도를 눌러 켜주세요. <strong>ICE와 HOT을 둘 다 켜두면</strong> 손님이 온도를 고를 수 있습니다.
                        </p>

                        <div className="mt-3 grid grid-cols-3 gap-2">
                          {/* 1. ICE 버튼 (시원한 블루 테마 토글) */}
                          <button
                            type="button"
                            onClick={() => {
                              if (isIceSelected && isHotSelected) {
                                setHasTempOption(false);
                                setDefaultTemp('HOT');
                              } else if (isIceSelected && !isHotSelected) {
                                setHasTempOption(false);
                                setDefaultTemp('NONE');
                              } else if (!isIceSelected && isHotSelected) {
                                setHasTempOption(true);
                                setDefaultTemp('ICE');
                              } else {
                                setHasTempOption(false);
                                setDefaultTemp('ICE');
                              }
                            }}
                            className={`relative flex flex-col items-center justify-center gap-1 rounded-xl border-2 py-3 text-xs font-black transition active:scale-95 ${
                              isIceSelected
                                ? 'border-[#3182F6] bg-[#E8F3FF] text-[#1B64DA] shadow-[0_4px_12px_rgba(49,130,246,0.18)]'
                                : 'border-slate-200 bg-slate-50/70 text-slate-400 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-600'
                            }`}
                          >
                            <span
                              className={`absolute top-1.5 right-1.5 flex h-4 w-4 items-center justify-center rounded-full text-[10px] transition ${
                                isIceSelected
                                  ? 'bg-[#3182F6] text-white'
                                  : 'border border-slate-300 bg-white text-transparent'
                              }`}
                            >
                              ✓
                            </span>
                            <Snowflake
                              className={`h-4 w-4 ${
                                isIceSelected
                                  ? 'text-[#3182F6]'
                                  : 'text-slate-400'
                              }`}
                            />
                            <span>시원한 ICE</span>
                          </button>

                          {/* 2. HOT 버튼 (따뜻한 레드 테마 토글) */}
                          <button
                            type="button"
                            onClick={() => {
                              if (isHotSelected && isIceSelected) {
                                setHasTempOption(false);
                                setDefaultTemp('ICE');
                              } else if (isHotSelected && !isIceSelected) {
                                setHasTempOption(false);
                                setDefaultTemp('NONE');
                              } else if (!isHotSelected && isIceSelected) {
                                setHasTempOption(true);
                                setDefaultTemp('ICE');
                              } else {
                                setHasTempOption(false);
                                setDefaultTemp('HOT');
                              }
                            }}
                            className={`relative flex flex-col items-center justify-center gap-1 rounded-xl border-2 py-3 text-xs font-black transition active:scale-95 ${
                              isHotSelected
                                ? 'border-[#F04452] bg-[#FFEEEE] text-[#D92D3A] shadow-[0_4px_12px_rgba(240,68,82,0.18)]'
                                : 'border-slate-200 bg-slate-50/70 text-slate-400 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-600'
                            }`}
                          >
                            <span
                              className={`absolute top-1.5 right-1.5 flex h-4 w-4 items-center justify-center rounded-full text-[10px] transition ${
                                isHotSelected
                                  ? 'bg-[#F04452] text-white'
                                  : 'border border-slate-300 bg-white text-transparent'
                              }`}
                            >
                              ✓
                            </span>
                            <Flame
                              className={`h-4 w-4 ${
                                isHotSelected
                                  ? 'text-[#F04452]'
                                  : 'text-slate-400'
                              }`}
                            />
                            <span>따뜻한 HOT</span>
                          </button>

                          {/* 3. 옵션없음 버튼 (디저트/병음료 등) */}
                          <button
                            type="button"
                            onClick={() => {
                              setHasTempOption(false);
                              setDefaultTemp('NONE');
                            }}
                            className={`relative flex flex-col items-center justify-center gap-1 rounded-xl border-2 py-3 text-xs font-black transition active:scale-95 ${
                              isNoneSelected
                                ? 'border-slate-800 bg-slate-800 text-white shadow-xs'
                                : 'border-slate-200 bg-slate-50/70 text-slate-400 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-600'
                            }`}
                          >
                            <span
                              className={`absolute top-1.5 right-1.5 flex h-4 w-4 items-center justify-center rounded-full text-[10px] transition ${
                                isNoneSelected
                                  ? 'bg-white text-slate-900'
                                  : 'border border-slate-300 bg-white text-transparent'
                              }`}
                            >
                              ✓
                            </span>
                            <Coffee
                              className={`h-4 w-4 ${
                                isNoneSelected
                                  ? 'text-white'
                                  : 'text-slate-400'
                              }`}
                            />
                            <span>옵션 없음</span>
                          </button>
                        </div>
                      </>
                    );
                  })()}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setIsNew(!isNew)}
                    className={`flex items-center justify-center gap-1.5 rounded-2xl border-2 py-3 text-xs font-extrabold transition ${
                      isNew
                        ? 'border-[#3182F6] bg-[#E8F3FF] text-[#3182F6]'
                        : 'border-[#E5E8EB] bg-white text-[#8B95A1]'
                    }`}
                  >
                    <Sparkles className="h-4 w-4" />
                    NEW 배지 {isNew ? 'ON' : 'OFF'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsVisible(!isVisible)}
                    className={`flex items-center justify-center gap-1.5 rounded-2xl border-2 py-3 text-xs font-extrabold transition ${
                      isVisible
                        ? 'border-[#3182F6] bg-[#E8F3FF] text-[#3182F6]'
                        : 'border-[#4E5968] bg-[#4E5968] text-white'
                    }`}
                  >
                    {isVisible ? (
                      <>
                        <Eye className="h-4 w-4" /> 메뉴판 노출 ON
                      </>
                    ) : (
                      <>
                        <EyeOff className="h-4 w-4" /> 메뉴판 숨김됨
                      </>
                    )}
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={submittingMenu}
                  className="w-full rounded-2xl bg-[#3182F6] py-4 text-sm font-black text-white shadow-[0_8px_20px_rgba(49,130,246,0.25)] transition hover:bg-[#1B64DA] disabled:bg-[#D1D6DB]"
                >
                  {submittingMenu
                    ? '저장 중...'
                    : editingMenuId
                      ? '메뉴 수정사항 저장하기'
                      : '새 메뉴 등록하기'}
                </button>
              </form>
            </div>
          </div>
        ) : (
          /* ==================================================================
              탭 2: 카페 기본정보 · 입금계좌 · 운영일시중지/결제숨김 · 정산 PIN 설정
              (POS와 통일된 깔끔한 토스 화이트 & 블루 단일 컬럼 카드 레이아웃)
          ================================================================== */
          <div className="flex-1 overflow-y-auto p-6">
            <form
              onSubmit={handleSettingsSubmit}
              className="mx-auto max-w-2xl space-y-4"
            >
              {settingsSavedMsg && (
                <div className="flex items-center gap-2 rounded-2xl bg-[#3182F6] px-4 py-3 text-sm font-extrabold text-white shadow-md">
                  <Check className="h-5 w-5" />
                  설정이 저장되어 모든 화면에 실시간으로 반영되었습니다!
                </div>
              )}

              {/* 1. 선교카페 이름 */}
              <div className="rounded-3xl bg-white p-5 shadow-2xs">
                <label className="flex items-center gap-2 text-xs font-extrabold text-[#4E5968]">
                  <Coffee className="h-4 w-4 text-[#3182F6]" />
                  선교카페 이름
                </label>
                <input
                  type="text"
                  required
                  placeholder="예: 첨단겨자씨교회 선교카페"
                  value={cafeName}
                  onChange={(e) => setCafeName(e.target.value)}
                  className="mt-2 w-full rounded-2xl border border-[#E5E8EB] bg-[#F9FAFB] px-4 py-3 text-sm font-black text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                />
              </div>

              {/* 2. 입금 계좌 정보 */}
              <div className="space-y-3 rounded-3xl bg-white p-5 shadow-2xs">
                <label className="flex items-center gap-2 text-xs font-extrabold text-[#4E5968]">
                  <CreditCard className="h-4 w-4 text-[#3182F6]" />
                  입금 계좌 정보
                </label>

                <div className="flex items-center justify-between rounded-2xl border border-[#E5E8EB] bg-[#F9FAFB] px-4 py-3.5">
                  <div>
                    <span className="text-xs font-extrabold text-[#4E5968]">
                      {LOCKED_BANK_ACCOUNT.bankName} · {LOCKED_BANK_ACCOUNT.accountHolder}
                    </span>
                    <p className="mt-1 font-mono text-lg font-black tracking-wider text-[#191F28]">
                      {LOCKED_BANK_ACCOUNT.accountNumber}
                    </p>
                  </div>
                </div>
              </div>

              {/* 3. 모바일 QR 주문 마감 시 안내 문구 */}
              <div className="rounded-3xl bg-white p-5 shadow-2xs">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <span className="flex items-center gap-1.5 text-xs font-extrabold text-[#4E5968]">
                      {isQrOrderEnabled ? (
                        <PlayCircle className="h-4 w-4 text-[#3182F6]" />
                      ) : (
                        <PauseCircle className="h-4 w-4 text-[#F04452]" />
                      )}
                      모바일 QR 주문 접수 상태
                    </span>
                    <p className="mt-0.5 text-[11px] font-medium text-[#8B95A1]">
                      POS 상단의 [주문접수] 스위치와 연동됩니다. 마감 시 표시할 안내 문구를 수정할 수 있어요.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsQrOrderEnabled(!isQrOrderEnabled)}
                    className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                      isQrOrderEnabled
                        ? 'bg-[#E8F3FF] text-[#3182F6]'
                        : 'bg-[#FFEEEE] text-[#F04452]'
                    }`}
                  >
                    {isQrOrderEnabled ? '주문 열림' : '주문 마감됨'}
                  </button>
                </div>

                <div className="mt-3">
                  <input
                    type="text"
                    value={qrPauseMessage}
                    onChange={(e) => setQrPauseMessage(e.target.value)}
                    placeholder="주문 마감 시 손님 화면에 보여줄 안내 문구"
                    className="w-full rounded-2xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-xs font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* 4. POS 및 정산 화면 4자리 PIN 번호 변경 */}
              <div className="rounded-3xl bg-white p-5 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-extrabold text-[#4E5968]">
                      <Lock className="h-4 w-4 text-[#3182F6]" />
                      관리자 4자리 PIN 번호 변경
                    </label>
                    <p className="mt-0.5 text-[11px] font-medium text-[#8B95A1]">
                      POS 잠금 해제 및 정산 화면(/admin) 접속에 사용되는 4자리 숫자입니다.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setIsPinChangeOpen(!isPinChangeOpen);
                      setPinChangeError(null);
                      setCurrentPinInput('');
                      setNewPinInput('');
                      setConfirmNewPinInput('');
                    }}
                    className={`rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                      isPinChangeOpen
                        ? 'bg-[#F2F4F6] text-[#4E5968]'
                        : 'bg-[#E8F3FF] text-[#3182F6] hover:bg-[#D4E8FF]'
                    }`}
                  >
                    {isPinChangeOpen ? '닫기' : 'PIN 변경하기'}
                  </button>
                </div>

                {pinChangeSuccess && (
                  <div className="mt-3 flex items-center gap-1.5 rounded-xl bg-[#E8FAF0] px-3.5 py-2.5 text-xs font-extrabold text-[#00A859]">
                    <Check className="h-4 w-4" />
                    새 4자리 비밀번호로 변경되었습니다!
                  </div>
                )}

                {isPinChangeOpen && (
                  <div className="mt-3.5 space-y-3 rounded-2xl bg-[#F9FAFB] p-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <span className="block text-[11px] font-extrabold text-[#4E5968]">
                          1. 현재 PIN
                        </span>
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={4}
                          placeholder="••••"
                          value={currentPinInput}
                          onChange={(e) => {
                            setPinChangeError(null);
                            setCurrentPinInput(
                              e.target.value.replace(/\D/g, '').slice(0, 4)
                            );
                          }}
                          className="mt-1 w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-center font-mono text-base font-black tracking-[0.4em] text-[#191F28] focus:border-[#3182F6] focus:outline-none"
                        />
                      </div>

                      <div>
                        <span className="block text-[11px] font-extrabold text-[#4E5968]">
                          2. 새 PIN (4자리)
                        </span>
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={4}
                          placeholder="••••"
                          value={newPinInput}
                          onChange={(e) => {
                            setPinChangeError(null);
                            setNewPinInput(
                              e.target.value.replace(/\D/g, '').slice(0, 4)
                            );
                          }}
                          className="mt-1 w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-center font-mono text-base font-black tracking-[0.4em] text-[#191F28] focus:border-[#3182F6] focus:outline-none"
                        />
                      </div>

                      <div>
                        <span className="block text-[11px] font-extrabold text-[#4E5968]">
                          3. 새 PIN 확인
                        </span>
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={4}
                          placeholder="••••"
                          value={confirmNewPinInput}
                          onChange={(e) => {
                            setPinChangeError(null);
                            setConfirmNewPinInput(
                              e.target.value.replace(/\D/g, '').slice(0, 4)
                            );
                          }}
                          className="mt-1 w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-center font-mono text-base font-black tracking-[0.4em] text-[#191F28] focus:border-[#3182F6] focus:outline-none"
                        />
                      </div>
                    </div>

                    {pinChangeError && (
                      <p className="text-xs font-extrabold text-[#F04452]">
                        {pinChangeError}
                      </p>
                    )}

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={
                          savingPin ||
                          currentPinInput.length !== 4 ||
                          newPinInput.length !== 4 ||
                          confirmNewPinInput.length !== 4
                        }
                        onClick={handlePinChangeSubmit}
                        className="rounded-xl bg-[#3182F6] px-4 py-2 text-xs font-black text-white shadow-xs transition hover:bg-[#1B64DA] disabled:bg-[#D1D6DB]"
                      >
                        {savingPin ? '변경 중...' : 'PIN 변경 확정'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#3182F6] py-4 text-base font-black text-white shadow-[0_10px_24px_rgba(49,130,246,0.25)] transition hover:bg-[#1B64DA] disabled:bg-[#D1D6DB]"
              >
                <Save className="h-5 w-5" />
                {savingSettings ? '설정 저장 중...' : '카페 설정 저장하기'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
