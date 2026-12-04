export type DictType = 'names' | 'vietphrase' | 'hanviet' | 'luatnhan' | 'ignored';
export type TranslateMode = 'vp' | 'vp_bracket' | 'hv';
export type SegmentLayer = 'names' | 'luatnhan' | 'vietphrase' | 'hanviet' | 'ignored' | 'tag' | 'punct' | 'raw';

export interface DictionaryInfo {
  id: string;
  name: string;
  kind: DictType;
  filename: string;
  enabled: boolean;
  priority: number;
  builtin: boolean;
  importedFile?: boolean;
  importedAt?: string;
  description: string;
  count: number;
}

export interface DictStatsSummary {
  total: number;
  phienam: number;
  custom: number;
}

export interface EngineSettings {
  mode: TranslateMode;
  multiMeaningPolicy: 'first' | 'slash';
  preserveGameTags: boolean;
  capitalizeSentences: boolean;
  removeParticles: boolean;
  defaultResponseFormat: 'text' | 'json';
  thuatToanNhan: 0 | 1 | 2 | 3;
  convertTradToSimp: boolean;
}

export interface TranslatedSegment {
  source: string;
  target: string;
  layer: SegmentLayer;
  dictId?: string;
  dictName?: string;
}

export interface TranslationResult {
  original: string;
  translated: string;
  mode: TranslateMode;
  durationMs: number;
  cacheHit?: boolean;
  stats: {
    namesHits: number;
    luatNhanHits: number;
    vpHits: number;
    hvHits: number;
    tagHits: number;
  };
  segments: TranslatedSegment[];
}

export interface DictEntry {
  key: string;
  value: string;
}

export interface RequestLogEntry {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  format: 'text' | 'json' | 'google';
  mode: TranslateMode;
  sourcePreview: string;
  translatedPreview: string;
  durationMs: number;
}

export type DictCounts = Record<string, number>;
export type ActiveTab = 'sandbox' | 'game-config' | 'dictionary' | 'settings';
