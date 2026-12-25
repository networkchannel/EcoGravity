namespace AutoCompact;

record Pending(Meter Before, DateTimeOffset Sent);

sealed class Watcher : IDisposable
{
    internal int Threshold=50;
    internal bool Paused;
    internal bool Stopping;
    internal DateTimeOffset Start=DateTimeOffset.UtcNow;
    readonly Dictionary<string,Pending> pending=new();
    readonly Dictionary<string,DateTimeOffset> cooldown=new();
    readonly HashSet<string> attempted=new();
    readonly Dictionary<string,(DateTimeOffset Stamp,Meter Meter)> cache=new();
    readonly Dictionary<string,(long Used,long Max)> tokens=new();
    readonly Dictionary<string,DateTimeOffset> tokenSeen=new();
    readonly Dictionary<string,ThreadInfo> threadMap=new();
    string lastMetaStamp="";
    readonly Dictionary<string,(long Size,DateTimeOffset LastChange)> taskActivity=new();
    readonly Dictionary<string,bool> daemonCache=new();
    readonly HashSet<string> unstuckTasks=new();
    readonly Dictionary<string,DateTimeOffset> recoveryCooldown=new();
    DateTimeOffset lastBgCheck=DateTimeOffset.MinValue;
    DateTimeOffset lastPrune=DateTimeOffset.MinValue;
    internal bool Active { get; private set; }
    internal Action<string> Report = _=>{};
    internal Action<ThreadInfo?,Meter?> Display = (_,_)=>{};
    internal Action<string> Connection = _=>{};
    internal Hub? Client;
    internal Action Sync=()=>{};
    internal bool Locked(Meter m) => pending.ContainsKey(m.Id) || attempted.Contains(m.Key) ||
        (cooldown.TryGetValue(m.Id,out var t) && DateTimeOffset.UtcNow < t);

    void PublishTokens() { try { Settings.WriteTokens(tokens); } catch { } }
    void PublishThreadsMeta(IReadOnlyList<ThreadInfo> list, bool force=false)
    {
        try {
            var top = list.Take(15).ToArray();
            var stamp = string.Join("|", top.Select(t => {
                tokens.TryGetValue(t.Id, out var tk);
                return $"{t.Id}:{t.Updated.ToUnixTimeMilliseconds()}:{t.State}:{tk.Used}:{tk.Max}:{t.Title.Length}";
            }));
            if (!force && stamp == lastMetaStamp) return;
            lastMetaStamp = stamp;
            var payload = top.Select(t => {
                tokens.TryGetValue(t.Id, out var tk);
                return (object)new {
                    id = t.Id,
                    title = t.Title,
                    projectId = t.ProjectId,
                    environmentId = t.EnvironmentId,
                    summary = t.Summary,
                    state = t.State,
                    updatedAt = t.Updated.ToUnixTimeMilliseconds(),
                    used = tk.Used,
                    max = tk.Max
                };
            });
            Settings.WriteThreadsMeta(payload);
        } catch { }
    }
    void RecordTokens(string id, long used, long max) { tokens[id]=(used,max); tokenSeen[id]=DateTimeOffset.UtcNow; }
    void PruneMemory(IReadOnlyCollection<string> activeIds)
    {
        var now=DateTimeOffset.UtcNow;
        if (now - lastPrune < TimeSpan.FromHours(6)) return;
        lastPrune=now;
        Settings.PruneGuardFiles(30);
        foreach (var id in cooldown.Where(kv => kv.Value < now).Select(kv => kv.Key).ToArray())
            cooldown.Remove(id);
        if (attempted.Count > 200) attempted.Clear();
        if (tokens.Count > 40) {
            var keep=new HashSet<string>(pending.Keys);
            foreach (var id in activeIds) keep.Add(id);
            var toRemove=tokens.Keys
                .Where(id => !keep.Contains(id))
                .OrderByDescending(id => tokenSeen.TryGetValue(id, out var ts) ? ts : DateTimeOffset.MinValue)
                .Skip(Math.Max(0, 40 - keep.Count))
                .ToArray();
            foreach (var id in toRemove) {
                tokens.Remove(id);
                tokenSeen.Remove(id);
            }
        }
    }

