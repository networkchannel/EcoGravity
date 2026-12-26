#!/usr/bin/env bash
set -euo pipefail

ADAPTER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CODEX_DIR="$HOME/.codex"
ECO_DIR="$CODEX_DIR/ecogravity"
SKILLS_DST="$CODEX_DIR/skills"
HOOKS="$CODEX_DIR/hooks.json"
CONFIG="$CODEX_DIR/config.toml"
UNINSTALL=0

for arg in "$@"; do
  [ "$arg" = "--uninstall" ] && UNINSTALL=1
done

update_config() {
  local remove_only="$1"
  node -e "
const fs=require('fs');
const [p,removeOnly]=process.argv.slice(1);
const start='# BEGIN ECOGRAVITY', end='# END ECOGRAVITY';
let raw=fs.existsSync(p)?fs.readFileSync(p,'utf8'):'';
if(fs.existsSync(p)) fs.copyFileSync(p,p+'.bak');
raw=raw.replace(new RegExp('\\r?\\n?'+start+'[\\s\\S]*?'+end+'\\r?\\n?','g'),'\n');
if(removeOnly==='1'){ fs.writeFileSync(p,raw.trimEnd()+'\n'); process.exit(0); }
const lines=raw.split(/\r?\n/);
const fi=lines.findIndex(l=>/^\s*\[features\]\s*$/.test(l));
let needFeat=true;
if(fi>=0){
  needFeat=false;
  let ei=lines.length;
  for(let i=fi+1;i<lines.length;i++){ if(/^\s*\[/.test(lines[i])){ ei=i; break; } }
  let hh=false, hm=false, hs=false;
  for(let i=fi+1;i<ei;i++){
    if(/^\s*hooks\s*=/.test(lines[i])){ lines[i]='hooks = true'; hh=true; }
    if(/^\s*memories\s*=/.test(lines[i])){ lines[i]='memories = true'; hm=true; }
    if(/^\s*shell_snapshot\s*=/.test(lines[i])){ lines[i]='shell_snapshot = true'; hs=true; }
  }
  let at=fi+1;
  if(!hh){ lines.splice(at,0,'hooks = true'); at++; }
  if(!hm){ lines.splice(at,0,'memories = true'); at++; }
  if(!hs){ lines.splice(at,0,'shell_snapshot = true'); }
}
const block=[start];
if(needFeat) block.push('[features]','hooks = true','memories = true','shell_snapshot = true','');
block.push(
  '[profiles.eco-low]','model_reasoning_effort = \"low\"','plan_mode_reasoning_effort = \"low\"','model_verbosity = \"low\"','model_reasoning_summary = \"concise\"','tool_output_token_limit = 8000','',
  '[profiles.eco-medium]','model_reasoning_effort = \"medium\"','plan_mode_reasoning_effort = \"medium\"','model_verbosity = \"low\"','model_reasoning_summary = \"concise\"','tool_output_token_limit = 8000','',
  '[profiles.eco-high]','model_reasoning_effort = \"high\"','plan_mode_reasoning_effort = \"medium\"','model_verbosity = \"medium\"','model_reasoning_summary = \"concise\"','tool_output_token_limit = 12000','',
  '[profiles.eco-xhigh]','model_reasoning_effort = \"xhigh\"','plan_mode_reasoning_effort = \"high\"','model_verbosity = \"medium\"','model_reasoning_summary = \"concise\"','tool_output_token_limit = 12000',
  end);
const body=lines.join('\n').trimEnd();
fs.writeFileSync(p,(body?body+'\n\n':'')+block.join('\n')+'\n');
" "$CONFIG" "$remove_only"
}

if [ "$UNINSTALL" -eq 1 ]; then
  if [ -f "$HOOKS" ]; then
    cp "$HOOKS" "$HOOKS.bak"
    node -e "const fs=require('fs'),p=process.argv[1];const d=JSON.parse(fs.readFileSync(p,'utf8'));const h=d.hooks||{};for(const k of Object.keys(h)){h[k]=h[k].filter(g=>!JSON.stringify(g).includes('ecogravity'));if(!h[k].length)delete h[k];}fs.writeFileSync(p,JSON.stringify({hooks:h},null,2)+'\n');" "$HOOKS"
  fi
  [ -f "$CONFIG" ] && update_config 1
  rm -rf "$SKILLS_DST/eco-fresh" "$SKILLS_DST/eco-concis" "$SKILLS_DST/eco-audit" "$ECO_DIR"
  echo "EcoGravity retiré de OpenAI Codex."
  exit 0
fi

command -v node >/dev/null 2>&1 || { echo "Node.js requis." >&2; exit 1; }
mkdir -p "$ECO_DIR/scripts" "$SKILLS_DST"
cp -f "$ADAPTER_DIR"/scripts/* "$ECO_DIR/scripts/"
for s in eco-fresh eco-concis eco-audit; do
  mkdir -p "$SKILLS_DST/$s"
  cp -rf "$ADAPTER_DIR/skills/$s/"* "$SKILLS_DST/$s/"
done

[ -f "$HOOKS" ] && cp "$HOOKS" "$HOOKS.bak"
node -e "
const fs=require('fs');
const [hp,tp,ed]=process.argv.slice(1);
let cur={hooks:{}};
if(fs.existsSync(hp)){ try{ const p=JSON.parse(fs.readFileSync(hp,'utf8')); cur={hooks:p.hooks||{}}; }catch{} }
const tpl=JSON.parse(fs.readFileSync(tp,'utf8').replaceAll('__ECO_CODEX_DIR__',ed));
const merged={};
for(const [k,v] of Object.entries(cur.hooks)){ if(!Array.isArray(v)) continue; const kept=v.filter(g=>!JSON.stringify(g).includes('ecogravity')); if(kept.length) merged[k]=kept; }
for(const [k,v] of Object.entries(tpl.hooks)){ merged[k]=[...(merged[k]||[]),...v]; }
fs.writeFileSync(hp,JSON.stringify({hooks:merged},null,2)+'\n');
" "$HOOKS" "$ADAPTER_DIR/hooks.template.json" "$ECO_DIR"

update_config 0
echo "EcoGravity OpenAI Codex prêt ($HOOKS, $CONFIG). Lance /hooks dans Codex pour approuver les hooks."
