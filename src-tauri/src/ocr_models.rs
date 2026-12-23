use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use flate2::read::GzDecoder;
use futures_util::StreamExt;
use ring::digest::{Context as DigestContext, SHA256};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::workbench_store::workbench_root_dir;

static OCR_DOWNLOAD_IN_FLIGHT: AtomicBool = AtomicBool::new(false);
static OCR_DOWNLOAD_CANCEL: AtomicBool = AtomicBool::new(false);

struct DownloadGuard;
impl Drop for DownloadGuard {
    fn drop(&mut self) {
        OCR_DOWNLOAD_IN_FLIGHT.store(false, Ordering::SeqCst);
        OCR_DOWNLOAD_CANCEL.store(false, Ordering::SeqCst);
    }
}

struct TempFileGuard(PathBuf);
impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

struct TempDirGuard(PathBuf);
impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct OcrModelFileSpec {
    file_name: &'static str,
    expected_size: u64,
    sha256: &'static str,
}

struct OcrModelMirror {
    label: &'static str,
    url: &'static str,
}

struct OcrModelSpec {
    id: &'static str,
    name: &'static str,
    version: &'static str,
    engine: &'static str,
    description: &'static str,
    download_bytes: u64,
    recommended: bool,
    languages: &'static [&'static str],
    det_file: OcrModelFileSpec,
    rec_file: OcrModelFileSpec,
    dict_file: OcrModelFileSpec,
    mirrors: &'static [OcrModelMirror],
}

/// Extensible OCR model registry.
/// Adding new entries here automatically makes them selectable in the frontend download picker.
const OCR_MODEL_CATALOG: &[OcrModelSpec] = &[OcrModelSpec {
    id: "ppocr-v4-zh",
    name: "PP-OCRv4 中英数字通用模型",
    version: "1.4.2",
    engine: "rapidocr-onnx",
    description:
        "PaddleOCR PP-OCRv4 轻量化 ONNX 模型，支持中文、英文、工程尺寸数字与 ±/Ø 符号，自动适配横排与竖排标注。",
    download_bytes: 14_868_101,
    recommended: true,
    languages: &["中文", "英文", "数字/公差符号"],
    det_file: OcrModelFileSpec {
        file_name: "ch_PP-OCRv4_det_infer.onnx",
        expected_size: 4_745_517,
        sha256: "30a86f5731181461d08021402766601e4302a9b9b9666be8aff402696339cdff",
    },
    rec_file: OcrModelFileSpec {
        file_name: "ch_PP-OCRv4_rec_infer.onnx",
        expected_size: 10_822_323,
        sha256: "06b3e6af6c59a1ba5d53790ed8c2e4b2de389870b6cf5a97f349f3412cb269c0",
    },
    dict_file: OcrModelFileSpec {
        file_name: "ppocr_keys_v1.txt",
        expected_size: 26_249,
        sha256: "28b2362ad4ab2dc38769aa72feb535e3a9ddb3fd2a7585a05920e6393b1dc7f7",
    },
    mirrors: &[
        OcrModelMirror {
            label: "阿里云镜像 (npmmirror)",
            url: "https://registry.npmmirror.com/@gutenye/ocr-models/-/ocr-models-1.4.2.tgz",
        },
        OcrModelMirror {
            label: "腾讯云镜像",
            url: "https://mirrors.cloud.tencent.com/npm/@gutenye/ocr-models/-/ocr-models-1.4.2.tgz",
        },
        OcrModelMirror {
            label: "华为云镜像",
            url: "https://mirrors.huaweicloud.com/repository/npm/@gutenye/ocr-models/-/ocr-models-1.4.2.tgz",
        },
        OcrModelMirror {
            label: "官方源 (npmjs)",
            url: "https://registry.npmjs.org/@gutenye/ocr-models/-/ocr-models-1.4.2.tgz",
        },
    ],
}];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrModelInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub engine: String,
    pub description: String,
    pub download_bytes: u64,
    pub installed_bytes: u64,
    pub installed: bool,
    pub recommended: bool,
    pub languages: Vec<String>,
    pub det_file: String,
    pub rec_file: String,
    pub dict_file: String,
    pub local_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrModelDownloadProgress {
    pub model_id: String,
    pub downloaded: u64,
    pub total: u64,
    pub percent: f64,
    pub phase: String,
    pub mirror_label: String,
    pub message: String,
}

