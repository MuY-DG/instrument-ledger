import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  ChevronDown,
  Image as ImageIcon,
  Layers,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { api, invalidateMediaPath } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { calcNextCalDate, getInstrumentStatus, getTodayStr } from "@/lib/status";
import { isTauriEnvironment } from "@/lib/themeTransition";
import { cn } from "@/lib/utils";
import { InfoTip } from "@/components/InfoTip";
import { StatusBadge } from "@/components/StatusBadge";
import { GlassTabs } from "@/components/liquid-glass";
import { DatePickerField } from "@/components/ui/DateRangeCalendar";
import {
  BACKDROP_MOTION,
  POPOVER_MOTION,
  SPRING_SMOOTH,
  SPRING_SNAPPY,
  TAP_SCALE,
} from "@/lib/motion";
import { Collapsible } from "@/components/ui/MotionPrimitives";
import {
  ActionStatusButton,
  CopyButton,
  NumberStepper,
  PrecisionFileDropZone,
  useActionStatus,
} from "@/components/ui/InteractiveControls";
import type {
  CalibrationType,
  Instrument,
  InstrumentInput,
  LedgerCategory,
  WarningThreshold,
} from "@/types";

interface InstrumentDrawerProps {
  openDrawer: boolean;
  mode: "create" | "edit" | "view";
  initialCategory: LedgerCategory;
  instrument: Instrument | null;
  allInstruments: Instrument[];
  warningThresholds: WarningThreshold[];
  onClose: () => void;
  onSaved: (saved: Instrument) => void;
  onNotify: (msg: string, type?: "success" | "error") => void;
}

const INPUT_CLS =
  "precision-field h-9 w-full rounded-xl border border-zinc-200/95 bg-zinc-50/55 px-3 text-xs text-zinc-900 placeholder-zinc-400 transition-colors hover:border-zinc-300 hover:bg-white focus:bg-white dark:border-white/[0.1] dark:bg-white/[0.03] dark:text-zinc-100 dark:placeholder-zinc-500 dark:hover:border-white/[0.18] dark:focus:bg-white/[0.05] disabled:cursor-default disabled:bg-zinc-50/80 disabled:text-zinc-500 dark:disabled:bg-white/[0.02] sm:text-[13px]";

const FIELD_LABEL_CLS =
  "block text-[11.5px] font-medium text-zinc-600 dark:text-zinc-400 mb-1.5";

/**
 * Clean editable combobox with floating suggestion list (replaces ugly native <datalist>)
 */
