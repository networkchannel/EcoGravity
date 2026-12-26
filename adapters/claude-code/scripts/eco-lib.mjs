import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
  renameSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';

export function readStdinJson() {
  try {
    const raw = readFileSync(0, 'utf8').trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function writeJson(obj) {
  process.stdout.write(JSON.stringify(obj));
}

export function dataDir(platform) {
  const dir = join(homedir(), '.ecogravity', platform);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function ensureSubdir(platform, sub) {
  const dir = join(dataDir(platform), sub);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function readJsonFile(p, fallback) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(p, data) {
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  renameSync(tmp, p);
}

export function projectHash(cwd) {
  const norm = resolve(String(cwd || process.cwd())).toLowerCase().replace(/\\/g, '/');
  return createHash('sha1').update(norm).digest('hex').slice(0, 16);
}

export function safeId(raw) {
  return String(raw || 'default').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'default';
}

export function bumpStats(platform, key, delta = 1) {
  try {
    const p = join(dataDir(platform), 'stats.json');
    const st = readJsonFile(p, {});
    st[key] = (Number(st[key]) || 0) + delta;
    st.updatedAt = Date.now();
    writeJsonAtomic(p, st);
  } catch {
    // Non-blocking
  }
}

export function getStats(platform) {
  return readJsonFile(join(dataDir(platform), 'stats.json'), {});
}

// --- Smart Outline (0-token symbol index) ---
export function extractOutline(content, ext, maxSymbols = 26) {
  const lines = String(content || '').split(/\r?\n/);
  const symbols = [];
  const patterns = [];
  const e = String(ext || '').toLowerCase();

  if (['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'].includes(e)) {
    patterns.push(
      /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/,
      /^\s*(?:export\s+)?(?:abstract\s+)?(?:class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
      /^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/
    );
  } else if (e === '.py') {
    patterns.push(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/, /^\s*class\s+([A-Za-z_]\w*)/);
  } else if (['.cs', '.java', '.kt', '.swift'].includes(e)) {
    patterns.push(
      /^\s*(?:public|private|protected|internal|static|sealed|abstract|partial|\s)*(?:class|struct|interface|record|enum)\s+([A-Za-z_]\w*)/,
      /^\s*(?:public|private|protected|internal|static|async|override|virtual|\s)+[\w<>\[\]?]+\s+([A-Za-z_]\w*)\s*\(/
    );
  } else if (e === '.go') {
    patterns.push(/^\s*func\s+(?:\([^)]+\)\s*)?([A-Za-z_]\w*)\s*\(/, /^\s*type\s+([A-Za-z_]\w*)\s+(?:struct|interface)/);
  } else if (e === '.rs') {
    patterns.push(/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/, /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|impl)\s+([A-Za-z_]\w*)/);
  } else if (e === '.ps1') {
    patterns.push(/^\s*function\s+([A-Za-z_][\w-]*)/i);
  } else if (e === '.md') {
    patterns.push(/^\s*(#{1,3}\s+.{2,50})/);
  } else if (e === '.html' || e === '.htm') {
    patterns.push(/^\s*function\s+([A-Za-z_$][\w$]*)\s*\(/);
  }

  if (patterns.length === 0) return { totalLines: lines.length, symbols: [] };
  const seen = new Set();
  for (let i = 0; i < lines.length && symbols.length < maxSymbols; i++) {
    const line = lines[i];
    if (!line || line.length > 260) continue;
    for (const re of patterns) {
      const m = line.match(re);
      if (m && m[1]) {
        const name = m[1].trim();
        const key = `${i + 1}:${name}`;
        if (!seen.has(key)) {
          seen.add(key);
          symbols.push(`L${i + 1} ${name}`);
        }
        break;
      }
    }
  }
  return { totalLines: lines.length, symbols };
}

// --- Read-Once File Deduplication (compaction-aware + 2nd-try override) ---
const READ_ONCE_TTL_MS = 20 * 60 * 1000;
const OVERRIDE_WINDOW_MS = 90 * 1000;

function readCacheFile(platform, sessionId) {
  return join(ensureSubdir(platform, 'read-cache'), `${safeId(sessionId)}.json`);
}

export function checkAndRecordReadOnce(platform, sessionId, absPath, mtimeMs, size, reqStart, reqEnd, finalStart, finalEnd) {
  if (!sessionId) return { duplicate: false };
  const p = readCacheFile(platform, sessionId);
  const now = Date.now();
  const data = readJsonFile(p, { entries: {}, lastDeny: null });
  const entries = data.entries && typeof data.entries === 'object' ? data.entries : {};
  const key = resolve(String(absPath)).toLowerCase();

  for (const [k, v] of Object.entries(entries)) {
    if (!v || now - (Number(v.at) || 0) > READ_ONCE_TTL_MS) delete entries[k];
  }

  const prev = entries[key];
  const sameFile = prev && prev.mtimeMs === mtimeMs && prev.size === size;
  const s0 = reqStart || 1;
  const e0 = reqEnd || Number.MAX_SAFE_INTEGER;
  const covered = sameFile && Array.isArray(prev.ranges) && prev.ranges.some((r) => s0 >= r.start && e0 <= r.end);

  if (covered) {
    const ld = data.lastDeny;
    if (ld && ld.key === key && now - (Number(ld.at) || 0) <= OVERRIDE_WINDOW_MS) {
      prev.at = now;
      try { writeJsonAtomic(p, { entries, lastDeny: null }); } catch { }
      return { duplicate: false, overridden: true };
    }
    try { writeJsonAtomic(p, { entries, lastDeny: { key, at: now } }); } catch { }
    return { duplicate: true };
  }

  const range = { start: finalStart || 1, end: finalEnd || Number.MAX_SAFE_INTEGER };
  if (sameFile && Array.isArray(prev.ranges)) {
    prev.ranges = [...prev.ranges.slice(-7), range];
    prev.at = now;
  } else {
    entries[key] = { mtimeMs, size, ranges: [range], at: now };
  }
  try { writeJsonAtomic(p, { entries, lastDeny: null }); } catch { }
  return { duplicate: false };
}

export function invalidateReadOnce(platform, sessionId, absPath) {
  if (!sessionId || !absPath) return;
  try {
    const p = readCacheFile(platform, sessionId);
    if (!existsSync(p)) return;
    const data = readJsonFile(p, null);
    if (!data?.entries) return;
    const key = resolve(String(absPath)).toLowerCase();
    if (key in data.entries) {
      delete data.entries[key];
      if (data.lastDeny?.key === key) data.lastDeny = null;
      writeJsonAtomic(p, data);
    }
  } catch { }
}

export function clearReadOnce(platform, sessionId) {
  if (!sessionId) return;
  try {
    const p = readCacheFile(platform, sessionId);
    if (existsSync(p)) unlinkSync(p);
  } catch { }
}

// --- Prompt Cache TTL State ---
export function readCacheState(platform, sessionId) {
  const dir = ensureSubdir(platform, 'cache-state');
  if (sessionId) {
    const exact = readJsonFile(join(dir, `${safeId(sessionId)}.json`), null);
    if (exact) return exact;
  }
  return readJsonFile(join(dir, '_latest.json'), null);
}

export function writeCacheState(platform, sessionId, state) {
  const dir = ensureSubdir(platform, 'cache-state');
  const payload = { ...state, sessionId: safeId(sessionId), updatedAt: Date.now() };
  if (sessionId) writeJsonAtomic(join(dir, `${safeId(sessionId)}.json`), payload);
  writeJsonAtomic(join(dir, '_latest.json'), payload);
}

export function scanHeavyDirs(cwd) {
  const base = resolve(String(cwd || process.cwd()));
  const candidates = [
    'node_modules', 'dist', 'build', 'out', '.next', '.nuxt', 'target',
    'vendor', '.venv', 'venv', '__pycache__', 'coverage', '.cache',
    'bin', 'obj', 'storybook-static', '.gradle', '.terraform',
  ];
  const found = [];
  for (const name of candidates) {
    const p = join(base, name);
    if (existsSync(p)) {
      try {
        if (statSync(p).isDirectory()) found.push(`${name}/`);
      } catch { }
    }
  }
  return found;
}

export function containsSecret(text) {
  const s = String(text || '');
  if (!s) return false;
  return (
    /\b(sk-[a-zA-Z0-9_-]{16,}|ghp_[a-zA-Z0-9]{20,}|gho_[a-zA-Z0-9]{20,}|AIza[a-zA-Z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[a-zA-Z0-9-]{10,})\b/.test(s) ||
    /(api[_-]?key|secret|token|password|passwd|bearer)\s*[:=]\s*['"]?[a-zA-Z0-9._-]{12,}/i.test(s)
  );
}

export function redactSecrets(text) {
  return String(text || '')
    .replace(/\b(sk-[a-zA-Z0-9_-]{10,}|ghp_[a-zA-Z0-9]{10,}|AIza[a-zA-Z0-9_-]{10,}|AKIA[0-9A-Z]{12,})/g, '[SECRET]')
    .replace(/((?:api[_-]?key|secret|token|password|passwd|bearer)\s*[:=]\s*['"]?)[^\s'"]{8,}/gi, '$1[SECRET]');
}

const DEFAULT_IGNORE_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'target',
  '.next', '.nuxt', '.cache', '__pycache__', '.venv', 'venv', 'coverage',
  '.pytest_cache', '.mypy_cache', 'bin', 'obj',
]);

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.svgz',
  '.pdf', '.zip', '.gz', '.tar', '.7z', '.rar', '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp3', '.wav', '.ogg', '.mp4', '.webm', '.mov', '.avi',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.o', '.obj', '.class', '.pyc', '.wasm', '.sqlite', '.db',
]);

const LOCK_FILES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb',
  'Cargo.lock', 'poetry.lock', 'uv.lock', 'composer.lock', 'Gemfile.lock',
  'go.sum', 'Pipfile.lock', 'flake.lock',
]);

export function loadIgnorePatterns(cwd, extraFiles = ['.claudeignore', '.ecogravityignore']) {
  const patterns = [];
  const base = resolve(String(cwd || process.cwd()));
  for (const name of extraFiles) {
    const fp = join(base, name);
    if (!existsSync(fp)) continue;
    try {
      const lines = readFileSync(fp, 'utf8').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        patterns.push(line);
      }
    } catch {
      // Ignore unreadable file
    }
  }
  return patterns;
}

function globToRegex(pat) {
  let clean = pat.replace(/\\/g, '/').replace(/^\/+/, '');
  const dirOnly = clean.endsWith('/');
  if (dirOnly) clean = clean.slice(0, -1);
  let rx = clean
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLE::')
    .replace(/\*/g, '[^/]*')
    .replace(/::DOUBLE::/g, '.*')
    .replace(/\?/g, '[^/]');
  if (!clean.includes('/')) {
    rx = `(^|/)${rx}`;
  } else {
    rx = `^${rx}`;
  }
  rx += dirOnly ? '(/|$)' : '(/|$)';
  try {
    return new RegExp(rx, 'i');
  } catch {
    return null;
  }
}

export function isIgnoredPath(filePath, cwd, extraFiles = ['.claudeignore', '.ecogravityignore']) {
  const norm = String(filePath || '').replace(/\\/g, '/');
  const baseName = basename(norm);
  const ext = extname(baseName).toLowerCase();

  if (BINARY_EXTS.has(ext)) return { reason: `fichier binaire (${ext})` };
  if (LOCK_FILES.has(baseName)) return { reason: `lockfile volumineux (${baseName})` };
  if (/\.min\.(js|css|mjs)$/i.test(baseName) || /\.map$/i.test(baseName)) {
    return { reason: `fichier minifié ou sourcemap (${baseName})` };
  }

  const parts = norm.split('/').filter(Boolean);
  for (const part of parts.slice(0, -1)) {
    if (DEFAULT_IGNORE_DIRS.has(part)) {
      return { reason: `dossier généré/dépendances (${part}/)` };
    }
  }

  // Check ignore patterns relative to cwd when possible
  const baseDir = resolve(String(cwd || process.cwd())).replace(/\\/g, '/');
  const abs = resolve(baseDir, String(filePath || '')).replace(/\\/g, '/');
  const rel = abs.toLowerCase().startsWith(baseDir.toLowerCase() + '/')
    ? abs.slice(baseDir.length + 1)
    : norm;

  const patterns = loadIgnorePatterns(baseDir, extraFiles);
  for (const pat of patterns) {
    if (pat.startsWith('!')) continue;
    const rx = globToRegex(pat);
    if (rx && rx.test(rel)) {
      return { reason: `exclu par règle d'ignore (${pat})` };
    }
  }
  return null;
}

export function findRtkBin() {
  const exts = process.platform === 'win32' ? ['.exe', ''] : [''];
  const candidates = [];
  for (const ext of exts) {
    candidates.push(join(homedir(), '.local', 'bin', `rtk${ext}`));
    candidates.push(join(homedir(), '.cargo', 'bin', `rtk${ext}`));
  }
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  try {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(cmd, ['rtk'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 1500 });
    const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first && existsSync(first)) return first;
  } catch {
    // Not installed
  }
  return null;
}

export function detectProjectStack(cwd) {
  const base = resolve(String(cwd || process.cwd()));
  const tags = [];
  if (existsSync(join(base, 'package.json'))) {
    const pkg = readJsonFile(join(base, 'package.json'), {});
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    if (deps.next) tags.push('Next.js');
    else if (deps.react) tags.push('React');
    else if (deps.vue) tags.push('Vue');
    else if (deps.svelte) tags.push('Svelte');
    if (deps.typescript || existsSync(join(base, 'tsconfig.json'))) tags.push('TypeScript');
    else tags.push('Node.js');
  }
  if (existsSync(join(base, 'Cargo.toml'))) tags.push('Rust');
  if (existsSync(join(base, 'pyproject.toml')) || existsSync(join(base, 'requirements.txt'))) tags.push('Python');
  if (existsSync(join(base, 'go.mod'))) tags.push('Go');
  try {
    const entries = readdirSync(base);
    if (entries.some((e) => e.endsWith('.csproj') || e.endsWith('.sln'))) tags.push('.NET/C#');
    if (entries.some((e) => e.endsWith('.shopify.theme') ) || existsSync(join(base, 'shopify.theme.toml'))) tags.push('Shopify');
  } catch {
    // ignore
  }
  return tags;
}

export function listRootEntries(cwd, limit = 20) {
  try {
    const items = readdirSync(resolve(String(cwd || process.cwd())), { withFileTypes: true })
      .filter((d) => !DEFAULT_IGNORE_DIRS.has(d.name) && d.name !== '.DS_Store')
      .map((d) => (d.isDirectory() ? `${d.name}/` : d.name))
      .sort((a, b) => {
        const aDir = a.endsWith('/');
        const bDir = b.endsWith('/');
        if (aDir !== bDir) return aDir ? -1 : 1;
        return a.localeCompare(b);
      });
    return items.slice(0, limit);
  } catch {
    return [];
  }
}

export function getGitBrief(cwd) {
  const base = resolve(String(cwd || process.cwd()));
  if (!existsSync(join(base, '.git'))) return null;
  try {
    const branch = execFileSync('git', ['-C', base, 'branch', '--show-current'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
    }).trim();
    const status = execFileSync('git', ['-C', base, 'status', '--short'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
    }).trim().split(/\r?\n/).filter(Boolean);
    const log = execFileSync('git', ['-C', base, 'log', '-n', '3', '--oneline'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
    }).trim().split(/\r?\n/).filter(Boolean);
    return { branch: branch || 'DETACHED', status, log };
  } catch {
    return null;
  }
}

export function handoffPath(platform, cwd) {
  return join(ensureSubdir(platform, 'handoffs'), `${projectHash(cwd)}.md`);
}

export function writeHandoff(platform, cwd, text) {
  const p = handoffPath(platform, cwd);
  writeFileSync(p, redactSecrets(String(text || '').trim()) + '\n', 'utf8');
  return p;
}

export function readHandoff(platform, cwd, maxAgeMs = 24 * 60 * 60 * 1000) {
  try {
    const p = handoffPath(platform, cwd);
    if (!existsSync(p)) return '';
    const st = statSync(p);
    if (Date.now() - st.mtimeMs > maxAgeMs) return '';
    return readFileSync(p, 'utf8').trim();
  } catch {
    return '';
  }
}

export function memoryFile(platform, cwd) {
  return join(ensureSubdir(platform, 'memory'), `${projectHash(cwd)}.json`);
}

export function readMemoryLessons(platform, cwd) {
  const list = readJsonFile(memoryFile(platform, cwd), []);
  return Array.isArray(list) ? list : [];
}

export function recordMemoryLesson(platform, cwd, failedCmd, fixedCmd) {
  if (!failedCmd || !fixedCmd || failedCmd === fixedCmd) return false;
  if (containsSecret(failedCmd) || containsSecret(fixedCmd)) return false;
  const p = memoryFile(platform, cwd);
  const list = readMemoryLessons(platform, cwd);
  const f = redactSecrets(failedCmd).slice(0, 140);
  const ok = redactSecrets(fixedCmd).slice(0, 140);
  const filtered = list.filter((it) => !(it.failed === f && it.fixed === ok));
  filtered.unshift({ failed: f, fixed: ok, at: Date.now() });
  writeJsonAtomic(p, filtered.slice(0, 15));
  bumpStats(platform, 'lessonsRecorded', 1);
  return true;
}

export function verifyFileSyntax(filePath) {
  const fp = resolve(String(filePath || ''));
  if (!existsSync(fp)) return null;
  let st;
  try { st = statSync(fp); } catch { return null; }
  if (!st.isFile() || st.size > 2 * 1024 * 1024) return null;

  const ext = extname(fp).toLowerCase();
  try {
    if (ext === '.json') {
      JSON.parse(readFileSync(fp, 'utf8'));
      return null;
    }
    if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
      execFileSync(process.execPath, ['--check', fp], {
        stdio: ['ignore', 'pipe', 'pipe'], timeout: 4000,
      });
      return null;
    }
    if (ext === '.py') {
      const py = process.platform === 'win32' ? 'python' : 'python3';
      try {
        execFileSync(py, ['-m', 'py_compile', fp], {
          stdio: ['ignore', 'pipe', 'pipe'], timeout: 4000,
        });
      } catch (e) {
        if (e?.code === 'ENOENT') return null;
        throw e;
      }
      return null;
    }
    if (ext === '.ps1') {
      const content = readFileSync(fp, 'utf8');
      if (/(^|[^&])&&([^&]|$)|(^|[^|])\|\|([^|]|$)/.test(content.replace(/#.*/g, ''))) {
        return `Syntaxe incompatible PowerShell 5.1 détectée (&& ou ||) dans ${basename(fp)}`;
      }
      if (process.platform === 'win32') {
        const psCheck = "$e=$null; [System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$null,[ref]$e) | Out-Null; if($e -and $e.Count -gt 0){ $e[0].Message; exit 1 }";
        try {
          execFileSync('powershell.exe', ['-NoProfile', '-Command', psCheck, fp], {
            encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 4000,
          });
        } catch (e) {
          if (e?.code === 'ENOENT') return null;
          const msg = (e?.stdout || e?.stderr || '').toString().trim();
          return msg ? `${basename(fp)} : ${msg.split(/\r?\n/)[0]}` : `Erreur syntaxique PowerShell dans ${basename(fp)}`;
        }
      }
      return null;
    }
    if (ext === '.html' || ext === '.htm') {
      const html = readFileSync(fp, 'utf8');
      const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
      for (const m of scripts) {
        const attrs = m[0].slice(0, m[0].indexOf('>'));
        if (/\bsrc\s*=|\btype\s*=\s*["']application\/(ld\+)?json["']/i.test(attrs)) continue;
        const code = m[1].trim();
        if (!code) continue;
        // eslint-disable-next-line no-new-func
        new Function(code);
      }
      return null;
    }
  } catch (e) {
    const raw = (e?.stderr || e?.stdout || e?.message || 'Erreur de syntaxe').toString().trim();
    const first = raw.split(/\r?\n/).filter(Boolean).slice(0, 3).join(' | ');
    return `${basename(fp)} : ${first.slice(0, 260)}`;
  }
  return null;
}

export function classifyPromptLevel(prompt) {
  const raw = String(prompt || '').trim();
  if (!raw) return { level: 'low', reason: 'Prompt vide' };
  // Strip fenced code blocks and quoted blocks to avoid length bias
  const stripped = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^>.*$/gm, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const s = stripped.toLowerCase();

  if (/\b(traduis|translate|résume|resume|summarize|corrige les fautes|orthographe|reformule|trie|format|convertis|liste|quelle heure|c'est quoi|bonjour|salut|merci|ok|go|oui|non|continue|stop)\b/.test(s) &&
      !/\b(architecture|refactor|migration|debug|race condition|sécurité|security|audit|perf|performance|deadlock|optimise|design)\b/.test(s)) {
    return { level: 'low', reason: 'Tâche simple ou conversationnelle' };
  }

  const hardSignals = [
    /\b(architecture|micro-?service|distributed|system design|conception)\b/,
    /\b(race condition|deadlock|memory leak|fuite mémoire|corrupt|concurrency)\b/,
    /\b(security|sécurité|vulnérabilité|cve|auth|oauth|jwt|crypt)\b/,
    /\b(migration|refonte|full rewrite|refactor.*(all|tout|entier|global))\b/,
    /\b(audit complet|deep dive|root cause|analyse approfondie|recherches? intensi\w*)\b/,
    /\b(optimis(?:e|er|ation)\b.{0,50}\b(?:plug-?in|quota|perf(?:ormances?)?|moteur|plateformes?))\b/,
  ];
  const hardCount = hardSignals.filter((r) => r.test(s)).length;
  if (hardCount >= 2 || /\b(ultrathink|extra high|xhigh|effort max)\b/.test(s)) {
    return { level: 'xhigh', reason: 'Complexité critique ou multi-domaine' };
  }
  if (hardCount === 1 || /\b(debug|pourquoi.*échoue|bug|erreur|plan|conçois|implémente|optimise)\b/.test(s)) {
    return { level: 'high', reason: 'Conception ou diagnostic non trivial' };
  }
  if (/\b(cherche|trouve|explore|liste tous|où est|grep|inspecte|parcours)\b/.test(s)) {
    return { level: 'scout', reason: 'Exploration multi-fichiers' };
  }
  if (/\b(modifie|ajoute|crée|corrige|mets à jour|renomme|fix|update|edit|test)\b/.test(s)) {
    return { level: 'medium', reason: 'Modification ciblée' };
  }
  return { level: 'low', reason: 'Demande brève directe' };
}