pub fn ocr_models_root_dir(data_dir: &Path) -> PathBuf {
    workbench_root_dir(data_dir).join("ocr-models")
}

fn model_dir(data_dir: &Path, model_id: &str) -> PathBuf {
    ocr_models_root_dir(data_dir).join(model_id)
}

fn find_spec(model_id: &str) -> Result<&'static OcrModelSpec, String> {
    OCR_MODEL_CATALOG
        .iter()
        .find(|s| s.id == model_id)
        .ok_or_else(|| format!("未找到指定的 OCR 模型: {}", model_id))
}

fn required_file_specs(spec: &OcrModelSpec) -> [&OcrModelFileSpec; 3] {
    [&spec.det_file, &spec.rec_file, &spec.dict_file]
}

fn inspect_model_info(data_dir: &Path, spec: &OcrModelSpec) -> OcrModelInfo {
    let dir = model_dir(data_dir, spec.id);
    let mut installed = true;
    let mut installed_bytes: u64 = 0;

    for file_spec in required_file_specs(spec) {
        let p = dir.join(file_spec.file_name);
        match fs::metadata(&p) {
            Ok(meta) if meta.is_file() && meta.len() > 0 => {
                installed_bytes = installed_bytes.saturating_add(meta.len());
            }
            _ => {
                installed = false;
            }
        }
    }

    if !installed {
        installed_bytes = 0;
    }

    OcrModelInfo {
        id: spec.id.to_string(),
        name: spec.name.to_string(),
        version: spec.version.to_string(),
        engine: spec.engine.to_string(),
        description: spec.description.to_string(),
        download_bytes: spec.download_bytes,
        installed_bytes,
        installed,
        recommended: spec.recommended,
        languages: spec.languages.iter().map(|s| (*s).to_string()).collect(),
        det_file: spec.det_file.file_name.to_string(),
        rec_file: spec.rec_file.file_name.to_string(),
        dict_file: spec.dict_file.file_name.to_string(),
        local_dir: dir.to_string_lossy().to_string(),
    }
}

pub fn list_ocr_models(data_dir: &Path) -> Vec<OcrModelInfo> {
    OCR_MODEL_CATALOG
        .iter()
        .map(|spec| inspect_model_info(data_dir, spec))
        .collect()
}

pub fn cancel_ocr_model_download() {
    OCR_DOWNLOAD_CANCEL.store(true, Ordering::SeqCst);
}

pub fn delete_ocr_model(data_dir: &Path, model_id: &str) -> Result<OcrModelInfo, String> {
    let spec = find_spec(model_id)?;
    let dir = model_dir(data_dir, spec.id);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("删除本地 OCR 模型失败: {}", e))?;
    }
    Ok(inspect_model_info(data_dir, spec))
}

pub fn read_ocr_model_file(
    data_dir: &Path,
    model_id: &str,
    file_name: &str,
) -> Result<Vec<u8>, String> {
    let spec = find_spec(model_id)?;
    let allowed = required_file_specs(spec)
        .iter()
        .any(|f| f.file_name == file_name);
    if !allowed {
        return Err(format!("不允许读取的 OCR 模型文件: {}", file_name));
    }
    let path = model_dir(data_dir, spec.id).join(file_name);
    if !path.is_file() {
        return Err(format!("本地 OCR 模型尚未下载或文件缺失: {}", file_name));
    }
    fs::read(&path).map_err(|e| format!("读取本地 OCR 模型文件失败: {}", e))
}