    internal async Task<bool> Send(Meter before,bool manual)
    {
        if (Client==null || Locked(before)) return false;
        var item=await Client.Read(before.Id);
        if (item?.State!="RUN_STATE_IDLE") return false;
        var after=await Client.Measure(before.Id);
        Sync();
        if (Stopping || !Policy.Fresh(before,after) || Locked(after)) return false;
        var now=DateTimeOffset.UtcNow;
        if (!manual && (Paused || !Policy.Eligible(after,Threshold,Start,now))) return false;
        attempted.Add(after.Key);
        cooldown[after.Id]=now.AddMinutes(10);
        pending[after.Id]=new(after,now);
        cache.Remove(after.Id);
        try { Settings.Mark(after.Id); } catch { }
        try {
            await Client.Compact(after.Id);
            Report("/compact envoyé. Vérification du résumé en cours…");
        } catch {
            Settings.Unmark(after.Id);
            Report("Envoi incertain. Vérification en cours, sans nouvel envoi.");
        }
        return true;
    }

    static bool IsLikelyDaemonCommand(string desc)
    {
        if (string.IsNullOrWhiteSpace(desc)) return false;
        var d = desc.ToLowerInvariant();
        string[] hints = ["npm run dev", "pnpm dev", "yarn dev", "next dev", "vite", "watch", "nodemon",
            "uvicorn", "runserver", "http.server", " serve ", "ngrok", "cloudflared", "tail -f", "wait-event"];
        return hints.Any(h => d.Contains(h, StringComparison.Ordinal));
    }

    async Task CheckPersistentTasks()
    {
        var cfg = Settings.LoadPersistent();
        if (!cfg.enabled || Client == null || Stopping) return;
        var now = DateTimeOffset.UtcNow;
        if (now - lastBgCheck < TimeSpan.FromSeconds(10)) return;
        lastBgCheck = now;
        List<BgTask> tasks;
        try { tasks = await Client.ListBackgroundTasks(); }
        catch { return; }

        var liveIds = tasks.Select(t => t.TaskId).ToHashSet();
        foreach (var k in taskActivity.Keys.Where(k => !liveIds.Contains(k)).ToArray()) taskActivity.Remove(k);
        foreach (var k in daemonCache.Keys.Where(k => !liveIds.Contains(k)).ToArray()) daemonCache.Remove(k);
        if (unstuckTasks.Count > 200) unstuckTasks.Clear();

        foreach (var t in tasks)
        {
            if (Stopping) return;
            if (string.IsNullOrEmpty(t.TaskId) || unstuckTasks.Contains(t.TaskId)) continue;
            if (!daemonCache.TryGetValue(t.TaskId, out var isDaemon))
            {
                isDaemon = IsLikelyDaemonCommand(t.Description) || await Client.IsStepDaemon(t.ConversationId, t.StepIndex);
                daemonCache[t.TaskId] = isDaemon;
            }
            if (isDaemon) continue;

            var start = t.StartTime == default ? now : t.StartTime;
            long size = -1;
            DateTimeOffset mtime = start;
            if (!string.IsNullOrEmpty(t.LogPath) && File.Exists(t.LogPath))
            {
                try {
                    var fi = new FileInfo(t.LogPath);
                    size = fi.Length;
                    mtime = fi.LastWriteTimeUtc > start ? fi.LastWriteTimeUtc : start;
                } catch { }
            }

            if (!taskActivity.TryGetValue(t.TaskId, out var prev) || size != prev.Size || mtime > prev.LastChange)
            {
                var changedAt = size != -1 ? mtime : start;
                if (taskActivity.ContainsKey(t.TaskId) && size != prev.Size) changedAt = now;
                taskActivity[t.TaskId] = (size, changedAt);
            }

            var lastChange = taskActivity[t.TaskId].LastChange;
            if ((now - start).TotalSeconds >= cfg.stallSeconds && (now - lastChange).TotalSeconds >= cfg.stallSeconds)
            {
                unstuckTasks.Add(t.TaskId);
                var shortSum = string.IsNullOrWhiteSpace(t.Summary) ? $"step {t.StepIndex}" : t.Summary.Trim();
                if (shortSum.Length > 48) shortSum = shortSum[..48] + "…";
                try
                {
                    await Client.CancelStep(t.ConversationId, t.StepIndex);
                    Settings.RecordPersistentStat("task", shortSum);
                    Settings.WriteUnstuckFlag(t.ConversationId, shortSum, t.StepIndex);
                    Report($"Persistent Mode   ·   tâche bloquée libérée ({shortSum})");
                    if (cfg.autoContinue && (!recoveryCooldown.TryGetValue(t.ConversationId, out var until) || now >= until))
                    {
                        recoveryCooldown[t.ConversationId] = now.AddMinutes(5);
                        var convId = t.ConversationId;
                        _ = Task.Run(async () =>
                        {
                            try {
                                await Task.Delay(2000);
                                if (Stopping || Client == null) return;
                                if ((await Client.Read(convId))?.State == "RUN_STATE_IDLE")
                                    await Client.SendText(convId, $"EcoGravity Persistent Mode : la commande bloquée « {shortSum} » a été arrêtée après {cfg.stallSeconds}s sans activité. Contourne le blocage et poursuis la tâche en cours.");
                            } catch { }
                        });
                    }
                }
                catch { }
            }
        }
    }

