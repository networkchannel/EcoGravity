import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { bumpStats, readCacheState, readStdinJson, writeCacheState, writeJson } from './eco-lib.mjs';

const TAIL_BYTES = 64 * 1024;

function readTailUsage(transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return null;
  let fd;
  try {
    const st = statSync(transcriptPath);
    if (!st.isFile() || st.size === 0) return null;
    const len = Math.min(st.size, TAIL_BYTES);
    const start = st.size - len;
    fd = openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(len);
    const bytes = readSync(fd, buf, 0, len, start);
    const text = buf.subarray(0, bytes).toString('utf8');
    const lines = text.split(/\r?\n/).reverse();

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{') || !trimmed.includes('usage')) continue;
      try {
        const obj = JSON.parse(trimmed);
        const usage = obj?.message?.usage || obj?.usage || obj?.data?.usage;
        if (!usage || typeof usage !== 'object') continue;
        const cacheRead = Number(usage.cache_read_input_tokens) || 0;
        const cacheCreate = Number(usage.cache_creation_input_tokens) || 0;
        const inputTok = Number(usage.input_tokens) || 0;
        const outputTok = Number(usage.output_tokens) || 0;
        if (cacheRead + cacheCreate + inputTok > 0) {
          return { cacheRead, cacheCreate, inputTok, outputTok };
        }
      } catch {
        // Ignore truncated first line
      }
    }
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { }
    }
  }
  return null;
}

function main() {
  const input = readStdinJson();
  const sessionId = input.session_id || input.sessionId || 'default';
  const prev = readCacheState('claude', sessionId) || {
    totalCacheRead: 0,
    totalCacheCreate: 0,
    totalInput: 0,
    turns: 0,
  };

  const usage = readTailUsage(input.transcript_path || input.transcriptPath || '');
  const now = Date.now();

  if (usage) {
    const totalCacheRead = (Number(prev.totalCacheRead) || 0) + usage.cacheRead;
    const totalCacheCreate = (Number(prev.totalCacheCreate) || 0) + usage.cacheCreate;
    const totalInput = (Number(prev.totalInput) || 0) + usage.inputTok;
    const denom = totalCacheRead + totalCacheCreate + totalInput;
    const hitPct = denom > 0 ? Math.round((totalCacheRead / denom) * 100) : 0;

    writeCacheState('claude', sessionId, {
      totalCacheRead,
      totalCacheCreate,
      totalInput,
      lastCacheRead: usage.cacheRead,
      lastCacheCreate: usage.cacheCreate,
      hitPct,
      turns: (Number(prev.turns) || 0) + 1,
      lastTurnAt: now,
    });
    if (usage.cacheRead > 0) bumpStats('claude', 'cacheReadTokens', usage.cacheRead);
    if (usage.cacheCreate > 0) bumpStats('claude', 'cacheCreateTokens', usage.cacheCreate);
  } else {
    // Met à jour au moins le horodatage du dernier tour pour le compte à rebours TTL
    writeCacheState('claude', sessionId, {
      ...prev,
      turns: (Number(prev.turns) || 0) + 1,
      lastTurnAt: now,
    });
  }

  writeJson({});
}

try {
  main();
} catch {
  writeJson({});
}