fn emit_progress(
    app: &AppHandle,
    model_id: &str,
    downloaded: u64,
    total: u64,
    percent: f64,
    phase: &str,
    mirror_label: &str,
    message: &str,
) {
    let _ = app.emit(
        "ocr-model-download-progress",
        OcrModelDownloadProgress {
            model_id: model_id.to_string(),
            downloaded,
            total,
            percent,
            phase: phase.to_string(),
            mirror_label: mirror_label.to_string(),
            message: message.to_string(),
        },
    );
}

fn sha256_hex_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("打开校验文件失败: {}", e))?;
    let mut ctx = DigestContext::new(&SHA256);
    let mut buf = [0u8; 65536];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("读取校验文件失败: {}", e))?;
        if n == 0 {
            break;
        }
        ctx.update(&buf[..n]);
    }
    Ok(hex::encode(ctx.finish().as_ref()))
}

fn parse_tar_size(field: &[u8]) -> Result<u64, String> {
    if field.is_empty() {
        return Ok(0);
    }
    // GNU base-256 binary encoding when highest bit is set
    if (field[0] & 0x80) != 0 {
        let mut val: u64 = 0;
        for &b in &field[1..] {
            val = (val << 8) | (b as u64);
        }
        return Ok(val);
    }
    let s = std::str::from_utf8(field)
        .unwrap_or("")
        .trim_matches(|c: char| c == '\0' || c.is_ascii_whitespace());
    if s.is_empty() {
        return Ok(0);
    }
    u64::from_str_radix(s, 8).map_err(|e| format!("解析模型归档大小字段失败: {}", e))
}

fn parse_tar_cstr(field: &[u8]) -> String {
    let end = field.iter().position(|&b| b == 0).unwrap_or(field.len());
    String::from_utf8_lossy(&field[..end]).to_string()
}

fn read_exact_or_eof<R: Read>(reader: &mut R, buf: &mut [u8]) -> io::Result<bool> {
    let mut read_total = 0;
    while read_total < buf.len() {
        match reader.read(&mut buf[read_total..]) {
            Ok(0) => {
                if read_total == 0 {
                    return Ok(false);
                }
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "模型归档数据不完整",
                ));
            }
            Ok(n) => read_total += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    Ok(true)
}

