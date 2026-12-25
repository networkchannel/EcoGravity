using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using Microsoft.Win32;

namespace AutoCompact;

record EnvStatus(
    bool AntigravityFound,
    string AntigravityPath,
    bool NodeFound,
    string NodeVersion,
    bool WingetFound,
    bool PluginInstalled,
    string InstalledVersion,
    string EmbeddedVersion,
    bool RunningFromPluginDir
);

static class Installer
{
    internal const string BundleResourceName = "EcoGravity.plugin-bundle.zip";
    internal const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    internal const string RunValueName = "EcoGravity";

    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(45) };

    internal static bool HasEmbeddedBundle()
    {
        using var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(BundleResourceName);
        return s != null;
    }

    internal static string EmbeddedVersion()
    {
        var v = Assembly.GetExecutingAssembly().GetName().Version;
        if (v == null) return "2.4.0";
        return $"{v.Major}.{v.Minor}.{Math.Max(0, v.Build)}";
    }

    internal static string? FindAntigravityExe()
    {
        foreach (var p in Process.GetProcessesByName("Antigravity"))
        {
            using (p)
            {
                try
                {
                    var path = p.MainModule?.FileName;
                    if (!string.IsNullOrWhiteSpace(path) && File.Exists(path)) return path;
                }
                catch { }
            }
        }
        var local = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            @"Programs\antigravity\Antigravity.exe");
        if (File.Exists(local)) return local;
        return null;
    }

    internal static int GetAntigravityPid()
    {
        foreach (var p in Process.GetProcessesByName("Antigravity"))
        {
            using (p)
            {
                try
                {
                    if (p.MainWindowHandle != IntPtr.Zero) return p.Id;
                }
                catch { }
            }
        }
        var first = Process.GetProcessesByName("Antigravity").FirstOrDefault();
        if (first == null) return 0;
        using (first) return first.Id;
    }

    static string? FindOnPath(string exeName)
    {
        var pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var dir in pathEnv.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var c = Path.Combine(dir.Trim(), exeName);
            if (File.Exists(c)) return c;
        }
        return null;
    }

    static (bool ok, string version) CheckNode()
    {
        try
        {
            var node = FindOnPath("node.exe");
            if (node == null) return (false, "");
            var psi = new ProcessStartInfo(node, "--version")
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            using var proc = Process.Start(psi);
            if (proc == null) return (false, "");
            if (!proc.WaitForExit(3000)) { try { proc.Kill(true); } catch { } return (true, "installé"); }
            var ver = proc.StandardOutput.ReadToEnd().Trim();
            return (proc.ExitCode == 0, ver);
        }
        catch { return (false, ""); }
    }

    static string ReadInstalledVersion()
    {
        try
        {
            var manifest = Path.Combine(Settings.PluginDir, "plugin.json");
            if (!File.Exists(manifest)) return "";
            using var doc = System.Text.Json.JsonDocument.Parse(File.ReadAllText(manifest));
            return doc.RootElement.TryGetProperty("version", out var v) ? (v.GetString() ?? "") : "";
        }
        catch { return ""; }
    }

    internal static EnvStatus DetectEnvironment()
    {
        var agExe = FindAntigravityExe();
        var (nodeOk, nodeVer) = CheckNode();
        var wingetOk = FindOnPath("winget.exe") != null;
        var manifest = Path.Combine(Settings.PluginDir, "plugin.json");
        var installed = File.Exists(manifest);
        var currentExeDir = Path.GetDirectoryName(Application.ExecutablePath) ?? "";
        var sameDir = string.Equals(
            Path.GetFullPath(currentExeDir).TrimEnd('\\'),
            Path.GetFullPath(Settings.PluginDir).TrimEnd('\\'),
            StringComparison.OrdinalIgnoreCase);

        return new EnvStatus(
            AntigravityFound: !string.IsNullOrEmpty(agExe),
            AntigravityPath: agExe ?? "",
            NodeFound: nodeOk,
            NodeVersion: nodeVer,
            WingetFound: wingetOk,
            PluginInstalled: installed,
            InstalledVersion: installed ? ReadInstalledVersion() : "",
            EmbeddedVersion: EmbeddedVersion(),
            RunningFromPluginDir: sameDir
        );
    }

    internal static bool IsStartupEnabled()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKeyPath, false);
            return !string.IsNullOrWhiteSpace(key?.GetValue(RunValueName) as string);
        }
        catch { return false; }
    }

    internal static void SetStartupEnabled(bool enabled)
    {
        var targetExe = File.Exists(Path.Combine(Settings.PluginDir, "AutoCompact.exe"))
            ? Path.Combine(Settings.PluginDir, "AutoCompact.exe")
            : Application.ExecutablePath;
        using var key = Registry.CurrentUser.CreateSubKey(RunKeyPath, true);
        if (enabled) key.SetValue(RunValueName, $"\"{targetExe}\" --tray");
        else key.DeleteValue(RunValueName, false);
    }

    static bool ShouldSkipEntry(string relPath)
    {
        var norm = relPath.Replace('\\', '/').TrimStart('/');
        if (string.Equals(norm, "mcp_config.json", StringComparison.OrdinalIgnoreCase)) return true;
        if (norm.StartsWith("rules/", StringComparison.OrdinalIgnoreCase)) return true;
        if (norm.StartsWith("agents/", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(norm, "agents/cosmic.md", StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    static bool ExtractBundle(out bool hooksChanged)
    {
        hooksChanged = false;
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(BundleResourceName)
            ?? throw new InvalidOperationException("Le bundle interne EcoGravity.plugin-bundle.zip est introuvable.");
        Directory.CreateDirectory(Settings.PluginDir);
        var hooksPath = Path.Combine(Settings.PluginDir, "hooks.json");
        var oldHooks = File.Exists(hooksPath) ? File.ReadAllText(hooksPath) : "";
        var sidecarPath = Path.Combine(Settings.PluginDir, "sidecars", "panel", "sidecar.json");
        var oldSidecar = File.Exists(sidecarPath) ? File.ReadAllText(sidecarPath) : "";

        using var archive = new ZipArchive(stream, ZipArchiveMode.Read);
        foreach (var entry in archive.Entries)
        {
            if (string.IsNullOrEmpty(entry.Name)) continue;
            if (ShouldSkipEntry(entry.FullName)) continue;
            var dest = Path.GetFullPath(Path.Combine(Settings.PluginDir, entry.FullName.Replace('/', Path.DirectorySeparatorChar)));
            var root = Path.GetFullPath(Settings.PluginDir) + Path.DirectorySeparatorChar;
            if (!dest.StartsWith(root, StringComparison.OrdinalIgnoreCase)) continue;
            Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
            var tmp = dest + ".tmp";
            using (var es = entry.Open())
            using (var fs = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None))
                es.CopyTo(fs);
            File.Move(tmp, dest, true);
        }

        var newHooks = File.Exists(hooksPath) ? File.ReadAllText(hooksPath) : "";
        var newSidecar = File.Exists(sidecarPath) ? File.ReadAllText(sidecarPath) : "";
        hooksChanged = !string.Equals(oldHooks, newHooks, StringComparison.Ordinal)
            || !string.Equals(oldSidecar, newSidecar, StringComparison.Ordinal);
        return true;
    }

    static void CopySelfToPluginDir()
    {
        var src = Path.GetFullPath(Application.ExecutablePath);
        var dst = Path.GetFullPath(Path.Combine(Settings.PluginDir, "AutoCompact.exe"));
        if (string.Equals(src, dst, StringComparison.OrdinalIgnoreCase)) return;
        Directory.CreateDirectory(Settings.PluginDir);
        try
        {
            File.Copy(src, dst, true);
        }
        catch
        {
            var tmp = dst + ".new";
            File.Copy(src, tmp, true);
            File.Move(tmp, dst, true);
        }
    }

    internal static void ApplyProfile(string profile)
    {
        switch (profile)
        {
            case "minimal":
                Settings.Save("settings.json", new Settings(50, true, true));
                Settings.PatchAddons(obj =>
                {
                    Settings.SetNestedEnabled(obj, "readGuard", false);
                    Settings.SetNestedEnabled(obj, "persistentMode", false);
                    Settings.SetNestedEnabled(obj, "autoVerify", false);
                    Settings.SetNestedEnabled(obj, "smartContext", false);
                    Settings.SetNestedEnabled(obj, "projectMemory", false);
                    obj["cosmic"] = new System.Text.Json.Nodes.JsonObject
                    {
                        ["enabled"] = false,
                        ["mode"] = "auto",
                        ["customIdentity"] = true,
                        ["showBadge"] = true
                    };
                    obj["outputMode"] = "off";
                    obj["autoReload"] = true;
                });
                Settings.SyncOutputRule("off");
                Settings.SyncCosmicRule(false, true);
                break;

            case "advanced":
                Settings.Save("settings.json", new Settings(50, true, true));
                Settings.PatchAddons(obj =>
                {
                    Settings.SetNestedEnabled(obj, "readGuard", true);
                    Settings.SetNestedEnabled(obj, "persistentMode", true);
                    Settings.SetNestedEnabled(obj, "autoVerify", true);
                    Settings.SetNestedEnabled(obj, "smartContext", true);
                    Settings.SetNestedEnabled(obj, "projectMemory", true);
                    obj["cosmic"] = new System.Text.Json.Nodes.JsonObject
                    {
                        ["enabled"] = true,
                        ["mode"] = "auto",
                        ["customIdentity"] = true,
                        ["showBadge"] = true
                    };
                    obj["outputMode"] = "concis";
                    obj["autoReload"] = true;
                });
                Settings.SyncOutputRule("concis");
                Settings.SyncCosmicRule(true, true);
                break;

            default: // essential
                Settings.Save("settings.json", new Settings(50, true, true));
                Settings.PatchAddons(obj =>
                {
                    Settings.SetNestedEnabled(obj, "readGuard", false);
                    Settings.SetNestedEnabled(obj, "persistentMode", true);
                    Settings.SetNestedEnabled(obj, "autoVerify", true);
                    Settings.SetNestedEnabled(obj, "smartContext", true);
                    Settings.SetNestedEnabled(obj, "projectMemory", true);
                    obj["cosmic"] = new System.Text.Json.Nodes.JsonObject
                    {
                        ["enabled"] = true,
                        ["mode"] = "auto",
                        ["customIdentity"] = true,
                        ["showBadge"] = true
                    };
                    obj["outputMode"] = "concis";
                    obj["autoReload"] = true;
                });
                Settings.SyncOutputRule("concis");
                Settings.SyncCosmicRule(true, true);
                break;
        }
    }

    internal static (bool ok, string message, bool reloadNeeded) InstallPlugin(string profile, bool enableStartup, bool applyProfile = true)
    {
        try
        {
            bool firstInstall = !File.Exists(Path.Combine(Settings.PluginDir, "plugin.json"));
            ExtractBundle(out var hooksChanged);
            CopySelfToPluginDir();
            if (applyProfile || firstInstall) ApplyProfile(profile);
            SetStartupEnabled(enableStartup);
            bool needReload = firstInstall || hooksChanged;
            if (needReload)
                Settings.MarkReloadNeeded(firstInstall ? "EcoGravity installé" : "Hooks EcoGravity mis à jour");
            return (true, firstInstall
                ? $"EcoGravity v{EmbeddedVersion()} installé. Recharge Antigravity pour activer le panneau."
                : $"EcoGravity mis à jour en v{EmbeddedVersion()} (configs préservées).", needReload);
        }
        catch (Exception ex)
        {
            return (false, $"Erreur d'installation : {ex.Message}", false);
        }
    }

    internal static async Task<bool> InstallNodeWithWingetAsync(Action<string> progress)
    {
        var winget = FindOnPath("winget.exe");
        if (winget == null) { progress("WinGet introuvable. Installe Node.js depuis nodejs.org."); return false; }
        progress("Installation de Node.js LTS via WinGet…");
        var psi = new ProcessStartInfo(winget, "install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements")
        {
            UseShellExecute = false,
            CreateNoWindow = true
        };
        using var proc = Process.Start(psi);
        if (proc == null) return false;
        await proc.WaitForExitAsync();
        return proc.ExitCode == 0;
    }

    internal static async Task<(bool ok, string message)> RestartAntigravityAsync()
    {
        var exe = FindAntigravityExe();
        if (string.IsNullOrEmpty(exe))
            return (false, "Antigravity.exe introuvable sur ce PC.");

        var procs = Process.GetProcessesByName("Antigravity");
        if (procs.Length > 0)
        {
            foreach (var p in procs)
            {
                try { if (p.MainWindowHandle != IntPtr.Zero) p.CloseMainWindow(); } catch { }
            }
            var deadline = DateTime.UtcNow.AddSeconds(12);
            while (DateTime.UtcNow < deadline)
            {
                if (Process.GetProcessesByName("Antigravity").Length == 0) break;
                await Task.Delay(350);
            }
            var still = Process.GetProcessesByName("Antigravity");
            foreach (var p in still) p.Dispose();
            foreach (var p in procs) p.Dispose();
            if (still.Length > 0)
                return (false, "Antigravity n'a pas fini de se fermer (sauvegarde ou boîte de dialogue ouverte).");
        }

        Settings.ClearReloadNeeded();
        await Task.Delay(600);
        Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true });
        return (true, "Antigravity relancé proprement.");
    }

    internal static async Task<(bool ok, string message)> DownloadAndApplyUpdateAsync(
        string exeUrl, string? sha256Url, Action<string> progress)
    {
        try
        {
            progress("Téléchargement de la nouvelle version…");
            var tempExe = Path.Combine(Path.GetTempPath(), "EcoGravity-update.exe");
            using (var req = new HttpRequestMessage(HttpMethod.Get, exeUrl))
            {
                req.Headers.UserAgent.ParseAdd($"EcoGravity/{EmbeddedVersion()}");
                using var res = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead);
                res.EnsureSuccessStatusCode();
                await using var fs = new FileStream(tempExe, FileMode.Create, FileAccess.Write, FileShare.None);
                await res.Content.CopyToAsync(fs);
            }

            if (!string.IsNullOrWhiteSpace(sha256Url))
            {
                progress("Vérification de l'intégrité (SHA-256)…");
                using var hreq = new HttpRequestMessage(HttpMethod.Get, sha256Url);
                hreq.Headers.UserAgent.ParseAdd($"EcoGravity/{EmbeddedVersion()}");
                using var hres = await Http.SendAsync(hreq);
                if (hres.IsSuccessStatusCode)
                {
                    var expectedLine = (await hres.Content.ReadAsStringAsync()).Trim();
                    var expected = expectedLine.Split([' ', '\t'], StringSplitOptions.RemoveEmptyEntries).FirstOrDefault()?.ToLowerInvariant();
                    if (!string.IsNullOrEmpty(expected))
                    {
                        await using var checkStream = File.OpenRead(tempExe);
                        var actual = Convert.ToHexString(await SHA256.HashDataAsync(checkStream)).ToLowerInvariant();
                        if (!string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase))
                        {
                            try { File.Delete(tempExe); } catch { }
                            return (false, "Vérification SHA-256 échouée. Mise à jour annulée.");
                        }
                    }
                }
            }

            progress("Application de la mise à jour…");
            var pid = Environment.ProcessId;
            Process.Start(new ProcessStartInfo(tempExe, $"--apply-update {pid}")
            {
                UseShellExecute = false,
                CreateNoWindow = true
            });
            return (true, "Redémarrage pour finaliser la mise à jour…");
        }
        catch (Exception ex)
        {
            return (false, $"Échec de mise à jour : {ex.Message}");
        }
    }

    internal static void ApplyUpdate(int oldPid)
    {
        try
        {
            if (oldPid > 0)
            {
                try
                {
                    using var old = Process.GetProcessById(oldPid);
                    old.WaitForExit(10000);
                }
                catch { }
            }
            Thread.Sleep(400);
            ExtractBundle(out var hooksChanged);
            CopySelfToPluginDir();
            if (hooksChanged) Settings.MarkReloadNeeded("Hooks EcoGravity mis à jour");
            var target = Path.Combine(Settings.PluginDir, "AutoCompact.exe");
            Process.Start(new ProcessStartInfo(target, "--show") { UseShellExecute = false });
        }
        catch { }
    }

    internal static void Uninstall(bool removeData)
    {
        try { SetStartupEnabled(false); } catch { }
        var cmds = new List<string>
        {
            "ping -n 3 127.0.0.1 >nul",
            $"rmdir /s /q \"{Settings.PluginDir}\""
        };
        if (removeData)
        {
            cmds.Add($"rmdir /s /q \"{Program.Folder}\"");
            cmds.Add($"rmdir /s /q \"{Settings.GuardDir}\"");
        }
        Process.Start(new ProcessStartInfo("cmd.exe", $"/c ({string.Join(" & ", cmds)})")
        {
            UseShellExecute = false,
            CreateNoWindow = true
        });
    }
}
