import { useEffect, useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Image as ImageIcon } from 'lucide-react';
import type { Marker, MarkerDimension, PdfSession, ToleranceStandard } from '../types';
import {
  dimensionDetailedLabel,
  formatNumberCompact,
  recalculateMarkerDimension,
  resolveActiveToleranceStandard,
} from '../core/tolerance-rules';
import { GdtSymbolIcon } from './GdtSymbolIcon';
import {
  resolveExcelImageFormat,
  type ExcelImageFormat,
} from '../core/export';
import { EXPORT_DPIS, type ExportPreferences } from '../core/preferences';
import {
  IMAGE_BUDGETS,
  normalizeImageBudgetMode,
  resolveImageBudget,
  type ImageBudgetMode,
} from '../core/image-budget';
import { exportScale } from '../core/geometry';
import { imageDpiLimit, imagePlan } from '../core/image-plan';
import { Dialog } from './Dialog';

export interface ExcelExportOptions {
  standardId: string;
  embedImage: boolean;
  embedPages: number[];
  imageFormat: ExcelImageFormat;
  dpi: string;
  quality: number;
  budgetMode: ImageBudgetMode;
}

interface Props {
  session: PdfSession;
  markers: Marker[];
  standards: ToleranceStandard[];
  activeStandardId: string;
  initialImagePreferences: ExportPreferences;
  onImagePreferencesChange: (value: Partial<ExportPreferences>) => void;
  onUpdateMarkerDimension: (markerId: string, dimension: MarkerDimension | undefined) => void;
  onExport: (options: ExcelExportOptions) => void;
  onClose: () => void;
}

