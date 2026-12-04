import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { VietPhraseEngine } from './server/vietphraseEngine.ts';
import type { DictKind, TranslateMode } from './server/vietphraseEngine.ts';

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const MAX_TEXT_LENGTH = 20000;
const MAX_BATCH_SIZE = 200;

const engine = new VietPhraseEngine(process.cwd());
const startedAt = Date.now();

function extractQueryString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return '';
}

function parseMode(raw: unknown): TranslateMode | undefined {
  if (raw === 'vp' || raw === 'vp_bracket' || raw === 'hv') {
    return raw;
  }
  return undefined;
}

function parsePolicy(raw: unknown): 'first' | 'slash' | undefined {
  if (raw === 'first' || raw === 'slash') {
    return raw;
  }
  return undefined;
}

function parseDictKind(raw: unknown): DictKind | undefined {
  if (raw === 'names' || raw === 'vietphrase' || raw === 'luatnhan' || raw === 'hanviet' || raw === 'ignored') {
    return raw;
  }
  return undefined;
}

function allowPublicCors(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

async function startServer(): Promise<void> {
  const app = express();

  app.use(express.json({ limit: '80mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(express.text({ type: 'text/plain', limit: '80mb' }));

  // Health endpoint
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      counts: engine.getDictionaryCounts(),
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  // Public stateless game translation endpoints (GET + POST) with permissive CORS
  app.use(['/api/translate', '/api/translate/json', '/api/custom-translate', '/translate', '/translate_a/single'], allowPublicCors);

  const handleGetTranslate = (forceFormat?: 'text' | 'json') => {
    return (req: Request, res: Response) => {
      const rawText =
        extractQueryString(req.query.text) ||
        extractQueryString(req.query.q) ||
        extractQueryString(req.query.source) ||
        extractQueryString(req.query.s) ||
        extractQueryString(req.query.t);

      if (rawText.length > MAX_TEXT_LENGTH) {
        res.status(413).type('text/plain; charset=utf-8').send('Text exceeds maximum length (20000 chars)');
        return;
      }

      const mode = parseMode(extractQueryString(req.query.mode));
      const policy = parsePolicy(extractQueryString(req.query.policy));
      const tagsParam = extractQueryString(req.query.tags);
      const preserveGameTags = tagsParam === '0' || tagsParam === 'false' ? false : undefined;

      const formatParam = extractQueryString(req.query.format);
      const acceptHeader = typeof req.headers.accept === 'string' ? req.headers.accept : '';
      const settings = engine.getSettings();

      let responseFormat: 'text' | 'json' | 'google' = forceFormat ?? settings.defaultResponseFormat;
      if (formatParam === 'text' || formatParam === 'json' || formatParam === 'google') {
        responseFormat = formatParam;
      } else if (!forceFormat && acceptHeader.includes('application/json') && !acceptHeader.includes('text/html')) {
        responseFormat = 'json';
      }

      const result = engine.translate(rawText, { mode, policy, preserveGameTags });

      const fromLang = extractQueryString(req.query.from) || extractQueryString(req.query.sl) || 'zh';
      const toLang = extractQueryString(req.query.to) || extractQueryString(req.query.tl) || 'vi';

      const skipLog = extractQueryString(req.query.nolog) === '1';
      if (!skipLog && rawText.trim().length > 0) {
        engine.recordRequest({
          method: 'GET',
          path: req.path,
          format: responseFormat,
          mode: result.mode,
          sourcePreview: rawText.slice(0, 80),
          translatedPreview: result.translated.slice(0, 80),
          durationMs: result.durationMs,
        });
      }

      if (responseFormat === 'google') {
        res.json([[[result.translated, result.original, null, null, 1]], null, fromLang]);
        return;
      }

      if (responseFormat === 'json') {
        res.json({
          ok: true,
          from: fromLang,
          to: toLang,
          ...result,
        });
        return;
      }

      res.status(200).type('text/plain; charset=utf-8').send(result.translated);
    };
  };

  // Dedicated plain-text default GET routes for XUnity.AutoTranslator CustomTranslate
  app.get('/translate', handleGetTranslate('text'));
  app.get('/api/custom-translate', handleGetTranslate('text'));
  app.get('/api/translate/json', handleGetTranslate('json'));
  app.get('/api/translate', handleGetTranslate());

  // Google Translate GTX-compatible GET endpoint
  app.get('/translate_a/single', (req: Request, res: Response) => {
    const rawText = extractQueryString(req.query.q) || extractQueryString(req.query.text);
    if (rawText.length > MAX_TEXT_LENGTH) {
      res.status(413).json({ error: 'Text exceeds maximum length' });
      return;
    }
    const mode = parseMode(extractQueryString(req.query.mode));
    const result = engine.translate(rawText, { mode });
    const sl = extractQueryString(req.query.sl) || 'zh-CN';

    if (rawText.trim().length > 0) {
      engine.recordRequest({
        method: 'GET',
        path: req.path,
        format: 'google',
        mode: result.mode,
        sourcePreview: rawText.slice(0, 80),
        translatedPreview: result.translated.slice(0, 80),
        durationMs: result.durationMs,
      });
    }

    res.json([[[result.translated, result.original, null, null, 1]], null, sl]);
  });

  // POST translation (supports single string, plain text, or batch array)
  const handlePostTranslate = (req: Request, res: Response) => {
    let rawText = '';
    let textsBatch: string[] | null = null;
    let mode: TranslateMode | undefined;
    let policy: 'first' | 'slash' | undefined;
    let preserveGameTags: boolean | undefined;
    let format: 'text' | 'json' = 'json';

    if (typeof req.body === 'string') {
      rawText = req.body;
      format = 'text';
    } else if (req.body && typeof req.body === 'object') {
      const body = req.body as Record<string, unknown>;
      if (Array.isArray(body.texts)) {
        textsBatch = body.texts
          .filter((item): item is string => typeof item === 'string')
          .slice(0, MAX_BATCH_SIZE);
      } else {
        rawText =
          (typeof body.text === 'string' ? body.text : '') ||
          (typeof body.q === 'string' ? body.q : '') ||
          (typeof body.source === 'string' ? body.source : '');
      }
      mode = parseMode(body.mode);
      policy = parsePolicy(body.policy);
      if (typeof body.preserveGameTags === 'boolean') {
        preserveGameTags = body.preserveGameTags;
      }
      if (body.format === 'text') {
        format = 'text';
      }
    }

    if (textsBatch) {
      const results = textsBatch.map((line) => {
        const safeLine = line.slice(0, MAX_TEXT_LENGTH);
        return engine.translate(safeLine, { mode, policy, preserveGameTags });
      });
      if (results.length > 0) {
        engine.recordRequest({
          method: 'POST',
          path: req.path,
          format: 'json',
          mode: results[0].mode,
          sourcePreview: `[Batch x${results.length}] ${textsBatch[0]?.slice(0, 50) ?? ''}`,
          translatedPreview: results[0].translated.slice(0, 80),
          durationMs: Number(results.reduce((acc, r) => acc + r.durationMs, 0).toFixed(2)),
        });
      }
      res.json({ ok: true, count: results.length, results });
      return;
    }

    if (rawText.length > MAX_TEXT_LENGTH) {
      res.status(413).json({ ok: false, error: 'Văn bản vượt quá giới hạn 20.000 ký tự' });
      return;
    }

    const result = engine.translate(rawText, { mode, policy, preserveGameTags });
    if (rawText.trim().length > 0) {
      engine.recordRequest({
        method: 'POST',
        path: req.path,
        format,
        mode: result.mode,
        sourcePreview: rawText.slice(0, 80),
        translatedPreview: result.translated.slice(0, 80),
        durationMs: result.durationMs,
      });
    }

    if (format === 'text') {
      res.status(200).type('text/plain; charset=utf-8').send(result.translated);
      return;
    }
    res.json({ ok: true, ...result });
  };

  app.post('/api/translate', handlePostTranslate);
  app.post('/translate', handlePostTranslate);

  // Stats & Settings
  app.get('/api/stats', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      counts: engine.getDictionaryCounts(),
      summary: engine.getStatsSummary(),
      dictionaries: engine.listDictionaries(),
      settings: engine.getSettings(),
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  app.get('/api/settings', (_req: Request, res: Response) => {
    res.json({ ok: true, settings: engine.getSettings() });
  });

  app.put('/api/settings', (req: Request, res: Response) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawNhan = body.thuatToanNhan;
    const thuatToanNhan =
      rawNhan === 0 || rawNhan === 1 || rawNhan === 2 || rawNhan === 3 ? rawNhan : undefined;
    const updated = engine.updateSettings({
      mode: parseMode(body.mode),
      multiMeaningPolicy: parsePolicy(body.multiMeaningPolicy),
      preserveGameTags: typeof body.preserveGameTags === 'boolean' ? body.preserveGameTags : undefined,
      capitalizeSentences: typeof body.capitalizeSentences === 'boolean' ? body.capitalizeSentences : undefined,
      removeParticles: typeof body.removeParticles === 'boolean' ? body.removeParticles : undefined,
      defaultResponseFormat:
        body.defaultResponseFormat === 'text' || body.defaultResponseFormat === 'json'
          ? body.defaultResponseFormat
          : undefined,
      thuatToanNhan,
      convertTradToSimp: typeof body.convertTradToSimp === 'boolean' ? body.convertTradToSimp : undefined,
    });
    res.json({ ok: true, settings: updated });
  });

  // Request logs
  app.get('/api/logs', (_req: Request, res: Response) => {
    res.json({ ok: true, logs: engine.getRequestLogs() });
  });

  app.delete('/api/logs', (_req: Request, res: Response) => {
    engine.clearRequestLogs();
    res.json({ ok: true });
  });

  // Multi-dictionary pipeline & priority management
  app.get('/api/dictionaries', (_req: Request, res: Response) => {
    res.json({ ok: true, dictionaries: engine.listDictionaries() });
  });

  app.post('/api/dictionaries', (req: Request, res: Response) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name : '';
    const kind =
      body.kind === 'names' || body.kind === 'vietphrase' || body.kind === 'luatnhan' || body.kind === 'ignored'
        ? body.kind
        : 'names';
    const description = typeof body.description === 'string' ? body.description : '';
    try {
      const created = engine.createCustomDictionary({ name, kind, description });
      res.json({
        ok: true,
        dictionary: created,
        dictionaries: engine.listDictionaries(),
        counts: engine.getDictionaryCounts(),
        summary: engine.getStatsSummary(),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Lỗi tạo từ điển mới' });
    }
  });

  app.post('/api/dictionaries/import-file', (req: Request, res: Response) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const fileName = typeof body.fileName === 'string' ? body.fileName : '';
    const content = typeof body.content === 'string' ? body.content : '';
    const kind = parseDictKind(body.kind);
    try {
      const result = engine.importFileAsLayer({ fileName, content, kind });
      res.json({
        ok: true,
        ...result,
        dictionaries: engine.listDictionaries(),
        counts: engine.getDictionaryCounts(),
        summary: engine.getStatsSummary(),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Không thể nhập file từ điển',
      });
    }
  });

  app.put('/api/dictionaries/reorder', (req: Request, res: Response) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const order = Array.isArray(body.order)
      ? body.order.filter((item): item is string => typeof item === 'string')
      : [];
    try {
      const dictionaries = engine.reorderDictionaries(order);
      res.json({
        ok: true,
        dictionaries,
        counts: engine.getDictionaryCounts(),
        summary: engine.getStatsSummary(),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Lỗi đổi độ ưu tiên' });
    }
  });

  app.delete('/api/dictionaries/imported', (_req: Request, res: Response) => {
    try {
      const removed = engine.clearAllImportedDictionaries();
      res.json({
        ok: true,
        removed,
        dictionaries: engine.listDictionaries(),
        counts: engine.getDictionaryCounts(),
        summary: engine.getStatsSummary(),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Không thể xóa các file đã nhập',
      });
    }
  });

  app.patch('/api/dictionaries/:id', (req: Request, res: Response) => {
    const id = String(req.params.id ?? '');
    if (!engine.hasDictionary(id)) {
      res.status(404).json({ ok: false, error: 'Không tìm thấy từ điển' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    try {
      const updated = engine.updateDictionaryMeta(id, {
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        name: typeof body.name === 'string' ? body.name : undefined,
        description: typeof body.description === 'string' ? body.description : undefined,
        kind: parseDictKind(body.kind),
      });
      res.json({
        ok: true,
        dictionary: updated,
        dictionaries: engine.listDictionaries(),
        counts: engine.getDictionaryCounts(),
        summary: engine.getStatsSummary(),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Lỗi cập nhật từ điển' });
    }
  });

  app.delete('/api/dictionaries/:id', (req: Request, res: Response) => {
    const id = String(req.params.id ?? '');
    if (!engine.hasDictionary(id)) {
      res.status(404).json({ ok: false, error: 'Không tìm thấy từ điển' });
      return;
    }
    try {
      engine.deleteCustomDictionary(id);
      res.json({
        ok: true,
        dictionaries: engine.listDictionaries(),
        counts: engine.getDictionaryCounts(),
        summary: engine.getStatsSummary(),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Không thể xóa từ điển' });
    }
  });

  // Dictionary CRUD + Import/Export (supports both built-in IDs and custom_* IDs)
  app.get('/api/dictionary/:type', (req: Request, res: Response) => {
    const type = String(req.params.type ?? '');
    if (!engine.hasDictionary(type)) {
      res.status(404).json({ ok: false, error: 'Từ điển không tồn tại' });
      return;
    }
    const q = extractQueryString(req.query.q);
    const page = Number(extractQueryString(req.query.page)) || 1;
    const limit = Number(extractQueryString(req.query.limit)) || 50;
    const data = engine.queryDictionary(type, q, page, limit);
    res.json({ ok: true, type, ...data });
  });

  app.post('/api/dictionary/:type/entry', (req: Request, res: Response) => {
    const type = String(req.params.type ?? '');
    if (!engine.hasDictionary(type)) {
      res.status(404).json({ ok: false, error: 'Từ điển không tồn tại' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const key = typeof body.key === 'string' ? body.key : '';
    const value = typeof body.value === 'string' ? body.value : '';
    try {
      const entry = engine.upsertEntry(type, key, value);
      res.json({
        ok: true,
        entry,
        counts: engine.getDictionaryCounts(),
        dictionaries: engine.listDictionaries(),
        summary: engine.getStatsSummary(),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Lỗi thêm mục từ' });
    }
  });

  app.delete('/api/dictionary/:type/entry', (req: Request, res: Response) => {
    const type = String(req.params.type ?? '');
    if (!engine.hasDictionary(type)) {
      res.status(404).json({ ok: false, error: 'Từ điển không tồn tại' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const key = typeof body.key === 'string' ? body.key : extractQueryString(req.query.key);
    if (!key) {
      res.status(400).json({ ok: false, error: 'Thiếu từ khóa cần xóa' });
      return;
    }
    const deleted = engine.deleteEntry(type, key);
    res.json({
      ok: true,
      deleted,
      counts: engine.getDictionaryCounts(),
      dictionaries: engine.listDictionaries(),
      summary: engine.getStatsSummary(),
    });
  });

  app.post('/api/dictionary/:type/import', (req: Request, res: Response) => {
    const type = String(req.params.type ?? '');
    if (!engine.hasDictionary(type)) {
      res.status(404).json({ ok: false, error: 'Từ điển không tồn tại' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const content = typeof body.content === 'string' ? body.content : '';
    const mode = body.mode === 'replace' ? 'replace' : 'merge';
    if (!content.trim()) {
      res.status(400).json({ ok: false, error: 'Nội dung file từ điển trống' });
      return;
    }
    try {
      const result = engine.importDictionaryText(type, content, mode);
      res.json({
        ok: true,
        ...result,
        counts: engine.getDictionaryCounts(),
        dictionaries: engine.listDictionaries(),
        summary: engine.getStatsSummary(),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Định dạng từ điển không hợp lệ',
      });
    }
  });

  app.post('/api/dictionary/:type/clear', (req: Request, res: Response) => {
    const type = String(req.params.type ?? '');
    if (!engine.hasDictionary(type)) {
      res.status(404).json({ ok: false, error: 'Từ điển không tồn tại' });
      return;
    }
    try {
      engine.clearDictionaryEntries(type);
      res.json({
        ok: true,
        counts: engine.getDictionaryCounts(),
        dictionaries: engine.listDictionaries(),
        summary: engine.getStatsSummary(),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Không thể xóa toàn bộ mục từ',
      });
    }
  });

  app.post('/api/dictionary/:type/reset', (req: Request, res: Response) => {
    const type = String(req.params.type ?? '');
    if (!engine.hasDictionary(type)) {
      res.status(404).json({ ok: false, error: 'Từ điển không tồn tại' });
      return;
    }
    try {
      const result = engine.resetBuiltinDictionary(type);
      res.json({
        ok: true,
        ...result,
        counts: engine.getDictionaryCounts(),
        dictionaries: engine.listDictionaries(),
        summary: engine.getStatsSummary(),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Không thể khôi phục mẫu' });
    }
  });

  app.get('/api/dictionary/:type/export', (req: Request, res: Response) => {
    const type = String(req.params.type ?? '');
    if (!engine.hasDictionary(type)) {
      res.status(404).type('text/plain; charset=utf-8').send('Dictionary not found');
      return;
    }
    const text = engine.exportDictionaryText(type);
    res.setHeader('Content-Disposition', `attachment; filename="${type}.txt"`);
    res.type('text/plain; charset=utf-8').send(text);
  });

  // Mount Vite in development or serve dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VietPhrase Gate server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start VietPhrase Gate server:', err);
  process.exit(1);
});
