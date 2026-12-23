import { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Image as ImageIcon } from 'lucide-react';
import type { Marker, MarkerDimension, PdfSession, ToleranceStandard } from '../types';
import {
  dimensionSourceLabel,
  formatNumberCompact,
  recalculateMarkerDimension,
  resolveActiveToleranceStandard,
} from '../core/tolerance-rules';
import { Dialog } from './Dialog';

export interface ExcelExportOptions {
  standardId: string;
  embedImage: boolean;
  embedPages: number[];
}

interface Props {
  session: PdfSession;
  markers: Marker[];
  standards: ToleranceStandard[];
  activeStandardId: string;
  defaultEmbedImage: boolean;
  onUpdateMarkerDimension: (markerId: string, dimension: MarkerDimension | undefined) => void;
  onExport: (options: ExcelExportOptions) => void;
  onClose: () => void;
}

export function ExcelExportDialog({
  session,
  markers,
  standards,
  activeStandardId,
  defaultEmbedImage,
  onUpdateMarkerDimension,
  onExport,
  onClose,
}: Props) {
  const [standardId, setStandardId] = useState(activeStandardId);
  const [embedImage, setEmbedImage] = useState(defaultEmbedImage);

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

  const previewRows = useMemo(
    () =>
      sortedMarkers.map((m) => ({
        marker: m,
        dim: m.dimension ? recalculateMarkerDimension(m.dimension, selectedStandard) : undefined,
      })),
    [sortedMarkers, selectedStandard],
  );

  const recognizedCount = previewRows.filter((r) => r.dim?.nominal !== null && r.dim?.nominal !== undefined).length;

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
            onChange={(e) => setEmbedImage(e.target.checked)}
          />
          <ImageIcon size={14} />
          <span>将带序号图纸嵌入工作表右侧（R 列起，含第 {annotatedPages.join(', ')} 页）</span>
        </label>
      </div>

      <div className="excel-export-summary">
        <span>
          <FileSpreadsheet size={14} />
          基于原版《三坐标模板.xlsx》，100% 保留原公式、0.00 格式与页脚说明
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
                        {dim ? dimensionSourceLabel(dim.sourceKind) : '未识别'}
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
        </span>
        <button type="button" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() =>
            onExport({
              standardId: selectedStandard.id,
              embedImage,
              embedPages: annotatedPages,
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
