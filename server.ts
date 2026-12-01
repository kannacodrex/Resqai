import express from 'express';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);

function getGeminiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY;
  if (!key || key === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Simple LRU-style in-memory cache for Gemini explanation replies
const explainCache = new Map<string, string>();

/**
 * Verifies every numeric token in Gemini's reply exists in the serialized compact input JSON.
 * Prevents LLM hallucination of new statistics, percentages, ETAs, or counts.
 */
function verifyNumbersAgainstPayload(reply: string, payload: unknown): { ok: boolean; unverified: string[] } {
  const payloadStr = JSON.stringify(payload);
  const inputNums = new Set(
    (payloadStr.match(/\b\d+(?:\.\d+)?\b/g) || []).map((n) => String(Number(n)))
  );
  const replyNums = reply.match(/\b\d+(?:\.\d+)?\b/g) || [];
  const unverified: string[] = [];
  for (const raw of replyNums) {
    const norm = String(Number(raw));
    if (!inputNums.has(norm) && !payloadStr.includes(raw)) {
      unverified.push(raw);
    }
  }
  return { ok: unverified.length === 0, unverified };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', mode: 'frontend-engine-with-safe-gemini-proxy' });
  });

  app.get('/api/open-meteo', async (_req, res) => {
    try {
      const url =
        'https://api.open-meteo.com/v1/forecast?latitude=13.0012&longitude=80.2565&hourly=rain&past_days=1&forecast_days=1&timezone=UTC';
      const resp = await fetch(url);
      if (!resp.ok) {
        res.status(502).json({ error: `Open-Meteo returned HTTP ${resp.status}` });
        return;
      }
      const json = (await resp.json()) as { hourly?: { rain?: number[] } };
      const rains = (json.hourly?.rain || []).slice(0, 30);
      if (rains.length < 24) {
        res.status(502).json({ error: 'Incomplete hourly series from Open-Meteo' });
        return;
      }
      const hourly = rains.map((mm, idx) => {
        const offset = idx - 23;
        return {
          offset_hr: offset,
          time_label: offset === 0 ? 'Now (Live)' : `T${offset >= 0 ? '+' : ''}${offset}h`,
          mm: Number(mm || 0),
        };
      });
      res.json({
        hourly,
        freshness: {
          label: 'Live Open-Meteo Feed',
          age_min: 0,
          timestamp: new Date().toISOString(),
        },
      });
    } catch (err) {
      res.status(502).json({ error: `Open-Meteo fetch failed: ${(err as Error).message}` });
    }
  });

  /**
   * Safe Gemini explanation endpoint (Item 13):
   * - Receives compact JSON only
   * - Never invents numbers or facts
   * - Caches results and validates every number in output against input payload
   */
  app.post('/api/explain', async (req, res) => {
    const type = String(req.body?.type || 'planner');
    const lang = String(req.body?.lang || 'en');
    const payload = req.body?.payload;
    if (!payload || typeof payload !== 'object') {
      res.status(400).json({ ok: false, fallback: true, error: 'Missing compact JSON payload' });
      return;
    }

    const cacheKey = `${type}:${lang}:${JSON.stringify(payload)}`;
    const cached = explainCache.get(cacheKey);
    if (cached) {
      res.json({ ok: true, text: cached, cached: true });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.json({ ok: false, fallback: true, reason: 'GEMINI_API_KEY not configured' });
      return;
    }

    const langInstruction =
      lang === 'hi'
        ? 'Write in clear, concise Hindi (Devanagari script).'
        : 'Write in clear, plain operational English (no jargon).';

    const prompt = [
      `You are writing a short operational summary (${type}) for emergency responders.`,
      langInstruction,
      'STRICT RULES:',
      '1. Use ONLY numbers, names, and facts that appear verbatim in the JSON below.',
      '2. Do NOT invent any new numbers, times, percentages, counts, or road names.',
      '3. Keep it to 1-2 crisp sentences.',
      '',
      `COMPACT_JSON: ${JSON.stringify(payload)}`,
    ].join('\n');

    try {
      const resp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
      });
      const text = (resp.text || '').trim();
      if (!text) {
        res.json({ ok: false, fallback: true, reason: 'Empty model reply' });
        return;
      }

      const check = verifyNumbersAgainstPayload(text, payload);
      if (!check.ok) {
        res.json({
          ok: false,
          fallback: true,
          reason: `Reply contained unverified numbers (${check.unverified.join(', ')}); fell back to template.`,
        });
        return;
      }

      if (explainCache.size > 100) explainCache.clear();
      explainCache.set(cacheKey, text);
      res.json({ ok: true, text, cached: false });
    } catch (err: any) {
      const msg = String(err?.message || err || 'Gemini request failed');
      const isRateLimit = msg.includes('429') || msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('rate');
      res.status(isRateLimit ? 429 : 200).json({
        ok: false,
        fallback: true,
        rate_limited: isRateLimit,
        reason: isRateLimit ? 'Rate limit reached (429); using deterministic template.' : msg,
      });
    }
  });

  /**
   * Gemini Vision "Deep analysis" endpoint (Item 16a):
   * - Invoked only after explicit user privacy tap in UI
   * - Validates structured JSON response
   * - Never fabricates detections if none visible
   */
  app.post('/api/scene-vision', async (req, res) => {
    const imageBase64 = req.body?.image_base64 ? String(req.body.image_base64) : '';
    const mimeType = req.body?.mime_type ? String(req.body.mime_type) : 'image/jpeg';
    if (!imageBase64) {
      res.status(400).json({ error: 'Missing image_base64 payload' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Deep analysis unavailable: GEMINI_API_KEY is not configured. Use the built-in browser detector instead.',
      });
      return;
    }

    const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;

    try {
      const aiResp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            { inlineData: { mimeType, data: cleanBase64 } },
            {
              text: [
                'Inspect this single disaster scene image strictly and conservatively.',
                'List ONLY objects you genuinely see (class from: person, car, truck, boat, flooded_road, building_damaged, debris).',
                'If no target objects are visible, return an empty objects array []. Do NOT invent objects.',
                'Provide normalized bounding boxes [x1, y1, x2, y2] in percentages 0-100 of image width/height.',
                'Also assess overall visible structural damage (none, minor, major, destroyed) and whether flooding is visible.',
              ].join(' '),
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              objects: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    class: { type: Type.STRING },
                    confidence: { type: Type.NUMBER },
                    bbox_pct: {
                      type: Type.ARRAY,
                      items: { type: Type.NUMBER },
                    },
                  },
                },
              },
              damage_level: { type: Type.STRING },
              flood_visible: { type: Type.BOOLEAN },
              summary: { type: Type.STRING },
            },
          },
        },
      });

      const parsed = JSON.parse(aiResp.text || '{}') as {
        objects?: Array<{ class?: string; confidence?: number; bbox_pct?: number[] }>;
        damage_level?: string;
        flood_visible?: boolean;
        summary?: string;
      };

      const validObjects = (Array.isArray(parsed.objects) ? parsed.objects : [])
        .filter(
          (o) =>
            o &&
            typeof o.class === 'string' &&
            Array.isArray(o.bbox_pct) &&
            o.bbox_pct.length === 4 &&
            o.bbox_pct.every((n) => typeof n === 'number' && Number.isFinite(n))
        )
        .map((o) => ({
          class: o.class!.toLowerCase().trim(),
          confidence: Math.max(0.25, Math.min(0.95, Number(o.confidence ?? 0.7))),
          bbox_pct: o.bbox_pct!.map((n) => Math.max(0, Math.min(100, n))) as [number, number, number, number],
        }));

      res.json({
        objects: validObjects,
        damage_level: parsed.damage_level || 'none',
        flood_visible: Boolean(parsed.flood_visible),
        summary: parsed.summary || (validObjects.length ? 'AI-estimated scene assessment.' : 'No target objects detected.'),
        ai_estimated_notice: 'AI-estimated, less precise than a trained detector',
      });
    } catch (err: any) {
      const msg = String(err?.message || err || 'Deep analysis failed');
      const isRateLimit = msg.includes('429') || msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('rate');
      res.status(isRateLimit ? 429 : 502).json({
        error: isRateLimit
          ? 'Gemini rate limit reached (429). Please retry shortly or use the built-in browser detector.'
          : `Deep analysis failed: ${msg}`,
      });
    }
  });

  // Serve Vite in dev or static dist/ in prod
  const distDir = path.join(process.cwd(), 'dist');
  if (process.env.NODE_ENV === 'production' && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ResQ-Eye server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
