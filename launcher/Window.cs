using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Win32;

namespace AutoCompact;

static class EcoTheme
{
    static Color C(string hex) => ColorTranslator.FromHtml(hex);

    internal static readonly Color Bg = C("#1C1C1A");
    internal static readonly Color Surface = C("#252522");
    internal static readonly Color Surface2 = C("#2E2E2A");
    internal static readonly Color SurfaceHover = C("#383833");
    internal static readonly Color Border = C("#33332E");
    internal static readonly Color BorderStrong = C("#45453E");
    internal static readonly Color Text = C("#F0EEE9");
    internal static readonly Color Text2 = C("#B5B2A8");
    internal static readonly Color Text3 = C("#838077");
    internal static readonly Color Accent = C("#D97757");
    internal static readonly Color AccentHover = C("#E38667");
    internal static readonly Color AccentInk = C("#161513");
    internal static readonly Color Ok = C("#4CAF78");
    internal static readonly Color Warn = C("#D4A14C");
    internal static readonly Color Err = C("#D96B6B");
    internal static readonly Color Thumb = C("#F4F2ED");

    static readonly bool HasVarText = HasFont("Segoe UI Variable Text");
    static readonly bool HasVarDisplay = HasFont("Segoe UI Variable Display");

    static bool HasFont(string name)
    {
        try
        {
            using var f = new Font(name, 10f);
            return string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase);
        }
        catch { return false; }
    }

    internal static Font MakeFont(float size, FontStyle style = FontStyle.Regular, bool display = false)
    {
        var family = display
            ? (HasVarDisplay ? "Segoe UI Variable Display" : "Segoe UI")
            : (HasVarText ? "Segoe UI Variable Text" : "Segoe UI");
        return new Font(family, size, style, GraphicsUnit.Point);
    }

    internal static GraphicsPath RoundRect(RectangleF r, float radius)
    {
        var p = new GraphicsPath();
        var d = Math.Min(radius * 2f, Math.Min(r.Width, r.Height));
        if (d <= 0.1f) { p.AddRectangle(r); return p; }
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    internal static int ToBgr(Color c) => c.R | (c.G << 8) | (c.B << 16);
}

sealed class EcoCard : Panel
{
    internal int CornerRadius { get; set; } = 12;

    internal EcoCard()
    {
        DoubleBuffered = true;
        BackColor = EcoTheme.Bg;
        ResizeRedraw = true;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        e.Graphics.Clear(Parent?.BackColor ?? EcoTheme.Bg);
        var rect = new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f);
        using var path = EcoTheme.RoundRect(rect, CornerRadius);
        using var fill = new SolidBrush(EcoTheme.Surface);
        using var pen = new Pen(EcoTheme.Border, 1f);
        e.Graphics.FillPath(fill, path);
        e.Graphics.DrawPath(pen, path);
    }
}

sealed class EcoMeter : Control
{
    double _percent;
    int _threshold = 50;
    Color _fillColor = EcoTheme.Accent;

    internal double Percent
    {
        get => _percent;
        set { _percent = Math.Clamp(value, 0, 100); Invalidate(); }
    }

    internal int Threshold
    {
        get => _threshold;
        set { _threshold = Math.Clamp(value, 30, 95); Invalidate(); }
    }

    internal Color FillColor
    {
        get => _fillColor;
        set { _fillColor = value; Invalidate(); }
    }

    internal EcoMeter()
    {
        DoubleBuffered = true;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor, true);
        BackColor = EcoTheme.Surface;
        Height = 14;
        TabStop = false;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        e.Graphics.Clear(Parent is EcoCard ? EcoTheme.Surface : BackColor);

        const float trackH = 6f;
        var trackY = (Height - trackH) / 2f;
        var trackRect = new RectangleF(0f, trackY, Width - 1f, trackH);

        using (var tp = EcoTheme.RoundRect(trackRect, 3f))
        using (var tb = new SolidBrush(EcoTheme.Surface2))
            e.Graphics.FillPath(tb, tp);

        var fw = (float)(trackRect.Width * _percent / 100.0);
        if (fw > 1f)
        {
            var fillRect = new RectangleF(0f, trackY, Math.Max(6f, Math.Min(fw, trackRect.Width)), trackH);
            using var fp = EcoTheme.RoundRect(fillRect, 3f);
            using var fb = new SolidBrush(_fillColor);
            e.Graphics.FillPath(fb, fp);
        }

