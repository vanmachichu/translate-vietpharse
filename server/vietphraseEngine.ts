import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CUSTOM_GAME_TEXT,
  DEFAULT_HANVIET_TEXT,
  DEFAULT_LUAT_NHAN_TEXT,
  DEFAULT_NAMES_TEXT,
  DEFAULT_SETTINGS,
  DEFAULT_VIETPHRASE_TEXT,
  TRAD_TO_SIMP_PAIRS,
} from './defaultDictionaries.ts';
import type { EngineSettings } from './defaultDictionaries.ts';

export type DictKind = 'names' | 'vietphrase' | 'hanviet' | 'luatnhan' | 'ignored';
export type TranslateMode = 'vp' | 'vp_bracket' | 'hv';
export type SegmentLayer = 'names' | 'luatnhan' | 'vietphrase' | 'hanviet' | 'ignored' | 'tag' | 'punct' | 'raw';

export interface DictionaryMeta {
  id: string;
  name: string;
  kind: DictKind;
  filename: string;
  enabled: boolean;
  priority: number;
  builtin: boolean;
  importedFile?: boolean;
  importedAt?: string;
  description: string;
}

export interface DictionaryInfo extends DictionaryMeta {
  count: number;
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
  cacheHit: boolean;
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

interface LuatNhanRule {
  key: string;
  value: string;
  prefix: string;
  suffix: string;
  score: number;
}

interface LoadedDictionary {
  meta: DictionaryMeta;
  map: Map<string, string>;
  lookupMap: Map<string, string>;
  maxLenByFirstChar: Map<string, number>;
  luatNhanRules: LuatNhanRule[];
  luatNhanByPrefixChar: Map<string, LuatNhanRule[]>;
  luatNhanSuffixOnly: LuatNhanRule[];
  ignoredMultiTokens: string[];
}

export type DetectedImportFormat = 'json' | 'tsv' | 'quality_overrides' | 'quicktranslator';

const DEFAULT_PIPELINE_METAS: DictionaryMeta[] = [
  {
    id: 'custom_game',
    name: 'Thuật ngữ Game & UI',
    kind: 'names',
    filename: 'custom_game.txt',
    enabled: true,
    priority: 1,
    builtin: false,
    description: 'Từ điển tùy biến cho menu, thông báo và thuật ngữ riêng của game.',
  },
  {
    id: 'names',
    name: 'Names (Tên riêng)',
    kind: 'names',
    filename: 'names.txt',
    enabled: true,
    priority: 2,
    builtin: true,
    description: 'Tên nhân vật, địa danh, kỹ năng và chỉ số RPG.',
  },
  {
    id: 'luatnhan',
    name: 'Luật Nhân (Mẫu {0})',
    kind: 'luatnhan',
    filename: 'luatnhan.txt',
    enabled: true,
    priority: 3,
    builtin: true,
    description: 'Quy tắc biến đổi cụm từ chứa biến {0}.',
  },
  {
    id: 'vietphrase',
    name: 'VietPhrase',
    kind: 'vietphrase',
    filename: 'vietphrase.txt',
    enabled: true,
    priority: 4,
    builtin: true,
    description: 'Từ điển cụm từ và ngữ nghĩa tiếng Trung - Việt chuẩn.',
  },
  {
    id: 'hanviet',
    name: 'Hán Việt (Đơn tự)',
    kind: 'hanviet',
    filename: 'hanviet.txt',
    enabled: true,
    priority: 5,
    builtin: true,
    description: 'Phiên âm Hán Việt từng chữ khi các từ điển trên không khớp.',
  },
];

const PUNCT_MAP: Record<string, string> = {
  '，': ', ',
  '。': '. ',
  '！': '! ',
  '？': '? ',
  '；': '; ',
  '：': ': ',
  '、': ', ',
  '“': '"',
  '”': '"',
  '‘': "'",
  '’': "'",
  '「': '"',
  '」': '"',
  '『': '"',
  '』': '"',
  '【': '[',
  '】': ']',
  '（': '(',
  '）': ')',
  '《': '"',
  '》': '"',
  '…': '...',
  '—': ' - ',
  '～': '~',
  '·': ' · ',
  '　': ' ',
};

const CJK_CHAR_REGEX = /[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/;
const TOKENIZER_REGEX =
  /(\\[A-Za-z]+\[\d+\]|\\[nrt\\"']|<\/?[a-zA-Z][a-zA-Z0-9_-]*(?:=[^>]*)?>|\{[a-zA-Z0-9_.:-]+\}|\[[a-zA-Z0-9_/#=-]+\]|%(?:\d+\$)?[sdifuxXeEgGc%]|(?:[0-9０-９]+(?=[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF])|[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF])[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF0-9０-９]*|[，。！？；：“”‘’「」『』【】（）《》、…—～·　])/g;
const GAME_TAG_REGEX =
  /^(\\[A-Za-z]+\[\d+\]|\\[nrt\\"']|<\/?[a-zA-Z][a-zA-Z0-9_-]*(?:=[^>]*)?>|\{[a-zA-Z0-9_.:-]+\}|\[[a-zA-Z0-9_/#=-]+\]|%(?:\d+\$)?[sdifuxXeEgGc%])$/;

const SAFE_ID_REGEX = /^[a-z0-9_-]{1,48}$/;
const MAX_CACHE_ENTRIES = 15000;
const MAX_CUSTOM_DICTIONARIES = 60;

const PRONOUNS_LIST =
  '你自己\t大家伙儿\t同学们\t大伙儿\t老师们\t自个儿\t他人\t他们\t你们\t别人\t同学\t咱们\t她们\t它们\t您们\t我们\t旁人\t老师\t自己\t诸位\t他\t你\t咱\t她\t它\t您\t我\t朕'.split(
    '\t',
  );
const PRONOUN_SET = new Set(PRONOUNS_LIST);
const PRONOUNS_BY_LEN_DESC = [...PRONOUNS_LIST].sort((a, b) => b.length - a.length);
const NUMERIC_CAPTURE_REGEX = /^[0-9０-９一二三四五六七八九十百千万亿兆零两〇廿卅]+$/;
const NUMERIC_PREFIX_REGEX = /^[0-9０-９一二三四五六七八九十百千万亿兆零两〇廿卅]+/;

const TRAD_SIMP_MAP = new Map<string, string>();
{
  const chars = Array.from(TRAD_TO_SIMP_PAIRS);
  for (let i = 0; i + 1 < chars.length; i += 2) {
    const trad = chars[i];
    const simp = chars[i + 1];
    if (trad && simp && trad !== simp) {
      TRAD_SIMP_MAP.set(trad, simp);
    }
  }
}

function convertStringToSimplified(text: string): string {
  let out = '';
  for (const ch of text) {
    if (ch === '么') {
      out += ch;
    } else {
      out += TRAD_SIMP_MAP.get(ch) ?? ch;
    }
  }
  return out;
}

const SEEDER_DECODER_VERSION = 3;

function decodeBufferSmart(buf: Buffer): string {
  if (buf.length === 0) return '';

  // UTF-16LE BOM (FF FE)
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }

  // UTF-16BE BOM (FE FF)
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }

  // UTF-8 BOM (EF BB BF)
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }

  // BOM-less UTF-16 heuristic (e.g. Windows Unicode exported without BOM)
  const sampleEnd = Math.min(buf.length - (buf.length % 2), 4096);
  let oddZero = 0;
  let evenZero = 0;
  for (let i = 0; i < sampleEnd; i += 2) {
    if (buf[i + 1] === 0 && buf[i] !== 0) oddZero++;
    if (buf[i] === 0 && buf[i + 1] !== 0) evenZero++;
  }
  if (oddZero >= 2 && oddZero > evenZero * 3) {
    return buf.toString('utf16le');
  }
  if (evenZero >= 2 && evenZero > oddZero * 3 && buf.length % 2 === 0) {
    const swapped = Buffer.from(buf);
    swapped.swap16();
    return swapped.toString('utf16le');
  }

  return buf.toString('utf8');
}

export class VietPhraseEngine {
  private readonly dataDir: string;
  private readonly seedDir: string;
  private metas: DictionaryMeta[] = [];
  private loaded = new Map<string, LoadedDictionary>();
  private settings: EngineSettings = { ...DEFAULT_SETTINGS };
  private requestLogs: RequestLogEntry[] = [];
  private translationCache = new Map<string, TranslationResult>();

  constructor(baseDir = process.cwd()) {
    this.dataDir = path.resolve(baseDir, 'data');
    this.seedDir = path.resolve(baseDir, 'dictionaries');
    this.ensureInitialized();
    this.reloadAll();
  }

  private resolveDataPath(filename: string): string {
    const cleanName = path.basename(filename);
    if (!cleanName || cleanName !== filename) {
      throw new Error('Tên file từ điển không hợp lệ');
    }
    const resolved = path.resolve(this.dataDir, cleanName);
    if (!resolved.startsWith(this.dataDir + path.sep)) {
      throw new Error('Đường dẫn từ điển không hợp lệ');
    }
    return resolved;
  }

  private ensureInitialized(): void {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
    if (!fs.existsSync(this.seedDir)) {
      try {
        fs.mkdirSync(this.seedDir, { recursive: true });
      } catch {
        // Ignore if seed directory cannot be created
      }
    }

    const seedFiles: Array<[string, string]> = [
      ['custom_game.txt', DEFAULT_CUSTOM_GAME_TEXT],
      ['names.txt', DEFAULT_NAMES_TEXT],
      ['vietphrase.txt', DEFAULT_VIETPHRASE_TEXT],
      ['hanviet.txt', DEFAULT_HANVIET_TEXT],
      ['luatnhan.txt', DEFAULT_LUAT_NHAN_TEXT],
    ];

    for (const [filename, content] of seedFiles) {
      const target = this.resolveDataPath(filename);
      if (!fs.existsSync(target)) {
        fs.writeFileSync(target, content, 'utf8');
      }
    }

    const registryPath = this.resolveDataPath('dictionaries.json');
    if (!fs.existsSync(registryPath)) {
      fs.writeFileSync(registryPath, JSON.stringify(DEFAULT_PIPELINE_METAS, null, 2), 'utf8');
    }

    const settingsPath = this.resolveDataPath('settings.json');
    if (!fs.existsSync(settingsPath)) {
      fs.writeFileSync(settingsPath, JSON.stringify(DEFAULT_SETTINGS, null, 2), 'utf8');
    }
  }

  private clearCache(): void {
    this.translationCache.clear();
  }

  public reloadAll(): void {
    this.loadRegistry();
    this.loaded.clear();
    for (const meta of this.metas) {
      this.loaded.set(meta.id, this.loadDictionaryFromDisk(meta));
    }
    this.loadSettings();
    this.migrateLegacyIgnoredPhrases();
    this.syncSeedDirectory();
    this.clearCache();
  }

  private migrateLegacyIgnoredPhrases(): void {
    const legacyPath = this.resolveDataPath('ignored_phrases.txt');
    if (!fs.existsSync(legacyPath)) return;

    try {
      const content = decodeBufferSmart(fs.readFileSync(legacyPath));
      if (content.trim() && !this.metas.some((m) => m.kind === 'ignored')) {
        this.importFileAsLayer({
          fileName: 'IgnoredChinesePhrases.txt',
          content,
          kind: 'ignored',
        });
      }
      fs.unlinkSync(legacyPath);
    } catch {
      // Keep legacy file if migration fails
    }
  }

  private syncSeedDirectory(): void {
    if (!fs.existsSync(this.seedDir)) return;

    const trackerPath = this.resolveDataPath('seeded_files.json');
    let seeded: Record<string, number> = {};
    let changed = false;
    try {
      if (fs.existsSync(trackerPath)) {
        const parsed = JSON.parse(fs.readFileSync(trackerPath, 'utf8')) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          seeded = { ...(parsed as Record<string, number>) };
        }
      }
    } catch {
      seeded = {};
    }

    if (seeded.__decoderVersion !== SEEDER_DECODER_VERSION) {
      seeded = { __decoderVersion: SEEDER_DECODER_VERSION };
      changed = true;
    }

    const entries = fs
      .readdirSync(this.seedDir)
      .filter((name) => /\.(txt|tsv|json)$/i.test(name) && !name.startsWith('.'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    const presentSet = new Set(entries);
    for (const existingName of Object.keys(seeded)) {
      if (existingName === '__decoderVersion') continue;
      if (!presentSet.has(existingName)) {
        delete seeded[existingName];
        changed = true;
      }
    }

    for (const fileName of entries) {
      const cleanName = path.basename(fileName);
      if (!cleanName || cleanName !== fileName) continue;
      const fullPath = path.resolve(this.seedDir, cleanName);
      if (!fullPath.startsWith(this.seedDir + path.sep)) continue;

      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        if (seeded[cleanName] === stat.mtimeMs) continue;

        const content = decodeBufferSmart(fs.readFileSync(fullPath));
        if (content.trim()) {
          this.importFileAsLayer({ fileName: cleanName, content });
        }
        seeded[cleanName] = stat.mtimeMs;
        changed = true;
      } catch (err) {
        console.warn(`Failed to auto-seed dictionary "${cleanName}":`, err);
      }
    }

    if (changed) {
      fs.writeFileSync(trackerPath, JSON.stringify(seeded, null, 2), 'utf8');
    }
  }

  private loadRegistry(): void {
    const registryPath = this.resolveDataPath('dictionaries.json');
    try {
      const raw = fs.readFileSync(registryPath, 'utf8');
      const parsed = JSON.parse(raw) as DictionaryMeta[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const cleaned = parsed
          .filter(
            (m) =>
              m &&
              typeof m.id === 'string' &&
              SAFE_ID_REGEX.test(m.id) &&
              typeof m.filename === 'string' &&
              (m.kind === 'names' ||
                m.kind === 'vietphrase' ||
                m.kind === 'hanviet' ||
                m.kind === 'luatnhan' ||
                m.kind === 'ignored'),
          )
          .sort((a, b) => a.priority - b.priority)
          .map((m, idx) => ({
            ...m,
            priority: idx + 1,
            enabled: m.enabled !== false,
          }));
        if (cleaned.length > 0) {
          this.metas = cleaned;
          return;
        }
      }
    } catch {
      // Fallback to defaults below
    }
    this.metas = DEFAULT_PIPELINE_METAS.map((m) => ({ ...m }));
    this.persistRegistry();
  }

  private persistRegistry(): void {
    this.metas.sort((a, b) => a.priority - b.priority);
    this.metas.forEach((m, idx) => {
      m.priority = idx + 1;
    });
    fs.writeFileSync(
      this.resolveDataPath('dictionaries.json'),
      JSON.stringify(this.metas, null, 2),
      'utf8',
    );
  }

  private extractCleanMeaning(raw: string, kind: DictKind): string {
    let val = raw.trim();
    if (!val) return '';

    if (kind === 'luatnhan') {
      const commentIdx = val.indexOf('//');
      if (commentIdx !== -1) {
        val = val.slice(0, commentIdx).trim();
      }
      val = val.replace(/\*+$/, '').trim();
      if (val.includes('|')) {
        val = val.replace(/\s*\|\s*/g, '/');
      }
      return val;
    }

    // Extended QuickTranslator / LacViet format: ✚[pinyin] Hán Việt: ...\t1. meaning1; meaning2
    if (val.includes('\u271A[') || val.includes('+[')) {
      const t1Idx = val.search(/(?:\\t|\t)1\./);
      if (t1Idx !== -1) {
        const after = val.slice(t1Idx).replace(/^(?:\\t|\t)1\./, '').trim();
        const endIdx = after.search(/\\n|\n|\/\//);
        let meat = endIdx !== -1 ? after.slice(0, endIdx) : after;
        const semiIdx = meat.indexOf(';');
        if (semiIdx !== -1) meat = meat.slice(0, semiIdx);
        meat = meat.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
        if (meat) return meat;
      }

      const hvIdx = val.indexOf('Hán Việt:');
      if (hvIdx !== -1) {
        let hvVal = val.slice(hvIdx + 9).trim();
        const hvEnd = hvVal.search(/\\[nt]|[\n\t]|\/\//);
        if (hvEnd !== -1) hvVal = hvVal.slice(0, hvEnd);
        hvVal = hvVal.split(/[;；]/)[0]?.trim() ?? '';
        const parts = hvVal.split(/\s+/);
        let capIdx = 0;
        while (capIdx < parts.length && /^[A-ZÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]+$/.test(parts[capIdx])) {
          capIdx++;
        }
        if (capIdx > 0 && capIdx < parts.length) {
          hvVal = parts.slice(capIdx).join(' ').trim();
        }
        if (hvVal) return hvVal;
      }

      let stripped = val.replace(/[\u271A+]\s*\[[^\]]*\]\s*/g, '');
      stripped = stripped.replace(/Hán Việt:\s*\S+\s*/g, '').replace(/\\[nt]|[\n\t]/g, ' ').trim();
      const semi2 = stripped.indexOf(';');
      if (semi2 !== -1) stripped = stripped.slice(0, semi2).trim();
      stripped = stripped.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
      if (stripped) return stripped;
    }

    const dslashIdx = val.indexOf('//');
    if (dslashIdx !== -1) {
      val = val.slice(0, dslashIdx).trim();
    }
    if (val.includes('|')) {
      val = val.replace(/\s*\|\s*/g, '/');
    }
    return val.trim();
  }

  private parseLine(line: string, kind: DictKind = 'vietphrase'): [string, string] | null {
    const trimmed = line.replace(/^\uFEFF/, '').trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      return null;
    }

    if (kind === 'ignored') {
      let key = trimmed;
      if (key.endsWith('=(bỏ qua)')) {
        key = key.slice(0, -9).trim();
      } else if (key.endsWith('=')) {
        key = key.slice(0, -1).trim();
      }
      const tabIdx = key.indexOf('\t');
      if (tabIdx > 0) {
        const suffix = key.slice(tabIdx + 1).trim().toLowerCase();
        if (!suffix || suffix === '(bỏ qua)' || suffix === 'ignored' || suffix === 'ignore') {
          key = key.slice(0, tabIdx).trim();
        }
      }
      if (!key) return null;
      return [key, '(bỏ qua)'];
    }

    const eqIdx = trimmed.indexOf('=');
    const tabIdx = trimmed.indexOf('\t');

    // Key=Value or QualityOverrides (Key=Value\tPriority)
    if (eqIdx > 0 && (tabIdx === -1 || eqIdx < tabIdx)) {
      const key = trimmed.slice(0, eqIdx).trim();
      let rest = trimmed.slice(eqIdx + 1).trim();
      const lastTab = rest.lastIndexOf('\t');
      if (lastTab !== -1) {
        const maybePri = rest.slice(lastTab + 1).trim();
        if (/^\d+$/.test(maybePri)) {
          rest = rest.slice(0, lastTab).trim();
        }
      }
      const cleaned = this.extractCleanMeaning(rest, kind);
      if (!key || !cleaned) return null;
      return [key, cleaned];
    }

    // TSV format: key\tvalue[\tpriority\tsource]
    if (tabIdx > 0) {
      const cols = trimmed.split('\t');
      const key = cols[0]?.trim() ?? '';
      const rawVal = cols[1]?.trim() ?? '';
      const cleaned = this.extractCleanMeaning(rawVal, kind);
      if (!key || !cleaned) return null;
      return [key, cleaned];
    }

    return null;
  }

  private parseImportedIntoMap(
    rawText: string,
    kind: DictKind,
    targetMap: Map<string, string>,
  ): { imported: number; format: DetectedImportFormat } {
    const cleanedText = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
    const trimmed = cleanedText.trim();
    let imported = 0;

    if (kind === 'ignored' && trimmed.startsWith('[')) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new Error('File JSON không hợp lệ, vui lòng kiểm tra lại cú pháp.');
      }
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item !== 'string') continue;
          const cleanKey = item.trim();
          if (!cleanKey) continue;
          targetMap.set(cleanKey, '(bỏ qua)');
          imported++;
        }
        return { imported, format: 'json' };
      }
    }

    if (trimmed.startsWith('{')) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new Error('File JSON không hợp lệ, vui lòng kiểm tra lại cú pháp.');
      }

      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('JSON từ điển phải là object dạng { "từ": "nghĩa" } hoặc { "phienam": { ... } }.');
      }

      const obj = parsed as Record<string, unknown>;
      const sourceObj =
        obj.phienam && typeof obj.phienam === 'object' && !Array.isArray(obj.phienam)
          ? (obj.phienam as Record<string, unknown>)
          : obj;

      for (const [k, v] of Object.entries(sourceObj)) {
        if (typeof v !== 'string') continue;
        const cleanKey = k.trim();
        if (!cleanKey) continue;
        if (kind === 'ignored') {
          targetMap.set(cleanKey, '(bỏ qua)');
          imported++;
          continue;
        }
        const cleanVal = this.extractCleanMeaning(v, kind);
        if (!cleanVal) continue;
        if (kind === 'luatnhan' && !cleanKey.includes('{0}')) continue;
        targetMap.set(cleanKey, cleanVal);
        imported++;
      }

      return { imported, format: 'json' };
    }

    let tsvCount = 0;
    let overrideCount = 0;
    let qtCount = 0;

    let pos = 0;
    const len = cleanedText.length;
    while (pos < len) {
      let nl = cleanedText.indexOf('\n', pos);
      if (nl === -1) nl = len;
      const lineTrimmed = cleanedText.slice(pos, nl).trim();
      pos = nl + 1;

      if (!lineTrimmed || lineTrimmed.startsWith('#') || lineTrimmed.startsWith('//')) continue;

      const eqIdx = lineTrimmed.indexOf('=');
      const tabIdx = lineTrimmed.indexOf('\t');
      if (eqIdx > 0 && (tabIdx === -1 || eqIdx < tabIdx)) {
        const rest = lineTrimmed.slice(eqIdx + 1);
        const lastTab = rest.lastIndexOf('\t');
        if (lastTab !== -1 && /^\d+$/.test(rest.slice(lastTab + 1).trim())) {
          overrideCount++;
        } else {
          qtCount++;
        }
      } else if (tabIdx > 0) {
        tsvCount++;
      }

      const parsed = this.parseLine(lineTrimmed, kind);
      if (!parsed) continue;
      const [key, value] = parsed;
      if (kind === 'luatnhan' && (!key.includes('{0}') || key.includes('{1}'))) continue;
      targetMap.set(key, value);
      imported++;
    }

    const format: DetectedImportFormat =
      tsvCount > qtCount && tsvCount >= overrideCount
        ? 'tsv'
        : overrideCount > 0 && overrideCount >= qtCount
          ? 'quality_overrides'
          : 'quicktranslator';

    return { imported, format };
  }

  private addLookupKey(dict: LoadedDictionary, key: string, value: string, allowOverwrite: boolean): void {
    if (!allowOverwrite && dict.lookupMap.has(key)) {
      return;
    }
    dict.lookupMap.set(key, value);
    if (dict.meta.kind !== 'hanviet' && key.length > 0) {
      const firstChar = key[0];
      const prevMax = dict.maxLenByFirstChar.get(firstChar) ?? 0;
      if (key.length > prevMax) {
        dict.maxLenByFirstChar.set(firstChar, key.length);
      }
    }
  }

  private addLuatNhanRule(dict: LoadedDictionary, key: string, value: string): void {
    const placeholderIdx = key.indexOf('{0}');
    if (placeholderIdx === -1) return;
    const prefix = key.slice(0, placeholderIdx);
    const suffix = key.slice(placeholderIdx + 3);
    if (!prefix && !suffix) return;
    dict.luatNhanRules.push({
      key,
      value,
      prefix,
      suffix,
      score: prefix.length * 10 + suffix.length * 10 + (prefix && suffix ? 5 : 0),
    });
  }

  private rebuildRuntimeIndex(dict: LoadedDictionary): void {
    dict.lookupMap.clear();
    dict.maxLenByFirstChar.clear();
    dict.luatNhanRules = [];
    dict.luatNhanByPrefixChar.clear();
    dict.luatNhanSuffixOnly = [];
    dict.ignoredMultiTokens = [];

    if (dict.meta.kind === 'luatnhan') {
      for (const [key, value] of dict.map.entries()) {
        if (!key.includes('{0}') || key.includes('{1}')) continue;
        this.addLuatNhanRule(dict, key, value);
        const simpKey = convertStringToSimplified(key);
        if (simpKey !== key) {
          this.addLuatNhanRule(dict, simpKey, value);
        }
      }

      const dedup = new Map<string, LuatNhanRule>();
      for (const rule of dict.luatNhanRules) {
        if (!dedup.has(rule.key)) {
          dedup.set(rule.key, rule);
        }
      }
      dict.luatNhanRules = Array.from(dedup.values()).sort((a, b) => b.score - a.score);
      for (const rule of dict.luatNhanRules) {
        if (rule.prefix.length > 0) {
          const ch = rule.prefix[0];
          const bucket = dict.luatNhanByPrefixChar.get(ch) ?? [];
          bucket.push(rule);
          dict.luatNhanByPrefixChar.set(ch, bucket);
        } else {
          dict.luatNhanSuffixOnly.push(rule);
        }
      }
      return;
    }

    if (dict.meta.kind === 'ignored') {
      const multiSet = new Set<string>();
      for (const [key, value] of dict.map.entries()) {
        const isPureCjkRun = /^[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF0-9０-９]+$/.test(key) && CJK_CHAR_REGEX.test(key);
        if (isPureCjkRun) {
          this.addLookupKey(dict, key, value, true);
          const simpKey = convertStringToSimplified(key);
          if (simpKey !== key) {
            this.addLookupKey(dict, simpKey, value, false);
          }
        } else {
          multiSet.add(key);
          const simpKey = convertStringToSimplified(key);
          if (simpKey !== key) {
            multiSet.add(simpKey);
          }
        }
      }
      dict.ignoredMultiTokens = Array.from(multiSet).sort((a, b) => b.length - a.length);
      return;
    }

    for (const [key, value] of dict.map.entries()) {
      this.addLookupKey(dict, key, value, true);
      const simpKey = convertStringToSimplified(key);
      if (simpKey !== key) {
        this.addLookupKey(dict, simpKey, value, false);
      }
    }
  }

  private loadDictionaryFromDisk(meta: DictionaryMeta): LoadedDictionary {
    const dict: LoadedDictionary = {
      meta,
      map: new Map(),
      lookupMap: new Map(),
      maxLenByFirstChar: new Map(),
      luatNhanRules: [],
      luatNhanByPrefixChar: new Map(),
      luatNhanSuffixOnly: [],
      ignoredMultiTokens: [],
    };

    const filePath = this.resolveDataPath(meta.filename);
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, '', 'utf8');
      return dict;
    }

    const raw = decodeBufferSmart(fs.readFileSync(filePath));
    let pos = 0;
    const len = raw.length;
    while (pos < len) {
      let nl = raw.indexOf('\n', pos);
      if (nl === -1) nl = len;
      const line = raw.slice(pos, nl);
      pos = nl + 1;

      const parsed = this.parseLine(line, meta.kind);
      if (!parsed) continue;
      const [key, value] = parsed;
      if (meta.kind === 'luatnhan' && !key.includes('{0}')) continue;
      dict.map.set(key, value);
    }

    this.rebuildRuntimeIndex(dict);
    return dict;
  }

  private parseThuatToanNhan(raw: unknown): 0 | 1 | 2 | 3 | undefined {
    if (raw === 0 || raw === 1 || raw === 2 || raw === 3) {
      return raw;
    }
    return undefined;
  }

  private loadSettings(): void {
    try {
      const raw = fs.readFileSync(this.resolveDataPath('settings.json'), 'utf8');
      const parsed = JSON.parse(raw) as Partial<EngineSettings>;
      this.settings = {
        mode: parsed.mode === 'vp_bracket' || parsed.mode === 'hv' ? parsed.mode : 'vp',
        multiMeaningPolicy: parsed.multiMeaningPolicy === 'slash' ? 'slash' : 'first',
        preserveGameTags: parsed.preserveGameTags !== false,
        capitalizeSentences: parsed.capitalizeSentences !== false,
        removeParticles: parsed.removeParticles !== false,
        defaultResponseFormat: parsed.defaultResponseFormat === 'json' ? 'json' : 'text',
        thuatToanNhan: this.parseThuatToanNhan(parsed.thuatToanNhan) ?? DEFAULT_SETTINGS.thuatToanNhan,
        convertTradToSimp: parsed.convertTradToSimp !== false,
      };
    } catch {
      this.settings = { ...DEFAULT_SETTINGS };
    }
  }

  public getSettings(): EngineSettings {
    return { ...this.settings };
  }

  public updateSettings(partial: Partial<EngineSettings>): EngineSettings {
    const next: EngineSettings = {
      mode:
        partial.mode === 'vp' || partial.mode === 'vp_bracket' || partial.mode === 'hv'
          ? partial.mode
          : this.settings.mode,
      multiMeaningPolicy:
        partial.multiMeaningPolicy === 'first' || partial.multiMeaningPolicy === 'slash'
          ? partial.multiMeaningPolicy
          : this.settings.multiMeaningPolicy,
      preserveGameTags:
        typeof partial.preserveGameTags === 'boolean'
          ? partial.preserveGameTags
          : this.settings.preserveGameTags,
      capitalizeSentences:
        typeof partial.capitalizeSentences === 'boolean'
          ? partial.capitalizeSentences
          : this.settings.capitalizeSentences,
      removeParticles:
        typeof partial.removeParticles === 'boolean'
          ? partial.removeParticles
          : this.settings.removeParticles,
      defaultResponseFormat:
        partial.defaultResponseFormat === 'text' || partial.defaultResponseFormat === 'json'
          ? partial.defaultResponseFormat
          : this.settings.defaultResponseFormat,
      thuatToanNhan: this.parseThuatToanNhan(partial.thuatToanNhan) ?? this.settings.thuatToanNhan,
      convertTradToSimp:
        typeof partial.convertTradToSimp === 'boolean'
          ? partial.convertTradToSimp
          : this.settings.convertTradToSimp,
    };
    this.settings = next;
    fs.writeFileSync(this.resolveDataPath('settings.json'), JSON.stringify(next, null, 2), 'utf8');
    this.clearCache();
    return { ...this.settings };
  }

  public hasDictionary(id: string): boolean {
    return SAFE_ID_REGEX.test(id) && this.loaded.has(id);
  }

  public listDictionaries(): DictionaryInfo[] {
    return this.metas.map((meta) => {
      const dict = this.loaded.get(meta.id);
      return {
        ...meta,
        count: dict ? dict.map.size : 0,
      };
    });
  }

  public getStatsSummary(): { total: number; phienam: number; custom: number } {
    let total = 0;
    let phienam = 0;
    let custom = 0;
    for (const meta of this.metas) {
      const size = this.loaded.get(meta.id)?.map.size ?? 0;
      if (meta.id === 'custom_game') {
        custom = size;
      }
      if (!meta.enabled) continue;
      total += size;
      if (meta.kind === 'hanviet') {
        phienam += size;
      }
    }
    return { total, phienam, custom };
  }

  public getDictionaryCounts(): Record<string, number> {
    const result: Record<string, number> = {
      names: this.loaded.get('names')?.map.size ?? 0,
      vietphrase: this.loaded.get('vietphrase')?.map.size ?? 0,
      hanviet: this.loaded.get('hanviet')?.map.size ?? 0,
      luatnhan: this.loaded.get('luatnhan')?.map.size ?? 0,
    };
    for (const meta of this.metas) {
      result[meta.id] = this.loaded.get(meta.id)?.map.size ?? 0;
    }
    return result;
  }

  private detectKindForFile(displayName: string, content: string): DictKind {
    const lower = displayName.toLowerCase();
    if (/^ignored|ignoredphrase|ignoredchinese/.test(lower)) return 'ignored';
    if (/phienam|hanviet/.test(lower)) return 'hanviet';
    if (/luatnhan/.test(lower)) return 'luatnhan';
    if (/names|qualityoverride|override|pronoun/.test(lower)) return 'names';
    if (/vietphrase|vphrase|^vp(?:[_ .-]|$)/.test(lower)) return 'vietphrase';

    let sampleLines = 0;
    let lnHits = 0;
    let singleCharHits = 0;
    let plainLines = 0;
    let pos = 0;
    while (pos < content.length && sampleLines < 40) {
      let nl = content.indexOf('\n', pos);
      if (nl === -1) nl = content.length;
      const line = content.slice(pos, nl).trim();
      pos = nl + 1;
      if (!line || line.startsWith('#') || line.startsWith('//')) continue;
      sampleLines++;
      const eqIdx = line.indexOf('=');
      const tabIdx = line.indexOf('\t');
      if (eqIdx === -1 && tabIdx === -1) {
        plainLines++;
      }
      const key =
        eqIdx > 0 && (tabIdx === -1 || eqIdx < tabIdx)
          ? line.slice(0, eqIdx).trim()
          : tabIdx > 0
            ? (line.split('\t')[0]?.trim() ?? '')
            : '';
      if (key.includes('{0}')) lnHits++;
      else if (key && Array.from(key).length === 1) singleCharHits++;
    }

    if (sampleLines > 0 && plainLines >= Math.ceil(sampleLines * 0.8)) return 'ignored';
    if (sampleLines > 0 && lnHits >= Math.ceil(sampleLines * 0.4)) return 'luatnhan';
    if (sampleLines > 0 && singleCharHits >= Math.ceil(sampleLines * 0.7)) return 'hanviet';
    return 'vietphrase';
  }

  private getTierScoreForNewFile(displayName: string, kind: DictKind): number {
    const lower = displayName.toLowerCase();
    if (/qualityoverride|override/.test(lower)) return 10;
    if (kind === 'ignored') return 15;
    if (kind === 'names') return 20;
    if (kind === 'luatnhan') return 30;
    if (kind === 'vietphrase') return 40;
    return 50;
  }

  private getTierScoreForExistingMeta(meta: DictionaryMeta): number {
    if (meta.id === 'custom_game') return 0;
    if (!meta.builtin && !meta.importedFile) return 5;
    if (meta.importedFile) {
      return this.getTierScoreForNewFile(meta.name, meta.kind);
    }
    // Built-in starter dictionaries sit after imported files of the same tier
    if (meta.kind === 'ignored') return 55;
    if (meta.kind === 'names') return 60;
    if (meta.kind === 'luatnhan') return 70;
    if (meta.kind === 'vietphrase') return 80;
    return 90;
  }

  public importFileAsLayer(input: {
    fileName: string;
    content: string;
    kind?: DictKind;
  }): {
    dictionary: DictionaryInfo;
    imported: number;
    format: DetectedImportFormat;
    updated: boolean;
  } {
    const cleanDisplayName = path.basename(input.fileName).trim().slice(0, 80);
    if (!cleanDisplayName) {
      throw new Error('Tên file từ điển không hợp lệ');
    }
    if (!input.content.trim()) {
      throw new Error(`File "${cleanDisplayName}" không có nội dung`);
    }

    const existing = this.metas.find(
      (m) => m.importedFile && m.name.toLowerCase() === cleanDisplayName.toLowerCase(),
    );

    if (existing) {
      if (
        input.kind &&
        (input.kind === 'names' ||
          input.kind === 'vietphrase' ||
          input.kind === 'luatnhan' ||
          input.kind === 'hanviet' ||
          input.kind === 'ignored')
      ) {
        existing.kind = input.kind;
      }
      existing.importedAt = new Date().toISOString();
      const result = this.importDictionaryText(existing.id, input.content, 'replace');
      this.persistRegistry();
      return {
        dictionary: { ...existing, count: result.total },
        imported: result.imported,
        format: result.format,
        updated: true,
      };
    }

    if (this.metas.length >= MAX_CUSTOM_DICTIONARIES + 5) {
      throw new Error(`Đã đạt giới hạn tối đa ${MAX_CUSTOM_DICTIONARIES} từ điển`);
    }

    const kind = input.kind ?? this.detectKindForFile(cleanDisplayName, input.content);
    const asciiSlug = cleanDisplayName
      .replace(/\.[^.]+$/, '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 28);

    let id = `imported_${asciiSlug || 'dict'}`;
    let counter = 2;
    while (this.loaded.has(id)) {
      id = `imported_${asciiSlug || 'dict'}_${counter}`;
      counter++;
    }

    const diskFilename = `${id}.txt`;
    const newMeta: DictionaryMeta = {
      id,
      name: cleanDisplayName,
      kind,
      filename: diskFilename,
      enabled: true,
      priority: 1,
      builtin: false,
      importedFile: true,
      importedAt: new Date().toISOString(),
      description: `File đã nhập: ${cleanDisplayName}`,
    };

    const newTier = this.getTierScoreForNewFile(cleanDisplayName, kind);
    let insertAt = this.metas.length;
    for (let idx = 0; idx < this.metas.length; idx++) {
      if (this.getTierScoreForExistingMeta(this.metas[idx]) > newTier) {
        insertAt = idx;
        break;
      }
    }

    const nextMetas = [...this.metas];
    nextMetas.splice(insertAt, 0, newMeta);
    nextMetas.forEach((m, idx) => {
      m.priority = idx + 1;
    });
    this.metas = nextMetas;

    const dict: LoadedDictionary = {
      meta: newMeta,
      map: new Map(),
      lookupMap: new Map(),
      maxLenByFirstChar: new Map(),
      luatNhanRules: [],
      luatNhanByPrefixChar: new Map(),
      luatNhanSuffixOnly: [],
      ignoredMultiTokens: [],
    };
    this.loaded.set(id, dict);

    try {
      const result = this.importDictionaryText(id, input.content, 'replace');
      this.persistRegistry();
      return {
        dictionary: { ...newMeta, count: result.total },
        imported: result.imported,
        format: result.format,
        updated: false,
      };
    } catch (err) {
      // Rollback metadata on invalid JSON/parse failure
      this.loaded.delete(id);
      this.metas = this.metas.filter((m) => m.id !== id);
      this.metas.forEach((m, idx) => {
        m.priority = idx + 1;
      });
      const filePath = this.resolveDataPath(diskFilename);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      throw err;
    }
  }

  public clearAllImportedDictionaries(): number {
    const targets = this.metas.filter((m) => m.importedFile);
    if (targets.length === 0) return 0;

    for (const meta of targets) {
      this.loaded.delete(meta.id);
      const filePath = this.resolveDataPath(meta.filename);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }

    this.metas = this.metas.filter((m) => !m.importedFile);
    this.persistRegistry();
    this.clearCache();
    return targets.length;
  }

  public clearDictionaryEntries(id: string): void {
    const dict = this.getLoaded(id);
    dict.map.clear();
    this.persistDict(id);
  }

  public createCustomDictionary(input: {
    name: string;
    kind: 'names' | 'vietphrase' | 'luatnhan' | 'ignored';
    description?: string;
  }): DictionaryInfo {
    const cleanName = input.name.trim().slice(0, 60);
    if (!cleanName) {
      throw new Error('Tên từ điển không được để trống');
    }
    if (this.metas.length >= MAX_CUSTOM_DICTIONARIES + 4) {
      throw new Error(`Đã đạt giới hạn tối đa ${MAX_CUSTOM_DICTIONARIES} từ điển tùy biến`);
    }

    const asciiSlug = cleanName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 28);

    let id = `custom_${asciiSlug || 'dict'}`;
    let counter = 2;
    while (this.loaded.has(id)) {
      id = `custom_${asciiSlug || 'dict'}_${counter}`;
      counter++;
    }

    const filename = `${id}.txt`;
    fs.writeFileSync(this.resolveDataPath(filename), `# ${cleanName}\n`, 'utf8');

    // Place new custom dictionary at priority 1 (top) and shift others down
    const newMeta: DictionaryMeta = {
      id,
      name: cleanName,
      kind: input.kind,
      filename,
      enabled: true,
      priority: 1,
      builtin: false,
      description: (input.description ?? '').trim().slice(0, 140) || 'Từ điển tùy biến của người dùng.',
    };

    this.metas = [newMeta, ...this.metas.map((m, idx) => ({ ...m, priority: idx + 2 }))];
    this.persistRegistry();
    const loadedDict = this.loadDictionaryFromDisk(newMeta);
    this.loaded.set(id, loadedDict);
    this.clearCache();
    return { ...newMeta, count: 0 };
  }

  public updateDictionaryMeta(
    id: string,
    patch: { enabled?: boolean; name?: string; description?: string; kind?: DictKind },
  ): DictionaryInfo {
    const target = this.metas.find((m) => m.id === id);
    if (!target) {
      throw new Error('Không tìm thấy từ điển');
    }
    if (typeof patch.enabled === 'boolean') {
      target.enabled = patch.enabled;
    }
    if (typeof patch.name === 'string' && patch.name.trim()) {
      target.name = patch.name.trim().slice(0, 60);
    }
    if (typeof patch.description === 'string') {
      target.description = patch.description.trim().slice(0, 140);
    }
    const kindChanged =
      patch.kind &&
      (patch.kind === 'names' ||
        patch.kind === 'vietphrase' ||
        patch.kind === 'luatnhan' ||
        patch.kind === 'hanviet' ||
        patch.kind === 'ignored') &&
      patch.kind !== target.kind;
    if (kindChanged && patch.kind) {
      target.kind = patch.kind;
    }

    this.persistRegistry();
    const loadedDict = this.loaded.get(id);
    if (loadedDict) {
      loadedDict.meta = { ...target };
      if (kindChanged) {
        this.rebuildRuntimeIndex(loadedDict);
      }
    }
    this.clearCache();
    return { ...target, count: loadedDict?.map.size ?? 0 };
  }

  public reorderDictionaries(orderedIds: string[]): DictionaryInfo[] {
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      throw new Error('Danh sách thứ tự ưu tiên không hợp lệ');
    }
    const byId = new Map(this.metas.map((m) => [m.id, m]));
    const nextMetas: DictionaryMeta[] = [];
    const seen = new Set<string>();

    for (const id of orderedIds) {
      const meta = byId.get(id);
      if (meta && !seen.has(id)) {
        seen.add(id);
        nextMetas.push({ ...meta, priority: nextMetas.length + 1 });
      }
    }

    // Append any missing dictionaries at the end
    for (const meta of this.metas) {
      if (!seen.has(meta.id)) {
        nextMetas.push({ ...meta, priority: nextMetas.length + 1 });
      }
    }

    this.metas = nextMetas;
    this.persistRegistry();
    for (const meta of this.metas) {
      const dict = this.loaded.get(meta.id);
      if (dict) dict.meta = { ...meta };
    }
    this.clearCache();
    return this.listDictionaries();
  }

  public deleteCustomDictionary(id: string): void {
    const target = this.metas.find((m) => m.id === id);
    if (!target) {
      throw new Error('Không tìm thấy từ điển');
    }
    if (target.builtin) {
      throw new Error('Không thể xóa từ điển cốt lõi mặc định (chỉ có thể tắt nếu muốn)');
    }
    this.metas = this.metas.filter((m) => m.id !== id);
    this.loaded.delete(id);
    this.persistRegistry();

    const filePath = this.resolveDataPath(target.filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    this.clearCache();
  }

  private getLoaded(id: string): LoadedDictionary {
    const dict = this.loaded.get(id);
    if (!dict) {
      throw new Error('Không tìm thấy từ điển');
    }
    return dict;
  }

  private persistDict(id: string): void {
    const dict = this.getLoaded(id);
    const lines: string[] = [];
    if (dict.meta.kind === 'ignored') {
      for (const k of dict.map.keys()) {
        lines.push(k);
      }
    } else {
      for (const [k, v] of dict.map.entries()) {
        lines.push(`${k}=${v}`);
      }
    }
    fs.writeFileSync(this.resolveDataPath(dict.meta.filename), lines.join('\n'), 'utf8');
    this.rebuildRuntimeIndex(dict);
    this.clearCache();
  }

  public queryDictionary(
    id: string,
    search = '',
    page = 1,
    limit = 50,
  ): { items: DictEntry[]; total: number; page: number; limit: number } {
    const dict = this.getLoaded(id);
    const q = search.trim().toLowerCase();
    const safeLimit = Math.min(Math.max(1, limit), 200);
    const safePage = Math.max(1, page);
    const start = (safePage - 1) * safeLimit;

    if (!q) {
      const items: DictEntry[] = [];
      let idx = 0;
      const end = start + safeLimit;
      for (const [key, value] of dict.map.entries()) {
        if (idx >= start && idx < end) {
          items.push({ key, value });
        }
        idx++;
        if (idx >= end) break;
      }
      return { items, total: dict.map.size, page: safePage, limit: safeLimit };
    }

    const matched: DictEntry[] = [];
    for (const [key, value] of dict.map.entries()) {
      if (key.toLowerCase().includes(q) || value.toLowerCase().includes(q)) {
        matched.push({ key, value });
      }
    }

    const total = matched.length;
    const items = matched.slice(start, start + safeLimit);
    return { items, total, page: safePage, limit: safeLimit };
  }

  public upsertEntry(id: string, key: string, value: string): DictEntry {
    const dict = this.getLoaded(id);
    const cleanKey = key.trim();
    const cleanValue = dict.meta.kind === 'ignored' ? value.trim() || '(bỏ qua)' : value.trim();
    if (!cleanKey) {
      throw new Error('Từ khóa không được để trống');
    }
    if (dict.meta.kind === 'luatnhan' && !cleanKey.includes('{0}')) {
      throw new Error('Luật Nhân bắt buộc phải chứa {0} trong từ khóa');
    }
    dict.map.set(cleanKey, cleanValue);
    this.persistDict(id);
    return { key: cleanKey, value: cleanValue };
  }

  public deleteEntry(id: string, key: string): boolean {
    const dict = this.getLoaded(id);
    const existed = dict.map.delete(key);
    if (existed) {
      this.persistDict(id);
    }
    return existed;
  }

  public importDictionaryText(
    id: string,
    rawText: string,
    mode: 'merge' | 'replace',
  ): { imported: number; total: number; format: DetectedImportFormat } {
    const dict = this.getLoaded(id);
    const targetMap = mode === 'replace' ? new Map<string, string>() : new Map(dict.map);
    const { imported, format } = this.parseImportedIntoMap(rawText, dict.meta.kind, targetMap);

    dict.map = targetMap;
    this.persistDict(id);
    return { imported, total: dict.map.size, format };
  }

  public exportDictionaryText(id: string): string {
    const dict = this.getLoaded(id);
    const lines: string[] = [];
    if (dict.meta.kind === 'ignored') {
      for (const k of dict.map.keys()) {
        lines.push(k);
      }
      return lines.join('\n');
    }
    for (const [k, v] of dict.map.entries()) {
      lines.push(`${k}=${v}`);
    }
    return lines.join('\n');
  }

  public resetBuiltinDictionary(id: string): { imported: number; total: number } {
    const defaults: Record<string, string> = {
      custom_game: DEFAULT_CUSTOM_GAME_TEXT,
      names: DEFAULT_NAMES_TEXT,
      vietphrase: DEFAULT_VIETPHRASE_TEXT,
      hanviet: DEFAULT_HANVIET_TEXT,
      luatnhan: DEFAULT_LUAT_NHAN_TEXT,
    };
    const seed = defaults[id];
    if (seed === undefined) {
      throw new Error('Từ điển tùy biến này không có bản mẫu mặc định');
    }
    return this.importDictionaryText(id, seed, 'replace');
  }

  private pickMeaning(rawValue: string, policy: 'first' | 'slash'): string {
    if (policy === 'slash') {
      return rawValue;
    }
    const slashIdx = rawValue.indexOf('/');
    return slashIdx === -1 ? rawValue : rawValue.slice(0, slashIdx).trim();
  }

  private longestMatch(
    text: string,
    startIdx: number,
    dict: LoadedDictionary,
    useSimp: boolean,
  ): { key: string; value: string } | null {
    const firstChar = text[startIdx];
    const maxLen = dict.maxLenByFirstChar.get(firstChar);
    if (!maxLen) return null;

    const table = useSimp ? dict.lookupMap : dict.map;
    const limit = Math.min(maxLen, text.length - startIdx);
    for (let len = limit; len >= 1; len--) {
      const candidate = text.slice(startIdx, startIdx + len);
      const val = table.get(candidate);
      if (val !== undefined) {
        return { key: candidate, value: val };
      }
    }
    return null;
  }

  private isSingleTokenAllowedCapture(
    token: string,
    level: 0 | 1 | 2 | 3,
    pipeline: LoadedDictionary[],
    useSimp: boolean,
  ): boolean {
    if (!token) return false;
    if (PRONOUN_SET.has(token) || NUMERIC_CAPTURE_REGEX.test(token)) {
      return true;
    }
    if (level <= 1) return false;
    for (const dict of pipeline) {
      const table = useSimp ? dict.lookupMap : dict.map;
      if (dict.meta.kind === 'names' && table.has(token)) {
        return true;
      }
      if (level >= 3 && dict.meta.kind === 'vietphrase' && table.has(token)) {
        return true;
      }
    }
    return false;
  }

  private isAllowedLuatNhanCapture(
    inner: string,
    level: 0 | 1 | 2 | 3,
    pipeline: LoadedDictionary[],
    useSimp: boolean,
  ): boolean {
    if (level === 0 || !inner) return false;
    if (this.isSingleTokenAllowedCapture(inner, level, pipeline, useSimp)) {
      return true;
    }
    if (level <= 1 || inner.length > 8) return false;

    // Allow short multi-word noun phrases composed cleanly of allowed tiers (e.g. 我的房间)
    let pos = 0;
    let steps = 0;
    while (pos < inner.length && steps < 4) {
      let bestStep = 0;
      for (const pronoun of PRONOUNS_BY_LEN_DESC) {
        if (inner.startsWith(pronoun, pos) && pronoun.length > bestStep) {
          bestStep = pronoun.length;
          break;
        }
      }
      const numMatch = inner.slice(pos).match(NUMERIC_PREFIX_REGEX);
      if (numMatch && numMatch[0] && numMatch[0].length > bestStep) {
        bestStep = numMatch[0].length;
      }
      for (const dict of pipeline) {
        if (dict.meta.kind === 'names' || (level >= 3 && dict.meta.kind === 'vietphrase')) {
          const hit = this.longestMatch(inner, pos, dict, useSimp);
          if (hit && hit.key.length > bestStep) {
            bestStep = hit.key.length;
          }
        }
      }
      if (bestStep === 0) return false;
      pos += bestStep;
      steps++;
    }
    return pos === inner.length;
  }

  private collectCapturablePrefixes(
    chunk: string,
    startIdx: number,
    level: 0 | 1 | 2 | 3,
    pipeline: LoadedDictionary[],
    useSimp: boolean,
  ): string[] {
    if (level === 0 || startIdx >= chunk.length) return [];

    const seen = new Set<string>();

    for (const pronoun of PRONOUNS_BY_LEN_DESC) {
      if (chunk.startsWith(pronoun, startIdx)) {
        seen.add(pronoun);
      }
    }

    const numMatch = chunk.slice(startIdx).match(NUMERIC_PREFIX_REGEX);
    if (numMatch && numMatch[0]) {
      seen.add(numMatch[0]);
    }

    if (level >= 2) {
      for (const dict of pipeline) {
        if (dict.meta.kind === 'names' || (level >= 3 && dict.meta.kind === 'vietphrase')) {
          const hit = this.longestMatch(chunk, startIdx, dict, useSimp);
          if (hit) {
            seen.add(hit.key);
          }
        }
      }
    }

    return Array.from(seen).sort((a, b) => b.length - a.length);
  }

  private applyLuatNhanTemplate(template: string, innerTranslated: string): string {
    return template.replaceAll('{0}', () => innerTranslated);
  }

  private tryMatchLuatNhan(
    dict: LoadedDictionary,
    chunk: string,
    startIdx: number,
    mode: TranslateMode,
    policy: 'first' | 'slash',
    level: 0 | 1 | 2 | 3,
    useSimp: boolean,
    pipeline: LoadedDictionary[],
    depth: number,
  ): { consumedLen: number; source: string; target: string; isPrefixOnly: boolean } | null {
    if (level === 0 || depth >= 2) return null;

    const firstChar = chunk[startIdx];
    const prefixCandidates = dict.luatNhanByPrefixChar.get(firstChar);
    if (prefixCandidates) {
      for (const rule of prefixCandidates) {
        if (!chunk.startsWith(rule.prefix, startIdx)) continue;

        const afterPrefix = startIdx + rule.prefix.length;
        if (afterPrefix >= chunk.length) continue;

        const template = this.pickMeaning(rule.value, policy);

        if (!rule.suffix) {
          const captures = this.collectCapturablePrefixes(chunk, afterPrefix, level, pipeline, useSimp);
          const inner = captures[0];
          if (!inner) continue;
          const innerTranslated = this.translateCjkChunk(
            inner,
            mode,
            policy,
            level,
            useSimp,
            depth + 1,
          )
            .map((s) => s.target)
            .join(' ')
            .trim();
          return {
            consumedLen: rule.prefix.length + inner.length,
            source: rule.prefix + inner,
            target: this.applyLuatNhanTemplate(template, innerTranslated),
            isPrefixOnly: true,
          };
        }

        const searchLimit = Math.min(chunk.length, afterPrefix + 12);
        let suffixPos = chunk.indexOf(rule.suffix, afterPrefix);
        while (suffixPos !== -1 && suffixPos < searchLimit) {
          if (suffixPos > afterPrefix) {
            const inner = chunk.slice(afterPrefix, suffixPos);
            if (this.isAllowedLuatNhanCapture(inner, level, pipeline, useSimp)) {
              const innerTranslated = this.translateCjkChunk(
                inner,
                mode,
                policy,
                level,
                useSimp,
                depth + 1,
              )
                .map((s) => s.target)
                .join(' ')
                .trim();
              return {
                consumedLen: suffixPos + rule.suffix.length - startIdx,
                source: chunk.slice(startIdx, suffixPos + rule.suffix.length),
                target: this.applyLuatNhanTemplate(template, innerTranslated),
                isPrefixOnly: false,
              };
            }
          }
          suffixPos = chunk.indexOf(rule.suffix, suffixPos + 1);
        }
      }
    }

    // Suffix-only rule ({0}suffix): match an allowed capture immediately followed by rule.suffix
    if (dict.luatNhanSuffixOnly.length > 0) {
      const captures = this.collectCapturablePrefixes(chunk, startIdx, level, pipeline, useSimp);
      for (const inner of captures) {
        const afterInner = startIdx + inner.length;
        for (const rule of dict.luatNhanSuffixOnly) {
          if (chunk.startsWith(rule.suffix, afterInner)) {
            const template = this.pickMeaning(rule.value, policy);
            const innerTranslated = this.translateCjkChunk(
              inner,
              mode,
              policy,
              level,
              useSimp,
              depth + 1,
            )
              .map((s) => s.target)
              .join(' ')
              .trim();
            return {
              consumedLen: inner.length + rule.suffix.length,
              source: inner + rule.suffix,
              target: this.applyLuatNhanTemplate(template, innerTranslated),
              isPrefixOnly: false,
            };
          }
        }
      }
    }

    return null;
  }

  private getEnabledPipeline(): LoadedDictionary[] {
    const pipeline: LoadedDictionary[] = [];
    for (const meta of this.metas) {
      if (!meta.enabled) continue;
      const dict = this.loaded.get(meta.id);
      if (dict) pipeline.push(dict);
    }
    return pipeline;
  }

  private findLowerExactPhraseLen(
    pipeline: LoadedDictionary[],
    fromIdx: number,
    chunk: string,
    startIdx: number,
    useSimp: boolean,
  ): number {
    let best = 0;
    for (let idx = fromIdx; idx < pipeline.length; idx++) {
      const dict = pipeline[idx];
      if (dict.meta.kind === 'names' || dict.meta.kind === 'vietphrase') {
        const hit = this.longestMatch(chunk, startIdx, dict, useSimp);
        if (hit && hit.key.length > best) {
          best = hit.key.length;
        }
      }
    }
    return best;
  }

  private translateCjkChunk(
    chunk: string,
    mode: TranslateMode,
    policy: 'first' | 'slash',
    thuatToanNhan: 0 | 1 | 2 | 3,
    useSimp: boolean,
    depth = 0,
  ): TranslatedSegment[] {
    const segments: TranslatedSegment[] = [];
    const pipeline = this.getEnabledPipeline();
    const hvDict = pipeline.find((d) => d.meta.kind === 'hanviet') ?? this.loaded.get('hanviet');
    let i = 0;

    while (i < chunk.length) {
      if (mode === 'hv') {
        const ch = chunk[i];
        const hvTable = useSimp ? hvDict?.lookupMap : hvDict?.map;
        const hv = hvTable?.get(ch) ?? ch;
        segments.push({
          source: ch,
          target: hv,
          layer: 'hanviet',
          dictId: hvDict?.meta.id ?? 'hanviet',
          dictName: hvDict?.meta.name ?? 'Hán Việt',
        });
        i += 1;
        continue;
      }

      let matched = false;

      for (let pIdx = 0; pIdx < pipeline.length; pIdx++) {
        const dict = pipeline[pIdx];

        if (dict.meta.kind === 'ignored') {
          const ignoredHit = this.longestMatch(chunk, i, dict, useSimp);
          if (ignoredHit) {
            const lowerExactLen = this.findLowerExactPhraseLen(pipeline, pIdx + 1, chunk, i, useSimp);
            if (ignoredHit.key.length >= lowerExactLen) {
              segments.push({
                source: ignoredHit.key,
                target: '',
                layer: 'ignored',
                dictId: dict.meta.id,
                dictName: dict.meta.name,
              });
              i += ignoredHit.key.length;
              matched = true;
              break;
            }
          }
        } else if (dict.meta.kind === 'names' || dict.meta.kind === 'vietphrase') {
          const hit = this.longestMatch(chunk, i, dict, useSimp);
          if (hit) {
            // Allow downstream LuatNhan rules when they cover strictly more characters than any exact phrase
            if (thuatToanNhan !== 0 && depth < 2) {
              const maxExactLen = this.findLowerExactPhraseLen(pipeline, pIdx, chunk, i, useSimp);
              let matchedLongerLuatNhan = false;
              for (let lIdx = pIdx + 1; lIdx < pipeline.length; lIdx++) {
                const lnDict = pipeline[lIdx];
                if (lnDict.meta.kind !== 'luatnhan') continue;
                const lnHit = this.tryMatchLuatNhan(
                  lnDict,
                  chunk,
                  i,
                  mode,
                  policy,
                  thuatToanNhan,
                  useSimp,
                  pipeline,
                  depth,
                );
                if (lnHit && lnHit.consumedLen > maxExactLen) {
                  segments.push({
                    source: lnHit.source,
                    target: mode === 'vp_bracket' ? `[${lnHit.target}]` : lnHit.target,
                    layer: 'luatnhan',
                    dictId: lnDict.meta.id,
                    dictName: lnDict.meta.name,
                  });
                  i += lnHit.consumedLen;
                  matched = true;
                  matchedLongerLuatNhan = true;
                  break;
                }
              }
              if (matchedLongerLuatNhan) break;
            }

            let meaning = this.pickMeaning(hit.value, policy);
            if (
              dict.meta.kind === 'vietphrase' &&
              this.settings.removeParticles &&
              (hit.key === '的' || hit.key === '了' || hit.key === '着') &&
              (meaning === 'đích' || meaning === 'liễu' || meaning === 'trứ')
            ) {
              meaning = '';
            }
            segments.push({
              source: hit.key,
              target: meaning && mode === 'vp_bracket' ? `[${meaning}]` : meaning,
              layer: dict.meta.kind,
              dictId: dict.meta.id,
              dictName: dict.meta.name,
            });
            i += hit.key.length;
            matched = true;
            break;
          }
        } else if (dict.meta.kind === 'luatnhan') {
          const lnHit = this.tryMatchLuatNhan(
            dict,
            chunk,
            i,
            mode,
            policy,
            thuatToanNhan,
            useSimp,
            pipeline,
            depth,
          );
          if (lnHit) {
            // Exact Names/VietPhrase entries covering the same or longer span win over LuatNhan patterns
            const lowerExactLen = this.findLowerExactPhraseLen(pipeline, pIdx + 1, chunk, i, useSimp);
            if (lowerExactLen < lnHit.consumedLen) {
              segments.push({
                source: lnHit.source,
                target: mode === 'vp_bracket' ? `[${lnHit.target}]` : lnHit.target,
                layer: 'luatnhan',
                dictId: dict.meta.id,
                dictName: dict.meta.name,
              });
              i += lnHit.consumedLen;
              matched = true;
              break;
            }
          }
        } else if (dict.meta.kind === 'hanviet') {
          const ch = chunk[i];
          const hvTable = useSimp ? dict.lookupMap : dict.map;
          const hvVal = hvTable.get(ch);
          if (hvVal !== undefined) {
            let hv = hvVal;
            if (
              this.settings.removeParticles &&
              (ch === '的' || ch === '了' || ch === '着') &&
              (hv === 'đích' || hv === 'liễu' || hv === 'trứ')
            ) {
              hv = '';
            }
            segments.push({
              source: ch,
              target: hv,
              layer: 'hanviet',
              dictId: dict.meta.id,
              dictName: dict.meta.name,
            });
            i += 1;
            matched = true;
            break;
          }
        }
      }

      if (!matched) {
        const numFallback = chunk.slice(i).match(/^[0-9０-９]+/);
        if (numFallback && numFallback[0]) {
          segments.push({
            source: numFallback[0],
            target: numFallback[0],
            layer: 'raw',
          });
          i += numFallback[0].length;
        } else {
          const ch = chunk[i];
          segments.push({
            source: ch,
            target: ch,
            layer: 'raw',
          });
          i += 1;
        }
      }
    }

    return segments;
  }

  private isMarkupTag(token: string): boolean {
    return token.startsWith('<') || token.startsWith('[') || token.startsWith('\\');
  }

  private formatSentenceOutput(segments: TranslatedSegment[]): string {
    const pieces: string[] = [];

    for (let idx = 0; idx < segments.length; idx++) {
      const seg = segments[idx];
      if (!seg.target) continue;

      if (seg.layer === 'tag') {
        if (!this.isMarkupTag(seg.target) && pieces.length > 0) {
          const prev = pieces[pieces.length - 1];
          if (prev.length > 0 && !/[\s(\["'/<>-]$/.test(prev)) {
            pieces.push(' ');
          }
        }
        pieces.push(seg.target);
        continue;
      }

      if (seg.layer === 'punct') {
        if (pieces.length > 0 && pieces[pieces.length - 1] === ' ') {
          pieces.pop();
        }
        pieces.push(seg.target);
        continue;
      }

      const prev = pieces.length > 0 ? pieces[pieces.length - 1] : '';
      const needsSpace =
        prev.length > 0 &&
        !/[\s(\["'/<>-]$/.test(prev) &&
        !/^[\s.,!?;:\])"'<>]/.test(seg.target);

      if (needsSpace) {
        pieces.push(' ');
      }
      pieces.push(seg.target);
    }

    let text = pieces
      .join('')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/ ([.,!?;:])/g, '$1')
      .replace(/([.!?,;:])\s+(<\/[a-zA-Z][a-zA-Z0-9_-]*>)/g, '$1$2 ')
      .replace(/\s+(<\/[a-zA-Z][a-zA-Z0-9_-]*>)/g, '$1')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .trim();

    if (this.settings.capitalizeSentences && text.length > 0) {
      text = text.replace(
        /(^|[.!?]\s+|\n)((?:<[^>]+>|\[[^\]]+\])*)([a-zàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ])/g,
        (_, prefix: string, tags: string, ch: string) => {
          return `${prefix}${tags}${ch.toUpperCase()}`;
        },
      );
    }

    return text;
  }

  private stripMultiTokenIgnoredPhrases(input: string, useSimp: boolean): string {
    const pipeline = this.getEnabledPipeline();
    const patterns: string[] = [];
    for (const dict of pipeline) {
      if (dict.meta.kind === 'ignored' && dict.ignoredMultiTokens.length > 0) {
        patterns.push(...dict.ignoredMultiTokens);
      }
    }
    if (patterns.length === 0) return input;

    const uniqueSorted = Array.from(new Set(patterns)).sort((a, b) => b.length - a.length);
    const byFirstChar = new Map<string, string[][]>();
    for (const p of uniqueSorted) {
      const pChars = Array.from(p);
      if (pChars.length === 0) continue;
      const ch = pChars[0];
      const bucket = byFirstChar.get(ch) ?? [];
      bucket.push(pChars);
      byFirstChar.set(ch, bucket);
    }

    const haystack = useSimp ? convertStringToSimplified(input) : input;
    const origChars = Array.from(input);
    const hayChars = Array.from(haystack);
    if (origChars.length !== hayChars.length) {
      let cleaned = input;
      for (const p of uniqueSorted) {
        if (cleaned.includes(p)) {
          cleaned = cleaned.split(p).join('');
        }
      }
      return cleaned;
    }

    let out = '';
    let idx = 0;
    while (idx < hayChars.length) {
      const candidates = byFirstChar.get(hayChars[idx]);
      let matchedLen = 0;
      if (candidates) {
        for (const pChars of candidates) {
          if (idx + pChars.length > hayChars.length) continue;
          let ok = true;
          for (let j = 0; j < pChars.length; j++) {
            if (hayChars[idx + j] !== pChars[j]) {
              ok = false;
              break;
            }
          }
          if (ok) {
            matchedLen = pChars.length;
            break;
          }
        }
      }
      if (matchedLen > 0) {
        idx += matchedLen;
      } else {
        out += origChars[idx];
        idx++;
      }
    }
    return out;
  }

  public translate(
    input: string,
    options?: {
      mode?: TranslateMode;
      policy?: 'first' | 'slash';
      preserveGameTags?: boolean;
      thuatToanNhan?: 0 | 1 | 2 | 3;
      convertTradToSimp?: boolean;
    },
  ): TranslationResult {
    const start = performance.now();
    const mode = options?.mode ?? this.settings.mode;
    const policy = options?.policy ?? this.settings.multiMeaningPolicy;
    const preserveTags = options?.preserveGameTags ?? this.settings.preserveGameTags;
    const thuatToanNhan = options?.thuatToanNhan ?? this.settings.thuatToanNhan;
    const convertTradToSimp = options?.convertTradToSimp ?? this.settings.convertTradToSimp;

    const stats = {
      namesHits: 0,
      luatNhanHits: 0,
      vpHits: 0,
      hvHits: 0,
      tagHits: 0,
    };

    if (!input) {
      return {
        original: '',
        translated: '',
        mode,
        durationMs: 0,
        cacheHit: false,
        stats,
        segments: [],
      };
    }

    const cacheKey = `${mode}|${policy}|${preserveTags ? 1 : 0}|${thuatToanNhan}|${convertTradToSimp ? 1 : 0}|${input}`;
    const cached = this.translationCache.get(cacheKey);
    if (cached) {
      return {
        ...cached,
        cacheHit: true,
        durationMs: Number((performance.now() - start).toFixed(2)),
      };
    }

    const effectiveInput =
      mode === 'hv' ? input : this.stripMultiTokenIgnoredPhrases(input, convertTradToSimp);
    const allSegments: TranslatedSegment[] = [];
    const tokens = effectiveInput.split(TOKENIZER_REGEX);

    for (const token of tokens) {
      if (!token) continue;

      if (preserveTags && GAME_TAG_REGEX.test(token)) {
        stats.tagHits += 1;
        allSegments.push({ source: token, target: token, layer: 'tag' });
        continue;
      }

      if (token in PUNCT_MAP) {
        allSegments.push({ source: token, target: PUNCT_MAP[token], layer: 'punct' });
        continue;
      }

      if (CJK_CHAR_REGEX.test(token)) {
        const normalizedChunk = convertTradToSimp ? convertStringToSimplified(token) : token;
        const chunkSegments = this.translateCjkChunk(
          normalizedChunk,
          mode,
          policy,
          thuatToanNhan,
          convertTradToSimp,
          0,
        );
        for (const s of chunkSegments) {
          if (s.layer === 'names') stats.namesHits += 1;
          else if (s.layer === 'luatnhan') stats.luatNhanHits += 1;
          else if (s.layer === 'vietphrase') stats.vpHits += 1;
          else if (s.layer === 'hanviet') stats.hvHits += 1;
          allSegments.push(s);
        }
        continue;
      }

      allSegments.push({ source: token, target: token, layer: 'raw' });
    }

    const translated = this.formatSentenceOutput(allSegments);
    const durationMs = Number((performance.now() - start).toFixed(2));

    const result: TranslationResult = {
      original: input,
      translated,
      mode,
      durationMs,
      cacheHit: false,
      stats,
      segments: allSegments,
    };

    if (this.translationCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.translationCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.translationCache.delete(oldestKey);
      }
    }
    this.translationCache.set(cacheKey, result);

    return result;
  }

  public recordRequest(entry: Omit<RequestLogEntry, 'id' | 'timestamp'>): void {
    const item: RequestLogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    this.requestLogs.unshift(item);
    if (this.requestLogs.length > 50) {
      this.requestLogs.length = 50;
    }
  }

  public getRequestLogs(): RequestLogEntry[] {
    return this.requestLogs;
  }

  public clearRequestLogs(): void {
    this.requestLogs = [];
  }
}