const ComboField: React.FC<{
  value: string;
  onChange: (next: string) => void;
  suggestions: string[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}> = ({
  value,
  onChange,
  suggestions,
  placeholder,
  disabled = false,
  className,
}) => {
  const [openMenu, setOpenMenu] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return suggestions.slice(0, 12);
    return suggestions
      .filter((s) => s.toLowerCase().includes(q) && s.toLowerCase() !== q)
      .slice(0, 10);
  }, [suggestions, value]);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !rootRef.current?.contains(e.target)) {
        setOpenMenu(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [openMenu]);

  return (
    <div ref={rootRef} className="relative">
      <div className="relative flex items-center">
        <input
          type="text"
          disabled={disabled}
          value={value}
          onFocus={() => !disabled && suggestions.length > 0 && setOpenMenu(true)}
          onChange={(e) => {
            onChange(e.target.value);
            if (!disabled && suggestions.length > 0) setOpenMenu(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && openMenu) {
              e.preventDefault();
              e.stopPropagation();
              setOpenMenu(false);
            }
          }}
          placeholder={placeholder}
          className={cn(
            INPUT_CLS,
            !disabled && suggestions.length > 0 && "pr-8",
            className
          )}
        />
        {!disabled && suggestions.length > 0 && (
          <button
            type="button"
            tabIndex={-1}
            aria-label="展开历史选项"
            onClick={() => setOpenMenu((v) => !v)}
            className="absolute right-1.5 grid size-6 place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/[0.08] dark:hover:text-zinc-200"
          >
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 transition-transform duration-150",
                openMenu && "rotate-180"
              )}
            />
          </button>
        )}
      </div>

      <AnimatePresence>
        {openMenu && !disabled && filtered.length > 0 && (
          <motion.div
            {...POPOVER_MOTION}
            className="absolute left-0 right-0 top-[calc(100%+5px)] z-30 max-h-44 overflow-y-auto rounded-xl border border-zinc-200/90 bg-white p-1 shadow-modal-light dark:border-white/[0.11] dark:bg-[#16161b] dark:shadow-popover"
          >
            {filtered.map((item) => (
              <button
                key={item}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(item);
                  setOpenMenu(false);
                }}
                className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <span className="truncate">{item}</span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export const InstrumentDrawer: React.FC<InstrumentDrawerProps> = ({
  openDrawer,
  mode,
  initialCategory,
  instrument,
  allInstruments,
  warningThresholds,
  onClose,
  onSaved,
  onNotify,
}) => {
  const { t } = useI18n();
  const readOnly = mode === "view";
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [category, setCategory] = useState<LedgerCategory>(initialCategory);
  const [department, setDepartment] = useState("");
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState(false);
  const [serialNo, setSerialNo] = useState("");
  const [modelSpec, setModelSpec] = useState("");
  const [location, setLocation] = useState("");
  const [purchaseDate, setPurchaseDate] = useState("");
  const [calibrationType, setCalibrationType] = useState<CalibrationType>("external");
  const [recordType, setRecordType] = useState("校准报告");
  const [lastCalDate, setLastCalDate] = useState("");
  const [calCycleMonths, setCalCycleMonths] = useState<number>(12);
  const [nextCalDate, setNextCalDate] = useState("");
  const [manualNextOverride, setManualNextOverride] = useState(false);
  const [exemptCalibration, setExemptCalibration] = useState(false);
  const [remark, setRemark] = useState("");
  const [supplier, setSupplier] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [calAgency, setCalAgency] = useState("");

  // Photo state
  const [existingPhotoPath, setExistingPhotoPath] = useState("");
  const [existingPhotoPreview, setExistingPhotoPreview] = useState("");
  const [newPhotoPath, setNewPhotoPath] = useState<string | null>(null);
  const [newPhotoBase64, setNewPhotoBase64] = useState<string | null>(null);
  const [newPhotoName, setNewPhotoName] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);

  const [showProcurement, setShowProcurement] = useState(false);
  const [saving, setSaving] = useState(false);
  const {
    status: saveStatus,
    setStatus: setSaveStatus,
    setTransientSuccess: setSaveSuccess,
    reset: resetSaveStatus,
  } = useActionStatus(950);

  const departments = useMemo(() => {
    const set = new Set<string>();
    allInstruments.forEach((i) => i.department.trim() && set.add(i.department.trim()));
    ["品质部", "CCS车间", "仓务部", "生产部", "注塑部"].forEach((d) => set.add(d));
    return Array.from(set).sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [allInstruments]);

  const locations = useMemo(() => {
    const set = new Set<string>();
    allInstruments.forEach((i) => i.location.trim() && set.add(i.location.trim()));
    return Array.from(set).sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [allInstruments]);

  const agencies = useMemo(() => {
    const set = new Set<string>();
    allInstruments.forEach((i) => i.calAgency.trim() && set.add(i.calAgency.trim()));
    return Array.from(set).sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [allInstruments]);

  const recordTypes = useMemo(() => {
    const set = new Set<string>(["校准报告", "检定证书", "内校记录", "自校记录"]);
    allInstruments.forEach((i) => i.recordType.trim() && set.add(i.recordType.trim()));
    return Array.from(set);
  }, [allInstruments]);

  useEffect(() => {
    if (!openDrawer) return;
    resetSaveStatus();
    setNameError(false);
    setNewPhotoPath(null);
    setNewPhotoBase64(null);
    setNewPhotoName(null);
    setRemovePhoto(false);
    setManualNextOverride(false);

    if (instrument && (mode === "edit" || mode === "view")) {
      const isExempt = instrument.exemptCalibration || instrument.calibrationType === "exempt";
      setCategory(instrument.category);
      setDepartment(instrument.department);
      setName(instrument.name);
      setSerialNo(instrument.serialNo);
      setModelSpec(instrument.modelSpec);
      setLocation(instrument.location);
      setPurchaseDate(instrument.purchaseDate);
      setCalibrationType(isExempt ? "exempt" : instrument.calibrationType);
      setRecordType(instrument.recordType || "校准报告");
      setLastCalDate(instrument.lastCalDate);
      setCalCycleMonths(instrument.calCycleMonths || 12);
      setNextCalDate(instrument.nextCalDate);
      setExemptCalibration(isExempt);
      setRemark(instrument.remark);
      setSupplier(instrument.supplier);
      setContactPerson(instrument.contactPerson);
      setContactPhone(instrument.contactPhone);
      setCalAgency(instrument.calAgency);
      setExistingPhotoPath(instrument.photoPath);
      setShowProcurement(
        Boolean(
          instrument.purchaseDate.trim() ||
            instrument.supplier.trim() ||
            instrument.contactPerson.trim() ||
            instrument.contactPhone.trim()
        )
      );

      if (instrument.photoPath) {
        api
          .getStoredImageDataUrl(instrument.photoPath)
          .then(setExistingPhotoPreview)
          .catch(() => setExistingPhotoPreview(""));
      } else {
        setExistingPhotoPreview("");
      }
    } else {
      setCategory(initialCategory);
      setDepartment("品质部");
      setName("");
      setSerialNo("");
      setModelSpec("");
      setLocation("");
      setPurchaseDate("");
      setCalibrationType(initialCategory === "fixture" ? "internal" : "external");
      setRecordType(initialCategory === "fixture" ? "内校记录" : "校准报告");
      setLastCalDate("");
      setCalCycleMonths(12);
      setNextCalDate("");
      setExemptCalibration(false);
      setRemark("");
      setSupplier("");
      setContactPerson("");
      setContactPhone("");
      setCalAgency("");
      setExistingPhotoPath("");
      setExistingPhotoPreview("");
      setShowProcurement(false);

      window.setTimeout(() => {
        nameInputRef.current?.focus();
      }, 140);
    }
  }, [openDrawer, mode, instrument, initialCategory, resetSaveStatus]);

  useEffect(() => {
    if (exemptCalibration) {
      setNextCalDate("");
      return;
    }
    if (!manualNextOverride && lastCalDate && calCycleMonths > 0) {
      setNextCalDate(calcNextCalDate(lastCalDate, calCycleMonths));
    }
  }, [lastCalDate, calCycleMonths, exemptCalibration, manualNextOverride]);

  const handleSelectCalType = (nextType: CalibrationType) => {
    setCalibrationType(nextType);
    if (nextType === "exempt") {
      setExemptCalibration(true);
    } else {
      setExemptCalibration(false);
      if (mode === "create") {
        setRecordType(nextType === "internal" ? "内校记录" : "校准报告");
      }
    }
  };

  const duplicateWarning = useMemo(() => {
    const s = serialNo.trim().toLowerCase();
    if (!s || s === "/" || s === "-") return null;
    const hit = allInstruments.find(
      (i) => i.serialNo.trim().toLowerCase() === s && i.id !== instrument?.id
    );
    return hit
      ? t(
          `台账中已存在相同编号记录「${hit.name}」（${hit.department || "未设部门"}），可继续保存但建议核对`,
          `Duplicate serial found on "${hit.name}" (${hit.department || "Unassigned"}). Please verify before saving.`
        )
      : null;
  }, [serialNo, allInstruments, instrument?.id, t]);

  const liveStatus = useMemo(
    () =>
      getInstrumentStatus(
        { exemptCalibration, nextCalDate, remark },
        warningThresholds
      ),
    [exemptCalibration, nextCalDate, remark, warningThresholds]
  );

  const procurementFilledCount = useMemo(() => {
    let c = 0;
    if (purchaseDate.trim()) c++;
    if (supplier.trim()) c++;
    if (contactPerson.trim()) c++;
    if (contactPhone.trim()) c++;
    return c;
  }, [purchaseDate, supplier, contactPerson, contactPhone]);

  const applyPhotoFromPath = async (picked: string) => {
    try {
      const payload = await api.readExternalFileBase64(picked);
      setNewPhotoPath(picked);
      setNewPhotoBase64(`data:${payload.mime};base64,${payload.base64}`);
      setNewPhotoName(payload.fileName);
      setRemovePhoto(false);
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const applyPhotoFromFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      setNewPhotoPath(null);
      setNewPhotoBase64(String(reader.result || ""));
      setNewPhotoName(file.name);
      setRemovePhoto(false);
    };
    reader.readAsDataURL(file);
  };

  const handlePickPhoto = async () => {
    if (!isTauriEnvironment()) {
      fileInputRef.current?.click();
      return;
    }
    const picked = await open({
      multiple: false,
      title: t("选择仪器存放位置照片", "Choose Location Photo"),
      filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }],
    });
    if (typeof picked === "string" && picked) {
      await applyPhotoFromPath(picked);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    applyPhotoFromFile(file);
    e.target.value = "";
  };

  const submitForm = useCallback(async () => {
    if (readOnly || saving) return;
    if (!name.trim()) {
      setNameError(true);
      nameInputRef.current?.focus();
      onNotify(t("请输入设备名称", "Please enter equipment name"), "error");
      return;
    }

    setSaving(true);
    setSaveStatus("loading");
    try {
      const payload: InstrumentInput = {
        category,
        department: department.trim(),
        name: name.trim(),
        purchaseDate,
        serialNo: serialNo.trim(),
        modelSpec: modelSpec.trim(),
        location: location.trim(),
        calibrationType: exemptCalibration ? "exempt" : calibrationType,
        recordType: recordType.trim(),
        lastCalDate: exemptCalibration ? "" : lastCalDate,
        calCycleMonths: Number(calCycleMonths) || 12,
        nextCalDate: exemptCalibration ? "" : nextCalDate,
        exemptCalibration,
        remark: remark.trim(),
        supplier: supplier.trim(),
        contactPerson: contactPerson.trim(),
        contactPhone: contactPhone.trim(),
        calAgency: calAgency.trim(),
        photoSourcePath: newPhotoPath,
        photoBase64: newPhotoPath ? null : newPhotoBase64,
        photoFilename: newPhotoName,
        removePhoto,
      };

      let saved: Instrument;
      if (mode === "edit" && instrument) {
        saved = await api.updateInstrument(instrument.id, payload);
        if (existingPhotoPath && (removePhoto || newPhotoPath || newPhotoBase64)) {
          invalidateMediaPath(existingPhotoPath);
        }
        onNotify(t("设备记录已更新", "Equipment updated"), "success");
      } else {
        saved = await api.createInstrument(payload);
        onNotify(t("新增设备记录成功", "Equipment added"), "success");
      }
      setSaveSuccess();
      onSaved(saved);
      window.setTimeout(() => {
        onClose();
      }, 320);
    } catch (err) {
      setSaveStatus("idle");
      onNotify(String(err), "error");
    } finally {
      setSaving(false);
    }
  }, [
    readOnly,
    saving,
    name,
    category,
    department,
    purchaseDate,
    serialNo,
    modelSpec,
    location,
    exemptCalibration,
    calibrationType,
    recordType,
    lastCalDate,
    calCycleMonths,
    nextCalDate,
    remark,
    supplier,
    contactPerson,
    contactPhone,
    calAgency,
    newPhotoPath,
    newPhotoBase64,
    newPhotoName,
    removePhoto,
    mode,
    instrument,
    existingPhotoPath,
    onNotify,
    onSaved,
    onClose,
    setSaveStatus,
    setSaveSuccess,
    t,
  ]);

  // Keyboard ergonomics: Esc closes drawer, Cmd/Ctrl+Enter saves
  useEffect(() => {
    if (!openDrawer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !readOnly) {
        e.preventDefault();
        void submitForm();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openDrawer, onClose, readOnly, submitForm]);

  const currentDisplayPhoto = removePhoto
    ? ""
    : newPhotoBase64 || existingPhotoPreview;

  return (
    <AnimatePresence>
      {openDrawer && (
        <motion.div
          {...BACKDROP_MOTION}
          className="no-print fixed inset-0 z-40 flex justify-end bg-slate-900/30 backdrop-blur-[4px] dark:bg-black/65"
          onClick={onClose}
        >
          <motion.div
            initial={{ x: "100%", opacity: 0.92 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: "100%", opacity: 0.96 }}
            transition={SPRING_SMOOTH}
            className="flex h-full w-full max-w-[660px] flex-col border-l border-zinc-200/90 bg-[#fafafa] pt-[var(--titlebar-h,0px)] shadow-modal-light dark:border-white/[0.08] dark:bg-[#0d0d10] dark:shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Structured Header */}
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-zinc-200/80 bg-white px-6 py-4 dark:border-white/[0.08] dark:bg-[#111114]">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-[15px] font-semibold tracking-tight text-zinc-950 dark:text-white">
                    {mode === "create"
                      ? t("新增设备", "Add Equipment")
                      : mode === "edit"
                        ? t("编辑设备", "Edit Equipment")
                        : t("设备档案", "Equipment Details")}
                  </h2>
                  <StatusBadge info={liveStatus} compact />
                </div>
                <p className="mt-0.5 truncate text-[11.5px] text-zinc-500 dark:text-zinc-400">
                  {mode === "create"
                    ? t(
                        "填写基础档案与校验周期，系统将自动推算下次校验日期",
                        "Enter core info and cycle to auto-calculate next calibration date"
                      )
                    : [name || t("未命名设备", "Untitled"), serialNo]
                        .filter(Boolean)
                        .join(" · ")}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t("关闭", "Close")}
                className="btn-tactile grid size-8 shrink-0 place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/[0.08] dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Structured Form Body */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitForm();
              }}
              className="flex-1 space-y-4 overflow-y-auto px-6 py-5"
            >
              {/* Card 1: Core Identity */}
              <section className="rounded-2xl border border-zinc-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:bg-[#141418] dark:shadow-none">
                <div className="mb-3.5 flex items-center gap-2">
                  <Layers className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {t("基本档案", "Core Information")}
                  </h3>
                </div>

                <div className="space-y-3.5">
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <label className={FIELD_LABEL_CLS}>
                        {t("台账类别", "Ledger Category")}
                      </label>
                      <GlassTabs<LedgerCategory>
                        aria-label={t("台账类别", "Ledger Category")}
                        size="sm"
                        fullWidth
                        value={category}
                        onValueChange={(nextCat) => {
                          if (readOnly) return;
                          setCategory(nextCat);
                          if (mode === "create" && !exemptCalibration) {
                            const defaultCal: CalibrationType =
                              nextCat === "fixture" ? "internal" : "external";
                            setCalibrationType(defaultCal);
                            setRecordType(
                              nextCat === "fixture" ? "内校记录" : "校准报告"
                            );
                          }
                        }}
                        options={[
                          {
                            value: "gauge",
                            label: t("仪器 / 量具", "Gauge / Instrument"),
                            disabled: readOnly && category !== "gauge",
                          },
                          {
                            value: "fixture",
                            label: t("尺寸检具", "Fixture / Jig"),
                            disabled: readOnly && category !== "fixture",
                          },
                        ]}
                      />
                    </div>

                    <div>
                      <label className={FIELD_LABEL_CLS}>
                        {t("使用部门", "Department")}
                      </label>
                      <ComboField
                        disabled={readOnly}
                        value={department}
                        onChange={setDepartment}
                        suggestions={departments}
                        placeholder={t("选择或输入部门，如：品质部", "Select or enter department")}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <label className={FIELD_LABEL_CLS}>
                        {t("设备名称", "Equipment Name")}{" "}
                        <span className="text-rose-500">*</span>
                      </label>
                      <input
                        ref={nameInputRef}
                        type="text"
                        required
                        disabled={readOnly}
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          if (nameError && e.target.value.trim()) setNameError(false);
                        }}
                        placeholder={t("例如：数显卡尺 / UV能量计", "e.g. Digital Caliper")}
                        className={cn(
                          INPUT_CLS,
                          nameError &&
                            "border-rose-400 bg-rose-50/40 focus:border-rose-500 dark:border-rose-500/60 dark:bg-rose-500/[0.06]"
                        )}
                      />
                    </div>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <label className="block text-[11.5px] font-medium text-zinc-600 dark:text-zinc-400">
                          {t("出厂 / 管理编号", "Serial / Asset No.")}
                        </label>
                        {readOnly && serialNo.trim() && (
                          <CopyButton
                            text={serialNo}
                            ariaLabel="复制编号"
                            onCopied={() =>
                              onNotify(`已复制编号 ${serialNo}`, "success")
                            }
                          />
                        )}
                      </div>
                      <input
                        type="text"
                        disabled={readOnly}
                        value={serialNo}
                        onChange={(e) => setSerialNo(e.target.value)}
                        placeholder={t("例如：DCJ-01 / 128004369", "e.g. DCJ-01")}
                        className={cn(INPUT_CLS, "font-mono")}
                      />
                    </div>
                  </div>

                  {duplicateWarning && !readOnly && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-800 dark:text-amber-300">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                      <span>{duplicateWarning}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <label className="block text-[11.5px] font-medium text-zinc-600 dark:text-zinc-400">
                          {t("规格型号", "Model / Specification")}
                        </label>
                        {readOnly && modelSpec.trim() && (
                          <CopyButton
                            text={modelSpec}
                            ariaLabel="复制规格型号"
                            onCopied={() => onNotify("已复制规格型号", "success")}
                          />
                        )}
                      </div>
                      <input
                        type="text"
                        disabled={readOnly}
                        value={modelSpec}
                        onChange={(e) => setModelSpec(e.target.value)}
                        placeholder={t("例如：LS128 / (0~200)mm", "e.g. LS128 / 0-200mm")}
                        className={INPUT_CLS}
                      />
                    </div>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <label className="block text-[11.5px] font-medium text-zinc-600 dark:text-zinc-400">
                          {t("存放位置", "Location")}
                        </label>
                        {readOnly && location.trim() && (
                          <CopyButton
                            text={location}
                            ariaLabel="复制存放位置"
                            onCopied={() => onNotify("已复制存放位置", "success")}
                          />
                        )}
                      </div>
                      <ComboField
                        disabled={readOnly}
                        value={location}
                        onChange={setLocation}
                        suggestions={locations}
                        placeholder={t("例如：三楼检测室 / 半自动一号线", "Select or enter location")}
                      />
                    </div>
                  </div>

                  <div>
                    <label className={FIELD_LABEL_CLS}>
                      {t("备注", "Remarks")}
                    </label>
                    <input
                      type="text"
                      disabled={readOnly}
                      value={remark}
                      onChange={(e) => setRemark(e.target.value)}
                      placeholder={t(
                        "如：已核对 / 待更新编号 / 对应产品型号等（将显示在台账列表）",
                        "e.g. Verified / Pending serial update (shown in ledger row)"
                      )}
                      className={INPUT_CLS}
                    />
                  </div>
                </div>
              </section>

              {/* Card 2: Calibration Plan & Schedule */}
              <section className="rounded-2xl border border-zinc-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:bg-[#141418] dark:shadow-none">
                <div className="mb-3.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                    <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      {t("校验计划与有效期", "Calibration Schedule")}
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                    {liveStatus.detailText}
                  </span>
                </div>

                {/* Unified Calibration Method GlassTabs (replaces redundant dropdown + switch) */}
                <div>
                  <label className={FIELD_LABEL_CLS}>
                    {t("校验方式", "Calibration Method")}
                  </label>
                  <GlassTabs<CalibrationType>
                    aria-label={t("校验方式", "Calibration Method")}
                    size="sm"
                    fullWidth
                    value={exemptCalibration ? "exempt" : calibrationType}
                    onValueChange={(nextType) => {
                      if (!readOnly) handleSelectCalType(nextType);
                    }}
                    options={[
                      {
                        value: "external",
                        label: t("外校", "External"),
                        disabled:
                          readOnly && (exemptCalibration || calibrationType !== "external"),
                      },
                      {
                        value: "internal",
                        label: t("内校", "Internal"),
                        disabled:
                          readOnly && (exemptCalibration || calibrationType !== "internal"),
                      },
                      {
                        value: "exempt",
                        label: t("免校归档", "Exempt"),
                        disabled: readOnly && !exemptCalibration,
                      },
                    ]}
                  />
                </div>

                {exemptCalibration ? (
                  <div className="mt-3.5 flex items-center gap-2.5 rounded-xl border border-zinc-200/80 bg-zinc-50/75 px-3.5 py-2.5 text-xs text-zinc-600 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-zinc-400">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" />
                    <span>
                      {t(
                        "该设备已设为免校归档，不计入到期预警与合规率统计。",
                        "Marked as calibration-exempt; excluded from expiry alerts and compliance rate."
                      )}
                    </span>
                  </div>
                ) : (
                  <Collapsible open={!exemptCalibration}>
                    <div className="mt-4 space-y-3.5">
                      {/* Calibration Cycle + Presets in one balanced row */}
                      <div>
                        <label className={FIELD_LABEL_CLS}>
                          {t("检定周期", "Calibration Cycle")}
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <NumberStepper
                            value={calCycleMonths || 1}
                            min={1}
                            max={120}
                            suffix={t("个月", "mo")}
                            size="md"
                            ariaLabel={t("检定周期", "Calibration Cycle")}
                            disabled={readOnly}
                            onChange={(next) => {
                              setCalCycleMonths(next);
                              setManualNextOverride(false);
                            }}
                            className="w-36 shrink-0"
                          />
                          {!readOnly && (
                            <div className="flex flex-wrap items-center gap-1">
                              {[3, 6, 12, 24, 36].map((m) => {
                                const selected = calCycleMonths === m;
                                return (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() => {
                                      setCalCycleMonths(m);
                                      setManualNextOverride(false);
                                    }}
                                    className={cn(
                                      "btn-tactile h-8 rounded-lg border px-2.5 font-mono text-[11px] font-medium transition-colors",
                                      selected
                                        ? "border-zinc-900 bg-zinc-900 text-white dark:border-white dark:bg-white dark:text-zinc-950"
                                        : "border-zinc-200/90 bg-zinc-50/70 text-zinc-600 hover:border-zinc-300 hover:bg-white hover:text-zinc-950 dark:border-white/[0.09] dark:bg-white/[0.03] dark:text-zinc-300 dark:hover:bg-white/[0.08]"
                                    )}
                                  >
                                    {t(`${m}月`, `${m}m`)}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Dates Row using redesigned DatePickerField */}
                      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                        <div>
                          <div className="mb-1.5 flex items-center justify-between">
                            <label className="text-[11.5px] font-medium text-zinc-600 dark:text-zinc-400">
                              {t("上次校验日期", "Last Cal Date")}
                            </label>
                            {!readOnly && (
                              <button
                                type="button"
                                onClick={() => {
                                  setLastCalDate(getTodayStr());
                                  setManualNextOverride(false);
                                }}
                                className="rounded px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
                              >
                                {t("设为今日", "Today")}
                              </button>
                            )}
                          </div>
                          <DatePickerField
                            disabled={readOnly}
                            value={lastCalDate}
                            onChange={(val) => {
                              setLastCalDate(val);
                              setManualNextOverride(false);
                            }}
                            placeholder={t("选择上次校验日期", "Select last cal date")}
                          />
                        </div>

                        <div>
                          <div className="mb-1.5 flex items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-1 text-[11.5px] font-medium text-zinc-600 dark:text-zinc-400">
                              <span>{t("下次校验日期", "Next Cal Date")}</span>
                              <InfoTip
                                content={t(
                                  "按「上次校验 + 周期(月) - 1天」自动推算，也可手动调整。",
                                  "Auto-calculated as Last Cal + Cycle − 1 day, or override manually."
                                )}
                              />
                            </label>
                            {manualNextOverride && !readOnly ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setManualNextOverride(false);
                                  setNextCalDate(
                                    calcNextCalDate(lastCalDate, calCycleMonths)
                                  );
                                }}
                                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/[0.08] dark:hover:text-white"
                              >
                                <RotateCcw className="h-2.5 w-2.5" />
                                <span>{t("恢复自动", "Auto")}</span>
                              </button>
                            ) : (
                              lastCalDate &&
                              nextCalDate && (
                                <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 dark:bg-white/[0.07] dark:text-zinc-400">
                                  {t("自动推算", "Auto")}
                                </span>
                              )
                            )}
                          </div>
                          <DatePickerField
                            disabled={readOnly}
                            align="right"
                            value={nextCalDate}
                            onChange={(val) => {
                              setNextCalDate(val);
                              setManualNextOverride(Boolean(val));
                            }}
                            placeholder={t("自动推算或手动选择", "Auto or select date")}
                          />
                        </div>
                      </div>

                      {/* Agency + Record Type */}
                      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                        <div>
                          <label className={FIELD_LABEL_CLS}>
                            {t("检测机构", "Calibration Agency")}
                          </label>
                          <ComboField
                            disabled={readOnly}
                            value={calAgency}
                            onChange={setCalAgency}
                            suggestions={agencies}
                            placeholder={t("如：东莞市帝恩检测有限公司", "Select or enter agency")}
                          />
                        </div>
                        <div>
                          <label className={FIELD_LABEL_CLS}>
                            {t("记录类型", "Record Type")}
                          </label>
                          <ComboField
                            disabled={readOnly}
                            value={recordType}
                            onChange={setRecordType}
                            suggestions={recordTypes}
                            placeholder={t("校准报告", "Calibration Report")}
                          />
                        </div>
                      </div>
                    </div>
                  </Collapsible>
                )}
              </section>

              {/* Card 3: Location Photo */}
              <section className="rounded-2xl border border-zinc-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:bg-[#141418] dark:shadow-none">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <ImageIcon className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                    <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      {t("位置照片", "Location Photo")}
                    </h3>
                    <InfoTip
                      content={t(
                        "支持 PNG / JPG / WebP，未更换时自动保留原图。",
                        "Supports PNG / JPG / WebP. Existing photo is kept unless replaced or removed."
                      )}
                    />
                  </div>
                  {!readOnly && currentDisplayPhoto && (
                    <button
                      type="button"
                      onClick={() => {
                        setNewPhotoPath(null);
                        setNewPhotoBase64(null);
                        setNewPhotoName(null);
                        setRemovePhoto(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>{t("移除图片", "Remove")}</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3.5">
                  {currentDisplayPhoto ? (
                    <img
                      src={currentDisplayPhoto}
                      alt={t("位置预览", "Location preview")}
                      className="h-20 w-20 shrink-0 rounded-xl border border-zinc-200 bg-zinc-50 object-cover dark:border-white/[0.1] dark:bg-zinc-900"
                    />
                  ) : (
                    <div className="flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-xl border border-dashed border-zinc-300/90 bg-zinc-50/70 text-zinc-400 dark:border-white/[0.12] dark:bg-white/[0.02] dark:text-zinc-600">
                      <ImageIcon className="mb-1 h-4 w-4" />
                      <span className="text-[10px]">{t("暂无图片", "No Photo")}</span>
                    </div>
                  )}

                  {!readOnly ? (
                    <div className="min-w-0 flex-1">
                      <PrecisionFileDropZone
                        active={openDrawer && !readOnly}
                        compact
                        iconKind="image"
                        acceptedExtensions={["png", "jpg", "jpeg", "webp", "bmp"]}
                        selectedFileName={newPhotoName || undefined}
                        idleTitle={
                          currentDisplayPhoto
                            ? t("拖入新图或点击更换", "Drop new image or click to replace")
                            : t("拖入位置照片或点击上传", "Drop location photo or click to upload")
                        }
                        idleSubtitle={t("支持 PNG / JPG / WebP", "PNG / JPG / WebP")}
                        onPickClick={handlePickPhoto}
                        onDropPaths={(paths) => {
                          if (paths[0]) void applyPhotoFromPath(paths[0]);
                        }}
                        onDropFiles={(files) => {
                          if (files[0]) applyPhotoFromFile(files[0]);
                        }}
                        onClear={
                          newPhotoName
                            ? () => {
                                setNewPhotoPath(null);
                                setNewPhotoBase64(null);
                                setNewPhotoName(null);
                              }
                            : undefined
                        }
                      />
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleFileInputChange}
                        className="hidden"
                      />
                    </div>
                  ) : (
                    <div className="text-xs text-zinc-500 dark:text-zinc-400">
                      {currentDisplayPhoto
                        ? t("已上传位置照片", "Location photo uploaded")
                        : t("暂未上传位置照片", "No photo uploaded")}
                    </div>
                  )}
                </div>
              </section>

              {/* Card 4: Optional Procurement & Contact */}
              <section className="overflow-hidden rounded-2xl border border-zinc-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:bg-[#141418] dark:shadow-none">
                <button
                  type="button"
                  onClick={() => setShowProcurement((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-zinc-50/80 dark:hover:bg-white/[0.03]"
                >
                  <div className="flex items-center gap-2">
                    <Building2 className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                    <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      {t("采购与联系信息", "Procurement & Contact")}
                    </span>
                    <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[10px] font-medium text-zinc-500 dark:bg-white/[0.07] dark:text-zinc-400">
                      {procurementFilledCount > 0
                        ? t(`已填 ${procurementFilledCount}/4`, `${procurementFilledCount}/4`)
                        : t("选填", "Optional")}
                    </span>
                  </div>
                  <motion.span
                    animate={{ rotate: showProcurement ? 180 : 0 }}
                    transition={SPRING_SNAPPY}
                    className="flex items-center text-zinc-400"
                  >
                    <ChevronDown className="h-4 w-4" />
                  </motion.span>
                </button>

                <Collapsible open={showProcurement}>
                  <div className="space-y-3.5 border-t border-zinc-100 p-4 dark:border-white/[0.07]">
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                      <div>
                        <label className={FIELD_LABEL_CLS}>
                          {t("购买日期", "Purchase Date")}
                        </label>
                        <DatePickerField
                          disabled={readOnly}
                          value={purchaseDate}
                          onChange={setPurchaseDate}
                          placeholder={t("选择购买日期", "Select purchase date")}
                        />
                      </div>

                      <div>
                        <label className={FIELD_LABEL_CLS}>
                          {t("厂商 / 供应商", "Manufacturer / Supplier")}
                        </label>
                        <input
                          type="text"
                          disabled={readOnly}
                          value={supplier}
                          onChange={(e) => setSupplier(e.target.value)}
                          placeholder={t("设备生产厂商或供应商名称", "Vendor or brand name")}
                          className={INPUT_CLS}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                      <div>
                        <label className={FIELD_LABEL_CLS}>
                          {t("联系人", "Contact Person")}
                        </label>
                        <input
                          type="text"
                          disabled={readOnly}
                          value={contactPerson}
                          onChange={(e) => setContactPerson(e.target.value)}
                          placeholder={t("对接人姓名", "Contact name")}
                          className={INPUT_CLS}
                        />
                      </div>

                      <div>
                        <div className="mb-1.5 flex items-center justify-between">
                          <label className="block text-[11.5px] font-medium text-zinc-600 dark:text-zinc-400">
                            {t("联系电话", "Contact Phone")}
                          </label>
                          {readOnly && contactPhone.trim() && (
                            <CopyButton
                              text={contactPhone}
                              ariaLabel="复制联系电话"
                              onCopied={() => onNotify("已复制联系电话", "success")}
                            />
                          )}
                        </div>
                        <input
                          type="text"
                          disabled={readOnly}
                          value={contactPhone}
                          onChange={(e) => setContactPhone(e.target.value)}
                          placeholder={t("手机或座机号码", "Phone number")}
                          className={cn(INPUT_CLS, "font-mono")}
                        />
                      </div>
                    </div>
                  </div>
                </Collapsible>
              </section>
            </form>

            {/* Footer */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-t border-zinc-200/80 bg-white px-6 py-3.5 dark:border-white/[0.08] dark:bg-[#111114]">
              <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                {readOnly
                  ? t("只读查看模式 · Esc 关闭", "Read-only view · Esc to close")
                  : t("⌘↵ 快捷保存 · Esc 取消", "⌘↵ Save · Esc Cancel")}
              </span>
              <div className="flex items-center gap-2.5">
                <motion.button
                  type="button"
                  whileTap={TAP_SCALE}
                  transition={SPRING_SNAPPY}
                  onClick={onClose}
                  className="h-9 rounded-xl border border-zinc-200/95 bg-white px-4 text-xs font-medium text-zinc-700 shadow-tactile transition-colors hover:bg-zinc-50 dark:border-white/[0.1] dark:bg-white/[0.03] dark:text-zinc-200 dark:hover:bg-white/[0.07]"
                >
                  {readOnly ? t("关闭", "Close") : t("取消", "Cancel")}
                </motion.button>
                {!readOnly && (
                  <ActionStatusButton
                    status={saveStatus}
                    disabled={saving}
                    idleLabel={
                      mode === "create"
                        ? t("确认新增", "Add Equipment")
                        : t("保存修改", "Save Changes")
                    }
                    loadingLabel={t("保存中...", "Saving...")}
                    successLabel={t("已保存", "Saved")}
                    idleIcon={<Save className="h-3.5 w-3.5" />}
                    onClick={() => {
                      void submitForm();
                    }}
                  />
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