        var markX = (float)(trackRect.Width * _threshold / 100.0);
        var markRect = new RectangleF(Math.Clamp(markX - 1f, 0f, trackRect.Width - 2f), trackY - 3f, 2f, trackH + 6f);
        using (var mp = EcoTheme.RoundRect(markRect, 1f))
        using (var mb = new SolidBrush(EcoTheme.Text2))
            e.Graphics.FillPath(mb, mp);
    }
}

sealed class EcoSwitch : Control
{
    bool _checked;
    bool _hover;

    internal event EventHandler? CheckedChanged;

    internal bool Checked
    {
        get => _checked;
        set
        {
            if (_checked == value) return;
            _checked = value;
            Invalidate();
        }
    }

    internal EcoSwitch()
    {
        DoubleBuffered = true;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.Selectable | ControlStyles.StandardClick, true);
        Size = new Size(38, 22);
        Cursor = Cursors.Hand;
        BackColor = EcoTheme.Surface;
        TabStop = true;
    }

    protected override void OnMouseEnter(EventArgs e) { _hover = true; Invalidate(); base.OnMouseEnter(e); }
    protected override void OnMouseLeave(EventArgs e) { _hover = false; Invalidate(); base.OnMouseLeave(e); }
    protected override void OnGotFocus(EventArgs e) { Invalidate(); base.OnGotFocus(e); }
    protected override void OnLostFocus(EventArgs e) { Invalidate(); base.OnLostFocus(e); }

    protected override void OnClick(EventArgs e)
    {
        _checked = !_checked;
        Invalidate();
        CheckedChanged?.Invoke(this, EventArgs.Empty);
        base.OnClick(e);
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        if (e.KeyCode is Keys.Space or Keys.Enter)
        {
            _checked = !_checked;
            Invalidate();
            CheckedChanged?.Invoke(this, EventArgs.Empty);
            e.Handled = true;
        }
        base.OnKeyDown(e);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        e.Graphics.Clear(Parent is EcoCard ? EcoTheme.Surface : BackColor);

        var trackRect = new RectangleF(1f, 1f, Width - 2f, Height - 2f);
        var bg = _checked ? EcoTheme.Ok : (_hover ? EcoTheme.Text3 : EcoTheme.BorderStrong);
        using (var tp = EcoTheme.RoundRect(trackRect, trackRect.Height / 2f))
        using (var tb = new SolidBrush(bg))
            e.Graphics.FillPath(tb, tp);

        var d = trackRect.Height - 6f;
        var kx = _checked ? trackRect.Right - d - 3f : trackRect.X + 3f;
        using (var kb = new SolidBrush(EcoTheme.Thumb))
            e.Graphics.FillEllipse(kb, kx, trackRect.Y + 3f, d, d);

        if (Focused)
        {
            using var fp = EcoTheme.RoundRect(new RectangleF(0.5f, 0.5f, Width - 1f, Height - 1f), Height / 2f);
            using var pen = new Pen(EcoTheme.Accent, 1.2f);
            e.Graphics.DrawPath(pen, fp);
        }
    }
}

enum EcoButtonKind { Primary, Secondary, Ghost }

sealed class EcoButton : Button
{
    bool _hover;
    bool _pressed;
    EcoButtonKind _kind = EcoButtonKind.Secondary;

    internal EcoButtonKind Kind
    {
        get => _kind;
        set { _kind = value; Invalidate(); }
    }

