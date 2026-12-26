#!/usr/bin/env bash
set -euo pipefail

ADAPTER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$ADAPTER_DIR/../.." && pwd)"
CLAUDE_DIR="$HOME/.claude"
ECO_DIR="$CLAUDE_DIR/ecogravity"
SETTINGS="$CLAUDE_DIR/settings.json"
UNINSTALL=0
NO_STATUSLINE=0

for arg in "$@"; do
  case "$arg" in
    --uninstall) UNINSTALL=1 ;;
    --no-statusline) NO_STATUSLINE=1 ;;
  esac
done

if [ "$UNINSTALL" -eq 1 ]; then
  command -v claude >/dev/null 2>&1 && claude plugin uninstall ecogravity@ecogravity >/dev/null 2>&1 || true
  if [ -f "$SETTINGS" ]; then
    cp "$SETTINGS" "$SETTINGS.bak"
    node -e "const fs=require('fs'),p=process.argv[1];const s=JSON.parse(fs.readFileSync(p,'utf8'));if(s.statusLine?.command?.includes('ecogravity'))delete s.statusLine;if(s.hooks){for(const k of Object.keys(s.hooks)){s.hooks[k]=s.hooks[k].filter(g=>!JSON.stringify(g).includes('ecogravity'));if(!s.hooks[k].length)delete s.hooks[k];}if(!Object.keys(s.hooks).length)delete s.hooks;}fs.writeFileSync(p,JSON.stringify(s,null,2)+'\n');" "$SETTINGS"
  fi
  rm -rf "$ECO_DIR"
  echo "EcoGravity retiré de Claude Code."
  exit 0
fi

command -v node >/dev/null 2>&1 || { echo "Node.js requis." >&2; exit 1; }
mkdir -p "$ECO_DIR/scripts"
cp -f "$ADAPTER_DIR"/scripts/* "$ECO_DIR/scripts/"

PLUGIN_OK=0
if command -v claude >/dev/null 2>&1; then
  if claude plugin marketplace add "$REPO_ROOT" >/dev/null 2>&1 && claude plugin install ecogravity@ecogravity >/dev/null 2>&1; then
    PLUGIN_OK=1
    echo "Plugin ecogravity@ecogravity installé via claude plugin."
  fi
fi

mkdir -p "$CLAUDE_DIR"
[ -f "$SETTINGS" ] && cp "$SETTINGS" "$SETTINGS.bak" || echo '{}' > "$SETTINGS"

node -e "
const fs=require('fs'),path=require('path');
const [settingsPath,adapterDir,ecoDir,pluginOk,noSl]=process.argv.slice(1);
const s=JSON.parse(fs.readFileSync(settingsPath,'utf8'));
if(pluginOk!=='1'){
  const tpl=fs.readFileSync(path.join(adapterDir,'hooks','hooks.json'),'utf8').replaceAll('\${CLAUDE_PLUGIN_ROOT}',ecoDir);
  const resolved=JSON.parse(tpl);
  s.hooks=s.hooks||{};
  for(const [evt,groups] of Object.entries(resolved.hooks)){
    const kept=(s.hooks[evt]||[]).filter(g=>!JSON.stringify(g).includes('ecogravity'));
    s.hooks[evt]=[...kept,...groups];
  }
}
if(noSl!=='1'){
  s.statusLine={type:'command',command:'node \"'+path.join(ecoDir,'scripts','eco-statusline.mjs')+'\"',refreshInterval:5};
}
const recEnv={ENABLE_TOOL_SEARCH:'auto:5',BASH_MAX_OUTPUT_LENGTH:'20000',MAX_MCP_OUTPUT_TOKENS:'15000',CLAUDE_CODE_SUBAGENT_MODEL:'haiku',CLAUDE_AUTOCOMPACT_PCT_OVERRIDE:'78'};
s.env=s.env||{};
for(const [k,v] of Object.entries(recEnv)){
  if(s.env[k]===undefined) s.env[k]=v;
}
fs.writeFileSync(settingsPath,JSON.stringify(s,null,2)+'\n');
" "$SETTINGS" "$ADAPTER_DIR" "$ECO_DIR" "$PLUGIN_OK" "$NO_STATUSLINE"

if [ "$PLUGIN_OK" -eq 0 ]; then
  mkdir -p "$CLAUDE_DIR/agents" "$CLAUDE_DIR/skills"
  cp -rf "$ADAPTER_DIR"/agents/* "$CLAUDE_DIR/agents/"
  cp -rf "$ADAPTER_DIR"/skills/* "$CLAUDE_DIR/skills/"
fi

echo "EcoGravity Claude Code prêt ($SETTINGS)."
