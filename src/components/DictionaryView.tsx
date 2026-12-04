import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ClipboardPaste,
  Download,
  FolderPlus,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { DictEntry, DictStatsSummary, DictType, DictionaryInfo } from '../types';

interface DictionaryViewProps {
  dictionaries: DictionaryInfo[];
  statsSummary: DictStatsSummary;
  onDictionariesUpdated: (next: DictionaryInfo[], nextSummary?: DictStatsSummary) => void;
  onDictionaryChanged: () => void;
}

const KIND_LABELS: Record<DictType, string> = {
  names: 'Names (Tên riêng)',
  vietphrase: 'VietPhrase (Cụm từ)',
  luatnhan: 'Luật Nhân ({0})',
  hanviet: 'Phiên âm / Hán Việt',
  ignored: 'Từ bỏ qua (Ignored)',
};

const BUILTIN_RESETTABLE = new Set(['custom_game', 'names', 'vietphrase', 'hanviet', 'luatnhan']);

function formatImportedDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('vi-VN');
}

async function readFileWithSmartEncoding(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf.length === 0) return '';

  // UTF-16LE BOM (FF FE)
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2));
  }
  // UTF-16BE BOM (FE FF)
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2));
  }
  // UTF-8 BOM (EF BB BF)
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buf.subarray(3));
  }

  // BOM-less UTF-16 heuristic
  const sampleEnd = Math.min(buf.length - (buf.length % 2), 4096);
  let oddZero = 0;
  let evenZero = 0;
  for (let i = 0; i < sampleEnd; i += 2) {
    if (buf[i + 1] === 0 && buf[i] !== 0) oddZero++;
    if (buf[i] === 0 && buf[i + 1] !== 0) evenZero++;
  }
  if (oddZero >= 2 && oddZero > evenZero * 3) {
    return new TextDecoder('utf-16le').decode(buf);
  }
  if (evenZero >= 2 && evenZero > oddZero * 3 && buf.length % 2 === 0) {
    return new TextDecoder('utf-16be').decode(buf);
  }

  return new TextDecoder('utf-8').decode(buf);
}

