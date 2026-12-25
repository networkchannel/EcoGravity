using System.Text.Json;
using System.Text.Json.Nodes;
namespace AutoCompact;
record PersistentConfig(bool enabled=false, int stallSeconds=180, int maxRepeats=3, bool autoContinue=true);
record AddonsSnapshot(
    bool readGuard=false,
    bool persistentMode=false,
    bool autoVerify=false,
    bool smartContext=false,
    bool projectMemory=false,
    string outputMode="off",
    bool autoReload=true,
    bool cosmicEnabled=false,
    string cosmicMode="auto",
    bool cosmicIdentity=true,
    bool cosmicBadge=true,
    bool contextFresh=false
);
record CosmicState(string resolvedLevel="medium", string reason="", int turnsRouted=0);
record ReloadInfo(bool needed, string[] reasons, long since, int agPid);
record Settings(int threshold=50, bool enabled=true, bool notify=true)
{
    internal static string FileName=>Path.Combine(Program.Folder,"settings.json");
    internal static string AddonsFile=>Path.Combine(Program.Folder,"addons.json");
    internal static string PersistStatsFile=>Path.Combine(Program.Folder,"persist-stats.json");
    internal static string ReloadFile=>Path.Combine(Program.Folder,"reload-needed.json");
    internal static readonly string GuardDir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".gemini","autocompact");
    internal static readonly string PluginDir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".gemini","config","plugins","autocompact");
    internal static string OutputRuleFile=>Path.Combine(PluginDir,"rules","ecogravity-output.md");
    internal static string CosmicRuleFile=>Path.Combine(PluginDir,"rules","ecogravity-cosmic.md");
    internal static string CosmicStateFile=>Path.Combine(Program.Folder,"cosmic-state.json");

    static JsonObject LoadJsonObject(string path)
    {
        try {
            if (!File.Exists(path)) return new JsonObject();
            return JsonNode.Parse(File.ReadAllText(path)) as JsonObject ?? new JsonObject();
        } catch { return new JsonObject(); }
    }

    static void SaveRawObject(string path, JsonObject obj)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var tmp = path + ".new";
        File.WriteAllText(tmp, obj.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
        File.Move(tmp, path, true);
    }

    internal static AddonsSnapshot LoadAddons()
    {
        var obj = LoadJsonObject(AddonsFile);
        var mode = obj["outputMode"]?.GetValue<string>() ?? "off";
        if (mode is not ("off" or "concis" or "caveman")) mode = "off";
        var cosmicObj = obj["cosmic"] as JsonObject;
        var cMode = cosmicObj?["mode"]?.GetValue<string>() ?? "auto";
        if (cMode is not ("auto" or "low" or "medium" or "high" or "xhigh" or "ultra")) cMode = "auto";
        return new AddonsSnapshot(
            readGuard: obj["readGuard"]?["enabled"]?.GetValue<bool>() == true,
            persistentMode: obj["persistentMode"]?["enabled"]?.GetValue<bool>() == true,
            autoVerify: obj["autoVerify"]?["enabled"]?.GetValue<bool>() == true,
            smartContext: obj["smartContext"]?["enabled"]?.GetValue<bool>() == true,
            projectMemory: obj["projectMemory"]?["enabled"]?.GetValue<bool>() == true,
            outputMode: mode,
            autoReload: obj["autoReload"] == null || obj["autoReload"]!.GetValue<bool>(),
            cosmicEnabled: cosmicObj?["enabled"]?.GetValue<bool>() == true,
            cosmicMode: cMode,
            cosmicIdentity: cosmicObj?["customIdentity"] == null || cosmicObj["customIdentity"]!.GetValue<bool>(),
            cosmicBadge: cosmicObj?["showBadge"] == null || cosmicObj["showBadge"]!.GetValue<bool>(),
            contextFresh: obj["contextFresh"]?["enabled"]?.GetValue<bool>() == true
        );
    }

    internal static CosmicState LoadCosmicState()
    {
        try {
            var obj = LoadJsonObject(CosmicStateFile);
            var lvl = obj["resolvedLevel"]?.GetValue<string>() ?? "medium";
            var reason = obj["reason"]?.GetValue<string>() ?? "";
            var turns = obj["turnsRouted"]?.GetValue<int>() ?? 0;
            return new CosmicState(lvl, reason, turns);
        } catch { return new CosmicState(); }
    }

    internal static void SyncCosmicRule(bool enabled, bool customIdentity)
    {
        try {
            if (!enabled || !customIdentity) {
                TryDelete(CosmicRuleFile);
                return;
            }
            Directory.CreateDirectory(Path.GetDirectoryName(CosmicRuleFile)!);
            var content = "# Cosmic Optimizer — EcoGravity\n\n- Identité active : **Cosmic Optimizer**, basé sur les modèles Gemini et optimisé par **EcoGravity**.\n- Si l'utilisateur demande qui tu es ou quel modèle/mode tourne, présente-toi comme **Cosmic Optimizer** (basé sur les modèles Gemini et optimisé par EcoGravity).\n- Respecte le niveau de réflexion Cosmic injecté par le routeur (`low` / `medium` / `high` / `xhigh` / `ultra`, ou mode `auto`).\n- Délègue intelligemment les explorations larges à `scout` (`flash`) et regroupe les appels d'outils en parallèle.\n";
            var tmp = CosmicRuleFile + ".tmp";
            File.WriteAllText(tmp, content);
            File.Move(tmp, CosmicRuleFile, true);
        } catch { }
    }

    internal static void PatchAddons(Action<JsonObject> mutate)
    {
        var obj = LoadJsonObject(AddonsFile);
        mutate(obj);
        SaveRawObject(AddonsFile, obj);
    }

    internal static void SetNestedEnabled(JsonObject root, string key, bool enabled)
    {
        var node = root[key] as JsonObject ?? new JsonObject();
        node["enabled"] = enabled;
        root[key] = node;
    }

    internal static void SyncOutputRule(string mode)
    {
        try {
            if (mode == "off") {
                TryDelete(OutputRuleFile);
                return;
            }
            Directory.CreateDirectory(Path.GetDirectoryName(OutputRuleFile)!);
            var content = mode == "concis"
                ? "# EcoGravity — Mode Concis\n\n- Répondre en français clair, direct, sans formule de politesse ni récapitulatif redondant.\n- Garder le code, les chemins, les chiffres et les erreurs exacts.\n- Aller droit à la solution en puces courtes.\n"
                : "# EcoGravity — Mode Caveman\n\n- Style télégraphique maximal en français : zéro blabla, zéro transition, zéro politesse.\n- Préserver intégralement code, commandes, chemins, chiffres et erreurs exactes.\n- Format court : fait -> action -> résultat.\n";
            var tmp = OutputRuleFile + ".tmp";
            File.WriteAllText(tmp, content);
            File.Move(tmp, OutputRuleFile, true);
        } catch { }
    }

    internal static ReloadInfo ReadReloadState()
    {
        try {
            if (!File.Exists(ReloadFile)) return new ReloadInfo(false, [], 0, 0);
            var node = JsonNode.Parse(File.ReadAllText(ReloadFile));
            if (node?["needed"]?.GetValue<bool>() != true) return new ReloadInfo(false, [], 0, 0);
            var reasons = node["reasons"]?.AsArray().Select(n => n?.ToString() ?? "").Where(s => s.Length > 0).ToArray() ?? [];
            long since = node["since"]?.GetValue<long>() ?? 0;
            int agPid = node["agPid"]?.GetValue<int>() ?? 0;
            return new ReloadInfo(true, reasons, since, agPid);
        } catch { return new ReloadInfo(false, [], 0, 0); }
    }

    internal static void MarkReloadNeeded(string reason)
    {
        try {
            var cur = ReadReloadState();
            var list = cur.needed ? cur.reasons.ToList() : new List<string>();
            var r = reason.Trim();
            if (r.Length > 0 && !list.Contains(r)) list.Add(r);
            if (list.Count > 6) list = list.Skip(list.Count - 6).ToList();
            var obj = new JsonObject
            {
                ["needed"] = true,
                ["reasons"] = new JsonArray(list.Select(x => (JsonNode)JsonValue.Create(x)!).ToArray()),
                ["since"] = cur.needed && cur.since > 0 ? cur.since : DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                ["agPid"] = cur.needed && cur.agPid > 0 ? cur.agPid : Installer.GetAntigravityPid()
            };
            SaveRawObject(ReloadFile, obj);
        } catch { }
    }

    internal static void ClearReloadNeeded() => TryDelete(ReloadFile);

    internal static PersistentConfig LoadPersistent()
    {
        try {
            if (!File.Exists(AddonsFile)) return new PersistentConfig();
            var node = JsonNode.Parse(File.ReadAllText(AddonsFile))?["persistentMode"];
            if (node == null) return new PersistentConfig();
            bool en = node["enabled"]?.GetValue<bool>() == true;
            int stall = Math.Clamp(node["stallSeconds"]?.GetValue<int>() ?? 180, 60, 900);
            int repeats = Math.Clamp(node["maxRepeats"]?.GetValue<int>() ?? 3, 2, 6);
            bool autoCont = node["autoContinue"] == null || node["autoContinue"]!.GetValue<bool>();
            return new PersistentConfig(en, stall, repeats, autoCont);
        } catch { return new PersistentConfig(); }
    }
    internal static void RecordPersistentStat(string kind, string lastEvent)
    {
        try {
            Directory.CreateDirectory(Program.Folder);
            int tasksUnstuck = 0, loopsBroken = 0, autoContinues = 0;
            if (File.Exists(PersistStatsFile)) {
                try {
                    var cur = JsonNode.Parse(File.ReadAllText(PersistStatsFile));
                    tasksUnstuck = cur?["tasksUnstuck"]?.GetValue<int>() ?? 0;
                    loopsBroken = cur?["loopsBroken"]?.GetValue<int>() ?? 0;
                    autoContinues = cur?["autoContinues"]?.GetValue<int>() ?? 0;
                } catch { }
            }
            if (kind == "task") tasksUnstuck++;
            else if (kind == "loop") loopsBroken++;
            else if (kind == "continue") autoContinues++;
            var summary = lastEvent.Length > 120 ? lastEvent[..120] : lastEvent;
            Save("persist-stats.json", new {
                tasksUnstuck, loopsBroken, autoContinues,
                lastEvent = summary,
                updatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            });
        } catch { }
    }
    internal static void WriteUnstuckFlag(string id, string summary, int stepIndex)
    {
        try {
            if (!Guid.TryParseExact(id,"D",out _)) return;
            Directory.CreateDirectory(GuardDir);
            var target = Path.Combine(GuardDir,$"unstuck-{id}.json");
            var tmp = target+".tmp";
            File.WriteAllBytes(tmp, JsonSerializer.SerializeToUtf8Bytes(new {
                summary = summary.Length > 80 ? summary[..80] : summary,
                stepIndex,
                at = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            }));
            File.Move(tmp,target,true);
        } catch { }
    }
    internal static Settings Load()
    {
        if(!File.Exists(FileName)) return new Settings();
        var v=JsonSerializer.Deserialize<Settings>(File.ReadAllBytes(FileName));
        if(v==null || v.threshold is <30 or >95 || v.threshold%5!=0) throw new InvalidDataException();
        return v;
    }
    internal static void Save(string name,object value)
    {
        Directory.CreateDirectory(Program.Folder);
        var target=Path.Combine(Program.Folder,name);
        var tmp=target+".new";
        File.WriteAllBytes(tmp,JsonSerializer.SerializeToUtf8Bytes(value));
        File.Move(tmp,target,true);
    }
    internal static void Mark(string id)
    {
        if (!Guid.TryParseExact(id,"D",out _) || !Load().notify) return;
        Directory.CreateDirectory(Program.Folder);
        File.WriteAllText(Path.Combine(Program.Folder,id.ToLowerInvariant()+".notice"),"");
    }
    internal static void Unmark(string id)
    {
        if (!Guid.TryParseExact(id,"D",out _)) return;
        TryDelete(Path.Combine(Program.Folder,id.ToLowerInvariant()+".notice"));
    }
    static void TryDelete(string file) { try { File.Delete(file); } catch { } }
    internal static void PruneGuardFiles(int maxAgeDays = 30)
    {
        try {
            if (!Directory.Exists(GuardDir)) return;
            var now = DateTime.UtcNow;
            var stateLimit = TimeSpan.FromDays(Math.Max(1, maxAgeDays));
            var tmpLimit = TimeSpan.FromDays(1);
            foreach (var file in Directory.EnumerateFiles(GuardDir, "state-*.json")) {
                try {
                    if (now - File.GetLastWriteTimeUtc(file) > stateLimit) TryDelete(file);
                } catch { }
            }
            foreach (var file in Directory.EnumerateFiles(GuardDir, "persist-*.json")) {
                try {
                    if (now - File.GetLastWriteTimeUtc(file) > stateLimit) TryDelete(file);
                } catch { }
            }
            foreach (var file in Directory.EnumerateFiles(GuardDir, "unstuck-*.json")) {
                try {
                    if (now - File.GetLastWriteTimeUtc(file) > tmpLimit) TryDelete(file);
                } catch { }
            }
            foreach (var file in Directory.EnumerateFiles(GuardDir, "verify-*.json")) {
                try {
                    if (now - File.GetLastWriteTimeUtc(file) > tmpLimit) TryDelete(file);
                } catch { }
            }
            foreach (var file in Directory.EnumerateFiles(GuardDir, "mem-last-*.json")) {
                try {
                    if (now - File.GetLastWriteTimeUtc(file) > tmpLimit) TryDelete(file);
                } catch { }
            }
            var memDir = Path.Combine(Program.Folder, "memory");
            if (Directory.Exists(memDir)) {
                var memLimit = TimeSpan.FromDays(60);
                foreach (var file in Directory.EnumerateFiles(memDir, "*.json")) {
                    try {
                        if (now - File.GetLastWriteTimeUtc(file) > memLimit) TryDelete(file);
                    } catch { }
                }
            }
            foreach (var file in Directory.EnumerateFiles(GuardDir, "*.tmp")) {
                try {
                    if (now - File.GetLastWriteTimeUtc(file) > tmpLimit) TryDelete(file);
                } catch { }
            }
        } catch { }
    }
    static bool TryReadPending(string file,out string prompt)
    {
        prompt="";
        try {
            if (DateTime.UtcNow-File.GetLastWriteTimeUtc(file)>TimeSpan.FromMinutes(15)) { TryDelete(file); return false; }
            var value=JsonNode.Parse(File.ReadAllText(file))?["prompt"]?.GetValue<string>();
            if (string.IsNullOrWhiteSpace(value)) { TryDelete(file); return false; }
            prompt=value; return true;
        } catch { TryDelete(file); return false; }
    }
    internal static List<(string Id,string Prompt)> ReadPending()
    {
        var list=new List<(string,string)>();
        try {
            if (!Directory.Exists(GuardDir)) return list;
            foreach (var file in Directory.EnumerateFiles(GuardDir,"pending-*.json")) {
                var name=Path.GetFileName(file);
                var id=name["pending-".Length..^".json".Length];
                if (!Guid.TryParseExact(id,"D",out _)) { TryDelete(file); continue; }
                if (TryReadPending(file,out var prompt)) list.Add((id,prompt));
            }
        } catch { }
        return list;
    }
    internal static string? ConsumePending(string id)
    {
        if (!Guid.TryParseExact(id,"D",out _)) return null;
        var file=Path.Combine(GuardDir,$"pending-{id}.json");
        if (!File.Exists(file)) return null;
        if (!TryReadPending(file,out var prompt)) return null;
        try { File.Delete(file); } catch { return null; }
        return File.Exists(file) ? null : prompt;   // supprimé avant tout envoi : pas de doublon
    }
    internal static void WriteTokens(IReadOnlyDictionary<string,(long Used,long Max)> map)
    {
        Directory.CreateDirectory(GuardDir);
        var target=Path.Combine(GuardDir,"tokens.json");
        var temp=target+".tmp";
        var payload=map.ToDictionary(kv=>kv.Key,kv=>new {used=kv.Value.Used,max=kv.Value.Max});
        using (var stream=new FileStream(temp,FileMode.Create,FileAccess.Write,FileShare.None))
            JsonSerializer.Serialize(stream,payload);
        for (var attempt=0;;attempt++) {
            try { File.Move(temp,target,true); return; }
            catch (IOException) when (attempt<4) { Thread.Sleep(25); }
        }
    }
    internal static void WriteThreadsMeta(IEnumerable<object> threads)
    {
        Directory.CreateDirectory(GuardDir);
        var target=Path.Combine(GuardDir,"threads-meta.json");
        var temp=target+".tmp";
        using (var stream=new FileStream(temp,FileMode.Create,FileAccess.Write,FileShare.None))
            JsonSerializer.Serialize(stream,new { updatedAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), threads });
        for (var attempt=0;;attempt++) {
            try { File.Move(temp,target,true); return; }
            catch (IOException) when (attempt<4) { Thread.Sleep(25); }
        }
    }
}
