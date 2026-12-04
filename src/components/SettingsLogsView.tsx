import { useEffect, useState } from 'react';
import { RefreshCw, Save, Trash2 } from 'lucide-react';
import type { EngineSettings, RequestLogEntry, TranslateMode } from '../types';

interface SettingsLogsViewProps {
  settings: EngineSettings;
  onSettingsSaved: (next: EngineSettings) => void;
}

export function SettingsLogsView({ settings, onSettingsSaved }: SettingsLogsViewProps) {
  const [form, setForm] = useState<EngineSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [logs, setLogs] = useState<RequestLogEntry[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const fetchLogs = async () => {
    setLoadingLogs(true);
    try {
      const res = await fetch('/api/logs');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { ok: boolean; logs: RequestLogEntry[] };
      setLogs(data.logs);
    } catch {
      // Keep previous logs if transient failure
    } finally {
      setLoadingLogs(false);
    }
  };

  useEffect(() => {
    void fetchLogs();
  }, []);

  const handleSaveSettings = async () => {
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { ok: boolean; settings: EngineSettings };
      onSettingsSaved(data.settings);
      setSavedNotice('Đã lưu cấu hình bộ dịch.');
      setTimeout(() => setSavedNotice(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu cấu hình');
    } finally {
      setSaving(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      await fetch('/api/logs', { method: 'DELETE' });
      setLogs([]);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-6">
      {/* Engine Settings Card */}
      <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Cấu hình mặc định cho Backend dịch
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Áp dụng khi plugin game gọi GET hoặc POST mà không truyền tham số ghi đè.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {savedNotice && (
              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {savedNotice}
              </span>
            )}
            {error && (
              <span className="text-xs font-medium text-red-600 dark:text-red-400">{error}</span>
            )}
            <button
              type="button"
              onClick={() => void handleSaveSettings()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Đang lưu...' : 'Lưu cài đặt'}
            </button>
          </div>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="setting-mode" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Chế độ dịch mặc định
            </label>
            <select
              id="setting-mode"
              value={form.mode}
              onChange={(e) => setForm({ ...form, mode: e.target.value as TranslateMode })}
              className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              <option value="vp">VietPhrase chuẩn</option>
              <option value="vp_bracket">VietPhrase đóng ngoặc [nghĩa]</option>
              <option value="hv">Hán Việt đơn tự</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="setting-policy" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Xử lý từ nhiều nghĩa (/)
            </label>
            <select
              id="setting-policy"
              value={form.multiMeaningPolicy}
              onChange={(e) =>
                setForm({ ...form, multiMeaningPolicy: e.target.value as 'first' | 'slash' })
              }
              className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              <option value="first">Chỉ lấy nghĩa đầu tiên (khuyên dùng cho game)</option>
              <option value="slash">Giữ tất cả nghĩa ngăn bởi dấu /</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="setting-nhan" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Thuật toán Luật Nhân (&#123;0&#125;)
            </label>
            <select
              id="setting-nhan"
              value={form.thuatToanNhan}
              onChange={(e) =>
                setForm({ ...form, thuatToanNhan: Number(e.target.value) as 0 | 1 | 2 | 3 })
              }
              className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              <option value={0}>0 · Tắt Luật Nhân</option>
              <option value={1}>1 · Chỉ đại từ &amp; số đếm</option>
              <option value={2}>2 · Đại từ, số &amp; Names</option>
              <option value={3}>3 · Toàn bộ (Đại từ, số, Names &amp; VietPhrase · Mặc định)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="setting-format" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Định dạng mặc định trên /api/translate
            </label>
            <select
              id="setting-format"
              value={form.defaultResponseFormat}
              onChange={(e) =>
                setForm({ ...form, defaultResponseFormat: e.target.value as 'text' | 'json' })
              }
              className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              <option value="text">Plain Text (tương thích XUnity CustomTranslate)</option>
              <option value="json">JSON chi tiết</option>
            </select>
          </div>
        </div>

        <div className="px-5 pb-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 border-t border-slate-200 dark:border-slate-800 pt-4">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={form.convertTradToSimp}
              onChange={(e) => setForm({ ...form, convertTradToSimp: e.target.checked })}
              className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-xs">
              <span className="block font-medium text-slate-800 dark:text-slate-200">
                Chuyển Phồn thể → Giản thể
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                Chuẩn hóa chữ Phồn thể trong game và file từ điển khi tra cứu.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={form.preserveGameTags}
              onChange={(e) => setForm({ ...form, preserveGameTags: e.target.checked })}
              className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-xs">
              <span className="block font-medium text-slate-800 dark:text-slate-200">
                Bảo toàn Tag &amp; Biến game
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                Giữ nguyên &lt;color&gt;, &#123;0&#125;, %s, \n không bị dịch nhầm.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={form.capitalizeSentences}
              onChange={(e) => setForm({ ...form, capitalizeSentences: e.target.checked })}
              className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-xs">
              <span className="block font-medium text-slate-800 dark:text-slate-200">
                Tự động viết hoa đầu câu
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                Viết hoa chữ cái đầu dòng và sau dấu chấm, hỏi, chấm than.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={form.removeParticles}
              onChange={(e) => setForm({ ...form, removeParticles: e.target.checked })}
              className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-xs">
              <span className="block font-medium text-slate-800 dark:text-slate-200">
                Lọc trợ từ Hán Việt thô
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                Tự bỏ các âm "đích", "liễu", "trứ" nếu dùng từ điển thô.
              </span>
            </span>
          </label>
        </div>
      </div>

      {/* Live Request Log Table */}
      <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Nhật ký Request gọi tới Backend (50 yêu cầu gần nhất)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Theo dõi trực tiếp khi game hoặc cURL gửi yêu cầu dịch qua GET/POST.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchLogs()}
              disabled={loadingLogs}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
              Làm mới
            </button>
            <button
              type="button"
              onClick={() => void handleClearLogs()}
              disabled={logs.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Xóa nhật ký
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4">Thời gian</th>
                <th className="py-2.5 px-4">Method · Route</th>
                <th className="py-2.5 px-4">Format</th>
                <th className="py-2.5 px-4">Chuỗi nguồn</th>
                <th className="py-2.5 px-4">Kết quả dịch</th>
                <th className="py-2.5 px-4 text-right">Xử lý</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center text-slate-500 dark:text-slate-400">
                    Chưa có request dịch nào được ghi nhận. Hãy thử nhấn "Dịch qua GET" hoặc kết nối từ XUnity.AutoTranslator.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-2.5 px-4 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {new Date(log.timestamp).toLocaleTimeString('vi-VN')}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {log.method} {log.path}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {log.format}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300 max-w-[220px] truncate">
                      {log.sourcePreview}
                    </td>
                    <td className="py-2.5 px-4 text-slate-800 dark:text-slate-200 max-w-[260px] truncate">
                      {log.translatedPreview}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-right text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {log.durationMs} ms
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
