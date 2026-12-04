import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, Copy, Play, Plus, RefreshCw } from 'lucide-react';
import type {
  DictCounts,
  DictionaryInfo,
  SegmentLayer,
  TranslateMode,
  TranslationResult,
} from '../types';

interface SandboxViewProps {
  baseUrl: string;
  counts: DictCounts;
  dictionaries: DictionaryInfo[];
  defaultMode: TranslateMode;
  onDictionaryChanged: () => void;
}

const SAMPLE_TEXTS = [
  {
    label: 'Thông báo nhận thưởng + Tag màu',
    text: '<color=#FFD700>恭喜你！</color>击败了<color=#FF4500>魔王</color>，获得了{0}经验值和{1}金币！',
  },
  {
    label: 'UI Game Mobile & Thuật ngữ',
    text: '主界面：每日签到可领取首充礼包，战力飙升！',
  },
  {
    label: 'Hội thoại NPC & Luật Nhân',
    text: '你好，冒险者！非常感谢你拯救了我们的村庄，我在酒馆里等待你很久了。',
  },
  {
    label: 'Tên riêng & Tu tiên',
    text: '林动和萧炎正在宗门里修炼功法，他们想要突破到更高的境界。',
  },
];

const LAYER_LABELS: Record<SegmentLayer, string> = {
  names: 'Names',
  luatnhan: 'Luật Nhân',
  vietphrase: 'VietPhrase',
  hanviet: 'Hán Việt',
  ignored: 'Bỏ qua',
  tag: 'Tag Game',
  punct: 'Dấu câu',
  raw: 'Nguyên bản',
};