    async Task Verify()
    {
        foreach(var (id,p) in pending.ToArray()) {
            var elapsed=DateTimeOffset.UtcNow-p.Sent;
            Meter m;
            try {
                m=await Client!.Measure(id);
            } catch (Exception ex) when (ex is InvalidDataException or HttpRequestException or System.Text.Json.JsonException) {
                if (elapsed.TotalMinutes>=4) {
                    pending.Remove(id);
                    Settings.Unmark(id);
                    Report("Résumé non confirmé après 4 min. Vérifie le fil dans Antigravity.");
                }
                continue;
            }
            if (m.Valid) { RecordTokens(id,m.Used,m.Max); PublishTokens(); }
            bool progressed=m.Steps>p.Before.Steps && m.Turn!=p.Before.Turn;
            bool shrunk=m.Valid && p.Before.Valid && m.Used<p.Before.Used*0.85m;
            bool cp=false;
            if (progressed) {
                if (m.Checkpoint || m.AfterCompaction) cp=true;
                else if (elapsed.TotalSeconds>=10 || elapsed.TotalMinutes>=4) {
                    try { cp=await Client!.HasCheckpointSince(id,p.Before.Steps); } catch { }
                }
            }
            bool confirmed=progressed && (shrunk || cp);
            if (confirmed) {
                if (!shrunk && !m.Idle && elapsed.TotalSeconds<90) continue;
                pending.Remove(id);
                cache.Remove(id);
                Settings.Unmark(id);
                Report(m.Valid && p.Before.Valid && m.Used<p.Before.Used
                    ? $"Résumé confirmé   ·   {p.Before.Used:N0} → {m.Used:N0} jetons"
                    : "Résumé confirmé dans Antigravity.");
                continue;
            }
            if (elapsed.TotalMinutes>=4) {
                bool lateCp=false;
                try { lateCp=await Client!.HasCheckpointSince(id,p.Before.Steps); } catch { }
                pending.Remove(id);
                cache.Remove(id);
                Settings.Unmark(id);
                if (lateCp)
                    Report(m.Valid && p.Before.Valid && m.Used<p.Before.Used
                        ? $"Résumé confirmé   ·   {p.Before.Used:N0} → {m.Used:N0} jetons"
                        : "Résumé confirmé dans Antigravity.");
                else
                    Report("Résumé non confirmé après 4 min. Vérifie le fil dans Antigravity.");
                continue;
            }
            if (m.Idle && m.Steps>p.Before.Steps && elapsed.TotalSeconds>20) {
                ThreadInfo? t=null;
                try { t=await Client!.Read(id); } catch { }
                if (t?.State=="RUN_STATE_IDLE") {
                    bool finalCp=false;
                    try { finalCp=await Client!.HasCheckpointSince(id,p.Before.Steps); } catch { }
                    pending.Remove(id);
                    cache.Remove(id);
                    Settings.Unmark(id);
                    if (finalCp)
                        Report(m.Valid && p.Before.Valid && m.Used<p.Before.Used
                            ? $"Résumé confirmé   ·   {p.Before.Used:N0} → {m.Used:N0} jetons"
                            : "Résumé confirmé dans Antigravity.");
                    else
                        Report("Aucun résumé confirmé. Vérifie le dernier échange.");
                }
            }
        }
    }

