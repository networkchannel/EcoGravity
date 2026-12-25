using System.Text.Json;
using System.Text.Json.Nodes;
namespace AutoCompact;
record PersistentConfig(bool enabled=false, int stallSeconds=180, int maxRepeats=3, bool autoContinue=true);
record Settings(int threshold=50, bool enabled=true, bool notify=true)
{
    internal static string FileName=>Path.Combine(Program.Folder,"settings.json");
    internal static string AddonsFile=>Path.Combine(Program.Folder,"addons.json");
    internal static string PersistStatsFile=>Path.Combine(Program.Folder,"persist-stats.json");
    internal static readonly string GuardDir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".gemini","autocompact");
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
}