    internal EcoButton()
    {
        DoubleBuffered = true;
        FlatStyle = FlatStyle.Flat;
        FlatAppearance.BorderSize = 0;
        Cursor = Cursors.Hand;
        Font = EcoTheme.MakeFont(9f, FontStyle.Bold);
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);
    }

    protected override void OnMouseEnter(EventArgs e) { _hover = true; Invalidate(); base.OnMouseEnter(e); }
    protected override void OnMouseLeave(EventArgs e) { _hover = false; _pressed = false; Invalidate(); base.OnMouseLeave(e); }
    protected override void OnMouseDown(MouseEventArgs e) { _pressed = true; Invalidate(); base.OnMouseDown(e); }
    protected override void OnMouseUp(MouseEventArgs e) { _pressed = false; Invalidate(); base.OnMouseUp(e); }
    protected override void OnEnabledChanged(EventArgs e) { Cursor = Enabled ? Cursors.Hand : Cursors.Default; Invalidate(); base.OnEnabledChanged(e); }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.Clear(Parent is EcoCard ? EcoTheme.Surface : EcoTheme.Bg);

        Color bg, fg, border;
        var hasBorder = true;

        switch (_kind)
        {
            case EcoButtonKind.Primary:
                bg = !Enabled ? EcoTheme.Surface2 : (_hover || _pressed ? EcoTheme.AccentHover : EcoTheme.Accent);
                fg = !Enabled ? EcoTheme.Text3 : EcoTheme.AccentInk;
                border = !Enabled ? EcoTheme.Border : bg;
                break;
            case EcoButtonKind.Ghost:
                bg = _hover || _pressed ? EcoTheme.Surface2 : Color.Transparent;
                fg = _hover || _pressed ? EcoTheme.Text : EcoTheme.Text2;
                border = Color.Transparent;
                hasBorder = false;
                break;
            default:
                bg = !Enabled ? EcoTheme.Surface : (_hover || _pressed ? EcoTheme.SurfaceHover : EcoTheme.Surface2);
                fg = !Enabled ? EcoTheme.Text3 : EcoTheme.Text;
                border = !Enabled ? EcoTheme.Border : EcoTheme.BorderStrong;
                break;
        }

        var rect = new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f);
        using var path = EcoTheme.RoundRect(rect, 8f);
        if (bg.A > 0)
        {
            using var brush = new SolidBrush(bg);
            g.FillPath(brush, path);
        }
        if (hasBorder)
        {
            using var pen = new Pen(border, 1f);
            g.DrawPath(pen, path);
        }

        TextRenderer.DrawText(
            g, Text, Font, ClientRectangle, fg,
            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix
        );
    }
}

sealed class EcoMenuColorTable : ProfessionalColorTable
{
    public override Color MenuBorder => EcoTheme.BorderStrong;
    public override Color MenuItemBorder => EcoTheme.Surface2;
    public override Color MenuItemSelected => EcoTheme.Surface2;
    public override Color MenuItemSelectedGradientBegin => EcoTheme.Surface2;
    public override Color MenuItemSelectedGradientEnd => EcoTheme.Surface2;
    public override Color MenuStripGradientBegin => EcoTheme.Surface;
    public override Color MenuStripGradientEnd => EcoTheme.Surface;
    public override Color ToolStripDropDownBackground => EcoTheme.Surface;
    public override Color ImageMarginGradientBegin => EcoTheme.Surface;
    public override Color ImageMarginGradientMiddle => EcoTheme.Surface;
    public override Color ImageMarginGradientEnd => EcoTheme.Surface;
    public override Color SeparatorDark => EcoTheme.Border;
    public override Color SeparatorLight => EcoTheme.Border;
}

sealed class EcoMenuRenderer : ToolStripProfessionalRenderer
{
    internal EcoMenuRenderer() : base(new EcoMenuColorTable()) { RoundedEdges = false; }

    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
    {
        e.TextColor = EcoTheme.Text;
        base.OnRenderItemText(e);
    }

    protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
    {
        using var pen = new Pen(EcoTheme.Border, 1f);
        var y = e.Item.Height / 2;
        e.Graphics.DrawLine(pen, 10, y, e.Item.Width - 10, y);
    }
}