fn extract_required_files_from_tgz(
    tgz_path: &Path,
    dest_dir: &Path,
    wanted_files: &HashSet<&str>,
) -> Result<HashMap<String, u64>, String> {
    let file = File::open(tgz_path).map_err(|e| format!("打开模型安装包失败: {}", e))?;
    let mut reader = GzDecoder::new(io::BufReader::new(file));
    let mut header = [0u8; 512];
    let mut extracted = HashMap::new();
    let mut gnu_long_name: Option<String> = None;

    loop {
        if OCR_DOWNLOAD_CANCEL.load(Ordering::SeqCst) {
            return Err("已取消模型下载".to_string());
        }
        let got_header =
            read_exact_or_eof(&mut reader, &mut header).map_err(|e| format!("读取模型归档失败: {}", e))?;
        if !got_header || header.iter().all(|&b| b == 0) {
            break;
        }

        let typeflag = header[156];
        let size = parse_tar_size(&header[124..136])?;
        let padded = ((size + 511) / 512) * 512;
        let pad_tail = padded - size;

        // Handle GNU LongName ('L') metadata block
        if typeflag == b'L' {
            let mut name_buf = vec![0u8; size as usize];
            reader
                .read_exact(&mut name_buf)
                .map_err(|e| format!("读取模型归档文件名失败: {}", e))?;
            if pad_tail > 0 {
                io::copy(&mut reader.by_ref().take(pad_tail), &mut io::sink())
                    .map_err(|e| format!("跳过归档对齐字节失败: {}", e))?;
            }
            gnu_long_name = Some(parse_tar_cstr(&name_buf));
            continue;
        }

        let raw_name = if let Some(long_name) = gnu_long_name.take() {
            long_name
        } else {
            let name = parse_tar_cstr(&header[0..100]);
            let is_ustar = &header[257..262] == b"ustar";
            if is_ustar {
                let prefix = parse_tar_cstr(&header[345..500]);
                if prefix.is_empty() {
                    name
                } else {
                    format!("{}/{}", prefix, name)
                }
            } else {
                name
            }
        };

        let is_regular_file = typeflag == b'0' || typeflag == 0;
        let basename = raw_name.rsplit('/').next().unwrap_or("");

        if is_regular_file && wanted_files.contains(basename) {
            let out_path = dest_dir.join(basename);
            let mut out_file =
                File::create(&out_path).map_err(|e| format!("创建模型文件失败: {}", e))?;
            let copied = io::copy(&mut reader.by_ref().take(size), &mut out_file)
                .map_err(|e| format!("解压模型文件 {} 失败: {}", basename, e))?;
            if copied != size {
                return Err(format!("解压模型文件 {} 不完整", basename));
            }
            out_file
                .flush()
                .map_err(|e| format!("写入模型文件 {} 失败: {}", basename, e))?;
            if pad_tail > 0 {
                io::copy(&mut reader.by_ref().take(pad_tail), &mut io::sink())
                    .map_err(|e| format!("跳过模型归档对齐失败: {}", e))?;
            }
            extracted.insert(basename.to_string(), copied);
            if extracted.len() == wanted_files.len() {
                break;
            }
        } else if padded > 0 {
            io::copy(&mut reader.by_ref().take(padded), &mut io::sink())
                .map_err(|e| format!("跳过模型归档条目失败: {}", e))?;
        }
    }

    Ok(extracted)
}

fn unique_stamp() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

