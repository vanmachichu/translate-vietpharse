import { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  FlaskConical,
  Gamepad2,
  Menu,
  Moon,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';
import { DictionaryView } from './components/DictionaryView';
import { GameConfigView } from './components/GameConfigView';
import { SandboxView } from './components/SandboxView';
import { SettingsLogsView } from './components/SettingsLogsView';
import type { ActiveTab, DictCounts, DictStatsSummary, DictionaryInfo, EngineSettings } from './types';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; icon: typeof FlaskConical }> = [
  { id: 'sandbox', label: 'Thử nghiệm GET', icon: FlaskConical },
  { id: 'game-config', label: 'Cấu hình Game', icon: Gamepad2 },
  { id: 'dictionary', label: 'Từ điển & Ưu tiên', icon: BookOpen },
  { id: 'settings', label: 'Bộ dịch & Nhật ký', icon: SlidersHorizontal },
];

const DEFAULT_COUNTS: DictCounts = {
  names: 0,
  vietphrase: 0,
  hanviet: 0,
  luatnhan: 0,
};

const DEFAULT_SETTINGS: EngineSettings = {
  mode: 'vp',
  multiMeaningPolicy: 'first',
  preserveGameTags: true,
  capitalizeSentences: true,
  removeParticles: true,
  defaultResponseFormat: 'text',
  thuatToanNhan: 2,
  convertTradToSimp: true,
};

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('sandbox');
  const [counts, setCounts] = useState<DictCounts>(DEFAULT_COUNTS);
  const [statsSummary, setStatsSummary] = useState<DictStatsSummary>({ total: 0, phienam: 0, custom: 0 });
  const [dictionaries, setDictionaries] = useState<DictionaryInfo[]>([]);
  const [settings, setSettings] = useState<EngineSettings>(DEFAULT_SETTINGS);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [copiedEndpoint, setCopiedEndpoint] = useState(false);
  const [darkMode, setDarkMode] = useState(false);

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const fetchStats = async () => {
    try {
      const res = await fetch('/api/stats');
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok: boolean;
        counts: DictCounts;
        summary?: DictStatsSummary;
        dictionaries: DictionaryInfo[];
        settings: EngineSettings;
      };
      if (data.ok) {
        setCounts(data.counts);
        setDictionaries(data.dictionaries ?? []);
        if (data.summary) {
          setStatsSummary(data.summary);
        }
        setSettings(data.settings);
      }
    } catch {
      // Backend will retry on next action
    }
  };

  useEffect(() => {
    void fetchStats();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  const handleCopyPrimaryEndpoint = async () => {
    await navigator.clipboard.writeText(`${baseUrl}/translate`);
    setCopiedEndpoint(true);
    setTimeout(() => setCopiedEndpoint(false), 1800);
  };

  const activeLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Thử nghiệm GET';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Left Sidebar (256px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            VietPhrase Gate
          </span>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Đóng menu"
            className="lg:hidden p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Điều hướng chính">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <button
            type="button"
            onClick={() => setDarkMode((prev) => !prev)}
            className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <span className="whitespace-nowrap">{darkMode ? 'Chế độ tối' : 'Chế độ sáng'}</span>
            {darkMode ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on left, 1 primary action on right */}
        <header className="h-14 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Mở menu"
              className="lg:hidden p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline whitespace-nowrap">
                Backend VietPhrase
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeLabel}
              </h1>
            </div>
          </div>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyPrimaryEndpoint()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {copiedEndpoint ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedEndpoint ? 'Đã sao chép URL' : 'Sao chép Endpoint GET'}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
          {activeTab === 'sandbox' && (
            <SandboxView
              baseUrl={baseUrl}
              counts={counts}
              dictionaries={dictionaries}
              defaultMode={settings.mode}
              onDictionaryChanged={() => void fetchStats()}
            />
          )}
          {activeTab === 'game-config' && <GameConfigView baseUrl={baseUrl} />}
          {activeTab === 'dictionary' && (
            <DictionaryView
              dictionaries={dictionaries}
              statsSummary={statsSummary}
              onDictionariesUpdated={(next, nextSummary) => {
                setDictionaries(next);
                if (nextSummary) setStatsSummary(nextSummary);
                void fetchStats();
              }}
              onDictionaryChanged={() => void fetchStats()}
            />
          )}
          {activeTab === 'settings' && (
            <SettingsLogsView
              settings={settings}
              onSettingsSaved={(next) => setSettings(next)}
            />
          )}
        </main>
      </div>
    </div>
  );
}