sealed class PanelWindow : Form
{
    const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string RunValueName = "EcoGravity";

    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(8) };

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    readonly NotifyIcon tray;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 6500 };
    readonly Watcher watch = new();
    readonly Label state, statusDot, statusLabel, threadTitle, headline, note, updateStatus, activity;
    readonly EcoMeter meter;
    readonly EcoSwitch startupSwitch;
    readonly EcoButton updateBtn;
    readonly string appVersion;

    bool notice = true;
    string last = "";
    string? updateUrl;
    bool busy, checkingUpdate, exit, quiet;
    Meter? current;

    Label L(Control parent, string text, int x, int y, int width, int h, float size, Color color,
        bool bold = false, ContentAlignment align = ContentAlignment.MiddleLeft, bool display = false)
    {
        var label = new Label
        {
            Text = text,
            UseMnemonic = false,
            Bounds = new(x, y, width, h),
            Font = EcoTheme.MakeFont(size, bold ? FontStyle.Bold : FontStyle.Regular, display),
            ForeColor = color,
            TextAlign = align,
            AutoEllipsis = true,
            BackColor = Color.Transparent
        };
        parent.Controls.Add(label);
        return label;
    }

    static string ReadAppVersion()
    {
        var v = Assembly.GetExecutingAssembly().GetName().Version;
        if (v == null) return "2.3.0";
        return $"{v.Major}.{v.Minor}.{Math.Max(0, v.Build)}";
    }

    static bool IsStartupEnabled()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKeyPath, false);
            var val = key?.GetValue(RunValueName) as string;
            return !string.IsNullOrWhiteSpace(val);
        }
        catch { return false; }
    }

    static void SetStartupEnabled(bool enabled)
    {
        using var key = Registry.CurrentUser.CreateSubKey(RunKeyPath, true);
        if (enabled)
            key.SetValue(RunValueName, $"\"{Application.ExecutablePath}\" --tray");
        else
            key.DeleteValue(RunValueName, false);
    }

    static string? ReadRepoSlug()
    {
        try
        {
            var dir = Path.GetDirectoryName(Application.ExecutablePath);
            if (string.IsNullOrEmpty(dir)) return null;
            var manifest = Path.Combine(dir, "plugin.json");
            if (!File.Exists(manifest)) return null;
            using var doc = JsonDocument.Parse(File.ReadAllText(manifest));
            if (!doc.RootElement.TryGetProperty("repository", out var prop)) return null;
            string? raw = prop.ValueKind == JsonValueKind.String
                ? prop.GetString()
                : (prop.ValueKind == JsonValueKind.Object && prop.TryGetProperty("url", out var urlProp) ? urlProp.GetString() : null);
            if (string.IsNullOrWhiteSpace(raw)) return null;
            var s = raw.Trim().TrimEnd('/');
            if (s.EndsWith(".git", StringComparison.OrdinalIgnoreCase)) s = s[..^4];
            if (s.StartsWith("https://github.com/", StringComparison.OrdinalIgnoreCase))
                s = s["https://github.com/".Length..];
            var parts = s.Split('/', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length != 2) return null;
            var slug = $"{parts[0]}/{parts[1]}";
            return System.Text.RegularExpressions.Regex.IsMatch(slug, @"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$") ? slug : null;
        }
        catch { return null; }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try
        {
            var dark = 1;
            DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
            var caption = EcoTheme.ToBgr(EcoTheme.Bg);
            DwmSetWindowAttribute(Handle, 35, ref caption, sizeof(int));
            var text = EcoTheme.ToBgr(EcoTheme.Text);
            DwmSetWindowAttribute(Handle, 36, ref text, sizeof(int));
            var border = EcoTheme.ToBgr(EcoTheme.Border);
            DwmSetWindowAttribute(Handle, 34, ref border, sizeof(int));
        }
        catch { }
    }

    internal PanelWindow(bool hidden)
    {
        quiet = hidden;
        appVersion = ReadAppVersion();

        SuspendLayout();
        Font = EcoTheme.MakeFont(9.5f);
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new(440, 412);
        Text = "EcoGravity";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        BackColor = EcoTheme.Bg;
        ForeColor = EcoTheme.Text;
        StartPosition = FormStartPosition.CenterScreen;

        // En-tête
        L(this, "EcoGravity", 24, 18, 250, 32, 17f, EcoTheme.Text, true, ContentAlignment.MiddleLeft, true);
        state = L(this, "Connexion…", 24, 50, 280, 22, 9.2f, EcoTheme.Text2);
        statusDot = L(this, "●", 308, 24, 16, 22, 9f, EcoTheme.Ok, true, ContentAlignment.MiddleRight);
        statusLabel = L(this, "Actif", 326, 24, 90, 22, 9.5f, EcoTheme.Text2, true, ContentAlignment.MiddleLeft);

        // Carte 1 : État en lecture seule
        var ctxCard = new EcoCard { Bounds = new(24, 88, 392, 124) };
        Controls.Add(ctxCard);
        L(ctxCard, "Contexte en cours", 18, 14, 210, 20, 9f, EcoTheme.Text2);
        headline = L(ctxCard, "—", 264, 12, 110, 38, 20f, EcoTheme.Text, true, ContentAlignment.MiddleRight, true);
        threadTitle = L(ctxCard, "En attente d’une conversation…", 18, 36, 246, 24, 10.5f, EcoTheme.Text, true);

        meter = new EcoMeter { Bounds = new(18, 68, 356, 14) };
        ctxCard.Controls.Add(meter);
        note = L(ctxCard, "En attente des données du fil.", 18, 88, 356, 22, 8.8f, EcoTheme.Text2);

        // Carte 2 : Launcher (démarrage Windows & mises à jour)
        var launchCard = new EcoCard { Bounds = new(24, 226, 392, 126) };
        Controls.Add(launchCard);

        L(launchCard, "Lancer avec Windows", 18, 14, 270, 20, 9.8f, EcoTheme.Text, true);
        L(launchCard, "Démarre discrètement dans la barre des tâches.", 18, 34, 300, 18, 8.5f, EcoTheme.Text2);
        startupSwitch = new EcoSwitch
        {
            Location = new(336, 21),
            Checked = IsStartupEnabled(),
            AccessibleName = "Lancer EcoGravity avec Windows"
        };
        startupSwitch.CheckedChanged += (_, _) => OnStartupChanged();
        launchCard.Controls.Add(startupSwitch);

        var sep = new Panel { Bounds = new(18, 63, 356, 1), BackColor = EcoTheme.Border };
        launchCard.Controls.Add(sep);

        L(launchCard, $"Mises à jour · v{appVersion}", 18, 76, 230, 20, 9.8f, EcoTheme.Text, true);
        updateStatus = L(launchCard, "Clique pour vérifier la dernière version.", 18, 96, 250, 18, 8.5f, EcoTheme.Text2);
        updateBtn = new EcoButton
        {
            Text = "Vérifier",
            Bounds = new(278, 78, 96, 32),
            Kind = EcoButtonKind.Secondary
        };
        updateBtn.Click += async (_, _) => await OnUpdateButtonClick();
        launchCard.Controls.Add(updateBtn);

        // Pied de page discret
        activity = L(this, "Réglages disponibles dans l’onglet EcoGravity d’Antigravity.", 24, 366, 310, 32, 8.3f, EcoTheme.Text3);
        var quitBtn = new EcoButton
        {
            Text = "Quitter",
            Bounds = new(342, 366, 74, 30),
            Kind = EcoButtonKind.Ghost
        };
        quitBtn.Click += (_, _) => Quit();
        Controls.Add(quitBtn);

        // Menu tray minimaliste
        var menu = new ContextMenuStrip
        {
            Renderer = new EcoMenuRenderer(),
            ShowImageMargin = false,
            BackColor = EcoTheme.Surface,
            ForeColor = EcoTheme.Text,
            Font = EcoTheme.MakeFont(9.5f)
        };
        menu.Items.Add("Ouvrir EcoGravity", null, (_, _) => Restore());
        menu.Items.Add("Vérifier les mises à jour", null, async (_, _) =>
        {
            Restore();
            await CheckUpdates();
        });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Quitter", null, (_, _) => Quit());
        tray = new() { Icon = Icon, Text = "EcoGravity", Visible = true, ContextMenuStrip = menu };
        tray.DoubleClick += (_, _) => Restore();

        watch.Sync = Reload;
        Reload();
        watch.Connection = s => state.Text = s;
        watch.Display = Display;
        watch.Report = Report;
        timer.Tick += async (_, _) => await RefreshData();
        ResumeLayout(true);

        Shown += async (_, _) =>
        {
            if (quiet) Hide();
            timer.Start();
            await RefreshData();
        };
        if (hidden) { ShowInTaskbar = false; Opacity = 0; }
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == Program.Wake && m.Msg != 0) { Restore(); return; }
        base.WndProc(ref m);
    }

    void Restore() { quiet = false; Opacity = 1; ShowInTaskbar = true; Show(); WindowState = FormWindowState.Normal; Activate(); }
    void Quit() { exit = true; watch.Stopping = true; Close(); }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!exit && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); return; }
        exit = true;
        timer.Stop(); timer.Dispose(); watch.Dispose(); tray.Visible = false; tray.Dispose();
        base.OnFormClosing(e);
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (WindowState == FormWindowState.Minimized && IsHandleCreated) Hide();
    }

    void OnStartupChanged()
    {
        try
        {
            SetStartupEnabled(startupSwitch.Checked);
            activity.Text = startupSwitch.Checked
                ? "Démarrage automatique activé."
                : "Démarrage automatique désactivé.";
        }
        catch
        {
            startupSwitch.Checked = IsStartupEnabled();
            activity.Text = "Impossible de modifier le démarrage Windows.";
        }
    }

    async Task OnUpdateButtonClick()
    {
        if (!string.IsNullOrEmpty(updateUrl))
        {
            try
            {
                Process.Start(new ProcessStartInfo(updateUrl) { UseShellExecute = true });
            }
            catch
            {
                updateStatus.Text = "Ouverture du navigateur impossible.";
            }
            return;
        }
        await CheckUpdates();
    }

    async Task CheckUpdates()
    {
        if (checkingUpdate || exit) return;
        checkingUpdate = true;
        updateBtn.Enabled = false;
        updateStatus.Text = "Vérification en cours…";
        try
        {
            var repo = ReadRepoSlug();
            if (repo == null)
            {
                updateStatus.Text = "Dépôt GitHub non configuré.";
                return;
            }
            using var req = new HttpRequestMessage(HttpMethod.Get, $"https://api.github.com/repos/{repo}/releases/latest");
            req.Headers.UserAgent.ParseAdd($"EcoGravity/{appVersion}");
            req.Headers.Accept.ParseAdd("application/vnd.github+json");
            using var res = await Http.SendAsync(req);
            string? jsonBody = null;
            if (res.IsSuccessStatusCode)
            {
                jsonBody = await res.Content.ReadAsStringAsync();
            }
            else if ((int)res.StatusCode is 401 or 403 or 404)
            {
                jsonBody = await TryFetchLatestReleaseViaGhAsync(repo);
                if (jsonBody == null)
                {
                    updateStatus.Text = (int)res.StatusCode == 404
                        ? "Dépôt privé · connecte gh ou vérifie GitHub."
                        : $"Vérification impossible (HTTP {(int)res.StatusCode}).";
                    return;
                }
            }
            else
            {
                updateStatus.Text = $"Vérification impossible (HTTP {(int)res.StatusCode}).";
                return;
            }
            using var doc = JsonDocument.Parse(jsonBody);
            var tag = doc.RootElement.TryGetProperty("tag_name", out var tp) ? (tp.GetString() ?? "").TrimStart('v', 'V') : "";
            var htmlUrl = doc.RootElement.TryGetProperty("html_url", out var hp) ? hp.GetString() : null;
            if (Version.TryParse(NormalizeVersion(tag), out var remote) &&
                Version.TryParse(NormalizeVersion(appVersion), out var local) &&
                remote > local &&
                !string.IsNullOrWhiteSpace(htmlUrl))
            {
                updateUrl = htmlUrl;
                updateStatus.Text = $"Version {tag} disponible.";
                updateBtn.Text = "Télécharger";
                updateBtn.Kind = EcoButtonKind.Primary;
            }
            else
            {
                updateUrl = null;
                updateStatus.Text = $"À jour (v{appVersion}).";
                updateBtn.Text = "Vérifier";
                updateBtn.Kind = EcoButtonKind.Secondary;
            }
        }
        catch
        {
            updateStatus.Text = "Vérification impossible hors ligne.";
        }
        finally
        {
            checkingUpdate = false;
            if (!exit) updateBtn.Enabled = true;
        }
    }

    static string? FindGhExecutable()
    {
        var pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var dir in pathEnv.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var candidate = Path.Combine(dir.Trim(), "gh.exe");
            if (File.Exists(candidate)) return candidate;
        }
        var pf = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "GitHub CLI", "gh.exe");
        return File.Exists(pf) ? pf : null;
    }

    static async Task<string?> TryFetchLatestReleaseViaGhAsync(string repo)
    {
        var gh = FindGhExecutable();
        if (gh == null) return null;
        try
        {
            var psi = new ProcessStartInfo(gh)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            psi.ArgumentList.Add("api");
            psi.ArgumentList.Add($"repos/{repo}/releases/latest");
            using var proc = Process.Start(psi);
            if (proc == null) return null;
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(8));
            var outTask = proc.StandardOutput.ReadToEndAsync(cts.Token);
            var errTask = proc.StandardError.ReadToEndAsync(cts.Token);
            try
            {
                await proc.WaitForExitAsync(cts.Token);
            }
            catch (OperationCanceledException)
            {
                try { proc.Kill(true); } catch { }
                return null;
            }
            var body = await outTask;
            _ = await errTask;
            if (proc.ExitCode != 0 || string.IsNullOrWhiteSpace(body)) return null;
            return body;
        }
        catch
        {
            return null;
        }
    }

    static string NormalizeVersion(string v)
    {
        var parts = v.Split('-', '+')[0].Split('.');
        return parts.Length switch
        {
            1 => $"{parts[0]}.0.0",
            2 => $"{parts[0]}.{parts[1]}.0",
            _ => string.Join(".", parts.Take(3))
        };
    }

    void Reload()
    {
        try
        {
            var cfg = Settings.Load();
            notice = cfg.notify;
            watch.Threshold = cfg.threshold;
            watch.Paused = !cfg.enabled;
            if (cfg.enabled && watch.Start == default) watch.Start = DateTimeOffset.UtcNow;
            meter.Threshold = watch.Threshold;
            statusLabel.Text = watch.Paused ? "En pause" : "Actif";
            statusDot.ForeColor = watch.Paused ? EcoTheme.Warn : EcoTheme.Ok;
            tray.Text = watch.Paused ? "EcoGravity · En pause" : $"EcoGravity · Seuil {watch.Threshold} %";
        }
        catch
        {
            watch.Paused = true;
            statusLabel.Text = "En pause";
            statusDot.ForeColor = EcoTheme.Warn;
            activity.Text = "Réglages indisponibles.";
        }
    }

    void Display(ThreadInfo? t, Meter? m)
    {
        if (exit) return;
        current = m;
        threadTitle.Text = t?.Title ?? "En attente d’une conversation…";

        var valid = m?.Valid == true;
        var pct = valid ? Math.Min((double)m!.Percent, 100.0) : 0.0;
        var cutPct = Math.Max(5, watch.Threshold - 5);
        var color = !valid ? EcoTheme.Text
            : pct >= cutPct ? EcoTheme.Err
            : pct >= watch.Threshold - 15 ? EcoTheme.Warn
            : EcoTheme.Text;

        headline.Text = valid ? $"{m!.Percent:N0} %" : "—";
        headline.ForeColor = color;
        meter.Percent = pct;
        meter.FillColor = pct >= cutPct ? EcoTheme.Err : (pct >= watch.Threshold - 15 ? EcoTheme.Warn : EcoTheme.Accent);

        note.Text = watch.Paused ? "Protection en pause · modifiable dans Antigravity."
            : t == null ? "La connexion se fait automatiquement."
            : m == null ? "En attente des données du fil."
            : t.State != "RUN_STATE_IDLE" ? "L’agent travaille en arrière-plan."
            : !m.Idle ? "Une tâche est encore active."
            : m.Checkpoint ? "Contexte déjà compressé récemment."
            : watch.Locked(m) ? "Compression demandée récemment."
            : !m.Normal ? "En attente d’une réponse complète."
            : m.Completed <= watch.Start ? "Surveillance prête dès la prochaine réponse."
            : $"Conversation au repos · seuil {watch.Threshold} %.";
    }

    void Report(string message)
    {
        if (exit) return;
        last = DateTime.Now.ToString("HH:mm") + "  " + message;
        activity.Text = last;
        if (!Visible && notice && !message.StartsWith("/compact"))
            tray.ShowBalloonTip(4500, "EcoGravity", message, ToolTipIcon.Info);
    }

    async Task RefreshData()
    {
        if (busy || exit) return;
        busy = true;
        try
        {
            if (Program.HostPid > 0)
            {
                try
                {
                    using var host = Process.GetProcessById(Program.HostPid);
                    if (host.HasExited) { Quit(); return; }
                }
                catch { Quit(); return; }
            }
            Reload();
            await watch.Poll();
            if (!exit) try
            {
                Settings.Save("status.json", new
                {
                    time = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                    used = current?.Used ?? 0,
                    max = current?.Max ?? 0,
                    connected = watch.Client != null,
                    last
                });
            }
            catch { }
        }
        finally { busy = false; if (!exit) timer.Interval = watch.Active ? 1500 : 6500; }
    }
}
