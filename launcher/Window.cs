using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace AutoCompact;

static class EcoTheme
{
    static Color C(string hex) => ColorTranslator.FromHtml(hex);

    internal static readonly Color Bg = C("#1C1C1A");
    internal static readonly Color BgAlt = C("#161614");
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
        Size = new Size(38, 21);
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

enum EcoButtonKind { Primary, Secondary, Ghost, Danger }

sealed class EcoButton : Button
{
    bool _hover;
    bool _pressed;
    bool _active;
    EcoButtonKind _kind = EcoButtonKind.Secondary;

    internal EcoButtonKind Kind { get => _kind; set { _kind = value; Invalidate(); } }
    internal bool Active { get => _active; set { _active = value; Invalidate(); } }

    internal EcoButton()
    {
        DoubleBuffered = true;
        FlatStyle = FlatStyle.Flat;
        FlatAppearance.BorderSize = 0;
        Cursor = Cursors.Hand;
        Font = EcoTheme.MakeFont(8.8f, FontStyle.Bold);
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
        g.Clear(Parent is EcoCard ? EcoTheme.Surface : (Parent?.BackColor ?? EcoTheme.Bg));

        Color bg, fg, border;
        var hasBorder = true;

        if (_active)
        {
            bg = EcoTheme.Accent;
            fg = EcoTheme.AccentInk;
            border = EcoTheme.Accent;
        }
        else
        {
            switch (_kind)
            {
                case EcoButtonKind.Primary:
                    bg = !Enabled ? EcoTheme.Surface2 : (_hover || _pressed ? EcoTheme.AccentHover : EcoTheme.Accent);
                    fg = !Enabled ? EcoTheme.Text3 : EcoTheme.AccentInk;
                    border = !Enabled ? EcoTheme.Border : bg;
                    break;
                case EcoButtonKind.Danger:
                    bg = _hover || _pressed ? C("#5B2B2B") : EcoTheme.Surface2;
                    fg = EcoTheme.Err;
                    border = EcoTheme.Err;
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

    static Color C(string hex) => ColorTranslator.FromHtml(hex);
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
    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    readonly NotifyIcon tray;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 6500 };
    readonly System.Windows.Forms.Timer watchDebounce = new() { Interval = 260 };
    readonly Watcher watch = new();
    readonly FileSystemWatcher? cfgWatcher;

    readonly Label state, statusDot, statusLabel, activity;
    readonly EcoButton tabDashBtn, tabCfgBtn, tabInstBtn;
    readonly Panel pageDash, pageCfg, pageInst;

    // Dashboard controls
    readonly Label threadTitle, headline, note, dashModulesSummary, dashReloadLabel, dashCosmicSub;
    readonly EcoMeter meter;
    readonly EcoCard dashReloadCard;
    readonly EcoButton btnCompactNow, btnReloadAgDash, btnDashCosmic;
    readonly ContextMenuStrip cosmicDashMenu;
    readonly ToolStripMenuItem[] trayCosmicItems = new ToolStripMenuItem[6];
    readonly ToolStripMenuItem[] dashCosmicItems = new ToolStripMenuItem[6];
    ToolStripMenuItem? trayCosmicToggle, dashCosmicToggle;

    // Config controls
    readonly EcoSwitch swEnabled, swNotify, swPersist, swAutoVerify, swSmartCtx, swMemory, swReadGuard, swAutoReload, swCosmic;
    readonly Label lblThreshold, lblCosmicDesc;
    readonly EcoButton[] thresholdPresets = new EcoButton[4];
    readonly EcoButton[] styleButtons = new EcoButton[3];
    readonly EcoButton[] cosmicModeBtns = new EcoButton[6];
    readonly int[] presetValues = [40, 50, 65, 80];
    readonly string[] styleKeys = ["off", "concis", "caveman"];
    readonly string[] cosmicKeys = ["auto", "low", "medium", "high", "xhigh", "ultra"];
    string selectedCosmicMode = "auto";

    // Install controls
    readonly Label envAgLabel, envNodeLabel, envPluginLabel, updateStatus, installStatus;
    readonly EcoButton btnInstallNode, btnInstallPlugin, btnUpdate;
    readonly EcoButton[] profileBtns = new EcoButton[3];
    readonly string[] profileKeys = ["essential", "minimal", "advanced"];
    readonly EcoSwitch startupSwitch;

    readonly string appVersion;
    string selectedProfile = "essential";
    string activeTab = "dash";
    bool notice = true;
    bool syncingUi;
    string last = "";
    string? updateExeUrl, updateShaUrl, updatePageUrl;
    bool busy, checkingUpdate, exit, quiet;
    Meter? current;
    ThreadInfo? currentThread;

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

    static string? ReadRepoSlug()
    {
        try
        {
            foreach (var dir in new[] { Path.GetDirectoryName(Application.ExecutablePath), Settings.PluginDir })
            {
                if (string.IsNullOrEmpty(dir)) continue;
                var manifest = Path.Combine(dir, "plugin.json");
                if (!File.Exists(manifest)) continue;
                using var doc = JsonDocument.Parse(File.ReadAllText(manifest));
                if (!doc.RootElement.TryGetProperty("repository", out var prop)) continue;
                var raw = prop.ValueKind == JsonValueKind.String
                    ? prop.GetString()
                    : (prop.ValueKind == JsonValueKind.Object && prop.TryGetProperty("url", out var up) ? up.GetString() : null);
                if (string.IsNullOrWhiteSpace(raw)) continue;
                var s = raw.Trim().TrimEnd('/');
                if (s.EndsWith(".git", StringComparison.OrdinalIgnoreCase)) s = s[..^4];
                if (s.StartsWith("https://github.com/", StringComparison.OrdinalIgnoreCase))
                    s = s["https://github.com/".Length..];
                var parts = s.Split('/', StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length == 2) return $"{parts[0]}/{parts[1]}";
            }
            return "networkchannel/EcoGravity";
        }
        catch { return "networkchannel/EcoGravity"; }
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

    internal PanelWindow(bool hidden, string? initialTab = null)
    {
        quiet = hidden;
        appVersion = Installer.EmbeddedVersion();

        SuspendLayout();
        Font = EcoTheme.MakeFont(9.2f);
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new(540, 636);
        Text = "EcoGravity — Configurateur";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        BackColor = EcoTheme.Bg;
        ForeColor = EcoTheme.Text;
        StartPosition = FormStartPosition.CenterScreen;

        // En-tête commun
        L(this, "EcoGravity", 24, 14, 180, 30, 17f, EcoTheme.Text, true, ContentAlignment.MiddleLeft, true);
        L(this, $"v{appVersion}", 156, 21, 60, 20, 8.8f, EcoTheme.Text3, true);
        state = L(this, "Connexion…", 24, 44, 320, 20, 8.8f, EcoTheme.Text2);
        statusDot = L(this, "●", 398, 20, 16, 20, 9f, EcoTheme.Ok, true, ContentAlignment.MiddleRight);
        statusLabel = L(this, "Actif", 418, 20, 98, 20, 9.2f, EcoTheme.Text2, true, ContentAlignment.MiddleLeft);

        // Barre d'onglets segmentée
        var tabBar = new Panel { Bounds = new(24, 72, 492, 36), BackColor = EcoTheme.BgAlt };
        Controls.Add(tabBar);
        tabDashBtn = new EcoButton { Text = "Tableau de bord", Bounds = new(4, 4, 160, 28), Kind = EcoButtonKind.Ghost };
        tabCfgBtn = new EcoButton { Text = "Configuration", Bounds = new(166, 4, 160, 28), Kind = EcoButtonKind.Ghost };
        tabInstBtn = new EcoButton { Text = "Installation", Bounds = new(328, 4, 160, 28), Kind = EcoButtonKind.Ghost };
        tabDashBtn.Click += (_, _) => SwitchTab("dash");
        tabCfgBtn.Click += (_, _) => SwitchTab("cfg");
        tabInstBtn.Click += (_, _) => SwitchTab("install");
        tabBar.Controls.AddRange([tabDashBtn, tabCfgBtn, tabInstBtn]);

        // Containers des 3 pages
        pageDash = new Panel { Bounds = new(24, 120, 492, 468), BackColor = EcoTheme.Bg };
        pageCfg = new Panel { Bounds = new(24, 120, 492, 468), BackColor = EcoTheme.Bg, Visible = false };
        pageInst = new Panel { Bounds = new(24, 120, 492, 468), BackColor = EcoTheme.Bg, Visible = false };
        Controls.AddRange([pageDash, pageCfg, pageInst]);

        // Pied de page (initialisé tôt pour éviter CS8602 dans les handlers)
        activity = L(this, "Prêt.", 24, 596, 412, 28, 8.3f, EcoTheme.Text3);
        var quitBtn = new EcoButton { Text = "Quitter", Bounds = new(442, 594, 74, 28), Kind = EcoButtonKind.Ghost };
        quitBtn.Click += (_, _) => Quit();
        Controls.Add(quitBtn);

        // ===== PAGE 1 : TABLEAU DE BORD =====
        var ctxCard = new EcoCard { Bounds = new(0, 0, 492, 132) };
        pageDash.Controls.Add(ctxCard);
        L(ctxCard, "Contexte de la conversation en cours", 18, 14, 290, 20, 8.8f, EcoTheme.Text2);
        headline = L(ctxCard, "—", 360, 12, 114, 40, 21f, EcoTheme.Text, true, ContentAlignment.MiddleRight, true);
        threadTitle = L(ctxCard, "En attente d’une discussion…", 18, 36, 338, 24, 10.5f, EcoTheme.Text, true);
        meter = new EcoMeter { Bounds = new(18, 70, 456, 14) };
        ctxCard.Controls.Add(meter);
        note = L(ctxCard, "Ouvre une conversation dans Antigravity pour suivre le contexte.", 18, 92, 456, 26, 8.6f, EcoTheme.Text2);

        dashReloadCard = new EcoCard { Bounds = new(0, 144, 492, 54), Visible = false };
        pageDash.Controls.Add(dashReloadCard);
        dashReloadLabel = L(dashReloadCard, "Rechargement d’Antigravity conseillé.", 18, 8, 310, 38, 8.8f, EcoTheme.Warn, true);
        btnReloadAgDash = new EcoButton { Text = "Recharger", Bounds = new(346, 11, 128, 32), Kind = EcoButtonKind.Primary };
        btnReloadAgDash.Click += async (_, _) => await RestartAntigravityUi();
        dashReloadCard.Controls.Add(btnReloadAgDash);

        var dashCosmicCard = new EcoCard { Bounds = new(0, 210, 492, 68) };
        pageDash.Controls.Add(dashCosmicCard);
        var dashCosmicIcon = new PictureBox { Bounds = new(16, 18, 32, 32), BackColor = Color.Transparent };
        dashCosmicIcon.Paint += (_, e) => DrawCosmicIcon(e.Graphics, dashCosmicIcon.ClientRectangle);
        dashCosmicCard.Controls.Add(dashCosmicIcon);
        L(dashCosmicCard, "Cosmic Optimizer", 58, 13, 180, 22, 10f, Color.FromArgb(224, 242, 254), true);
        dashCosmicSub = L(dashCosmicCard, "Auto · Hydrogen → Carbon", 58, 34, 256, 20, 8.4f, Color.FromArgb(165, 243, 252));

        cosmicDashMenu = new ContextMenuStrip
        {
            Renderer = new EcoMenuRenderer(),
            ShowImageMargin = true,
            BackColor = EcoTheme.Surface,
            ForeColor = EcoTheme.Text,
            Font = EcoTheme.MakeFont(9.1f)
        };
        string[] cMenuLabels = ["✦ Auto (Recommandé)", "Low — Éclair (Hydrogen Low)", "Medium — Équilibré (Helium Med)", "High — Précision (Neon High)", "XHigh — Approfondi (Neon XHigh)", "Ultra — Cosmic Ultra (Carbon)"];
        for (int i = 0; i < 6; i++)
        {
            var ck = cosmicKeys[i];
            var di = new ToolStripMenuItem(cMenuLabels[i], null, (_, _) => SetCosmicMode(ck));
            dashCosmicItems[i] = di;
            cosmicDashMenu.Items.Add(di);
        }
        cosmicDashMenu.Items.Add(new ToolStripSeparator());
        dashCosmicToggle = new ToolStripMenuItem("Mettre Cosmic en pause", null, (_, _) => ToggleCosmicEnabled());
        cosmicDashMenu.Items.Add(dashCosmicToggle);

        btnDashCosmic = new EcoButton { Text = "Auto ▾", Bounds = new(324, 18, 150, 32), Kind = EcoButtonKind.Secondary };
        btnDashCosmic.Click += (_, _) => cosmicDashMenu.Show(btnDashCosmic, new Point(0, btnDashCosmic.Height + 2));
        dashCosmicCard.Controls.Add(btnDashCosmic);

        var modCard = new EcoCard { Bounds = new(0, 290, 492, 82) };
        pageDash.Controls.Add(modCard);
        L(modCard, "Protections actives", 18, 14, 220, 20, 9.8f, EcoTheme.Text, true);
        dashModulesSummary = L(modCard, "Chargement…", 18, 38, 456, 34, 8.6f, EcoTheme.Text2);

        btnCompactNow = new EcoButton { Text = "Compresser maintenant", Bounds = new(0, 388, 198, 36), Kind = EcoButtonKind.Primary };
        btnCompactNow.Click += async (_, _) =>
        {
            if (current == null || !current.Valid) { activity.Text = "Aucune discussion active à compresser."; return; }
            var ok = await watch.Send(current, true);
            activity.Text = ok ? "Compression envoyée." : "Compression non disponible (fil occupé ou verrouillé).";
        };
        var btnReloadDash2 = new EcoButton { Text = "Recharger Antigravity", Bounds = new(210, 388, 166, 36), Kind = EcoButtonKind.Secondary };
        btnReloadDash2.Click += async (_, _) => await RestartAntigravityUi();
        var btnGotoCfg = new EcoButton { Text = "Régler", Bounds = new(388, 388, 104, 36), Kind = EcoButtonKind.Ghost };
        btnGotoCfg.Click += (_, _) => SwitchTab("cfg");
        pageDash.Controls.AddRange([btnCompactNow, btnReloadDash2, btnGotoCfg]);

        // ===== PAGE 2 : CONFIGURATION =====
        var acCard = new EcoCard { Bounds = new(0, 0, 492, 124) };
        pageCfg.Controls.Add(acCard);
        L(acCard, "Compression automatique (AutoCompact)", 18, 12, 320, 20, 9.6f, EcoTheme.Text, true);
        swEnabled = new EcoSwitch { Location = new(436, 12) };
        swEnabled.CheckedChanged += (_, _) => SaveCoreSettings();
        acCard.Controls.Add(swEnabled);

        L(acCard, "Seuil de déclenchement", 18, 46, 150, 22, 8.6f, EcoTheme.Text2);
        lblThreshold = L(acCard, "50 %", 172, 46, 44, 22, 9f, EcoTheme.Accent, true);
        var btnMinus = new EcoButton { Text = "−", Bounds = new(220, 43, 30, 26), Kind = EcoButtonKind.Secondary };
        var btnPlus = new EcoButton { Text = "+", Bounds = new(254, 43, 30, 26), Kind = EcoButtonKind.Secondary };
        btnMinus.Click += (_, _) => StepThreshold(-5);
        btnPlus.Click += (_, _) => StepThreshold(+5);
        acCard.Controls.AddRange([btnMinus, btnPlus]);
        for (int i = 0; i < 4; i++)
        {
            var val = presetValues[i];
            var b = new EcoButton { Text = $"{val}%", Bounds = new(298 + i * 44, 43, 40, 26), Kind = EcoButtonKind.Secondary };
            b.Click += (_, _) => SetThreshold(val);
            thresholdPresets[i] = b;
            acCard.Controls.Add(b);
        }

        L(acCard, "Bannière discrète après compression", 18, 86, 360, 22, 8.6f, EcoTheme.Text2);
        swNotify = new EcoSwitch { Location = new(436, 86) };
        swNotify.CheckedChanged += (_, _) => SaveCoreSettings();
        acCard.Controls.Add(swNotify);

        var hotCard = new EcoCard { Bounds = new(0, 136, 492, 146) };
        pageCfg.Controls.Add(hotCard);
        L(hotCard, "Modules à chaud (sans redémarrer)", 18, 10, 350, 20, 9.4f, EcoTheme.Text, true);

        swPersist = AddCfgRow(hotCard, "Persistent Mode", "Anti-freeze terminal & anti-boucle", 18, 36);
        swAutoVerify = AddCfgRow(hotCard, "Auto-Verify", "Contrôle syntaxique post-édition", 254, 36);
        swSmartCtx = AddCfgRow(hotCard, "Smart Context", "Mini-brief projet (~400 jetons)", 18, 72);
        swMemory = AddCfgRow(hotCard, "Project Memory", "Mémoire locale anti-secrets", 254, 72);
        swReadGuard = AddCfgRow(hotCard, "Eco Read Guard", "Bloque binaires & gros fichiers", 18, 108);

        var styleCard = new EcoCard { Bounds = new(0, 294, 492, 78) };
        pageCfg.Controls.Add(styleCard);
        L(styleCard, "Style de réponse", 18, 14, 150, 20, 8.8f, EcoTheme.Text, true);
        string[] sLabels = ["Normal", "Concis", "Ultra-court"];
        for (int i = 0; i < 3; i++)
        {
            var key = styleKeys[i];
            var sb = new EcoButton { Text = sLabels[i], Bounds = new(18 + i * 94, 38, 88, 28), Kind = EcoButtonKind.Secondary };
            sb.Click += (_, _) => SetOutputStyle(key);
            styleButtons[i] = sb;
            styleCard.Controls.Add(sb);
        }
        L(styleCard, "Rechargement auto", 322, 16, 114, 20, 8.4f, EcoTheme.Text2, false, ContentAlignment.MiddleRight);
        swAutoReload = new EcoSwitch { Location = new(436, 38) };
        swAutoReload.CheckedChanged += (_, _) => SaveAddonsUi();
        styleCard.Controls.Add(swAutoReload);
        L(styleCard, "au repos (MCP)", 318, 38, 112, 21, 8.2f, EcoTheme.Text3, false, ContentAlignment.MiddleRight);

        var cosmicCard = new EcoCard { Bounds = new(0, 384, 492, 84) };
        pageCfg.Controls.Add(cosmicCard);
        var cosmicIcon = new PictureBox { Bounds = new(16, 12, 26, 26), BackColor = Color.Transparent };
        cosmicIcon.Paint += (_, e) => DrawCosmicIcon(e.Graphics, cosmicIcon.ClientRectangle);
        cosmicCard.Controls.Add(cosmicIcon);
        L(cosmicCard, "Cosmic Optimizer", 48, 10, 146, 18, 9.4f, Color.FromArgb(224, 242, 254), true);
        lblCosmicDesc = L(cosmicCard, "Auto · Hydrogen → Carbon", 196, 11, 234, 18, 8.1f, Color.FromArgb(165, 243, 252));
        swCosmic = new EcoSwitch { Location = new(436, 12) };
        swCosmic.CheckedChanged += (_, _) => SaveAddonsUi();
        cosmicCard.Controls.Add(swCosmic);
        string[] cLabels = ["Auto", "Low", "Med", "High", "XHigh", "Ultra"];
        for (int i = 0; i < 6; i++)
        {
            var ck = cosmicKeys[i];
            var cb = new EcoButton { Text = cLabels[i], Bounds = new(16 + i * 77, 44, 72, 26), Kind = EcoButtonKind.Secondary };
            cb.Click += (_, _) => SetCosmicMode(ck);
            cosmicModeBtns[i] = cb;
            cosmicCard.Controls.Add(cb);
        }

        // ===== PAGE 3 : INSTALLATION =====
        var envCard = new EcoCard { Bounds = new(0, 0, 492, 110) };
        pageInst.Controls.Add(envCard);
        L(envCard, "Environnement détecté", 18, 10, 300, 20, 9.5f, EcoTheme.Text, true);
        envAgLabel = L(envCard, "Antigravity : …", 18, 34, 456, 20, 8.6f, EcoTheme.Text2);
        envNodeLabel = L(envCard, "Node.js : …", 18, 56, 326, 20, 8.6f, EcoTheme.Text2);
        btnInstallNode = new EcoButton { Text = "Installer Node", Bounds = new(356, 54, 118, 24), Kind = EcoButtonKind.Secondary, Visible = false };
        btnInstallNode.Click += async (_, _) => await InstallNodeClick();
        envCard.Controls.Add(btnInstallNode);
        envPluginLabel = L(envCard, "Plugin EcoGravity : …", 18, 78, 456, 20, 8.6f, EcoTheme.Text2);

        var profCard = new EcoCard { Bounds = new(0, 122, 492, 116) };
        pageInst.Controls.Add(profCard);
        L(profCard, "Installer ou réparer EcoGravity (1 clic)", 18, 12, 350, 20, 9.5f, EcoTheme.Text, true);
        string[] pLabels = ["Essentiel", "Minimal", "Avancé"];
        for (int i = 0; i < 3; i++)
        {
            var pKey = profileKeys[i];
            var pb = new EcoButton { Text = pLabels[i], Bounds = new(18 + i * 96, 38, 90, 26), Kind = EcoButtonKind.Secondary };
            pb.Click += (_, _) => { selectedProfile = pKey; RefreshProfileButtons(); };
            profileBtns[i] = pb;
            profCard.Controls.Add(pb);
        }
        btnInstallPlugin = new EcoButton { Text = "Installer / Mettre à jour", Bounds = new(310, 36, 164, 30), Kind = EcoButtonKind.Primary };
        btnInstallPlugin.Click += (_, _) => RunInstallClick();
        profCard.Controls.Add(btnInstallPlugin);
        installStatus = L(profCard, "Les fichiers locaux (mcp_config, rules, agents) sont préservés.", 18, 76, 456, 28, 8.3f, EcoTheme.Text3);

        var sysCard = new EcoCard { Bounds = new(0, 250, 492, 114) };
        pageInst.Controls.Add(sysCard);
        L(sysCard, "Lancer avec Windows", 18, 14, 280, 20, 9.2f, EcoTheme.Text, true);
        L(sysCard, "Démarre discrètement dans la barre des tâches.", 18, 34, 340, 18, 8.2f, EcoTheme.Text2);
        startupSwitch = new EcoSwitch { Location = new(436, 20), Checked = Installer.IsStartupEnabled() };
        startupSwitch.CheckedChanged += (_, _) => OnStartupChanged();
        sysCard.Controls.Add(startupSwitch);

        var sep = new Panel { Bounds = new(18, 60, 456, 1), BackColor = EcoTheme.Border };
        sysCard.Controls.Add(sep);
        updateStatus = L(sysCard, $"Mises à jour · v{appVersion}", 18, 74, 230, 22, 8.6f, EcoTheme.Text2);
        btnUpdate = new EcoButton { Text = "Vérifier", Bounds = new(256, 70, 98, 28), Kind = EcoButtonKind.Secondary };
        btnUpdate.Click += async (_, _) => await OnUpdateClick();
        var btnOpenDir = new EcoButton { Text = "Dossier", Bounds = new(360, 70, 56, 28), Kind = EcoButtonKind.Ghost };
        btnOpenDir.Click += (_, _) => OpenPluginDir();
        var btnUninstall = new EcoButton { Text = "Retirer", Bounds = new(418, 70, 56, 28), Kind = EcoButtonKind.Danger };
        btnUninstall.Click += (_, _) => UninstallClick();
        sysCard.Controls.AddRange([btnUpdate, btnOpenDir, btnUninstall]);

        // Menu tray enrichi
        var menu = new ContextMenuStrip
        {
            Renderer = new EcoMenuRenderer(),
            ShowImageMargin = false,
            BackColor = EcoTheme.Surface,
            ForeColor = EcoTheme.Text,
            Font = EcoTheme.MakeFont(9.2f)
        };
        menu.Items.Add("Ouvrir le configurateur", null, (_, _) => Restore());
        var trayCosmicMenu = new ToolStripMenuItem("Cosmic Optimizer")
        {
            ForeColor = EcoTheme.Text,
            BackColor = EcoTheme.Surface
        };
        for (int i = 0; i < 6; i++)
        {
            var ck = cosmicKeys[i];
            var ti = new ToolStripMenuItem(cMenuLabels[i], null, (_, _) => SetCosmicMode(ck));
            trayCosmicItems[i] = ti;
            trayCosmicMenu.DropDownItems.Add(ti);
        }
        trayCosmicMenu.DropDownItems.Add(new ToolStripSeparator());
        trayCosmicToggle = new ToolStripMenuItem("Mettre Cosmic en pause", null, (_, _) => ToggleCosmicEnabled());
        trayCosmicMenu.DropDownItems.Add(trayCosmicToggle);
        menu.Items.Add(trayCosmicMenu);
        menu.Items.Add("Compresser maintenant", null, async (_, _) =>
        {
            if (current != null && current.Valid) await watch.Send(current, true);
            else Restore();
        });
        menu.Items.Add("Recharger Antigravity", null, async (_, _) => await RestartAntigravityUi());
        menu.Items.Add("Vérifier les mises à jour", null, async (_, _) => { Restore(); SwitchTab("install"); await CheckUpdates(); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Quitter", null, (_, _) => Quit());
        tray = new() { Icon = Icon, Text = "EcoGravity", Visible = true, ContextMenuStrip = menu };
        tray.DoubleClick += (_, _) => Restore();

        // FileSystemWatcher pour synchro instantanée avec le sidecar Antigravity
        try
        {
            Directory.CreateDirectory(Program.Folder);
            cfgWatcher = new FileSystemWatcher(Program.Folder, "*.json")
            {
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName
            };
            cfgWatcher.Changed += (_, _) => { if (IsHandleCreated) BeginInvoke(() => { watchDebounce.Stop(); watchDebounce.Start(); }); };
            cfgWatcher.Created += (_, _) => { if (IsHandleCreated) BeginInvoke(() => { watchDebounce.Stop(); watchDebounce.Start(); }); };
            cfgWatcher.Deleted += (_, _) => { if (IsHandleCreated) BeginInvoke(() => { watchDebounce.Stop(); watchDebounce.Start(); }); };
            cfgWatcher.EnableRaisingEvents = true;
            watchDebounce.Tick += (_, _) => { watchDebounce.Stop(); Reload(); };
        }
        catch { }

        RefreshProfileButtons();
        watch.Sync = Reload;
        Reload();
        RefreshEnvironment();
        watch.Connection = s => state.Text = s;
        watch.Display = Display;
        watch.Report = Report;
        timer.Tick += async (_, _) => await RefreshData();
        if (!string.IsNullOrEmpty(initialTab)) SwitchTab(initialTab);
        else SwitchTab("dash");

        ResumeLayout(true);
        Shown += async (_, _) =>
        {
            if (quiet) Hide();
            timer.Start();
            await RefreshData();
        };
        if (hidden) { ShowInTaskbar = false; Opacity = 0; }
    }

    EcoSwitch AddCfgRow(EcoCard card, string title, string sub, int x, int y)
    {
        L(card, title, x, y, 165, 16, 8.8f, EcoTheme.Text, true);
        L(card, sub, x, y + 16, 174, 15, 7.8f, EcoTheme.Text3);
        var sw = new EcoSwitch { Location = new(x + 178, y + 4) };
        sw.CheckedChanged += (_, _) => SaveAddonsUi();
        card.Controls.Add(sw);
        return sw;
    }

    void SwitchTab(string tab)
    {
        activeTab = tab;
        pageDash.Visible = tab == "dash";
        pageCfg.Visible = tab == "cfg";
        pageInst.Visible = tab == "install";
        tabDashBtn.Active = tab == "dash";
        tabCfgBtn.Active = tab == "cfg";
        tabInstBtn.Active = tab == "install";
        if (tab == "install") RefreshEnvironment();
    }

    void RefreshProfileButtons()
    {
        for (int i = 0; i < 3; i++)
            profileBtns[i].Active = profileKeys[i] == selectedProfile;
    }

    void RefreshEnvironment()
    {
        var env = Installer.DetectEnvironment();
        envAgLabel.Text = env.AntigravityFound ? "Antigravity : détecté" : "Antigravity : non trouvé (installe-le d'abord)";
        envAgLabel.ForeColor = env.AntigravityFound ? EcoTheme.Ok : EcoTheme.Warn;
        envNodeLabel.Text = env.NodeFound ? $"Node.js : {env.NodeVersion}" : "Node.js : manquant (requis pour le panneau)";
        envNodeLabel.ForeColor = env.NodeFound ? EcoTheme.Ok : EcoTheme.Warn;
        btnInstallNode.Visible = !env.NodeFound;
        envPluginLabel.Text = env.PluginInstalled
            ? $"Plugin : installé (v{env.InstalledVersion}){(env.InstalledVersion != env.EmbeddedVersion ? $" → mise à jour v{env.EmbeddedVersion} prête" : "")}"
            : "Plugin : pas encore installé dans Antigravity";
        envPluginLabel.ForeColor = env.PluginInstalled ? EcoTheme.Ok : EcoTheme.Text2;
        btnInstallPlugin.Text = env.PluginInstalled ? "Mettre à jour / Réparer" : "Installer en 1 clic";
    }

    void StepThreshold(int delta)
    {
        var cur = watch.Threshold;
        SetThreshold(Math.Clamp(cur + delta, 30, 95));
    }

    void SetThreshold(int val)
    {
        watch.Threshold = val;
        meter.Threshold = val;
        lblThreshold.Text = $"{val} %";
        for (int i = 0; i < presetValues.Length; i++)
            thresholdPresets[i].Active = presetValues[i] == val;
        SaveCoreSettings();
    }

    void SetOutputStyle(string mode)
    {
        if (syncingUi) return;
        Settings.PatchAddons(obj => obj["outputMode"] = mode);
        Settings.SyncOutputRule(mode);
        for (int i = 0; i < styleKeys.Length; i++)
            styleButtons[i].Active = styleKeys[i] == mode;
        activity.Text = $"Style réglé sur {mode} (effet immédiat).";
    }

    void SaveCoreSettings()
    {
        if (syncingUi) return;
        try
        {
            var next = new Settings(watch.Threshold, swEnabled.Checked, swNotify.Checked);
            Settings.Save("settings.json", next);
            Reload();
            activity.Text = "Réglages AutoCompact enregistrés.";
        }
        catch { activity.Text = "Impossible d'enregistrer settings.json."; }
    }

    static void DrawCosmicIcon(Graphics g, Rectangle r)
    {
        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        var pad = 1;
        var rect = new Rectangle(pad, pad, r.Width - pad * 2, r.Height - pad * 2);
        using (var bg = new System.Drawing.Drawing2D.LinearGradientBrush(
            rect, Color.FromArgb(79, 70, 229), Color.FromArgb(9, 13, 31), 45f))
            g.FillEllipse(bg, rect);
        using (var border = new Pen(Color.FromArgb(140, 103, 232, 249), 1.2f))
            g.DrawEllipse(border, rect);
        var state = g.Save();
        g.TranslateTransform(r.Width / 2f, r.Height / 2f);
        g.RotateTransform(-24f);
        using (var orbit = new Pen(Color.FromArgb(200, 103, 232, 249), 1.2f))
            g.DrawEllipse(orbit, -10.5f, -4f, 21f, 8f);
        g.Restore(state);
        float cx = r.Width / 2f, cy = r.Height / 2f;
        var star = new PointF[]
        {
            new(cx, cy - 7.5f), new(cx + 2.1f, cy - 2.1f),
            new(cx + 7.5f, cy), new(cx + 2.1f, cy + 2.1f),
            new(cx, cy + 7.5f), new(cx - 2.1f, cy + 2.1f),
            new(cx - 7.5f, cy), new(cx - 2.1f, cy - 2.1f)
        };
        using (var sb = new SolidBrush(Color.FromArgb(240, 249, 255)))
            g.FillPolygon(sb, star);
        using (var sat = new SolidBrush(Color.FromArgb(52, 211, 153)))
            g.FillEllipse(sat, r.Width - 7, 3, 4, 4);
    }

    static string CosmicDesc(string mode) => mode switch
    {
        "low" => "Éclair · Hydrogen Low + flash_lite",
        "medium" => "Équilibré · Helium Medium + flash",
        "high" => "Précision · Neon High + Helium",
        "xhigh" => "Approfondi · Neon XHigh / Carbon",
        "ultra" => "Ultra · Orchestrator Carbon + Helium",
        _ => "Auto · Hydrogen → Carbon selon la tâche"
    };

    void ToggleCosmicEnabled()
    {
        var next = !swCosmic.Checked;
        swCosmic.Checked = next;
        SaveAddonsUi(forceCosmicEnabled: next);
    }

    void SetCosmicMode(string mode)
    {
        selectedCosmicMode = mode;
        swCosmic.Checked = true;
        SaveAddonsUi(forceCosmicEnabled: true);
    }

    void SaveAddonsUi(bool? forceCosmicEnabled = null)
    {
        if (syncingUi) return;
        try
        {
            var cosmicOn = forceCosmicEnabled ?? swCosmic.Checked;
            var cosmicMode = selectedCosmicMode;
            Settings.PatchAddons(obj =>
            {
                Settings.SetNestedEnabled(obj, "persistentMode", swPersist.Checked);
                Settings.SetNestedEnabled(obj, "autoVerify", swAutoVerify.Checked);
                Settings.SetNestedEnabled(obj, "smartContext", swSmartCtx.Checked);
                Settings.SetNestedEnabled(obj, "projectMemory", swMemory.Checked);
                Settings.SetNestedEnabled(obj, "readGuard", swReadGuard.Checked);
                obj["autoReload"] = swAutoReload.Checked;
                var cObj = obj["cosmic"] as System.Text.Json.Nodes.JsonObject ?? new System.Text.Json.Nodes.JsonObject();
                cObj["enabled"] = cosmicOn;
                cObj["mode"] = cosmicMode;
                if (cObj["customIdentity"] == null) cObj["customIdentity"] = true;
                if (cObj["showBadge"] == null) cObj["showBadge"] = true;
                obj["cosmic"] = cObj;
            });
            var snap = Settings.LoadAddons();
            Settings.SyncCosmicRule(snap.cosmicEnabled, snap.cosmicIdentity);
            activity.Text = "Modules et Cosmic enregistrés à chaud.";
            Reload();
        }
        catch { activity.Text = "Impossible d'enregistrer addons.json."; }
    }

    async Task InstallNodeClick()
    {
        btnInstallNode.Enabled = false;
        var ok = await Installer.InstallNodeWithWingetAsync(msg => Invoke(() => installStatus.Text = msg));
        btnInstallNode.Enabled = true;
        installStatus.Text = ok ? "Node.js installé ! Recharge la fenêtre si besoin." : "Installation Node.js échouée (voir nodejs.org).";
        RefreshEnvironment();
    }

    void RunInstallClick()
    {
        var res = Installer.InstallPlugin(selectedProfile, startupSwitch.Checked, applyProfile: true);
        installStatus.Text = res.message;
        activity.Text = res.ok ? "Installation terminée." : "Erreur d'installation.";
        Reload();
        RefreshEnvironment();
    }

    void OpenPluginDir()
    {
        try
        {
            Directory.CreateDirectory(Settings.PluginDir);
            Process.Start(new ProcessStartInfo("explorer.exe", Settings.PluginDir) { UseShellExecute = true });
        }
        catch { }
    }

    void UninstallClick()
    {
        var r = MessageBox.Show(this,
            "Désinstaller le plugin EcoGravity d'Antigravity ?\n\nClique sur Oui pour retirer le plugin (tes réglages seront aussi nettoyés).",
            "Désinstaller EcoGravity", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
        if (r != DialogResult.Yes) return;
        Installer.Uninstall(removeData: true);
        Quit();
    }

    async Task RestartAntigravityUi()
    {
        activity.Text = "Rechargement propre d'Antigravity…";
        btnReloadAgDash.Enabled = false;
        var res = await Installer.RestartAntigravityAsync();
        btnReloadAgDash.Enabled = true;
        activity.Text = res.message;
        Reload();
    }

    void OnStartupChanged()
    {
        try
        {
            Installer.SetStartupEnabled(startupSwitch.Checked);
            activity.Text = startupSwitch.Checked ? "Démarrage automatique activé." : "Démarrage automatique désactivé.";
        }
        catch
        {
            startupSwitch.Checked = Installer.IsStartupEnabled();
            activity.Text = "Impossible de modifier le démarrage Windows.";
        }
    }

    async Task OnUpdateClick()
    {
        if (!string.IsNullOrEmpty(updateExeUrl))
        {
            btnUpdate.Enabled = false;
            var res = await Installer.DownloadAndApplyUpdateAsync(updateExeUrl, updateShaUrl, msg => Invoke(() => updateStatus.Text = msg));
            if (res.ok) { Quit(); return; }
            updateStatus.Text = res.message;
            btnUpdate.Enabled = true;
            return;
        }
        if (!string.IsNullOrEmpty(updatePageUrl))
        {
            try { Process.Start(new ProcessStartInfo(updatePageUrl) { UseShellExecute = true }); } catch { }
            return;
        }
        await CheckUpdates();
    }

    async Task CheckUpdates()
    {
        if (checkingUpdate || exit) return;
        checkingUpdate = true;
        btnUpdate.Enabled = false;
        updateStatus.Text = "Vérification en cours…";
        try
        {
            var repo = ReadRepoSlug();
            if (repo == null) { updateStatus.Text = "Dépôt GitHub non configuré."; return; }
            using var req = new HttpRequestMessage(HttpMethod.Get, $"https://api.github.com/repos/{repo}/releases/latest");
            req.Headers.UserAgent.ParseAdd($"EcoGravity/{appVersion}");
            req.Headers.Accept.ParseAdd("application/vnd.github+json");
            using var res = await Http.SendAsync(req);
            string? jsonBody = res.IsSuccessStatusCode ? await res.Content.ReadAsStringAsync() : null;
            if (jsonBody == null && (int)res.StatusCode is 401 or 403 or 404)
                jsonBody = await TryFetchLatestReleaseViaGhAsync(repo);
            if (jsonBody == null)
            {
                updateStatus.Text = $"Vérification impossible (HTTP {(int)res.StatusCode}).";
                return;
            }
            using var doc = JsonDocument.Parse(jsonBody);
            var tag = doc.RootElement.TryGetProperty("tag_name", out var tp) ? (tp.GetString() ?? "").TrimStart('v', 'V') : "";
            var htmlUrl = doc.RootElement.TryGetProperty("html_url", out var hp) ? hp.GetString() : null;
            string? exeAsset = null, shaAsset = null;
            if (doc.RootElement.TryGetProperty("assets", out var assets) && assets.ValueKind == JsonValueKind.Array)
            {
                foreach (var a in assets.EnumerateArray())
                {
                    var name = a.TryGetProperty("name", out var np) ? (np.GetString() ?? "") : "";
                    var url = a.TryGetProperty("browser_download_url", out var up) ? up.GetString() : null;
                    if (string.Equals(name, "AutoCompact.exe", StringComparison.OrdinalIgnoreCase)) exeAsset = url;
                    else if (string.Equals(name, "AutoCompact.exe.sha256", StringComparison.OrdinalIgnoreCase)) shaAsset = url;
                }
            }

            if (Version.TryParse(NormalizeVersion(tag), out var remote) &&
                Version.TryParse(NormalizeVersion(appVersion), out var local) &&
                remote > local)
            {
                updateExeUrl = exeAsset;
                updateShaUrl = shaAsset;
                updatePageUrl = htmlUrl;
                updateStatus.Text = $"Nouvelle version v{tag} disponible.";
                btnUpdate.Text = exeAsset != null ? "Mettre à jour" : "Télécharger";
                btnUpdate.Kind = EcoButtonKind.Primary;
            }
            else
            {
                updateExeUrl = null; updateShaUrl = null; updatePageUrl = null;
                updateStatus.Text = $"À jour (v{appVersion}).";
                btnUpdate.Text = "Vérifier";
                btnUpdate.Kind = EcoButtonKind.Secondary;
            }
        }
        catch { updateStatus.Text = "Vérification impossible hors ligne."; }
        finally { checkingUpdate = false; if (!exit) btnUpdate.Enabled = true; }
    }

    static string? FindGhExecutable()
    {
        var pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var dir in pathEnv.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var c = Path.Combine(dir.Trim(), "gh.exe");
            if (File.Exists(c)) return c;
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
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true
            };
            psi.ArgumentList.Add("api");
            psi.ArgumentList.Add($"repos/{repo}/releases/latest");
            using var proc = Process.Start(psi);
            if (proc == null) return null;
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(8));
            var body = await proc.StandardOutput.ReadToEndAsync(cts.Token);
            await proc.WaitForExitAsync(cts.Token);
            return proc.ExitCode == 0 && !string.IsNullOrWhiteSpace(body) ? body : null;
        }
        catch { return null; }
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
        syncingUi = true;
        try
        {
            var cfg = Settings.Load();
            notice = cfg.notify;
            watch.Threshold = cfg.threshold;
            watch.Paused = !cfg.enabled;
            if (cfg.enabled && watch.Start == default) watch.Start = DateTimeOffset.UtcNow;
            meter.Threshold = watch.Threshold;
            lblThreshold.Text = $"{cfg.threshold} %";
            swEnabled.Checked = cfg.enabled;
            swNotify.Checked = cfg.notify;
            for (int i = 0; i < presetValues.Length; i++)
                thresholdPresets[i].Active = presetValues[i] == cfg.threshold;

            var addons = Settings.LoadAddons();
            swPersist.Checked = addons.persistentMode;
            swAutoVerify.Checked = addons.autoVerify;
            swSmartCtx.Checked = addons.smartContext;
            swMemory.Checked = addons.projectMemory;
            swReadGuard.Checked = addons.readGuard;
            swAutoReload.Checked = addons.autoReload;
            swCosmic.Checked = addons.cosmicEnabled;
            selectedCosmicMode = addons.cosmicMode;
            for (int i = 0; i < cosmicKeys.Length; i++)
                cosmicModeBtns[i].Active = cosmicKeys[i] == addons.cosmicMode;
            var cSt = Settings.LoadCosmicState();
            var cLabel = addons.cosmicMode switch
            {
                "low" => "Low",
                "medium" => "Medium",
                "high" => "High",
                "xhigh" => "XHigh",
                "ultra" => "Ultra",
                _ => "Auto"
            };
            lblCosmicDesc.Text = !addons.cosmicEnabled
                ? "En pause — active le switch"
                : (addons.cosmicMode == "auto" && cSt.turnsRouted > 0
                    ? $"Auto → {cSt.resolvedLevel.ToUpperInvariant()} ({cSt.turnsRouted} tours)"
                    : CosmicDesc(addons.cosmicMode));
            btnDashCosmic.Text = addons.cosmicEnabled ? $"{cLabel} ▾" : "En pause ▾";
            dashCosmicSub.Text = lblCosmicDesc.Text;
            for (int i = 0; i < cosmicKeys.Length; i++)
            {
                var isCur = addons.cosmicEnabled && cosmicKeys[i] == addons.cosmicMode;
                if (dashCosmicItems[i] != null) dashCosmicItems[i].Checked = isCur;
                if (trayCosmicItems[i] != null) trayCosmicItems[i].Checked = isCur;
            }
            if (dashCosmicToggle != null)
                dashCosmicToggle.Text = addons.cosmicEnabled ? "Mettre Cosmic en pause" : "Activer Cosmic Optimizer";
            if (trayCosmicToggle != null)
                trayCosmicToggle.Text = addons.cosmicEnabled ? "Mettre Cosmic en pause" : "Activer Cosmic Optimizer";
            for (int i = 0; i < styleKeys.Length; i++)
                styleButtons[i].Active = styleKeys[i] == addons.outputMode;

            var activeNames = new List<string>();
            if (cfg.enabled) activeNames.Add("AutoCompact");
            if (addons.cosmicEnabled) activeNames.Add($"Cosmic ({addons.cosmicMode})");
            if (addons.persistentMode) activeNames.Add("Persistent");
            if (addons.autoVerify) activeNames.Add("Auto-Verify");
            if (addons.smartContext) activeNames.Add("Smart Context");
            if (addons.projectMemory) activeNames.Add("Memory");
            if (addons.readGuard) activeNames.Add("Read Guard");
            if (addons.contextFresh) activeNames.Add("Contexte Frais");
            dashModulesSummary.Text = activeNames.Count > 0
                ? string.Join("  ·  ", activeNames)
                : "Aucun module actif — active-les dans Configuration.";

            var rel = Settings.ReadReloadState();
            dashReloadCard.Visible = rel.needed;
            if (rel.needed)
                dashReloadLabel.Text = rel.reasons.Length > 0
                    ? $"Rechargement requis : {string.Join(", ", rel.reasons)}."
                    : "Rechargement d’Antigravity conseillé.";

            statusLabel.Text = watch.Paused ? "En pause" : "Actif";
            statusDot.ForeColor = watch.Paused ? EcoTheme.Warn : EcoTheme.Ok;
            tray.Text = watch.Paused ? "EcoGravity · En pause" : $"EcoGravity · Seuil {watch.Threshold} %";
        }
        catch
        {
            watch.Paused = true;
            statusLabel.Text = "En pause";
            statusDot.ForeColor = EcoTheme.Warn;
        }
        finally { syncingUi = false; }
    }

    void Display(ThreadInfo? t, Meter? m)
    {
        if (exit) return;
        current = m;
        currentThread = t;
        threadTitle.Text = t?.Title ?? "En attente d’une conversation…";
        var valid = m?.Valid == true;
        var pct = valid ? Math.Min((double)m!.Percent, 100.0) : 0.0;
        var cutPct = Math.Max(5, watch.Threshold - 5);
        headline.Text = valid ? $"{m!.Percent:N0} %" : "—";
        headline.ForeColor = !valid ? EcoTheme.Text : pct >= cutPct ? EcoTheme.Err : pct >= watch.Threshold - 15 ? EcoTheme.Warn : EcoTheme.Text;
        meter.Percent = pct;
        meter.FillColor = pct >= cutPct ? EcoTheme.Err : (pct >= watch.Threshold - 15 ? EcoTheme.Warn : EcoTheme.Accent);
        note.Text = watch.Paused ? "AutoCompact en pause — réactive-le dans Configuration."
            : t == null ? "Ouvre une discussion dans Antigravity pour activer le suivi."
            : m == null ? "Lecture du contexte en cours…"
            : t.State != "RUN_STATE_IDLE" ? "L’agent travaille actuellement."
            : !m.Idle ? "Une tâche est encore active."
            : m.Checkpoint ? "Contexte déjà compressé récemment."
            : watch.Locked(m) ? "Compression envoyée récemment."
            : $"Conversation au repos · compression auto dès {watch.Threshold} %.";
    }

    void Report(string message)
    {
        if (exit) return;
        last = DateTime.Now.ToString("HH:mm") + "  " + message;
        activity.Text = last;
        if (!Visible && notice && !message.StartsWith("/compact"))
            tray.ShowBalloonTip(4500, "EcoGravity", message, ToolTipIcon.Info);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == Program.Wake && m.Msg != 0) { Restore(); return; }
        base.WndProc(ref m);
    }

    void Restore() { quiet = false; Opacity = 1; ShowInTaskbar = true; Show(); WindowState = FormWindowState.Normal; Activate(); Reload(); RefreshEnvironment(); }
    void Quit() { exit = true; watch.Stopping = true; Close(); }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!exit && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); return; }
        exit = true;
        cfgWatcher?.Dispose();
        watchDebounce.Dispose();
        timer.Stop(); timer.Dispose(); watch.Dispose(); tray.Visible = false; tray.Dispose();
        base.OnFormClosing(e);
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (WindowState == FormWindowState.Minimized && IsHandleCreated) Hide();
    }

    async Task RefreshData()
    {
        if (busy || exit) return;
        busy = true;
        try
        {
            if (Program.HostPid > 0)
            {
                try { using var host = Process.GetProcessById(Program.HostPid); if (host.HasExited) { Quit(); return; } }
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
                    busy = watch.Active,
                    agPid = Installer.GetAntigravityPid(),
                    threadId = currentThread?.Id ?? "",
                    threadTitle = currentThread?.Title ?? "",
                    threadProjectId = currentThread?.ProjectId ?? "",
                    threadState = currentThread?.State ?? "",
                    last
                });
            }
            catch { }
        }
        finally { busy = false; if (!exit) timer.Interval = watch.Active ? 1500 : 6500; }
    }
}