export function ExcelExportDialog({
  session,
  markers,
  standards,
  activeStandardId,
  initialImagePreferences,
  onImagePreferencesChange,
  onUpdateMarkerDimension,
  onExport,
  onClose,
}: Props) {
  const [standardId, setStandardId] = useState(activeStandardId);
  const [embedImage, setEmbedImage] = useState(initialImagePreferences.embedImageInExcel);
  const [imageFormat, setImageFormat] = useState<ExcelImageFormat>(() =>
    resolveExcelImageFormat(initialImagePreferences.format),
  );
  const [dpi, setDpi] = useState(initialImagePreferences.dpi);
  const [quality, setQuality] = useState(initialImagePreferences.quality);
  const [budgetMode, setBudgetMode] = useState<ImageBudgetMode>(initialImagePreferences.budgetMode);
  const [detected, setDetected] = useState<{
    session: PdfSession;
    page: number;
    dpi: number;
  } | null>(null);

  const selectedStandard = useMemo(
    () => resolveActiveToleranceStandard(standards, standardId),
    [standards, standardId],
  );

  const sortedMarkers = useMemo(
    () =>
      [...markers].sort(
        (a, b) => a.number - b.number || a.page - b.page || a.y - b.y || a.x - b.x,
      ),
    [markers],
  );

  const annotatedPages = useMemo(() => {
    const set = new Set<number>(sortedMarkers.map((m) => m.page));
    if (!set.size) return [1];
    return [...set].sort((a, b) => a - b);
  }, [sortedMarkers]);

  const samplePageNum = annotatedPages[0] ?? 1;
  const samplePage = session.pages[samplePageNum - 1] ?? session.pages[0];
  const budget = resolveImageBudget(budgetMode);
  const maxDpi = annotatedPages.reduce(
    (limit, n) =>
      Math.min(
        limit,
        imageDpiLimit(session.pages[n - 1] ?? samplePage, imageFormat, budget),
      ),
    3200,
  );
  const dpiOptions = useMemo(
    () =>
      [...new Set([...EXPORT_DPIS, maxDpi, ...(dpi === 'auto' ? [] : [Number(dpi)])])]
        .filter((d) => d > 0)
        .sort((a, b) => a - b),
    [maxDpi, dpi],
  );
  const unavailable = embedImage && dpi !== 'auto' && Number(dpi) > maxDpi;
  const matchedDpi =
    detected?.session === session && detected.page === samplePageNum ? detected.dpi : null;
  const effectiveScale =
    dpi === 'auto'
      ? matchedDpi === null
        ? null
        : exportScale(samplePage, matchedDpi, budget)
      : Number(dpi) / 72;
  const samplePlan =
    embedImage && effectiveScale !== null
      ? imagePlan(samplePage, effectiveScale, imageFormat, budget)
      : null;

  useEffect(() => {
    if (!embedImage || dpi !== 'auto') return;
    let cancelled = false;
    import('../core/export')
      .then(({ imageDpi }) => imageDpi(session, samplePageNum))
      .then((value) => {
        if (!cancelled) setDetected({ session, page: samplePageNum, dpi: value });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [embedImage, session, samplePageNum, dpi]);

  const previewRows = useMemo(
    () =>
      sortedMarkers.map((m) => ({
        marker: m,
        dim: m.dimension ? recalculateMarkerDimension(m.dimension, selectedStandard) : undefined,
      })),
    [sortedMarkers, selectedStandard],
  );

  const recognizedCount = previewRows.filter(
    (r) => r.dim?.nominal !== null && r.dim?.nominal !== undefined,
  ).length;

  function patchNumericField(
    marker: Marker,
    dim: MarkerDimension | undefined,
    field: 'nominal' | 'tolPlus' | 'tolMinus',
    raw: string,
  ) {
    const trimmed = raw.trim();
    const num = trimmed === '' ? null : Number(trimmed);
    if (trimmed !== '' && !Number.isFinite(num)) return;
    const base: MarkerDimension = dim ?? {
      rawText: trimmed,
      nominal: null,
      tolPlus: null,
      tolMinus: null,
      sourceKind: 'manual',
    };
    const next: MarkerDimension = {
      ...base,
      [field]: num,
      sourceKind: 'manual',
    };
    if (next.nominal === null && next.tolPlus === null && next.tolMinus === null && !next.rawText) {
      onUpdateMarkerDimension(marker.id, undefined);
    } else {
      onUpdateMarkerDimension(marker.id, next);
    }
  }

  return (
    <Dialog title="导出三坐标数据表 (.xlsx)" onClose={onClose} className="excel-export-dialog">
      <div className="excel-export-toolbar">
        <div className="excel-export-field">
          <label htmlFor="excel-export-standard">未注公差约定</label>
          <select
            id="excel-export-standard"
            value={selectedStandard.id}
            onChange={(e) => setStandardId(e.target.value)}
          >
            {standards.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <label className="checkbox-row excel-embed-toggle">
          <input
            type="checkbox"
            checked={embedImage}
            onChange={(e) => {
              setEmbedImage(e.target.checked);
              onImagePreferencesChange({ embedImageInExcel: e.target.checked });
            }}
          />
          <ImageIcon size={14} />
          <span>将带序号图纸嵌入工作表右侧（R 列起，含第 {annotatedPages.join(', ')} 页）</span>
        </label>
      </div>

      {embedImage && (
        <div className="excel-image-quality-bar">
          <div className="excel-image-quality-controls">
            <div className="excel-export-field">
              <span>插图格式</span>
              <div className="excel-format-toggle" role="group" aria-label="嵌入图纸格式">
                {(
                  [
                    ['jpg', 'JPEG'],
                    ['png', 'PNG'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={imageFormat === key ? 'active' : ''}
                    aria-pressed={imageFormat === key}
                    onClick={() => {
                      setImageFormat(key);
                      onImagePreferencesChange({ format: key });
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="excel-export-field">
              <label htmlFor="excel-export-dpi">清晰度</label>
              <select
                id="excel-export-dpi"
                aria-invalid={unavailable}
                value={dpi}
                onChange={(e) => {
                  setDpi(e.target.value);
                  onImagePreferencesChange({ dpi: e.target.value });
                }}
              >
                <option value="auto">自动匹配原图</option>
                {dpiOptions.map((d) => (
                  <option key={d} value={d} disabled={d > maxDpi}>
                    {d} DPI{d > maxDpi ? ' · 超出上限' : d === maxDpi ? ' · 上限' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="excel-export-field">
              <label htmlFor={imageFormat === 'png' ? undefined : 'excel-export-quality'}>
                压缩质量
              </label>
              {imageFormat === 'png' ? (
                <span className="excel-lossless-tag">无损压缩</span>
              ) : (
                <select
                  id="excel-export-quality"
                  value={quality}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setQuality(val);
                    onImagePreferencesChange({ quality: val });
                  }}
                >
                  <option value="1">极限 · 100%</option>
                  <option value="0.98">最高 · 98%</option>
                  <option value="0.95">高 · 95%</option>
                  <option value="0.9">标准 · 90%</option>
                </select>
              )}
            </div>

            <div className="excel-export-field">
              <label htmlFor="excel-export-budget">导出档位</label>
              <select
                id="excel-export-budget"
                value={budgetMode}
                onChange={(e) => {
                  const value = normalizeImageBudgetMode(e.target.value);
                  setBudgetMode(value);
                  onImagePreferencesChange({ budgetMode: value });
                }}
              >
                <option value="auto">自动 · {IMAGE_BUDGETS[budget.recommended].label}</option>
                {(['safe', 'high', 'ultra'] as const).map((mode) => (
                  <option key={mode} value={mode}>
                    {IMAGE_BUDGETS[mode].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="excel-image-quality-meta">
            {unavailable ? (
              <span className="form-error" role="alert">
                所选清晰度超出当前{budget.label}档 {maxDpi} DPI 上限，请降低清晰度、选自动匹配或提高导出档位。
              </span>
            ) : (
              <span>
                与「导出图片」共享画质设置 · 第 {samplePageNum} 页预计{' '}
                {samplePlan && effectiveScale !== null
                  ? `${samplePlan.width.toLocaleString()} × ${samplePlan.height.toLocaleString()} px（${(effectiveScale * 72).toLocaleString(undefined, { maximumFractionDigits: 1 })} DPI${samplePlan.tiled ? '，分块渲染' : ''}）`
                  : '正在检测原图分辨率…'}
              </span>
            )}
          </div>
        </div>
      )}

      <div className="excel-export-summary">
        <span>
          <FileSpreadsheet size={14} />
          基于《三坐标模板.xlsx》，保留 OK/NG 判定、超差值公式、数字格式与页脚说明
        </span>
        <span>
          共 {sortedMarkers.length} 条序号 · 已识别 {recognizedCount} 条
          {sortedMarkers.length - recognizedCount > 0
            ? ` · 待补充 ${sortedMarkers.length - recognizedCount} 条`
            : ''}
        </span>
      </div>

      <div className="excel-preview-table-wrap">
        {sortedMarkers.length === 0 ? (
          <div className="excel-preview-empty">当前图纸还没有标注序号，导出将生成空白三坐标模板。</div>
        ) : (
          <table className="excel-preview-table">
            <thead>
              <tr>
                <th style={{ width: 64 }}>序号</th>
                <th>DIMENSION 尺寸</th>
                <th>+Tol</th>
                <th>-Tol</th>
                <th style={{ width: 88 }}>规则来源</th>
                <th style={{ width: 68 }}>页码</th>
              </tr>
            </thead>
            <tbody>
              {previewRows.map(({ marker, dim }) => {
                const missing = dim?.nominal === null || dim?.nominal === undefined;
                return (
                  <tr key={marker.id} className={missing ? 'is-missing' : ''}>
                    <td className="excel-col-serial">{marker.number}</td>
                    <td>
                      <input
                        type="number"
                        step="any"
                        placeholder="留空"
                        aria-label={`序号 ${marker.number} 尺寸`}
                        value={formatNumberCompact(dim?.nominal)}
                        onChange={(e) => patchNumericField(marker, dim, 'nominal', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        step="any"
                        placeholder="留空"
                        aria-label={`序号 ${marker.number} 上公差`}
                        value={formatNumberCompact(dim?.tolPlus)}
                        onChange={(e) => patchNumericField(marker, dim, 'tolPlus', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        step="any"
                        placeholder="留空"
                        aria-label={`序号 ${marker.number} 下公差`}
                        value={formatNumberCompact(dim?.tolMinus)}
                        onChange={(e) => patchNumericField(marker, dim, 'tolMinus', e.target.value)}
                      />
                    </td>
                    <td>
                      <span className={`dim-source-pill kind-${dim?.sourceKind ?? 'none'}`}>
                        {dim?.sourceKind === 'gdt' && dim.gdtSymbol && (
                          <GdtSymbolIcon symbol={dim.gdtSymbol} size={11} />
                        )}
                        <span>{dim ? dimensionDetailedLabel(dim) : '未识别'}</span>
                      </span>
                    </td>
                    <td className="excel-col-page">P{marker.page}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="dialog-actions export-actions">
        <span className="export-action-summary">
          {session.name}_三坐标数据.xlsx · {Math.max(16, sortedMarkers.length)} 行数据区
          {embedImage ? ` · ${imageFormat === 'png' ? 'PNG' : 'JPEG'} 插图` : ''}
        </span>
        <button type="button" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={unavailable}
          onClick={() =>
            onExport({
              standardId: selectedStandard.id,
              embedImage,
              embedPages: annotatedPages,
              imageFormat,
              dpi,
              quality,
              budgetMode,
            })
          }
        >
          <Download size={15} />
          导出 Excel
        </button>
      </div>
    </Dialog>
  );
}
