using System.Buffers.Binary;
using System.Diagnostics;
using System.Net;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace AutoCompact;

record ThreadInfo(string Id, string Title, string State, DateTimeOffset Updated, string ProjectId = "", string EnvironmentId = "", string Summary = "");
record BgTask(string ConversationId, string TaskId, string ToolName, string Summary, string Description, DateTimeOffset StartTime, int StepIndex, string LogPath);
record Meter(string Id, string Turn, int Steps, long Used, long Max, bool Idle,
    bool Normal, bool Checkpoint, DateTimeOffset Completed, bool AfterCompaction = false)
{
    internal decimal Percent => Max > 0 ? 100m * Used / Max : 0;
    internal bool Valid => Max > 0 && Used > 0;
    internal string Key => $"{Id}|{Turn}|{Steps}";
}

sealed class Hub : IDisposable
{
    const string Service = "exa.language_server_pb.LanguageServerService/";
    const string Conv = "product.v1.ConversationService/";
    readonly HttpClient http;
    readonly int pid, port;
    public string Version { get; }
    static string Text(JsonNode? n) => n?.ToString() ?? "";
    static long Number(JsonNode? n) => long.TryParse(Text(n), out var x) ? x : 0;
    static DateTimeOffset Time(JsonNode? n) => DateTimeOffset.TryParse(Text(n), out var t) ? t : default;
    static bool Yes(JsonNode? n) => n?.GetValue<bool>() == true;
    static void Check(bool allowed) { if (!allowed) throw new InvalidDataException(); }
    static readonly string Exe = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        @"Programs\antigravity\resources\bin\language_server.exe");

    [DllImport("iphlpapi.dll")]
    static extern uint GetExtendedTcpTable(IntPtr buffer, ref int size, bool sort, int family, int kind, int reserved);
    static bool OwnsPort(int pid, int port)
    {
        int size = 0;
        GetExtendedTcpTable(IntPtr.Zero, ref size, false, 2, 3, 0);
        if (size < 4 || size > 8388608) return false;
        var ptr = Marshal.AllocHGlobal(size);
        try {
            if (GetExtendedTcpTable(ptr, ref size, false, 2, 3, 0) != 0) return false;
            for (int i = 0; i < Marshal.ReadInt32(ptr); i++) {
                int row = 4 + 24*i;
                if (Marshal.ReadInt32(ptr,row+20) == pid &&
                    (Marshal.ReadByte(ptr,row+8)*256+Marshal.ReadByte(ptr,row+9)) == port &&
                    Marshal.ReadInt32(ptr,row+4) is 0 or 0x0100007f) return true;
            }
            return false;
        } finally { Marshal.FreeHGlobal(ptr); }
    }

    Hub(int pid, int port, string token, string version)
    {
        this.pid = pid; this.port = port; Version = version;
        http = new HttpClient(new HttpClientHandler { UseProxy=false, AllowAutoRedirect=false, UseCookies=false }) {
            BaseAddress=new Uri($"http://127.0.0.1:{port}/"), Timeout=TimeSpan.FromSeconds(6)
        };
        http.DefaultRequestHeaders.Add("Connect-Protocol-Version","1");
        http.DefaultRequestHeaders.Add("x-antigravity-csrf-token",token);
    }

    public static Hub? Find()
    {
        var dir = new DirectoryInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            @".gemini\antigravity\daemon"));
        if (!dir.Exists) return null;
        var live = new HashSet<int>();
        foreach (var proc in Process.GetProcessesByName("language_server")) {
            using (proc) try {
                if (string.Equals(proc.MainModule?.FileName, Exe, StringComparison.OrdinalIgnoreCase)) live.Add(proc.Id);
            } catch { }
        }
        if (live.Count==0) return null;
        foreach (var f in dir.GetFiles("hub_*.json").OrderByDescending(x=>x.LastWriteTimeUtc)) {
            try {
                if (f.Length>16384) continue;
                var m = JsonNode.Parse(File.ReadAllBytes(f.FullName))!;
                int p = (int)Number(m["pid"]), port = (int)Number(m["httpPort"]);
                string token = Text(m["csrfToken"]);
                if (Text(m["subclientType"])=="hub" && live.Contains(p) && port is >0 and <=65535 &&
                    token.Length>0 && OwnsPort(p,port)) return new Hub(p,port,token,Text(m["lsVersion"]));
            } catch { }
        }
        return null;
    }

    async Task<JsonNode> Call(string path, object payload, bool stream=false)
    {
        Check(OwnsPort(pid,port));
        using var limit = new CancellationTokenSource(6500);
        var ct = limit.Token;
        byte[] bytes = JsonSerializer.SerializeToUtf8Bytes(payload);
        if (stream) {
            var frame = new byte[bytes.Length+5];
            BinaryPrimitives.WriteInt32BigEndian(frame.AsSpan(1),bytes.Length);
            bytes.CopyTo(frame,5); bytes=frame;
        }
        using var req = new HttpRequestMessage(HttpMethod.Post,path) { Content = new ByteArrayContent(bytes) };
        req.Content.Headers.ContentType = new(stream?"application/connect+json":"application/json");
        using var response = await http.SendAsync(req,HttpCompletionOption.ResponseHeadersRead,ct);
        response.EnsureSuccessStatusCode();
        if (!stream) {
            await response.Content.LoadIntoBufferAsync(4*1024*1024).WaitAsync(ct);
            return JsonNode.Parse(await response.Content.ReadAsByteArrayAsync(ct))!;
        }
        using var input = await response.Content.ReadAsStreamAsync(ct);
        byte[] hdr = new byte[5];
        await input.ReadExactlyAsync(hdr,ct);
        int n = BinaryPrimitives.ReadInt32BigEndian(hdr.AsSpan(1));
        Check(hdr[0]==0 && n is >0 and <=16777216);
        byte[] data = new byte[n];
        await input.ReadExactlyAsync(data,ct);
        return JsonNode.Parse(data)?["update"] ?? throw new InvalidDataException();
    }

    static ThreadInfo? ParseThread(JsonNode? item)
    {
        string id=Text(item?["id"]);
        if (!Guid.TryParseExact(id,"D",out _) || Text(item?["metadata"]?["rootConversationId"])!=id ||
            Text(item?["metadata"]?["parentConversationId"])!="" || Yes(item?["annotations"]?["archived"])) return null;
        string title=Text(item?["annotations"]?["title"]).Replace('\r',' ').Replace('\n',' ').Trim();
        if (title.Length==0) title="Discussion "+id[..8];
        string projectId=Text(item?["metadata"]?["projectId"]);
        string environmentId=Text(item?["metadata"]?["environmentId"]);
        string summary=Text(item?["state"]?["summary"]).Replace('\r',' ').Replace('\n',' ').Trim();
        return new(id,title,Text(item?["state"]?["runState"]),Time(item?["state"]?["updateTime"]),projectId,environmentId,summary);
    }

    public async Task<List<ThreadInfo>> Recent()
    {
        var data=await Call(Conv+"ListConversations",new {parentConversationId="", pageSize=20});
        return data["conversations"]?.AsArray().Select(ParseThread).OfType<ThreadInfo>()
            .OrderByDescending(x=>x.Updated).ToList() ?? [];
    }
    public async Task<ThreadInfo?> Read(string id) =>
        ParseThread(await Call(Conv+"GetConversation",new {conversationId=id}));

    public async Task<Meter> Measure(string id)
    {
        var zero = new {startIndex=0,endIndexExclusive=0};
        var u = await Call(Service+"StreamAgentStateUpdates",new {
            conversationId=id, subscriberId=Guid.NewGuid().ToString(),
            initialStepsPageBounds=new {startIndex=-1},initialGeneratorMetadatasPageBounds=zero,
            initialExecutorMetadatasPageBounds=zero,trajectoryVerbosity="CLIENT_TRAJECTORY_VERBOSITY_PROD_UI",
            disableRehydration=true
        },true);
        return Decode(id,u);
    }

    public async Task<List<BgTask>> ListBackgroundTasks()
    {
        var data = await Call(Service+"ListBackgroundTasks", new { });
        var result = new List<BgTask>();
        var arr = data["tasks"]?.AsArray();
        if (arr == null) return result;
        foreach (var entry in arr)
        {
            var convId = Text(entry?["conversationId"]);
            var task = entry?["task"];
            if (task == null || !Guid.TryParseExact(convId, "D", out _)) continue;
            var toolName = Text(task["toolName"]);
            if (!string.Equals(toolName, "run_command", StringComparison.OrdinalIgnoreCase)) continue;
            var taskId = Text(task["taskId"]);
            var logUri = Text(task["logUri"]);
            var logPath = "";
            if (!string.IsNullOrWhiteSpace(logUri))
            {
                try { logPath = new Uri(logUri).LocalPath; } catch { }
            }
            result.Add(new BgTask(
                convId,
                taskId,
                toolName,
                Text(task["toolSummary"]),
                Text(task["description"]),
                Time(task["startTime"]),
                (int)Number(task["stepIndex"]),
                logPath
            ));
        }
        return result;
    }

    public async Task<bool> IsStepDaemon(string id, int stepIndex)
    {
        try
        {
            var zero = new { startIndex = 0, endIndexExclusive = 0 };
            int start = Math.Max(0, stepIndex);
            var u = await Call(Service+"StreamAgentStateUpdates", new {
                conversationId = id, subscriberId = Guid.NewGuid().ToString(),
                initialStepsPageBounds = new { startIndex = start, endIndexExclusive = start + 1 },
                initialGeneratorMetadatasPageBounds = zero,
                initialExecutorMetadatasPageBounds = zero,
                trajectoryVerbosity = "CLIENT_TRAJECTORY_VERBOSITY_PROD_UI",
                disableRehydration = true
            }, true);
            var step = u["mainTrajectoryUpdate"]?["stepsUpdate"]?["steps"]?.AsArray().FirstOrDefault();
            var raw = step?["generic"]?["args"]?["IsDaemon"];
            if (raw == null) return false;
            return string.Equals(raw.ToString(), "true", StringComparison.OrdinalIgnoreCase);
        }
        catch { return false; }
    }

    public async Task CancelStep(string id, int stepIndex) =>
        await Call(Service+"CancelCascadeSteps", new { cascadeId = id, stepIndices = new[] { stepIndex } });

    public async Task SendText(string id, string text) =>
        await Call(Service+"SendUserCascadeMessage", new { cascadeId = id, items = new[] { new { text } } });

    public async Task<bool> HasCheckpointSince(string id, int fromStepIndex)
    {
        var zero = new { startIndex = 0, endIndexExclusive = 0 };
        int start = Math.Max(0, fromStepIndex);
        var u = await Call(Service+"StreamAgentStateUpdates", new {
            conversationId = id, subscriberId = Guid.NewGuid().ToString(),
            initialStepsPageBounds = new { startIndex = start, endIndexExclusive = start + 25 },
            initialGeneratorMetadatasPageBounds = zero,
            initialExecutorMetadatasPageBounds = zero,
            trajectoryVerbosity = "CLIENT_TRAJECTORY_VERBOSITY_PROD_UI",
            disableRehydration = true
        }, true);
        var steps = u["mainTrajectoryUpdate"]?["stepsUpdate"]?["steps"]?.AsArray();
        if (steps == null) return false;
        foreach (var step in steps)
        {
            if (Text(step?["type"]) == "CORTEX_STEP_TYPE_CHECKPOINT" &&
                Text(step?["status"]) == "CORTEX_STEP_STATUS_DONE" &&
                step?["error"] == null &&
                step?["checkpoint"] != null &&
                !Yes(step?["checkpoint"]?["intentOnly"]))
                return true;
        }
        return false;
    }

    internal static Meter Decode(string id, JsonNode u)
    {
        var tr=u["mainTrajectoryUpdate"];
        var meta=tr?["metadata"];
        Check(Text(u["conversationId"])==id && Text(meta?["rootConversationId"])==id &&
            Text(meta?["parentConversationId"])=="" && Text(tr?["trajectoryType"])=="CORTEX_TRAJECTORY_TYPE_CASCADE" &&
            Text(meta?["interactionMode"])=="INTERACTION_MODE_INTERACTIVE");
        var steps=tr?["stepsUpdate"];
        var last=steps?["steps"]?.AsArray().LastOrDefault();
        var count=(int)Number(steps?["totalLength"]);
        string kind=Text(last?["type"]);
        var usage=u["contextWindowUsage"];
        var turn=Text(u["turnsUpdate"]?["turns"]?.AsArray().LastOrDefault()?["startTime"]);
        bool done=Text(last?["status"])=="CORTEX_STEP_STATUS_DONE" && last?["error"]==null &&
            count>0 && Number(steps?["indices"]?.AsArray().LastOrDefault())==count-1 &&
            kind==Text(tr?["lastStepType"]);
        bool lastBusy=Text(last?["status"]) is "CORTEX_STEP_STATUS_RUNNING" or "CORTEX_STEP_STATUS_PENDING" or "CORTEX_STEP_STATUS_WAITING" or "CORTEX_STEP_STATUS_GENERATING";
        bool idle=!lastBusy && new[]{"status","executableStatus","executorLoopStatus"}
            .All(k=>Text(u[k])=="CASCADE_RUN_STATUS_IDLE") && u["activeHook"]==null;
        bool checkpoint=done && kind=="CORTEX_STEP_TYPE_CHECKPOINT" && last?["checkpoint"]!=null &&
            !Yes(last?["checkpoint"]?["intentOnly"]);
        bool afterCompaction=Yes(usage?["estimatedAfterCompaction"]);
        bool normal=done && Text(u["executorMetadata"]?["terminationReason"])=="EXECUTOR_TERMINATION_REASON_NO_TOOL_CALL" && turn.Length>0 && kind=="CORTEX_STEP_TYPE_PLANNER_RESPONSE" &&
            last?["plannerResponse"]!=null && !afterCompaction;
        return new(id,turn,count,Number(usage?["estimatedTokensUsed"]),Number(usage?["maxContextTokens"]),
            idle,normal,checkpoint,Time(last?["metadata"]?["completedAt"]),afterCompaction);
    }

    internal static object Command(string id, string? prompt = null)
    {
        var text = prompt?.Trim() ?? "";
        var items = new List<object>();
        if (text.Length == 0 || text == "/compact")
        {
            items.Add(new { item = new { slashCommand = new {
                info = new { name = "compact", type = "SLASH_COMMAND_TYPE_SYSTEM" }, argumentValues = new { }
            } } });
        }
        else if (text.StartsWith("/compact ", StringComparison.Ordinal))
        {
            var focus = text[9..].Trim();
            items.Add(new { item = new { slashCommand = new {
                info = new { name = "compact", type = "SLASH_COMMAND_TYPE_SYSTEM" }, argumentValues = new { }
            } } });
            items.Add(new { text = " " + focus });
        }
        else items.Add(new { text });
        return new { cascadeId = id, items };
    }
    public async Task Compact(string id, string? prompt = null) => await Call(Service+"SendUserCascadeMessage", Command(id, prompt));
    public async Task<JsonNode> CreateConversation(string? title, string? projectId, string? environmentId, string[]? tags, string prompt, string? model = null)
    {
        var payload = new JsonObject
        {
            ["prompt"] = new JsonArray { new JsonObject { ["text"] = prompt } }
        };
        if (!string.IsNullOrWhiteSpace(title)) payload["title"] = title.Trim();
        bool includeProject = !string.IsNullOrWhiteSpace(projectId) && !string.Equals(projectId.Trim(), "outside-of-project", StringComparison.OrdinalIgnoreCase);
        if (includeProject)
        {
            payload["projectId"] = projectId!.Trim();
            if (!string.IsNullOrWhiteSpace(environmentId)) payload["environmentId"] = environmentId.Trim();
        }
        if (tags != null && tags.Length > 0)
        {
            var tagArr = new JsonArray();
            foreach (var tag in tags) if (!string.IsNullOrWhiteSpace(tag)) tagArr.Add(tag.Trim());
            if (tagArr.Count > 0) payload["tags"] = tagArr;
        }
        if (!string.IsNullOrWhiteSpace(model)) payload["model"] = model.Trim();
        return await Call(Conv + "CreateConversation", payload);
    }
    public void Dispose()=>http.Dispose();
}

