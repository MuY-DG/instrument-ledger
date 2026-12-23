import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  HardDrive,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { formatFileSize } from '@/lib/status';
import {
  cancelOcrModelDownload,
  deleteOcrModel,
  downloadOcrModel,
  listOcrModels,
  type OcrModelDownloadProgress,
  type OcrModelInfo,
} from '../core/ocr-models';
import { Dialog } from './Dialog';

interface Props {
  models: OcrModelInfo[];
  activeModelId: string;
  reason?: string;
  mode?: 'prompt' | 'manage';
  onModelsUpdated: (models: OcrModelInfo[]) => void;
  onSelectActiveModel: (modelId: string) => void;
  onReady?: (model: OcrModelInfo) => void;
  onClose: () => void;
}

export function OcrModelDialog({
  models,
  activeModelId,
  reason,
  mode = 'prompt',
  onModelsUpdated,
  onSelectActiveModel,
  onReady,
  onClose,
}: Props) {
  const [items, setItems] = useState<OcrModelInfo[]>(models);
  const [selectedId, setSelectedId] = useState<string>(
    () =>
      models.find((m) => m.id === activeModelId)?.id ??
      models.find((m) => m.recommended)?.id ??
      models[0]?.id ??
      '',
  );
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [progress, setProgress] = useState<OcrModelDownloadProgress | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setItems(models);
    if (!models.some((m) => m.id === selectedId) && models[0]) {
      setSelectedId(models[0].id);
    }
  }, [models, selectedId]);

  const selectedModel = items.find((m) => m.id === selectedId) ?? items[0];
  const isBusy = downloadingId !== null || deletingId !== null;
  const multipleModels = items.length > 1;

  async function refreshModels(): Promise<OcrModelInfo[]> {
    const fresh = await listOcrModels();
    setItems(fresh);
    onModelsUpdated(fresh);
    return fresh;
  }

  async function handleDownload(model: OcrModelInfo) {
    if (isBusy) return;
    setError('');
    setDownloadingId(model.id);
    setProgress({
      modelId: model.id,
      downloaded: 0,
      total: model.downloadBytes,
      percent: 1,
      phase: 'connecting',
      mirrorLabel: '',
      message: '正在准备下载通道…',
    });

    try {
      const installed = await downloadOcrModel(model.id, (p) => {
        setProgress(p);
      });
      const fresh = await refreshModels();
      const latest = fresh.find((m) => m.id === installed.id) ?? installed;
      onSelectActiveModel(latest.id);
      if (mode === 'prompt' && onReady) {
        onReady(latest);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/已取消/.test(msg)) {
        setError(msg);
      }
      setProgress(null);
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleCancelDownload() {
    if (!downloadingId) return;
    try {
      await cancelOcrModelDownload();
    } catch {
      // ignore cancel errors
    }
  }

  async function handleDelete(model: OcrModelInfo) {
    if (isBusy || !model.installed) return;
    setError('');
    setDeletingId(model.id);
    try {
      await deleteOcrModel(model.id);
      const { resetRapidOcrWorker } = await import('../core/rapidocr-client');
      resetRapidOcrWorker();
      await refreshModels();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingId(null);
    }
  }

  function handlePrimaryAction() {
    if (!selectedModel || isBusy) return;
    if (selectedModel.installed) {
      onSelectActiveModel(selectedModel.id);
      if (onReady) onReady(selectedModel);
      else onClose();
    } else {
      void handleDownload(selectedModel);
    }
  }

  return (
    <Dialog
      title={mode === 'manage' ? '本地 OCR 模型管理' : '选择并下载 OCR 识别模型'}
      className="ocr-model-dialog"
      closeDisabled={isBusy}
      onClose={() => {
        if (!isBusy) onClose();
      }}
    >
      <div className="dialog-intro ocr-model-intro">
        <span className="dialog-icon">
          <Cpu size={21} />
        </span>
        <div>
          <strong>
            {multipleModels
              ? `共提供 ${items.length} 套离线 OCR 模型，请选择需要下载或启用的模型`
              : '首次使用 OCR 需要下载本地离线识别模型'}
          </strong>
          <p>
            {reason ||
              '模型通过多镜像通道下载并自动校验 SHA-256，保存到本机应用数据目录；下载完成后全程离线运行，不上传任何图纸。'}
          </p>
        </div>
      </div>

      <div
        className="ocr-model-list"
        role={multipleModels ? 'radiogroup' : 'list'}
        aria-label="可用 OCR 模型列表"
      >
        {items.map((model) => {
          const isSelected = model.id === selectedModel?.id;
          const isDownloadingThis = downloadingId === model.id;
          const isDeletingThis = deletingId === model.id;
          return (
            <div
              key={model.id}
              role={multipleModels ? 'radio' : 'listitem'}
              aria-checked={multipleModels ? isSelected : undefined}
              tabIndex={multipleModels && !isBusy ? 0 : undefined}
              className={`ocr-model-card ${isSelected ? 'is-selected' : ''} ${model.installed ? 'is-installed' : ''}`}
              onClick={() => {
                if (!isBusy) setSelectedId(model.id);
              }}
              onKeyDown={(e) => {
                if (!isBusy && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  setSelectedId(model.id);
                }
              }}
            >
              <div className="ocr-model-card-head">
                <div className="ocr-model-title-row">
                  <span className={`ocr-model-radio ${isSelected ? 'checked' : ''}`} aria-hidden="true">
                    {isSelected && <Check size={10} />}
                  </span>
                  <strong>{model.name}</strong>
                  <span className="ocr-model-version">v{model.version}</span>
                  {model.recommended && <span className="ocr-model-badge is-rec">推荐</span>}
                  {model.installed ? (
                    <span className="ocr-model-badge is-ready">
                      <CheckCircle2 size={11} />
                      已下载
                    </span>
                  ) : (
                    <span className="ocr-model-badge is-missing">未下载</span>
                  )}
                </div>
                <div className="ocr-model-size-actions">
                  <span className="ocr-model-size" title={model.installed ? '已占用磁盘空间' : '预计下载体积'}>
                    <HardDrive size={11} />
                    {formatFileSize(model.installed ? model.installedBytes : model.downloadBytes)}
                  </span>
                  {model.installed && (
                    <button
                      type="button"
                      className="ocr-model-icon-btn"
                      title="删除此模型本地文件"
                      aria-label={`删除 ${model.name}`}
                      disabled={isBusy}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(model);
                      }}
                    >
                      {isDeletingThis ? <span className="spinner small" /> : <Trash2 size={12} />}
                    </button>
                  )}
                </div>
              </div>

              <p className="ocr-model-desc">{model.description}</p>

              <div className="ocr-model-tags">
                {model.languages.map((lang) => (
                  <span key={lang} className="ocr-model-tag">
                    {lang}
                  </span>
                ))}
                <span className="ocr-model-tag is-engine">RapidOCR · ONNX</span>
              </div>

              {isDownloadingThis && progress && (
                <div className="ocr-model-progress" role="status" aria-live="polite">
                  <div className="ocr-model-progress-meta">
                    <span>{progress.message}</span>
                    <strong>
                      {progress.phase === 'downloading' && progress.total > 0
                        ? `${formatFileSize(progress.downloaded)} / ${formatFileSize(progress.total)} (${Math.round(progress.percent)}%)`
                        : `${Math.round(progress.percent)}%`}
                    </strong>
                  </div>
                  <div className="progress-track">
                    <span style={{ width: `${Math.max(3, Math.min(100, progress.percent))}%` }} />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {error && (
        <div className="ocr-model-error" role="alert">
          <AlertTriangle size={14} />
          <span>{error}</span>
        </div>
      )}

      <div className="dialog-actions ocr-model-actions">
        {downloadingId ? (
          <button type="button" onClick={() => void handleCancelDownload()}>
            取消下载
          </button>
        ) : (
          <button type="button" onClick={onClose}>
            {mode === 'manage' ? '关闭' : '暂不下载'}
          </button>
        )}

        {selectedModel && (
          <button
            type="button"
            className="primary-button"
            disabled={isBusy}
            onClick={handlePrimaryAction}
          >
            {downloadingId ? (
              <>
                <span className="spinner small" />
                正在下载模型…
              </>
            ) : selectedModel.installed ? (
              <>
                <Check size={14} />
                {mode === 'manage'
                  ? selectedModel.id === activeModelId
                    ? '当前已启用'
                    : '设为当前模型'
                  : '使用此模型继续'}
              </>
            ) : (
              <>
                {error ? <RefreshCw size={14} /> : <Download size={14} />}
                {error
                  ? '重试下载'
                  : `下载模型（${formatFileSize(selectedModel.downloadBytes)}）`}
              </>
            )}
          </button>
        )}
      </div>
    </Dialog>
  );
}
