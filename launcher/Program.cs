using System.Text.Json;
using System.Globalization;
using System.Runtime.InteropServices;

namespace AutoCompact;

static class Program
{
    internal static readonly string Folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"AutoCompact-AG");
    [STAThread]
    static void Main(string[] args)
    {
        CultureInfo.CurrentCulture=CultureInfo.GetCultureInfo("fr-FR");
        if (args.Contains("--diagnostic")) { Diagnostic().GetAwaiter().GetResult(); return; }
        if (args.Contains("--restart-antigravity")) { Installer.RestartAntigravityAsync().GetAwaiter().GetResult(); return; }
        if (args.Contains("--install-silent")) { Installer.InstallPlugin("essential", true, applyProfile: false); return; }
        if (args.Length >= 2 && args[0] == "--apply-update" && int.TryParse(args[1], out var oldPid))
        {
            Installer.ApplyUpdate(oldPid);
            return;
        }
        bool hosted = args.Length == 2 && args[0] == "--hosted";
        if (hosted && int.TryParse(args[1], out var pid)) HostPid = pid;
        bool wantShow = args.Contains("--show");
        bool wantTray = hosted || args.Contains("--tray");
        bool pluginInstalled = File.Exists(Path.Combine(Settings.PluginDir, "plugin.json"));
        using var owner = new Mutex(true, @"Local\AutoCompact-AG-1", out var first);
        if (!first)
        {
            if (wantShow || (!hosted && !args.Contains("--tray")))
                PostMessage((IntPtr)0xffff, Wake, IntPtr.Zero, IntPtr.Zero);
            return;
        }
        ApplicationConfiguration.Initialize();
        bool startHidden = wantTray && pluginInstalled && !wantShow;
        string? initialTab = !pluginInstalled ? "install" : null;
        using var window = new PanelWindow(startHidden, initialTab);
        Application.Run(window);
        GC.KeepAlive(owner);
    }
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern int RegisterWindowMessage(string name);
    [DllImport("user32.dll")]
    static extern bool PostMessage(IntPtr hwnd,int msg,IntPtr w,IntPtr l);
    internal static int HostPid;
    internal static readonly int Wake=RegisterWindowMessage("AutoCompact.AG.Show.1");
    static async Task Diagnostic()
    {
        var lines=new List<string>();
        try {
            var now=DateTimeOffset.UtcNow;
            var m=new Meter("demo","turn",5,550,1000,true,true,false,now.AddSeconds(-20));
            var start=now.AddMinutes(-1);
            bool Qualifies(Meter x)=>Policy.Eligible(x,55,start,now);
            if (!Qualifies(m) || Qualifies(m with {Idle=false}) || Qualifies(m with {Used=549}) ||
                Qualifies(m with {Max=0}) || Qualifies(m with {Normal=false}) ||
                Qualifies(m with {Completed=start}) || Qualifies(m with {Completed=now}) ||
                Qualifies(m with {Checkpoint=true}) || !Policy.Fresh(m,m) ||
                Policy.Fresh(m,m with {Turn="changed"}) || Policy.Fresh(m,m with {Steps=6}) ||
                Policy.Fresh(m,m with {Idle=false})) throw new Exception("Test");
            lines.Add("Règles de déclenchement OK");
            bool hasBundle = Installer.HasEmbeddedBundle();
            lines.Add($"Version : {Installer.EmbeddedVersion()}");
            lines.Add($"Bundle embarqué : {(hasBundle ? "OK" : "ABSENT")}");
            if (!hasBundle) throw new Exception("EcoGravity.plugin-bundle.zip manquant");
            bool cLogo = File.Exists(Path.Combine(Settings.PluginDir, "assets", "cosmic-logo.svg"));
            bool cAgent = File.Exists(Path.Combine(Settings.PluginDir, "agents", "cosmic.md"));
            bool cRouter = File.Exists(Path.Combine(Settings.PluginDir, "scripts", "eco-cosmic-router.mjs"));
            var cAddons = Settings.LoadAddons();
            lines.Add($"Cosmic assets : logo={(cLogo ? "OK" : "ABSENT")}, agent={(cAgent ? "OK" : "ABSENT")}, router={(cRouter ? "OK" : "ABSENT")}, enabled={cAddons.cosmicEnabled}, mode={cAddons.cosmicMode}");
            lines.Add(JsonSerializer.Serialize(Hub.Command("demo")));
            using var hub=Hub.Find() ?? throw new Exception("Antigravity introuvable");
            lines.Add($"Antigravity {hub.Version}");
            var threads=await hub.Recent();
            foreach(var thread in threads.Take(3)) {
                var t=await hub.Read(thread.Id);
                var x=await hub.Measure(thread.Id);
                lines.Add($"Même fil {thread.Id==t?.Id}, {t?.State}, {x.Used}/{x.Max}, repos {x.Idle}, réponse {x.Normal}, résumé {x.Checkpoint}, date {x.Completed:u}");
            }
        } catch(Exception e) { lines.Add(e.GetType().Name+" "+e.StackTrace); Environment.ExitCode=1; }
        File.WriteAllLines(Path.Combine(Environment.CurrentDirectory,"diagnostic.txt"),lines);
    }
}

static class Policy
{
    internal static bool Eligible(Meter m,int threshold,DateTimeOffset start,DateTimeOffset now) =>
        m.Normal && m.Idle && !m.Checkpoint && m.Valid && m.Percent>=threshold &&
        m.Completed>start && m.Completed<=now.AddSeconds(-15) && m.Completed>=now.AddMinutes(-10);
    internal static bool Fresh(Meter a,Meter b) => a.Key==b.Key && b.Normal && b.Idle && b.Valid && !b.Checkpoint;
}
