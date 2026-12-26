import { useState } from 'react';
import { Plus, Trash2, Copy, Check, RotateCcw } from 'lucide-react';
import type { KeySymbolFilter, ToleranceRange, ToleranceStandard } from '../types';
import {
  DEFAULT_STANDARD_ID,
  GDT_CATEGORIES,
  KEY_CHARACTERISTIC_SYMBOLS,
  NORMAL_DIMENSION_SYMBOLS,
  SPECIAL_TOLERANCE_SYMBOLS,
  cloneToleranceStandard,
  getDefaultToleranceStandards,
} from '../core/tolerance-rules';
import { GdtSymbolIcon } from './GdtSymbolIcon';

interface Props {
  standards: ToleranceStandard[];
  activeStandardId: string;
  autoRenumberOnDelete: boolean;
  gdtBlankMode: boolean;
  keySymbolFilter: KeySymbolFilter;
  onChangeStandards: (next: ToleranceStandard[], nextActiveId?: string) => void;
  onSelectActive: (id: string) => void;
  onAutoRenumberChange: (value: boolean) => void;
  onGdtBlankModeChange: (value: boolean) => void;
  onKeySymbolFilterChange: (next: KeySymbolFilter) => void;
}

export function ToleranceSettingsPanel({
  standards,
  activeStandardId,
  autoRenumberOnDelete,
  gdtBlankMode,
  keySymbolFilter,
  onChangeStandards,
  onSelectActive,
  onAutoRenumberChange,
  onGdtBlankModeChange,
  onKeySymbolFilterChange,
}: Props) {
  const [editingId, setEditingId] = useState<string>(activeStandardId);
  const current =
    standards.find((s) => s.id === editingId) ??
    standards.find((s) => s.id === activeStandardId) ??
    standards[0];

  function updateStandard(id: string, updater: (std: ToleranceStandard) => ToleranceStandard) {
    onChangeStandards(standards.map((s) => (s.id === id ? updater(cloneToleranceStandard(s)) : s)));
  }

  function addStandard(base?: ToleranceStandard) {
    const newId = `custom-std-${Date.now().toString(36)}`;
    const baseName = base ? `${base.name} 副本` : `自定义约定 ${standards.length + 1}`;
    const ranges: ToleranceRange[] = base
      ? base.ranges.map((r) => ({ ...r }))
      : [
          { min: 0, max: 6, tolPlus: 0.1, tolMinus: 0.1 },
          { min: 6, max: 30, tolPlus: 0.2, tolMinus: 0.2 },
          { min: 30, max: 120, tolPlus: 0.25, tolMinus: 0.25 },
          { min: 120, max: 400, tolPlus: 0.3, tolMinus: 0.3 },
          { min: 400, max: 1000, tolPlus: 0.5, tolMinus: 0.5 },
          { min: 1000, max: 2000, tolPlus: 0.8, tolMinus: 0.8 },
        ];
    const next: ToleranceStandard = { id: newId, name: baseName, ranges };
    onChangeStandards([...standards, next], newId);
    setEditingId(newId);
  }

  function removeStandard(id: string) {
    const target = standards.find((s) => s.id === id);
    if (!target || target.builtin || standards.length <= 1) return;
    const remaining = standards.filter((s) => s.id !== id);
    const fallbackId = activeStandardId === id ? remaining[0].id : activeStandardId;
    onChangeStandards(remaining, fallbackId);
    setEditingId(fallbackId);
  }

  function updateRange(index: number, patch: Partial<ToleranceRange>) {
    if (!current) return;
    updateStandard(current.id, (std) => {
      const ranges = std.ranges.map((r, i) => (i === index ? { ...r, ...patch } : r));
      return { ...std, ranges };
    });
  }

  function addRangeRow() {
    if (!current) return;
    updateStandard(current.id, (std) => {
      const last = std.ranges[std.ranges.length - 1];
      const nextMin = last ? (last.max ?? last.min + 500) : 0;
      const nextTol = last ? last.tolPlus : 0.1;
      return {
        ...std,
        ranges: [...std.ranges, { min: nextMin, max: null, tolPlus: nextTol, tolMinus: nextTol }],
      };
    });
  }

  function removeRangeRow(index: number) {
    if (!current || current.ranges.length <= 1) return;
    updateStandard(current.id, (std) => ({
      ...std,
      ranges: std.ranges.filter((_, i) => i !== index),
    }));
  }

  function resetBuiltins() {
    const builtins = getDefaultToleranceStandards();
    const customs = standards.filter((s) => !s.builtin);
    onChangeStandards([...builtins, ...customs], DEFAULT_STANDARD_ID);
    setEditingId(DEFAULT_STANDARD_ID);
  }

  return (
    <>
      <section className="settings-group" aria-labelledby="settings-tolerance-behavior">
        <h4 id="settings-tolerance-behavior">标注与识别规则</h4>
        <div className="settings-card">
          <button
            type="button"
            className={`settings-row settings-toggle ${autoRenumberOnDelete ? 'active' : ''}`}
            role="switch"
            aria-checked={autoRenumberOnDelete}
            onClick={() => onAutoRenumberChange(!autoRenumberOnDelete)}
          >
            <span className="settings-row-copy">
              <strong>删除序号后自动顺延重排</strong>
              <small>例如删除序号 5 后，序号 6 自动变为 5，后续序号依次前移</small>
            </span>
            <span className="toggle-switch" aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`settings-row settings-toggle ${gdtBlankMode ? 'active' : ''}`}
            role="switch"
            aria-checked={gdtBlankMode}
            onClick={() => onGdtBlankModeChange(!gdtBlankMode)}
          >
            <span className="settings-row-copy">
              <strong>特殊符号（14 项几何公差）留空待填</strong>
              <small>关闭时按「上公差 = 0、下公差 = 本身」自动填充；开启后留空由人工补录</small>
            </span>
            <span className="toggle-switch" aria-hidden="true" />
          </button>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="settings-symbol-classification">
        <h4 id="settings-symbol-classification">符号归类与图纸精准识别</h4>
        <div className="settings-card symbol-catalog-card">
          <div className="symbol-catalog-block">
            <div className="symbol-catalog-title">
              <span>
                重点尺寸符号
                <span className="symbol-class-pill is-key">重点尺寸识别版</span>
              </span>
              <small>工具栏点击「重点尺寸版」时仅识别并标注已启用的重点特性符号</small>
            </div>
            <div className="key-symbol-catalog-grid">
              {KEY_CHARACTERISTIC_SYMBOLS.map((item) => {
                const enabled = keySymbolFilter[item.kind];
                return (
                  <button
                    key={item.kind}
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    className={`key-symbol-catalog-card kind-${item.kind} ${enabled ? 'active' : ''}`}
                    onClick={() => {
                      const next = { ...keySymbolFilter, [item.kind]: !enabled };
                      if (!next.bracket && !next.sc && !next.cc) return;
                      onKeySymbolFilterChange(next);
                    }}
                  >
                    <span className={`key-symbol-catalog-glyph kind-${item.kind}`}>
                      {item.glyph}
                    </span>
                    <div className="normal-symbol-copy">
                      <strong>
                        {item.label}
                        <span className={`symbol-class-pill is-key-${item.kind}`}>
                          {enabled ? '已启用' : '已停用'}
                        </span>
                      </strong>
                      <small>{item.description}</small>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="symbol-catalog-divider" />

          <div className="symbol-catalog-block">
            <div className="symbol-catalog-title">
              <span>普通尺寸符号</span>
              <small>按普通尺寸归类（走自带公差或未注公差约定）</small>
            </div>
            <div className="normal-symbol-grid">
              {NORMAL_DIMENSION_SYMBOLS.map((item) => (
                <div key={item.symbol} className="normal-symbol-card">
                  <span className="normal-symbol-glyph">{item.symbol}</span>
                  <div className="normal-symbol-copy">
                    <strong>
                      {item.name}
                      <span className="symbol-class-pill is-normal">{item.classification}</span>
                    </strong>
                    <small>{item.description}</small>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="symbol-catalog-divider" />

          <div className="symbol-catalog-block">
            <div className="symbol-catalog-title">
              <span>
                特殊符号
                <span className="symbol-class-pill is-special">14 项几何公差</span>
              </span>
              <small>自动识别矢量公差框格、CAD 符号字体与扫描图框格，紫色高亮标注</small>
            </div>
            <div className="special-symbol-groups">
              {GDT_CATEGORIES.map((category) => {
                const items = SPECIAL_TOLERANCE_SYMBOLS.filter((s) => s.category === category);
                return (
                  <div key={category} className="special-symbol-cat-row">
                    <span className="special-symbol-cat-label">{category}</span>
                    <div className="special-symbol-chips">
                      {items.map((item) => (
                        <span
                          key={item.symbol}
                          className="special-symbol-chip"
                          title={`${item.name}（${item.category} · ${item.featureType}）\n需要基准：${item.datumRequirement}\n控制：${item.controls}\n案例：${item.example}`}
                        >
                          <GdtSymbolIcon symbol={item.symbol} size={13} />
                          <span className="special-symbol-name">{item.name}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="settings-tolerance-presets">
        <div className="tolerance-group-header">
          <h4 id="settings-tolerance-presets">未注公差约定</h4>
          <div className="tolerance-header-actions">
            <button
              type="button"
              className="settings-text-button"
              onClick={() => addStandard()}
            >
              <Plus size={13} />
              新增约定
            </button>
            <button
              type="button"
              className="settings-text-button"
              onClick={resetBuiltins}
              title="恢复内置新版与旧版默认约定"
            >
              <RotateCcw size={13} />
              恢复默认
            </button>
          </div>
        </div>

        <div className="tolerance-standard-chips" role="tablist" aria-label="公差约定列表">
          {standards.map((std) => {
            const isEditing = std.id === current?.id;
            const isActive = std.id === activeStandardId;
            return (
              <button
                key={std.id}
                type="button"
                role="tab"
                aria-selected={isEditing}
                className={`tolerance-chip ${isEditing ? 'is-editing' : ''} ${isActive ? 'is-active' : ''}`}
                onClick={() => setEditingId(std.id)}
              >
                <span>{std.name}</span>
                {isActive && (
                  <span className="tolerance-chip-badge" title="当前生效约定">
                    <Check size={11} />
                    当前
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {current && (
          <div className="settings-card tolerance-editor-card">
            <div className="tolerance-editor-bar">
              <input
                type="text"
                aria-label="约定名称"
                className="tolerance-name-input"
                value={current.name}
                onChange={(e) =>
                  updateStandard(current.id, (std) => ({ ...std, name: e.target.value }))
                }
              />
              <div className="tolerance-editor-btns">
                {current.id !== activeStandardId && (
                  <button
                    type="button"
                    className="tolerance-activate-btn"
                    onClick={() => onSelectActive(current.id)}
                  >
                    <Check size={13} />
                    设为当前约定
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  title="复制此约定"
                  aria-label="复制此约定"
                  onClick={() => addStandard(current)}
                >
                  <Copy size={14} />
                </button>
                {!current.builtin && standards.length > 1 && (
                  <button
                    type="button"
                    className="icon-btn tolerance-delete-btn"
                    title="删除此约定"
                    aria-label="删除此约定"
                    onClick={() => removeStandard(current.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>

            <div className="tolerance-table-wrap">
              <table className="tolerance-table">
                <thead>
                  <tr>
                    <th>下限 ≥ (mm)</th>
                    <th>上限 &lt; (mm)</th>
                    <th>+Tol</th>
                    <th>-Tol</th>
                    <th aria-label="操作" />
                  </tr>
                </thead>
                <tbody>
                  {current.ranges.map((r, idx) => (
                    <tr key={idx}>
                      <td>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          aria-label={`第 ${idx + 1} 段下限`}
                          value={r.min}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v) && v >= 0) updateRange(idx, { min: v });
                          }}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          placeholder="无上限"
                          aria-label={`第 ${idx + 1} 段上限`}
                          value={r.max ?? ''}
                          onChange={(e) => {
                            const raw = e.target.value.trim();
                            if (!raw) {
                              updateRange(idx, { max: null });
                              return;
                            }
                            const v = Number(raw);
                            if (Number.isFinite(v) && v > 0) updateRange(idx, { max: v });
                          }}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          aria-label={`第 ${idx + 1} 段上公差`}
                          value={r.tolPlus}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v) && v >= 0) {
                              updateRange(idx, {
                                tolPlus: v,
                                ...(r.tolPlus === r.tolMinus ? { tolMinus: v } : {}),
                              });
                            }
                          }}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          aria-label={`第 ${idx + 1} 段下公差`}
                          value={r.tolMinus}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v) && v >= 0) updateRange(idx, { tolMinus: v });
                          }}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="icon-btn"
                          title="删除此分段"
                          aria-label={`删除第 ${idx + 1} 段`}
                          disabled={current.ranges.length <= 1}
                          onClick={() => removeRangeRow(idx)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="tolerance-table-footer">
              <small>Ø（直径）与 R（半径）归类为普通尺寸，按自带公差或未注约定计算；14 项特殊符号上公差=0、下公差=本身；【3】/[N]、▽、▼ 归类为重点尺寸并在重点尺寸版中专项提取。</small>
              <button type="button" className="settings-text-button" onClick={addRangeRow}>
                <Plus size={13} />
                添加分段
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