export function SandboxView({
  baseUrl,
  counts,
  dictionaries,
  defaultMode,
  onDictionaryChanged,
}: SandboxViewProps) {
  const [inputText, setInputText] = useState(SAMPLE_TEXTS[0].text);
  const [mode, setMode] = useState<TranslateMode>(defaultMode);
  const [policy, setPolicy] = useState<'first' | 'slash'>('first');
  const [endpointPath, setEndpointPath] = useState<'/translate' | '/api/translate' | '/translate_a/single'>('/translate');
  const [responseFormat, setResponseFormat] = useState<'text' | 'json' | 'google'>('text');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TranslationResult | null>(null);
  const [rawHttpBody, setRawHttpBody] = useState('');
  const [rawContentType, setRawContentType] = useState('text/plain; charset=utf-8');
  const [httpStatus, setHttpStatus] = useState<number | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedOutput, setCopiedOutput] = useState(false);

  // Quick dictionary override state (supports any custom or built-in dictionary)
  const editableDicts = useMemo(
    () => dictionaries.filter((d) => d.kind === 'names' || d.kind === 'vietphrase'),
    [dictionaries],
  );
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [editingTargetDict, setEditingTargetDict] = useState<string>('custom_game');
  const [savingEntry, setSavingEntry] = useState(false);

  useEffect(() => {
    setMode(defaultMode);
  }, [defaultMode]);

  useEffect(() => {
    if (editableDicts.length > 0 && !editableDicts.some((d) => d.id === editingTargetDict)) {
      setEditingTargetDict(editableDicts[0].id);
    }
  }, [editableDicts, editingTargetDict]);

  const builtGetUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (endpointPath === '/translate_a/single') {
      params.set('client', 'gtx');
      params.set('sl', 'zh-CN');
      params.set('tl', 'vi');
      params.set('dt', 't');
      params.set('q', inputText);
    } else {
      params.set('from', 'zh-CN');
      params.set('to', 'vi');
      params.set('text', inputText);
      if (mode !== 'vp') params.set('mode', mode);
      if (policy !== 'first') params.set('policy', policy);
      if (responseFormat !== 'text') params.set('format', responseFormat);
    }
    return `${baseUrl}${endpointPath}?${params.toString()}`;
  }, [baseUrl, endpointPath, inputText, mode, policy, responseFormat]);

  const runTranslation = async (textToTranslate = inputText) => {
    setLoading(true);
    setError(null);
    try {
      const detailParams = new URLSearchParams({
        text: textToTranslate,
        mode,
        policy,
        format: 'json',
        nolog: '1',
      });
      const detailRes = await fetch(`/api/translate?${detailParams.toString()}`);
      if (!detailRes.ok) {
        throw new Error(`HTTP ${detailRes.status}`);
      }
      const detailJson = (await detailRes.json()) as TranslationResult & { ok: boolean };
      setResult(detailJson);

      const rawParams = new URLSearchParams();
      if (endpointPath === '/translate_a/single') {
        rawParams.set('client', 'gtx');
        rawParams.set('sl', 'zh-CN');
        rawParams.set('tl', 'vi');
        rawParams.set('dt', 't');
        rawParams.set('q', textToTranslate);
      } else {
        rawParams.set('from', 'zh-CN');
        rawParams.set('to', 'vi');
        rawParams.set('text', textToTranslate);
        rawParams.set('mode', mode);
        rawParams.set('policy', policy);
        rawParams.set('format', responseFormat);
      }
      const rawRes = await fetch(`${endpointPath}?${rawParams.toString()}`);
      const rawText = await rawRes.text();
      setHttpStatus(rawRes.status);
      setRawContentType(rawRes.headers.get('content-type') || 'text/plain; charset=utf-8');
      setRawHttpBody(rawText);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể kết nối tới backend dịch');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runTranslation(SAMPLE_TEXTS[0].text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCopyUrl = async () => {
    await navigator.clipboard.writeText(builtGetUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  const handleCopyOutput = async () => {
    if (!result) return;
    await navigator.clipboard.writeText(result.translated);
    setCopiedOutput(true);
    setTimeout(() => setCopiedOutput(false), 1800);
  };

  const handleQuickSave = async () => {
    if (!editingKey || !editingValue.trim()) return;
    setSavingEntry(true);
    try {
      const res = await fetch(`/api/dictionary/${editingTargetDict}/entry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: editingKey, value: editingValue.trim() }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error || 'Lỗi lưu từ điển');
      }
      setEditingKey(null);
      setEditingValue('');
      onDictionaryChanged();
      await runTranslation(inputText);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi lưu từ điển');
    } finally {
      setSavingEntry(false);
    }
  };

  const totalEntries = dictionaries.reduce((acc, d) => acc + d.count, 0) ||
    (counts.names + counts.vietphrase + counts.luatnhan + counts.hanviet);
  const enabledCount = dictionaries.filter((d) => d.enabled).length;

  return (
    <div className="space-y-6">
      {/* 4-column dictionary overview strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Tổng mục từ điển</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {totalEntries.toLocaleString('vi-VN')}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {enabledCount}/{dictionaries.length || 5} bộ đang bật
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Ưu tiên số #1</div>
          <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">
            {dictionaries.find((d) => d.enabled)?.name ?? 'Names'}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Đổi thứ tự ở mục Từ điển
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">VietPhrase &amp; Luật Nhân</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {((counts.vietphrase ?? 0) + (counts.luatnhan ?? 0)).toLocaleString('vi-VN')}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Cụm từ &amp; quy tắc &#123;0&#125;</div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Hán Việt đơn tự</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {(counts.hanviet ?? 0).toLocaleString('vi-VN')}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Dự phòng khi chưa có nghĩa</div>
        </div>
      </div>

      {/* Translation Sandbox + GET Request Builder */}
      <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-slate-700 dark:text-slate-200 mr-1">Mẫu câu game:</span>
            {SAMPLE_TEXTS.map((sample) => (
              <button
                key={sample.label}
                type="button"
                onClick={() => {
                  setInputText(sample.text);
                  void runTranslation(sample.text);
                }}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                {sample.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md">
              {(
                [
                  { id: 'vp', label: 'VietPhrase' },
                  { id: 'vp_bracket', label: '[Ngoặc]' },
                  { id: 'hv', label: 'Hán Việt' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMode(item.id)}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    mode === item.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void runTranslation(inputText)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              Dịch qua GET
            </button>
          </div>
        </div>

        {/* Input / Output Split */}
        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
          <div className="p-5 flex flex-col">
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="vp-source-input" className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Văn bản nguồn (tiếng Trung / tag game)
              </label>
              <span className="text-xs text-slate-400 tabular-nums">{inputText.length} ký tự</span>
            </div>
            <textarea
              id="vp-source-input"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              rows={5}
              placeholder="Nhập hoặc dán câu thoại tiếng Trung từ game vào đây..."
              className="w-full flex-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono leading-relaxed resize-y"
            />
          </div>

          <div className="p-5 flex flex-col">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Kết quả dịch VietPhrase
                {result ? (
                  <span className="ml-2 text-slate-400 tabular-nums">
                    · {result.durationMs} ms{result.cacheHit ? ' · Từ Cache' : ''}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => void handleCopyOutput()}
                disabled={!result}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                {copiedOutput ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedOutput ? 'Đã sao chép' : 'Sao chép kết quả'}
              </button>
            </div>
            <div className="flex-1 min-h-[132px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm text-slate-900 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
              {error ? (
                <span className="text-red-600 dark:text-red-400">{error}</span>
              ) : result ? (
                result.translated || <span className="text-slate-400">Không có nội dung dịch.</span>
              ) : (
                <span className="text-slate-400">Đang dịch...</span>
              )}
            </div>
          </div>
        </div>

        {/* Real HTTP GET Request Inspector */}
        <div className="border-t border-slate-200 dark:border-slate-800 px-5 py-4 bg-slate-50/70 dark:bg-slate-950/50 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Kiểm tra HTTP GET trực tiếp</span>
              <select
                aria-label="Chọn endpoint GET"
                value={endpointPath}
                onChange={(e) => {
                  const val = e.target.value as '/translate' | '/api/translate' | '/translate_a/single';
                  setEndpointPath(val);
                  if (val === '/translate_a/single') setResponseFormat('google');
                  else if (responseFormat === 'google') setResponseFormat('text');
                }}
                className="px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
              >
                <option value="/translate">GET /translate (XUnity CustomTranslate)</option>
                <option value="/api/translate">GET /api/translate</option>
                <option value="/translate_a/single">GET /translate_a/single (Google GTX)</option>
              </select>

              {endpointPath !== '/translate_a/single' && (
                <>
                  <select
                    aria-label="Định dạng trả về"
                    value={responseFormat}
                    onChange={(e) => setResponseFormat(e.target.value as 'text' | 'json' | 'google')}
                    className="px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                  >
                    <option value="text">format=text (Plain Text cho Game)</option>
                    <option value="json">format=json (JSON chi tiết)</option>
                    <option value="google">format=google (Google GTX)</option>
                  </select>

                  <select
                    aria-label="Chính sách nhiều nghĩa"
                    value={policy}
                    onChange={(e) => setPolicy(e.target.value as 'first' | 'slash')}
                    className="px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                  >
                    <option value="first">Nghĩa đầu tiên</option>
                    <option value="slash">Giữ toàn bộ nghĩa (/)</option>
                  </select>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedUrl ? 'Đã sao chép URL' : 'Sao chép URL GET'}
            </button>
          </div>

          <div className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs text-slate-700 dark:text-slate-300 overflow-x-auto whitespace-nowrap">
            <span className="font-semibold text-blue-600 dark:text-blue-400 mr-2">GET</span>
            {builtGetUrl}
          </div>

          <div className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1.5">
              <span>Phản hồi thực tế mà plugin game nhận được</span>
              <span className="font-mono tabular-nums">
                HTTP {httpStatus ?? 200} · {rawContentType}
              </span>
            </div>
            <pre className="font-mono text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-all max-h-36 overflow-y-auto">
              {rawHttpBody}
            </pre>
          </div>
        </div>
      </div>

      {/* Segment Breakdown & Quick Dictionary Override */}
      {result && result.segments.length > 0 && (
        <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Phân tích tách từ theo độ ưu tiên
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Hiển thị chính xác từ điển nào đã khớp từng cụm từ. Nhấn "Sửa nghĩa" để lưu đè vào bất kỳ từ điển nào.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>Names/Game: {result.stats.namesHits}</span>
              <span aria-hidden="true">·</span>
              <span>Luật Nhân: {result.stats.luatNhanHits}</span>
              <span aria-hidden="true">·</span>
              <span>VietPhrase: {result.stats.vpHits}</span>
              <span aria-hidden="true">·</span>
              <span>Hán Việt: {result.stats.hvHits}</span>
              <span aria-hidden="true">·</span>
              <span>Tag: {result.stats.tagHits}</span>
            </div>
          </div>

          {editingKey !== null && (
            <div className="px-5 py-3 bg-blue-50/60 dark:bg-blue-950/30 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                Lưu mục từ <span className="font-mono font-semibold">{editingKey}</span> vào:
              </span>
              <select
                aria-label="Chọn từ điển đích"
                value={editingTargetDict}
                onChange={(e) => setEditingTargetDict(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
              >
                {editableDicts.map((d) => (
                  <option key={d.id} value={d.id}>
                    #{d.priority} {d.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={editingValue}
                onChange={(e) => setEditingValue(e.target.value)}
                placeholder="Nghĩa tiếng Việt mới..."
                className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => void handleQuickSave()}
                disabled={savingEntry}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                {savingEntry ? 'Đang lưu...' : 'Lưu & Dịch lại'}
              </button>
              <button
                type="button"
                onClick={() => setEditingKey(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              >
                Hủy
              </button>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 w-12 text-right tabular-nums">#</th>
                  <th className="py-2.5 px-4">Cụm nguồn</th>
                  <th className="py-2.5 px-4">Nghĩa xuất ra</th>
                  <th className="py-2.5 px-4">Từ điển khớp</th>
                  <th className="py-2.5 px-4 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {result.segments
                  .filter((seg) => seg.source.trim().length > 0)
                  .map((seg, idx) => {
                    const editable =
                      seg.layer !== 'tag' && seg.layer !== 'punct' && seg.layer !== 'raw';
                    return (
                      <tr
                        key={`${seg.source}-${idx}`}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <td className="py-2 px-4 text-xs text-slate-400 text-right tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-4 font-mono text-xs text-slate-900 dark:text-slate-100">
                          {seg.source}
                        </td>
                        <td className="py-2 px-4 text-xs text-slate-700 dark:text-slate-300">
                          <span className="inline-flex items-center gap-1.5">
                            <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                            <span>{seg.target || '(lược bỏ từ hư)'}</span>
                          </span>
                        </td>
                        <td className="py-2 px-4 text-xs text-slate-600 dark:text-slate-400">
                          {seg.dictName || LAYER_LABELS[seg.layer]}
                        </td>
                        <td className="py-2 px-4 text-right">
                          {editable ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingKey(seg.source);
                                setEditingValue(seg.target);
                                if (seg.dictId && editableDicts.some((d) => d.id === seg.dictId)) {
                                  setEditingTargetDict(seg.dictId);
                                } else if (editableDicts[0]) {
                                  setEditingTargetDict(editableDicts[0].id);
                                }
                              }}
                              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                            >
                              Sửa nghĩa
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