export function DictionaryView({
  dictionaries,
  statsSummary,
  onDictionariesUpdated,
  onDictionaryChanged,
}: DictionaryViewProps) {
  const [selectedId, setSelectedId] = useState<string>('custom_game');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const limit = 30;

  const [items, setItems] = useState<DictEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Create custom dictionary form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newDictName, setNewDictName] = useState('');
  const [newDictKind, setNewDictKind] = useState<Exclude<DictType, 'hanviet'>>('names');
  const [newDictDesc, setNewDictDesc] = useState('');
  const [creatingDict, setCreatingDict] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [confirmDeleteDictId, setConfirmDeleteDictId] = useState<string | null>(null);
  const [confirmClearAllImported, setConfirmClearAllImported] = useState(false);

  // Add entry form (bottom of Custom Phrases / Editor card)
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Inline row editing
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingVal, setEditingVal] = useState('');

  // Import, clear, paste, reset controls
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [importing, setImporting] = useState(false);
  const [batchStatus, setBatchStatus] = useState<string | null>(null);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmClearEntries, setConfirmClearEntries] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const batchFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (dictionaries.length > 0 && !dictionaries.some((d) => d.id === selectedId)) {
      setSelectedId(dictionaries[0].id);
    }
  }, [dictionaries, selectedId]);

  const activeMeta = dictionaries.find((d) => d.id === selectedId) ?? dictionaries[0];
  const importedFilesCount = dictionaries.filter((d) => d.importedFile).length;

  const computedSummary: DictStatsSummary = {
    total:
      statsSummary.total > 0 || dictionaries.length === 0
        ? statsSummary.total
        : dictionaries.reduce((acc, d) => (d.enabled ? acc + d.count : acc), 0),
    phienam:
      statsSummary.phienam > 0 || dictionaries.length === 0
        ? statsSummary.phienam
        : dictionaries.reduce((acc, d) => (d.enabled && d.kind === 'hanviet' ? acc + d.count : acc), 0),
    custom:
      statsSummary.custom > 0 || dictionaries.length === 0
        ? statsSummary.custom
        : (dictionaries.find((d) => d.id === 'custom_game')?.count ?? 0),
  };

  const fetchEntries = async (dictId = selectedId, q = search, p = page) => {
    if (!dictId) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        q,
        page: String(p),
        limit: String(limit),
      });
      const res = await fetch(`/api/dictionary/${dictId}?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        ok: boolean;
        items: DictEntry[];
        total: number;
      };
      setItems(data.items);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được dữ liệu từ điển');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedId) {
      void fetchEntries(selectedId, search, page);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, page]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      if (selectedId) {
        void fetchEntries(selectedId, search, 1);
      }
    }, 220);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const showTempStatus = (msg: string, durationMs = 4500) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(null), durationMs);
  };

  const handleMovePriority = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= dictionaries.length) return;
    const nextOrder = dictionaries.map((d) => d.id);
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(targetIdx, 0, moved);

    setReordering(true);
    setError(null);
    try {
      const res = await fetch('/api/dictionaries/reorder', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: nextOrder }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        dictionaries?: DictionaryInfo[];
        summary?: DictStatsSummary;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.dictionaries) {
        throw new Error(data.error || 'Không thể đổi độ ưu tiên');
      }
      onDictionariesUpdated(data.dictionaries, data.summary);
      showTempStatus('Đã cập nhật thứ tự ưu tiên bộ dịch.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi đổi độ ưu tiên');
    } finally {
      setReordering(false);
    }
  };

  const handleToggleEnabled = async (dict: DictionaryInfo) => {
    setError(null);
    try {
      const res = await fetch(`/api/dictionaries/${dict.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !dict.enabled }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        dictionaries?: DictionaryInfo[];
        summary?: DictStatsSummary;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.dictionaries) {
        throw new Error(data.error || 'Không thể cập nhật trạng thái');
      }
      onDictionariesUpdated(data.dictionaries, data.summary);
      showTempStatus(`${dict.name}: ${!dict.enabled ? 'Đã bật' : 'Đã tắt'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi cập nhật trạng thái');
    }
  };

  const handleChangeKind = async (dict: DictionaryInfo, kind: DictType) => {
    if (dict.kind === kind) return;
    setError(null);
    try {
      const res = await fetch(`/api/dictionaries/${dict.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        dictionaries?: DictionaryInfo[];
        summary?: DictStatsSummary;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.dictionaries) {
        throw new Error(data.error || 'Không thể đổi loại từ điển');
      }
      onDictionariesUpdated(data.dictionaries, data.summary);
      showTempStatus(`${dict.name} → ${KIND_LABELS[kind]}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi đổi loại từ điển');
    }
  };

  const handleCreateDictionary = async (e: FormEvent) => {
    e.preventDefault();
    if (!newDictName.trim()) return;
    setCreatingDict(true);
    setError(null);
    try {
      const res = await fetch('/api/dictionaries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newDictName.trim(),
          kind: newDictKind,
          description: newDictDesc.trim(),
        }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        dictionary?: DictionaryInfo;
        dictionaries?: DictionaryInfo[];
        summary?: DictStatsSummary;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.dictionary || !data.dictionaries) {
        throw new Error(data.error || 'Không thể tạo từ điển mới');
      }
      onDictionariesUpdated(data.dictionaries, data.summary);
      setSelectedId(data.dictionary.id);
      setPage(1);
      setNewDictName('');
      setNewDictDesc('');
      setShowCreateForm(false);
      showTempStatus(`Đã tạo "${data.dictionary.name}" ở mức ưu tiên #1.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi tạo từ điển');
    } finally {
      setCreatingDict(false);
    }
  };

  const handleDeleteDictionary = async (id: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/dictionaries/${id}`, { method: 'DELETE' });
      const data = (await res.json()) as {
        ok: boolean;
        dictionaries?: DictionaryInfo[];
        summary?: DictStatsSummary;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.dictionaries) {
        throw new Error(data.error || 'Không thể xóa từ điển');
      }
      setConfirmDeleteDictId(null);
      onDictionariesUpdated(data.dictionaries, data.summary);
      showTempStatus('Đã xóa file/từ điển khỏi hệ thống.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi xóa từ điển');
    }
  };

  const handleClearAllImported = async () => {
    setError(null);
    try {
      const res = await fetch('/api/dictionaries/imported', { method: 'DELETE' });
      const data = (await res.json()) as {
        ok: boolean;
        removed?: number;
        dictionaries?: DictionaryInfo[];
        summary?: DictStatsSummary;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.dictionaries) {
        throw new Error(data.error || 'Không thể xóa các file đã nhập');
      }
      setConfirmClearAllImported(false);
      onDictionariesUpdated(data.dictionaries, data.summary);
      showTempStatus(`Đã gỡ ${data.removed ?? 0} file từ điển đã nhập.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi xóa danh sách file đã nhập');
    }
  };

  const handleBatchImportAsFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    setImporting(true);
    setError(null);
    const summaryParts: string[] = [];

    try {
      let latestDictionaries: DictionaryInfo[] = dictionaries;
      let latestSummary: DictStatsSummary | undefined;
      let lastImportedId: string | null = null;

      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        setBatchStatus(`Đang nhập ${idx + 1}/${files.length}: ${file.name}...`);
        const content = await readFileWithSmartEncoding(file);
        const res = await fetch('/api/dictionaries/import-file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: file.name,
            content,
          }),
        });
        const data = (await res.json()) as {
          ok: boolean;
          dictionary?: DictionaryInfo;
          imported?: number;
          dictionaries?: DictionaryInfo[];
          summary?: DictStatsSummary;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.dictionaries) {
          throw new Error(data.error || `Lỗi khi nhập ${file.name}`);
        }
        latestDictionaries = data.dictionaries;
        latestSummary = data.summary;
        if (data.dictionary) {
          lastImportedId = data.dictionary.id;
        }
        summaryParts.push(`${file.name} (${(data.imported ?? 0).toLocaleString('vi-VN')})`);
      }

      onDictionariesUpdated(latestDictionaries, latestSummary);
      if (files.length === 1 && lastImportedId) {
        setSelectedId(lastImportedId);
        setPage(1);
      }
      showTempStatus(`Đã nạp ${files.length} file riêng biệt: ${summaryParts.join(', ')}.`, 7000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi nhập file từ điển');
    } finally {
      setBatchStatus(null);
      setImporting(false);
      if (batchFileInputRef.current) batchFileInputRef.current.value = '';
    }
  };

  const handleAddEntry = async (e: FormEvent) => {
    e.preventDefault();
    const isIgnored = activeMeta?.kind === 'ignored';
    if (!newKey.trim() || (!isIgnored && !newValue.trim()) || !selectedId) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/dictionary/${selectedId}/entry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: newKey.trim(),
          value: isIgnored ? newValue.trim() || '(bỏ qua)' : newValue.trim(),
        }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Không thể thêm mục từ');
      }
      setNewKey('');
      setNewValue('');
      onDictionaryChanged();
      await fetchEntries(selectedId, search, page);
      showTempStatus('Đã thêm và lưu mục từ mới.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi thêm mục từ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (key: string) => {
    if (!editingVal.trim() || !selectedId) return;
    setError(null);
    try {
      const res = await fetch(`/api/dictionary/${selectedId}/entry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value: editingVal.trim() }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || 'Lỗi cập nhật');
      setEditingKey(null);
      onDictionaryChanged();
      await fetchEntries(selectedId, search, page);
      showTempStatus(`Đã cập nhật "${key}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi cập nhật mục từ');
    }
  };

  const handleDeleteEntry = async (key: string) => {
    if (!selectedId) return;
    setError(null);
    try {
      const res = await fetch(`/api/dictionary/${selectedId}/entry`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      });
      if (!res.ok) throw new Error('Không thể xóa mục từ');
      onDictionaryChanged();
      await fetchEntries(selectedId, search, page);
      showTempStatus(`Đã xóa "${key}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi xóa mục từ');
    }
  };

  const importToTarget = async (
    targetId: string,
    content: string,
    mode: 'merge' | 'replace',
  ): Promise<{ imported: number; format?: string }> => {
    const res = await fetch(`/api/dictionary/${targetId}/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, mode }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      imported?: number;
      format?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Nhập dữ liệu từ điển thất bại');
    }
    return { imported: data.imported ?? 0, format: data.format };
  };

  const handleFileUploadIntoSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0 || !selectedId) return;
    setImporting(true);
    setError(null);
    try {
      let totalImported = 0;
      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        if (files.length > 1) {
          setBatchStatus(`Đang nhập ${idx + 1}/${files.length}: ${file.name}...`);
        }
        const content = await readFileWithSmartEncoding(file);
        const effectiveMode: 'merge' | 'replace' = idx === 0 ? importMode : 'merge';
        const res = await importToTarget(selectedId, content, effectiveMode);
        totalImported += res.imported;
      }
      onDictionaryChanged();
      setPage(1);
      await fetchEntries(selectedId, search, 1);
      showTempStatus(
        `Đã nhập ${totalImported.toLocaleString('vi-VN')} dòng vào ${activeMeta?.name ?? selectedId}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi đọc file từ điển');
    } finally {
      setBatchStatus(null);
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePasteImport = async (e: FormEvent) => {
    e.preventDefault();
    if (!pasteText.trim() || !selectedId) return;
    setImporting(true);
    setError(null);
    try {
      const data = await importToTarget(selectedId, pasteText, importMode);
      onDictionaryChanged();
      setPage(1);
      await fetchEntries(selectedId, search, 1);
      showTempStatus(
        `Đã nhập ${data.imported.toLocaleString('vi-VN')} dòng vào ${activeMeta?.name ?? selectedId}.`,
      );
      setPasteText('');
      setShowPasteBox(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi đọc dữ liệu đã dán');
    } finally {
      setImporting(false);
    }
  };

  const handleClearEntries = async () => {
    if (!selectedId) return;
    setError(null);
    try {
      const res = await fetch(`/api/dictionary/${selectedId}/clear`, { method: 'POST' });
      const data = (await res.json()) as {
        ok: boolean;
        dictionaries?: DictionaryInfo[];
        summary?: DictStatsSummary;
        error?: string;
      };
      if (!res.ok || !data.ok) throw new Error(data.error || 'Không thể xóa hết mục từ');
      setConfirmClearEntries(false);
      if (data.dictionaries) {
        onDictionariesUpdated(data.dictionaries, data.summary);
      } else {
        onDictionaryChanged();
      }
      setPage(1);
      await fetchEntries(selectedId, search, 1);
      showTempStatus(`Đã xóa sạch các mục từ trong ${activeMeta?.name ?? selectedId}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi xóa mục từ');
    }
  };

  const handleResetDict = async () => {
    if (!selectedId) return;
    setError(null);
    try {
      const res = await fetch(`/api/dictionary/${selectedId}/reset`, { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || 'Khôi phục thất bại');
      setConfirmReset(false);
      onDictionaryChanged();
      setPage(1);
      await fetchEntries(selectedId, search, 1);
      showTempStatus(`Đã khôi phục bản mẫu cho ${activeMeta?.name ?? selectedId}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khôi phục');
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-6">
      {/* Card 1: DICTIONARY STATS & Per-File Priority Stack */}
      <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                DICTIONARY STATS · THỨ TỰ ƯU TIÊN TỪ ĐIỂN
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Từ điển ở vị trí trên (ưu tiên #1, #2...) được tra và áp dụng trước. Mỗi file sau khi import vẫn giữ nguyên thành một tầng riêng để bạn dễ theo dõi và sắp xếp lại.
              </p>
            </div>
          </div>

          {/* 3 Summary Stat Boxes */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="px-4 py-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                TOTAL
              </div>
              <div className="text-xl font-bold font-display text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {computedSummary.total.toLocaleString('vi-VN')}
              </div>
            </div>

            <div className="px-4 py-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                PHIENAM
              </div>
              <div className="text-xl font-bold font-display text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {computedSummary.phienam.toLocaleString('vi-VN')}
              </div>
            </div>

            <div className="px-4 py-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                CUSTOM
              </div>
              <div className="text-xl font-bold font-display text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {computedSummary.custom.toLocaleString('vi-VN')}
              </div>
            </div>
          </div>

          {/* Import .txt Dictionary / Clear All Imported / New Custom Layer */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={batchFileInputRef}
                type="file"
                multiple
                accept=".txt,.tsv,.json,text/plain,application/json"
                onChange={(e) => void handleBatchImportAsFiles(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => batchFileInputRef.current?.click()}
                disabled={importing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-950/50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                {importing && batchStatus ? 'Đang nhập...' : 'Import .txt Dictionary'}
              </button>

              {importedFilesCount > 0 &&
                (!confirmClearAllImported ? (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAllImported(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-red-200 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/30 text-red-600 dark:text-red-400 hover:bg-red-100/80 dark:hover:bg-red-950/50 transition-colors whitespace-nowrap shrink-0"
                  >
                    Clear All Imported ({importedFilesCount})
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs">
                    <span className="text-red-700 dark:text-red-300">Xóa {importedFilesCount} file đã nhập?</span>
                    <button
                      type="button"
                      onClick={() => void handleClearAllImported()}
                      className="font-semibold text-red-700 dark:text-red-300 hover:underline"
                    >
                      Xác nhận
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAllImported(false)}
                      className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Hủy
                    </button>
                  </div>
                ))}
            </div>

            <button
              type="button"
              onClick={() => setShowCreateForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              {showCreateForm ? 'Đóng biểu mẫu' : 'Thêm từ điển mới'}
            </button>
          </div>

          {(batchStatus || statusMessage || error) && (
            <div className="text-xs font-medium">
              {batchStatus && (
                <span className="text-blue-600 dark:text-blue-400">{batchStatus}</span>
              )}
              {!batchStatus && statusMessage && (
                <span className="text-emerald-700 dark:text-emerald-400">{statusMessage}</span>
              )}
              {error && <span className="text-red-600 dark:text-red-400 ml-2">{error}</span>}
            </div>
          )}
        </div>

        {/* Optional Create Empty Dictionary Form */}
        {showCreateForm && (
          <form
            onSubmit={(e) => void handleCreateDictionary(e)}
            className="px-5 py-4 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-4 space-y-1">
              <label htmlFor="new-dict-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Tên từ điển mới
              </label>
              <input
                id="new-dict-name"
                type="text"
                value={newDictName}
                onChange={(e) => setNewDictName(e.target.value)}
                placeholder="Ví dụ: Kiếm Hiệp / Tên NPC Game"
                className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="md:col-span-3 space-y-1">
              <label htmlFor="new-dict-kind" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Kiểu tra cứu
              </label>
              <select
                id="new-dict-kind"
                value={newDictKind}
                onChange={(e) => setNewDictKind(e.target.value as Exclude<DictType, 'hanviet'>)}
                className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="names">Names (Tên riêng / Thuật ngữ)</option>
                <option value="vietphrase">VietPhrase (Cụm từ / Nhiều nghĩa)</option>
                <option value="luatnhan">Luật Nhân (Mẫu câu chứa &#123;0&#125;)</option>
                <option value="ignored">Từ bỏ qua (Ignored · xóa cụm rác/hư từ)</option>
              </select>
            </div>

            <div className="md:col-span-3 space-y-1">
              <label htmlFor="new-dict-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Ghi chú (tùy chọn)
              </label>
              <input
                id="new-dict-desc"
                type="text"
                value={newDictDesc}
                onChange={(e) => setNewDictDesc(e.target.value)}
                placeholder="Dùng cho game nào..."
                className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="md:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={creatingDict || !newDictName.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                {creatingDict ? 'Đang tạo...' : 'Tạo (Ưu tiên #1)'}
              </button>
            </div>
          </form>
        )}

        {/* Priority Stack Rows */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-950/30">
                <th className="py-2.5 px-4 w-28">Ưu tiên</th>
                <th className="py-2.5 px-4">File / Từ điển</th>
                <th className="py-2.5 px-4">Loại xử lý</th>
                <th className="py-2.5 px-4 text-right tabular-nums">Entries</th>
                <th className="py-2.5 px-4">Ngày nạp</th>
                <th className="py-2.5 px-4">Trạng thái</th>
                <th className="py-2.5 px-4 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {dictionaries.map((dict, idx) => {
                const isSelected = dict.id === selectedId;
                const dateLabel = formatImportedDate(dict.importedAt);
                return (
                  <tr
                    key={dict.id}
                    className={`transition-colors ${
                      isSelected
                        ? 'bg-blue-50/50 dark:bg-blue-950/25'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/35'
                    }`}
                  >
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <span className="w-7 font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                          #{dict.priority}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleMovePriority(idx, -1)}
                          disabled={reordering || idx === 0}
                          aria-label={`Tăng độ ưu tiên ${dict.name}`}
                          className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleMovePriority(idx, 1)}
                          disabled={reordering || idx === dictionaries.length - 1}
                          aria-label={`Giảm độ ưu tiên ${dict.name}`}
                          className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                    </td>

                    <td className="py-2.5 px-4 min-w-[200px]">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(dict.id);
                          setPage(1);
                          setEditingKey(null);
                          setConfirmReset(false);
                          setConfirmClearEntries(false);
                        }}
                        className="text-left group"
                      >
                        <div className="font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                          {dict.name}
                        </div>
                        {!dict.importedFile && dict.description && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {dict.description}
                          </div>
                        )}
                      </button>
                    </td>

                    <td className="py-2.5 px-4 whitespace-nowrap">
                      {!dict.builtin ? (
                        <select
                          aria-label={`Loại thuật toán ${dict.name}`}
                          value={dict.kind}
                          onChange={(e) => void handleChangeKind(dict, e.target.value as DictType)}
                          className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                        >
                          <option value="names">Names (Tên riêng)</option>
                          <option value="vietphrase">VietPhrase (Cụm từ)</option>
                          <option value="luatnhan">Luật Nhân ({'{0}'})</option>
                          <option value="ignored">Từ bỏ qua (Ignored)</option>
                          <option value="hanviet">Phiên âm / Hán Việt</option>
                        </select>
                      ) : (
                        <span className="text-slate-600 dark:text-slate-300">
                          {KIND_LABELS[dict.kind]}
                        </span>
                      )}
                    </td>

                    <td className="py-2.5 px-4 text-right font-mono text-slate-700 dark:text-slate-200 tabular-nums whitespace-nowrap">
                      {dict.count.toLocaleString('vi-VN')} entries
                    </td>

                    <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {dateLabel || 'Mặc định'}
                    </td>

                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void handleToggleEnabled(dict)}
                        className={`text-xs font-medium hover:underline ${
                          dict.enabled
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {dict.enabled ? 'Đang bật' : 'Đã tắt'}
                      </button>
                    </td>

                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedId(dict.id);
                            setPage(1);
                            setEditingKey(null);
                            setConfirmReset(false);
                            setConfirmClearEntries(false);
                          }}
                          className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                            isSelected
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {isSelected ? 'Đang xem' : 'Xem'}
                        </button>

                        {!dict.builtin &&
                          (confirmDeleteDictId === dict.id ? (
                            <span className="inline-flex items-center gap-1 text-xs">
                              <button
                                type="button"
                                onClick={() => void handleDeleteDictionary(dict.id)}
                                className="px-2 py-1 rounded bg-red-600 text-white font-medium hover:bg-red-700"
                              >
                                Xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteDictId(null)}
                                className="px-1.5 py-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                              >
                                Hủy
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteDictId(dict.id)}
                              className="px-2.5 py-1 text-xs font-medium rounded border border-red-200 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/30 text-red-600 dark:text-red-400 hover:bg-red-100/80 dark:hover:bg-red-950/50 transition-colors whitespace-nowrap shrink-0"
                            >
                              Remove
                            </button>
                          ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Card 2: CUSTOM PHRASES / Selected Dictionary Editor */}
      {activeMeta && (
        <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
          <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {activeMeta.id === 'custom_game' ? 'CUSTOM PHRASES' : activeMeta.name.toUpperCase()}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Ưu tiên #{activeMeta.priority} · {KIND_LABELS[activeMeta.kind]} ·{' '}
                  <span className="tabular-nums">{activeMeta.count.toLocaleString('vi-VN')}</span> entries
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Chế độ nhập file vào từ điển đang chọn"
                  value={importMode}
                  onChange={(e) => setImportMode(e.target.value as 'merge' | 'replace')}
                  className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                >
                  <option value="merge">Gộp thêm</option>
                  <option value="replace">Thay thế hết</option>
                </select>

                <button
                  type="button"
                  onClick={() => setShowPasteBox((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    showPasteBox
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  Dán nội dung
                </button>

                {BUILTIN_RESETTABLE.has(activeMeta.id) &&
                  (!confirmReset ? (
                    <button
                      type="button"
                      onClick={() => setConfirmReset(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Khôi phục mẫu
                    </button>
                  ) : (
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-xs">
                      <span className="text-amber-800 dark:text-amber-300">Ghi đè bản mẫu?</span>
                      <button
                        type="button"
                        onClick={() => void handleResetDict()}
                        className="font-semibold text-red-600 dark:text-red-400 hover:underline px-1"
                      >
                        Xác nhận
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmReset(false)}
                        className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 px-1"
                      >
                        Hủy
                      </button>
                    </div>
                  ))}
              </div>
            </div>

            {/* Search + Export .txt + Import .txt + Clear All Row */}
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={`Lọc ${activeMeta.id === 'custom_game' ? 'custom phrase' : activeMeta.name} · tra từ điển Hán ↔ Việt...`}
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <a
                href={`/api/dictionary/${activeMeta.id}/export`}
                download={`${activeMeta.id}.txt`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Export .txt
              </a>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".txt,.tsv,.json,text/plain,application/json"
                onChange={(e) => void handleFileUploadIntoSelected(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={importing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                {importing ? 'Đang nhập...' : 'Import .txt'}
              </button>

              {!confirmClearEntries ? (
                <button
                  type="button"
                  onClick={() => setConfirmClearEntries(true)}
                  disabled={activeMeta.count === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-red-200 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/30 text-red-600 dark:text-red-400 hover:bg-red-100/80 dark:hover:bg-red-950/50 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                >
                  Clear All
                </button>
              ) : (
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs whitespace-nowrap shrink-0">
                  <span className="text-red-700 dark:text-red-300">Xóa sạch?</span>
                  <button
                    type="button"
                    onClick={() => void handleClearEntries()}
                    className="font-semibold text-red-700 dark:text-red-300 hover:underline"
                  >
                    Xác nhận
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearEntries(false)}
                    className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Hủy
                  </button>
                </div>
              )}
            </div>

            {showPasteBox && (
              <form
                onSubmit={(e) => void handlePasteImport(e)}
                className="p-4 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-md space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="paste-dict-content" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Dán danh sách từ điển nhiều dòng vào {activeMeta.name} ({importMode === 'replace' ? 'Thay thế hết' : 'Gộp thêm'})
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowPasteBox(false)}
                    aria-label="Đóng khung dán từ điển"
                    className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <textarea
                  id="paste-dict-content"
                  rows={5}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={`Ví dụ QuickTranslator (.txt):\n成龙=Thành Long\n经验值=Điểm Kinh Nghiệm\n\nVí dụ TSV:\n暴击率\tTỷ Lệ Bạo Kích\t20\tNames.txt`}
                  className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPasteText('');
                      setShowPasteBox(false);
                    }}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={importing || !pasteText.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {importing ? 'Đang nhập...' : 'Nhập danh sách đã dán'}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Data Table (CHINESE | VIETNAMESE | ACTIONS) */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-950/30">
                  <th className="py-2.5 px-5 w-16 text-right tabular-nums">#</th>
                  <th className="py-2.5 px-5 w-1/3">CHINESE</th>
                  <th className="py-2.5 px-5">VIETNAMESE</th>
                  <th className="py-2.5 px-5 w-32 text-right">ACTIONS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {loading ? (
                  Array.from({ length: 4 }).map((_, idx) => (
                    <tr key={idx}>
                      <td className="py-3 px-5">
                        <div className="h-3.5 w-6 ml-auto bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
                      </td>
                      <td className="py-3 px-5">
                        <div className="h-3.5 w-28 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
                      </td>
                      <td className="py-3 px-5">
                        <div className="h-3.5 w-48 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
                      </td>
                      <td className="py-3 px-5">
                        <div className="h-3.5 w-14 ml-auto bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
                      </td>
                    </tr>
                  ))
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 px-5 text-center text-slate-500 dark:text-slate-400">
                      {search
                        ? `Không tìm thấy mục từ nào khớp với "${search}".`
                        : 'Chưa có cụm từ nào trong tầng từ điển này. Thêm mới ở bên dưới hoặc Import .txt.'}
                    </td>
                  </tr>
                ) : (
                  items.map((entry, idx) => {
                    const rowNum = (page - 1) * limit + idx + 1;
                    const isEditing = editingKey === entry.key;
                    return (
                      <tr
                        key={entry.key}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <td className="py-2.5 px-5 text-right text-slate-400 tabular-nums">
                          {rowNum}
                        </td>
                        <td className="py-2.5 px-5 font-mono text-slate-900 dark:text-slate-100">
                          {entry.key}
                        </td>
                        <td className="py-2.5 px-5 text-slate-700 dark:text-slate-300">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editingVal}
                              onChange={(e) => setEditingVal(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void handleSaveEdit(entry.key);
                                if (e.key === 'Escape') setEditingKey(null);
                              }}
                              autoFocus
                              className="w-full px-2.5 py-1 text-xs rounded border border-blue-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none"
                            />
                          ) : (
                            entry.value
                          )}
                        </td>
                        <td className="py-2.5 px-5 text-right whitespace-nowrap">
                          {isEditing ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleSaveEdit(entry.key)}
                                aria-label="Lưu sửa"
                                className="p-1 text-emerald-600 hover:text-emerald-700"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingKey(null)}
                                aria-label="Hủy sửa"
                                className="p-1 text-slate-400 hover:text-slate-600"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingKey(entry.key);
                                  setEditingVal(entry.value);
                                }}
                                aria-label={`Sửa ${entry.key}`}
                                className="p-1 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteEntry(entry.key)}
                                aria-label={`Xóa ${entry.key}`}
                                className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          {total > limit && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              <div className="tabular-nums">
                Hiển thị {items.length} / {total.toLocaleString('vi-VN')} kết quả
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="px-3 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Trang trước
                </button>
                <span className="tabular-nums">
                  Trang {page} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                  className="px-3 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Trang sau
                </button>
              </div>
            </div>
          )}

          {/* Bottom Quick-Add Bar (Chinese + Vietnamese + Add) */}
          <form
            onSubmit={(e) => void handleAddEntry(e)}
            className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 flex flex-wrap sm:flex-nowrap items-center gap-2"
          >
            <input
              type="text"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              placeholder={
                activeMeta.kind === 'luatnhan'
                  ? 'Chinese pattern (e.g. 在{0}里)'
                  : activeMeta.kind === 'ignored'
                    ? 'Cụm cần bỏ qua (e.g. 的 hoặc （未完待续）)'
                    : 'Chinese (e.g. 成龙)'
              }
              className="w-full sm:w-1/3 px-3 py-2 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <input
              type="text"
              value={activeMeta.kind === 'ignored' ? '(bỏ qua tự động)' : newValue}
              disabled={activeMeta.kind === 'ignored'}
              onChange={(e) => setNewValue(e.target.value)}
              placeholder={
                activeMeta.kind === 'luatnhan'
                  ? 'Vietnamese (e.g. trong {0})'
                  : 'Vietnamese (e.g. Thành Long)'
              }
              className="flex-1 min-w-[180px] px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button
              type="submit"
              disabled={submitting || !newKey.trim() || (activeMeta.kind !== 'ignored' && !newValue.trim())}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