    internal async Task Poll()
    {
        try {
            Client ??= await Task.Run(Hub.Find);
            if (Client==null) { Active=false; Connection("En attente d’Antigravity"); Display(null,null); return; }
            var list=await Client.Recent();
            foreach (var item in list) threadMap[item.Id] = item;
            Connection("Antigravity "+Client.Version);
            Active=list.Any(t=>t.State=="RUN_STATE_RUNNING") || pending.Count>0;
            await Verify();
            if (pending.Count>0) Active=true;
            var queued=Settings.ReadPending();
            var queuedIds=queued.Select(q=>q.Id).ToHashSet();
            bool measured=false;
            if (!Paused && queued.Count>0) {
                Active=true;
                foreach (var (id,_) in queued) {
                    if (Stopping) return;
                    if (pending.ContainsKey(id)) continue;                 // vérification déjà en cours
                    try {
                        if ((await Client.Read(id))?.State!="RUN_STATE_IDLE") continue;
                        var m=await Client.Measure(id);
                        if (m.Valid) { RecordTokens(id,m.Used,m.Max); measured=true; }
                        if (m.Checkpoint) { Settings.ConsumePending(id); continue; }   // déjà compacté : pending obsolète
                        if (!m.Idle) continue;                             // fil pas encore au repos : on réessaiera
                        var prompt=Settings.ConsumePending(id);            // supprimé avant l'envoi réseau
                        if (string.IsNullOrWhiteSpace(prompt)) continue;
                        var sentAt=DateTimeOffset.UtcNow;
                        pending[id]=new(m,sentAt);
                        attempted.Add(m.Key);
                        cooldown[id]=sentAt.AddMinutes(10);
                        cache.Remove(id);
                        try { Settings.Mark(id); } catch { }
                        try {
                            await Client.Compact(id,prompt);
                            Report("/compact envoyé. Vérification du résumé en cours…");
                        } catch {
                            Settings.Unmark(id);
                            Report("Envoi incertain. Vérification en cours, sans nouvel envoi.");
                        }
                    } catch (Exception ex) when (ex is InvalidDataException or HttpRequestException or System.Text.Json.JsonException) {
                        continue;
                    }
                }
                if (pending.Count>0) Active=true;
            }
            if (measured) { PublishTokens(); measured=false; }
            var utcNow=DateTimeOffset.UtcNow;
            if (list.Count==0) Display(null,null);
            foreach (var t in list) {
                if (Stopping) return;
                bool first=t.Id==list[0].Id;
                bool hasPending=queuedIds.Contains(t.Id);
                if (!(first || t.State=="RUN_STATE_RUNNING" || hasPending ||
                    (!Paused && t.State=="RUN_STATE_IDLE" && t.Updated>Start && utcNow-t.Updated<=TimeSpan.FromMinutes(10)))) continue;
                Meter? m;
                try {
                    if (t.State=="RUN_STATE_IDLE" && !pending.ContainsKey(t.Id) &&
                        cache.TryGetValue(t.Id,out var old) && old.Stamp==t.Updated && old.Meter.Idle) m=old.Meter;
                    else {
                        m=await Client.Measure(t.Id);
                        cache[t.Id]=(t.Updated,m);
                    }
                } catch (Exception ex) when (ex is InvalidDataException or HttpRequestException or System.Text.Json.JsonException) {
                    if (first) Display(t,null);
                    continue;
                }
                if (m.Valid) { RecordTokens(t.Id,m.Used,m.Max); measured=true; }
                if (first) Display(t,m);
                if (!Paused && t.State=="RUN_STATE_IDLE" && !Locked(m) &&
                    Policy.Eligible(m,Threshold,Start,DateTimeOffset.UtcNow)) {
                    if (await Send(m,false)) { if (measured) PublishTokens(); break; }
                }
            }
            if (measured) PublishTokens();
            PublishThreadsMeta(list, measured);
            await CheckPersistentTasks();
            PruneMemory(list.Select(t => t.Id).ToArray());
            if (cache.Count>50) cache.Clear();
        } catch {
            Client?.Dispose(); Client=null;
            Active=false;
            cache.Clear();
            Connection("Reconnexion en cours…");
            Display(null,null);
        }
    }
    public void Dispose() { Stopping=true; Client?.Dispose(); }
}
