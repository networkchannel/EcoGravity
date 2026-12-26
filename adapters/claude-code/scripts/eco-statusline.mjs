import { basename } from 'node:path';
import { getStats, readStdinJson } from './eco-lib.mjs';

const RESET = '\x1b[0m';
const DIM = '\x1b[2m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const ORANGE = '\x1b[38;5;208m';
const RED = '\x1b[31m';

function main() {
  const input = readStdinJson();
  const model = input.model?.display_name || input.model?.id || 'Claude';
  const dir = input.workspace?.current_dir ? basename(input.workspace.current_dir) : '';
  const rawPct = input.context_window?.used_percentage;
  const pct = typeof rawPct === 'number' && Number.isFinite(rawPct) ? Math.round(rawPct) : null;
  const cost = typeof input.cost?.total_cost_usd === 'number' ? '$' + input.cost.total_cost_usd.toFixed(2) : '';

  const st = getStats('claude');
  const savedCount =
    (Number(st.readBlocked) || 0) +
    (Number(st.readClamped) || 0) +
    (Number(st.shellBlocked) || 0) +
    (Number(st.rtkRewrites) || 0) +
    (Number(st.loopsBlocked) || 0);

  let ctxPart = `${DIM}ctx —${RESET}`;
  if (pct !== null) {
    let color = GREEN;
    let tag = 'Frais';
    if (pct >= 80) { color = RED; tag = '/eco-fresh'; }
    else if (pct >= 60) { color = ORANGE; tag = '/compact'; }
    else if (pct >= 40) { color = YELLOW; tag = 'Modéré'; }
    const filled = Math.max(0, Math.min(8, Math.round((pct / 100) * 8)));
    const bar = '█'.repeat(filled) + '░'.repeat(8 - filled);
    ctxPart = `${color}${bar} ${pct}% ${tag}${RESET}`;
  }

  const parts = [`[${model}]`];
  if (dir) parts.push(dir);
  parts.push(ctxPart);
  if (cost) parts.push(`${DIM}${cost}${RESET}`);
  if (savedCount > 0) parts.push(`${DIM}eco:${savedCount}${RESET}`);

  process.stdout.write(parts.join(' · ') + '\n');
}

try {
  main();
} catch {
  process.stdout.write('[EcoGravity]\n');
}
