// Antigravity reads the banner as UI markdown only. Never copy conversation text.
const fs=require("node:fs"), path=require("node:path");
function notice(input) {
  const id = input.conversationId;
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) return {};
  const root=path.join(process.env.LOCALAPPDATA,"AutoCompact-AG");
  const file=path.join(root,id.toLowerCase()+".notice");
  if (!fs.existsSync(file)) return {};
  const time=fs.statSync(file).mtimeMs;
  fs.unlinkSync(file);
  if (Date.now()-time>7*86400000) return {};
  const config=path.join(root,"settings.json");
  if (fs.existsSync(config) && !JSON.parse(fs.readFileSync(config,"utf8")).notify) return {};
  return {injectSteps:[{systemMessage:{systemMessage:"",metadata:{
    user_markdown:"> ✦　**Contexte compressé automatiquement**"
  }}}]};
}
try { process.stdout.write(JSON.stringify(notice(JSON.parse(fs.readFileSync(0,"utf8"))))); }
catch { process.stdout.write("{}"); }