pub async fn download_ocr_model(
    app: &AppHandle,
    data_dir: &Path,
    model_id: &str,
) -> Result<OcrModelInfo, String> {
    let spec = find_spec(model_id)?;

    if OCR_DOWNLOAD_IN_FLIGHT
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("已有 OCR 模型正在下载中，请稍候".to_string());
    }
    OCR_DOWNLOAD_CANCEL.store(false, Ordering::SeqCst);
    let _guard = DownloadGuard;

    let root = ocr_models_root_dir(data_dir);
    fs::create_dir_all(&root).map_err(|e| format!("创建 OCR 模型目录失败: {}", e))?;

    let stamp = unique_stamp();
    let tgz_path = root.join(format!(".download-{}-{}.tgz", spec.id, stamp));
    let staging_dir = root.join(format!(".staging-{}-{}", spec.id, stamp));
    let _tgz_guard = TempFileGuard(tgz_path.clone());
    let _staging_guard = TempDirGuard(staging_dir.clone());

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(300))
        .user_agent("InstrumentLedger-OCR/1.0")
        .build()
        .map_err(|e| format!("初始化下载客户端失败: {}", e))?;

    let mut last_error = String::new();
    let mut downloaded_ok = false;
    let mut succeeded_mirror = "";

    for (idx, mirror) in spec.mirrors.iter().enumerate() {
        if OCR_DOWNLOAD_CANCEL.load(Ordering::SeqCst) {
            emit_progress(app, spec.id, 0, spec.download_bytes, 0.0, "cancelled", mirror.label, "已取消下载");
            return Err("已取消模型下载".to_string());
        }

        emit_progress(
            app,
            spec.id,
            0,
            spec.download_bytes,
            0.0,
            "connecting",
            mirror.label,
            &format!("正在连接 {}（线路 {}/{}）…", mirror.label, idx + 1, spec.mirrors.len()),
        );

        let resp = match client.get(mirror.url).send().await {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                last_error = format!("{} 返回状态码 {}", mirror.label, r.status());
                continue;
            }
            Err(e) => {
                last_error = format!("{} 连接失败: {}", mirror.label, e);
                continue;
            }
        };

        let total = resp.content_length().unwrap_or(spec.download_bytes).max(1);
        let mut out = match File::create(&tgz_path) {
            Ok(f) => f,
            Err(e) => return Err(format!("创建临时模型缓存失败: {}", e)),
        };

        let mut stream = resp.bytes_stream();
        let mut downloaded: u64 = 0;
        let mut last_emit = Instant::now();
        let mut stream_err: Option<String> = None;

        while let Some(chunk_res) = stream.next().await {
            if OCR_DOWNLOAD_CANCEL.load(Ordering::SeqCst) {
                emit_progress(app, spec.id, downloaded, total, 0.0, "cancelled", mirror.label, "已取消下载");
                return Err("已取消模型下载".to_string());
            }
            match chunk_res {
                Ok(bytes) => {
                    if let Err(e) = out.write_all(&bytes) {
                        stream_err = Some(format!("写入磁盘失败: {}", e));
                        break;
                    }
                    downloaded = downloaded.saturating_add(bytes.len() as u64);
                    if last_emit.elapsed() >= Duration::from_millis(85) || downloaded >= total {
                        let pct = ((downloaded as f64 / total as f64) * 86.0).clamp(1.0, 86.0);
                        emit_progress(
                            app,
                            spec.id,
                            downloaded,
                            total,
                            pct,
                            "downloading",
                            mirror.label,
                            &format!("正在从 {} 下载模型…", mirror.label),
                        );
                        last_emit = Instant::now();
                    }
                }
                Err(e) => {
                    stream_err = Some(format!("{} 下载中断: {}", mirror.label, e));
                    break;
                }
            }
        }

        if let Some(err) = stream_err {
            last_error = err;
            continue;
        }
        if let Err(e) = out.flush() {
            last_error = format!("刷新缓存失败: {}", e);
            continue;
        }
        drop(out);

        downloaded_ok = true;
        succeeded_mirror = mirror.label;
        break;
    }

    if !downloaded_ok {
        let msg = if last_error.is_empty() {
            "所有模型镜像源均无法连接，请检查网络或代理设置".to_string()
        } else {
            format!("模型下载失败（已尝试全部镜像源）：{}", last_error)
        };
        emit_progress(app, spec.id, 0, spec.download_bytes, 0.0, "error", "", &msg);
        return Err(msg);
    }

    emit_progress(
        app,
        spec.id,
        spec.download_bytes,
        spec.download_bytes,
        90.0,
        "extracting",
        succeeded_mirror,
        "正在解压 OCR 模型权重文件…",
    );

    fs::create_dir_all(&staging_dir).map_err(|e| format!("创建临时解压目录失败: {}", e))?;

    let wanted: HashSet<&str> = required_file_specs(spec)
        .iter()
        .map(|f| f.file_name)
        .collect();
    let tgz_for_extract = tgz_path.clone();
    let staging_for_extract = staging_dir.clone();

    let extracted = tokio::task::spawn_blocking(move || {
        extract_required_files_from_tgz(&tgz_for_extract, &staging_for_extract, &wanted)
    })
    .await
    .map_err(|e| format!("模型解压任务异常: {}", e))??;

    for f in required_file_specs(spec) {
        if !extracted.contains_key(f.file_name) {
            return Err(format!("模型安装包缺少必要文件: {}", f.file_name));
        }
    }

    emit_progress(
        app,
        spec.id,
        spec.download_bytes,
        spec.download_bytes,
        96.0,
        "verifying",
        succeeded_mirror,
        "正在校验模型 SHA-256 完整性…",
    );

    let staging_for_verify = staging_dir.clone();
    let specs_to_verify: Vec<(String, u64, String)> = required_file_specs(spec)
        .iter()
        .map(|f| (f.file_name.to_string(), f.expected_size, f.sha256.to_string()))
        .collect();

    tokio::task::spawn_blocking(move || -> Result<(), String> {
        for (file_name, expected_size, expected_sha) in specs_to_verify {
            let p = staging_for_verify.join(&file_name);
            let actual_size = fs::metadata(&p)
                .map_err(|e| format!("读取模型文件大小失败: {}", e))?
                .len();
            if actual_size != expected_size {
                return Err(format!(
                    "模型文件 {} 大小校验失败（期望 {} 字节，实际 {} 字节）",
                    file_name, expected_size, actual_size
                ));
            }
            let actual_sha = sha256_hex_file(&p)?;
            if !actual_sha.eq_ignore_ascii_case(&expected_sha) {
                return Err(format!("模型文件 {} SHA-256 完整性校验失败", file_name));
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("模型完整性校验任务异常: {}", e))??;

    let final_dir = model_dir(data_dir, spec.id);
    if final_dir.exists() {
        fs::remove_dir_all(&final_dir).map_err(|e| format!("清理旧版模型目录失败: {}", e))?;
    }
    fs::rename(&staging_dir, &final_dir).map_err(|e| format!("落盘安装 OCR 模型失败: {}", e))?;

    let info = inspect_model_info(data_dir, spec);
    emit_progress(
        app,
        spec.id,
        spec.download_bytes,
        spec.download_bytes,
        100.0,
        "done",
        succeeded_mirror,
        &format!("{} 已下载就绪", spec.name),
    );
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;

    fn make_tar_entry(name: &str, data: &[u8]) -> Vec<u8> {
        let mut header = [0u8; 512];
        header[..name.len()].copy_from_slice(name.as_bytes());
        let mode = b"0000644\0";
        header[100..108].copy_from_slice(mode);
        let size_oct = format!("{:011o}\0", data.len());
        header[124..136].copy_from_slice(size_oct.as_bytes());
        header[156] = b'0';
        header[257..263].copy_from_slice(b"ustar\0");
        header[263..265].copy_from_slice(b"00");

        let mut out = Vec::new();
        out.extend_from_slice(&header);
        out.extend_from_slice(data);
        let rem = data.len() % 512;
        if rem != 0 {
            out.extend_from_slice(&vec![0u8; 512 - rem]);
        }
        out
    }

    #[test]
    fn extracts_only_wanted_files_from_tgz() {
        let tmp = std::env::temp_dir().join(format!("ocr-tar-test-{}", unique_stamp()));
        fs::create_dir_all(&tmp).unwrap();
        let tgz = tmp.join("sample.tgz");
        let out_dir = tmp.join("out");
        fs::create_dir_all(&out_dir).unwrap();

        {
            let file = File::create(&tgz).unwrap();
            let mut gz = GzEncoder::new(file, Compression::default());
            gz.write_all(&make_tar_entry("package/README.md", b"ignored")).unwrap();
            gz.write_all(&make_tar_entry("package/assets/ppocr_keys_v1.txt", b"abc\n123\n")).unwrap();
            gz.write_all(&[0u8; 1024]).unwrap();
            gz.finish().unwrap();
        }

        let mut wanted = HashSet::new();
        wanted.insert("ppocr_keys_v1.txt");
        let res = extract_required_files_from_tgz(&tgz, &out_dir, &wanted).unwrap();
        assert_eq!(res.get("ppocr_keys_v1.txt"), Some(&8));
        assert_eq!(fs::read(out_dir.join("ppocr_keys_v1.txt")).unwrap(), b"abc\n123\n");
        assert!(!out_dir.join("README.md").exists());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rejects_path_traversal_on_read() {
        let tmp = std::env::temp_dir().join(format!("ocr-read-test-{}", unique_stamp()));
        let err = read_ocr_model_file(&tmp, "ppocr-v4-zh", "../../etc/passwd").unwrap_err();
        assert!(err.contains("不允许读取"));
    }
}
