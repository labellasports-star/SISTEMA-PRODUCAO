using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

#if DESKTOP_V230
[assembly: AssemblyVersion("2.3.0.0")]
[assembly: AssemblyFileVersion("2.3.0.0")]
#else
[assembly: AssemblyVersion("2.2.0.0")]
[assembly: AssemblyFileVersion("2.2.0.0")]
#endif
[assembly: AssemblyTitle("Instalador PCP Industrial - Labella Sports")]
[assembly: AssemblyProduct("PCP Industrial Labella Sports")]
[assembly: AssemblyCompany("Labella Sports")]

namespace LabellaSports.Installer
{
    public static class InstallerMeta
    {
#if DESKTOP_V230
        public const string DesktopVersion = "2.3.0";
#else
        public const string DesktopVersion = "2.2.0";
#endif
        public const string DefaultWebVersion = "2.2.0";
        public const string DefaultServerUrl = "http://192.168.15.15:4000";
    }

    public class InstallOptions
    {
        public string ServerUrl = InstallerMeta.DefaultServerUrl;
        public string CustomInstallDir = null;
        public bool CreateDesktopShortcut = true;
        public bool CreateStartMenuShortcut = true;
        public bool RegisterInWindows = true;
        public bool PreserveExistingConfig = false;
    }

    public class InstallerForm : Form
    {
        private TextBox txtServerUrl;
        private Label lblStatus;
        private CheckBox chkDesktopShortcut;
        private CheckBox chkStartMenuShortcut;
        private CheckBox chkLaunchNow;
        private Button btnTest;
        private Button btnInstall;
        private ProgressBar progressBar;

        [DllImport("shell32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);

        public InstallerForm()
        {
            try
            {
                Icon embedded = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (embedded != null)
                {
                    this.Icon = embedded;
                }
                else
                {
                    string iconFile = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app.ico");
                    if (File.Exists(iconFile))
                    {
                        this.Icon = new Icon(iconFile);
                    }
                }
            }
            catch { }
            InitializeComponent();
        }

        private static Image LoadEmbeddedLogo(int size)
        {
            try
            {
                var asm = Assembly.GetExecutingAssembly();
                foreach (string resName in asm.GetManifestResourceNames())
                {
                    if (resName.EndsWith("logo-pcp.png", StringComparison.OrdinalIgnoreCase))
                    {
                        using (Stream s = asm.GetManifestResourceStream(resName))
                        {
                            if (s != null)
                            {
                                using (var src = Image.FromStream(s))
                                {
                                    var bmp = new Bitmap(size, size);
                                    using (var g = Graphics.FromImage(bmp))
                                    {
                                        g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.HighQuality;
                                        g.DrawImage(src, 0, 0, size, size);
                                    }
                                    return bmp;
                                }
                            }
                        }
                    }
                }
            }
            catch { }
            return null;
        }

        private void InitializeComponent()
        {
            this.Text = "Instalador do PCP Industrial - Labella Sports";
            this.Size = new Size(540, 450);
            this.StartPosition = FormStartPosition.CenterScreen;
            this.FormBorderStyle = FormBorderStyle.FixedDialog;
            this.MaximizeBox = false;
            this.MinimizeBox = false;
            this.BackColor = Color.FromArgb(15, 23, 42);
            this.ForeColor = Color.White;

            PictureBox picLogo = new PictureBox();
            picLogo.Image = LoadEmbeddedLogo(54);
            picLogo.SizeMode = PictureBoxSizeMode.Zoom;
            picLogo.Location = new Point(24, 20);
            picLogo.Size = new Size(54, 54);
            this.Controls.Add(picLogo);

            Label lblTitle = new Label();
            lblTitle.Text = "Instalação da Estação de Trabalho";
            lblTitle.Font = new Font("Segoe UI", 13F, FontStyle.Bold);
            lblTitle.ForeColor = Color.FromArgb(56, 189, 248);
            lblTitle.Location = new Point(90, 18);
            lblTitle.Size = new Size(414, 28);
            this.Controls.Add(lblTitle);

            Label lblSubtitle = new Label();
            lblSubtitle.Text = "PCP Industrial - Labella Sports (v" + InstallerMeta.DesktopVersion + ")\nInstale esta estação para conectar ao servidor central da rede interna.";
            lblSubtitle.Font = new Font("Segoe UI", 8.5F);
            lblSubtitle.ForeColor = Color.FromArgb(148, 163, 184);
            lblSubtitle.Location = new Point(90, 48);
            lblSubtitle.Size = new Size(414, 36);
            this.Controls.Add(lblSubtitle);

            Label lblServer = new Label();
            lblServer.Text = "Endereço do Servidor Central:";
            lblServer.Font = new Font("Segoe UI", 9F, FontStyle.Bold);
            lblServer.ForeColor = Color.White;
            lblServer.Location = new Point(24, 100);
            lblServer.Size = new Size(480, 20);
            this.Controls.Add(lblServer);

            txtServerUrl = new TextBox();
            txtServerUrl.Text = DetectExistingServerUrl() ?? InstallerMeta.DefaultServerUrl;
            txtServerUrl.Font = new Font("Segoe UI", 10F);
            txtServerUrl.BackColor = Color.FromArgb(30, 41, 59);
            txtServerUrl.ForeColor = Color.White;
            txtServerUrl.BorderStyle = BorderStyle.FixedSingle;
            txtServerUrl.Location = new Point(24, 124);
            txtServerUrl.Size = new Size(345, 26);
            this.Controls.Add(txtServerUrl);

            btnTest = new Button();
            btnTest.Text = "Testar Conexão";
            btnTest.Font = new Font("Segoe UI", 8.5F, FontStyle.Bold);
            btnTest.BackColor = Color.FromArgb(30, 41, 59);
            btnTest.ForeColor = Color.FromArgb(56, 189, 248);
            btnTest.FlatStyle = FlatStyle.Flat;
            btnTest.FlatAppearance.BorderColor = Color.FromArgb(56, 189, 248);
            btnTest.Location = new Point(378, 123);
            btnTest.Size = new Size(125, 29);
            btnTest.Click += BtnTest_Click;
            this.Controls.Add(btnTest);

            lblStatus = new Label();
            lblStatus.Text = "Status: Clique em 'Testar Conexão' ou prossiga com a instalação.";
            lblStatus.Font = new Font("Segoe UI", 8.5F);
            lblStatus.ForeColor = Color.FromArgb(203, 213, 225);
            lblStatus.Location = new Point(24, 158);
            lblStatus.Size = new Size(480, 38);
            this.Controls.Add(lblStatus);

            chkDesktopShortcut = new CheckBox();
            chkDesktopShortcut.Text = "Criar atalho na Área de Trabalho";
            chkDesktopShortcut.Font = new Font("Segoe UI", 9F);
            chkDesktopShortcut.ForeColor = Color.FromArgb(226, 232, 240);
            chkDesktopShortcut.Checked = true;
            chkDesktopShortcut.Location = new Point(24, 202);
            chkDesktopShortcut.Size = new Size(400, 24);
            this.Controls.Add(chkDesktopShortcut);

            chkStartMenuShortcut = new CheckBox();
            chkStartMenuShortcut.Text = "Criar atalho no Menu Iniciar";
            chkStartMenuShortcut.Font = new Font("Segoe UI", 9F);
            chkStartMenuShortcut.ForeColor = Color.FromArgb(226, 232, 240);
            chkStartMenuShortcut.Checked = true;
            chkStartMenuShortcut.Location = new Point(24, 230);
            chkStartMenuShortcut.Size = new Size(400, 24);
            this.Controls.Add(chkStartMenuShortcut);

            chkLaunchNow = new CheckBox();
            chkLaunchNow.Text = "Abrir o PCP Industrial imediatamente após a instalação";
            chkLaunchNow.Font = new Font("Segoe UI", 9F);
            chkLaunchNow.ForeColor = Color.FromArgb(56, 189, 248);
            chkLaunchNow.Checked = true;
            chkLaunchNow.Location = new Point(24, 258);
            chkLaunchNow.Size = new Size(450, 24);
            this.Controls.Add(chkLaunchNow);

            progressBar = new ProgressBar();
            progressBar.Location = new Point(24, 298);
            progressBar.Size = new Size(480, 16);
            progressBar.Style = ProgressBarStyle.Continuous;
            progressBar.Visible = false;
            this.Controls.Add(progressBar);

            btnInstall = new Button();
            btnInstall.Text = "Instalar PCP Industrial";
            btnInstall.Font = new Font("Segoe UI", 10F, FontStyle.Bold);
            btnInstall.BackColor = Color.FromArgb(2, 132, 199);
            btnInstall.ForeColor = Color.White;
            btnInstall.FlatStyle = FlatStyle.Flat;
            btnInstall.FlatAppearance.BorderSize = 0;
            btnInstall.Location = new Point(24, 332);
            btnInstall.Size = new Size(480, 42);
            btnInstall.Click += BtnInstall_Click;
            this.Controls.Add(btnInstall);
        }

        private void BtnTest_Click(object sender, EventArgs e)
        {
            lblStatus.ForeColor = Color.FromArgb(203, 213, 225);
            lblStatus.Text = "Conectando ao servidor central...";
            Application.DoEvents();

            string url = NormalizeServerUrl(txtServerUrl.Text);
            txtServerUrl.Text = url;

            try
            {
                var sw = Stopwatch.StartNew();
                var req = (HttpWebRequest)WebRequest.Create(url + "/api/health");
                req.Timeout = 5000;
                req.Method = "GET";

                using (var res = (HttpWebResponse)req.GetResponse())
                {
                    sw.Stop();
                    if (res.StatusCode == HttpStatusCode.OK)
                    {
                        lblStatus.ForeColor = Color.FromArgb(74, 222, 128);
                        lblStatus.Text = string.Format("OK! Conexão com o Servidor Central confirmada ({0} ms).\nA estação conseguirá acessar o PCP Industrial normalmente.", sw.ElapsedMilliseconds);
                    }
                    else
                    {
                        lblStatus.ForeColor = Color.FromArgb(251, 146, 60);
                        lblStatus.Text = "Servidor respondeu com status: " + (int)res.StatusCode;
                    }
                }
            }
            catch (Exception ex)
            {
                lblStatus.ForeColor = Color.FromArgb(248, 113, 113);
                lblStatus.Text = "Não foi possível conectar: " + ex.Message + "\nVerifique se o computador servidor está ligado na rede e na porta 4000.";
            }
        }

        private static string DetectExistingServerUrl()
        {
            try
            {
                string cfgPath = Path.Combine(GetDefaultInstallDir(), "config.json");
                if (File.Exists(cfgPath))
                {
                    var ser = new JavaScriptSerializer();
                    var dict = ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(cfgPath, Encoding.UTF8));
                    object urlObj;
                    if (dict != null && dict.TryGetValue("serverUrl", out urlObj) && urlObj != null)
                    {
                        string val = Convert.ToString(urlObj).Trim();
                        if (!string.IsNullOrEmpty(val)) return val;
                    }
                }
            }
            catch { }
            return null;
        }

        private static string NormalizeServerUrl(string raw)
        {
            string url = (raw ?? "").Trim().TrimEnd('/');
            if (!url.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                !url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                url = "http://" + url;
            }
            return url;
        }

        private static string TryQueryServerWebVersion(string serverUrl)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(serverUrl.TrimEnd('/') + "/api/app-version");
                req.Timeout = 2500;
                req.Method = "GET";
                using (var res = (HttpWebResponse)req.GetResponse())
                {
                    if (res.StatusCode == HttpStatusCode.OK)
                    {
                        using (var sr = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
                        {
                            var ser = new JavaScriptSerializer();
                            var dict = ser.Deserialize<Dictionary<string, object>>(sr.ReadToEnd());
                            object wv;
                            if (dict != null && dict.TryGetValue("webVersion", out wv) && wv != null)
                            {
                                string v = Convert.ToString(wv).Trim();
                                if (!string.IsNullOrEmpty(v)) return v;
                            }
                        }
                    }
                }
            }
            catch { }
            return InstallerMeta.DefaultWebVersion;
        }

        public static string GetDefaultInstallDir()
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs", "LabellaSports", "PCPIndustrial"
            );
        }

        public static bool PerformInstall(InstallOptions opts, out string error)
        {
            error = null;
            try
            {
                string installDir = string.IsNullOrEmpty(opts.CustomInstallDir)
                    ? GetDefaultInstallDir()
                    : opts.CustomInstallDir;

                if (!Directory.Exists(installDir))
                {
                    Directory.CreateDirectory(installDir);
                }

                string targetExe = Path.Combine(installDir, "PCP-Industrial-Labella.exe");
                ExtractEmbeddedOrCopyStatic("PCP-Industrial-Labella.exe", targetExe);

                string targetIcon = Path.Combine(installDir, "app.ico");
                ExtractEmbeddedOrCopyStatic("app.ico", targetIcon);

                // Mantém app-v2/v3/v4 atualizados (para atalhos anteriores) e cria app-v5.ico
                // (arte oficial 'logo PCP icone' multirresolução 16/24/30/32/36/48/256 px com nitidez calibrada)
                // para forçar renovação imediata do cache de ícones do Windows Explorer nos novos atalhos.
                File.Copy(targetIcon, Path.Combine(installDir, "app-v2.ico"), true);
                File.Copy(targetIcon, Path.Combine(installDir, "app-v3.ico"), true);
                File.Copy(targetIcon, Path.Combine(installDir, "app-v4.ico"), true);
                string targetIconV5 = Path.Combine(installDir, "app-v5.ico");
                File.Copy(targetIcon, targetIconV5, true);

                string targetLogoPng = Path.Combine(installDir, "logo-pcp.png");
                TryExtractOptionalResource("logo-pcp.png", targetLogoPng);

                string configPath = Path.Combine(installDir, "config.json");
                WriteOrPreserveConfig(configPath, opts);

                if (opts.CreateDesktopShortcut)
                {
                    string desktopDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                    string desktopShortcut = Path.Combine(desktopDir, "PCP Industrial - Labella Sports.lnk");
                    CreateShortcutStatic(desktopShortcut, targetExe, installDir, targetIconV5);
                }

                if (opts.CreateStartMenuShortcut)
                {
                    string startMenuDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.StartMenu),
                        "Programs"
                    );
                    string startMenuShortcut = Path.Combine(startMenuDir, "PCP Industrial - Labella Sports.lnk");
                    CreateShortcutStatic(startMenuShortcut, targetExe, installDir, targetIconV5);
                }

                if (opts.RegisterInWindows)
                {
                    RegisterInWindowsStatic(installDir, targetExe, targetIconV5);
                }

                try
                {
                    // SHCNE_ASSOCCHANGED (0x08000000) força o Windows Explorer a recarregar ícones dos atalhos
                    SHChangeNotify(0x08000000, 0x0000, IntPtr.Zero, IntPtr.Zero);
                }
                catch { }

                return true;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }
        }

        private static void WriteOrPreserveConfig(string configPath, InstallOptions opts)
        {
            var serializer = new JavaScriptSerializer();
            var dict = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);

            if (File.Exists(configPath))
            {
                try
                {
                    var existing = serializer.Deserialize<Dictionary<string, object>>(File.ReadAllText(configPath, Encoding.UTF8));
                    if (existing != null)
                    {
                        foreach (var kvp in existing)
                        {
                            dict[kvp.Key] = kvp.Value;
                        }
                    }
                }
                catch { }
            }

            if (!opts.PreserveExistingConfig || !dict.ContainsKey("serverUrl"))
            {
                dict["serverUrl"] = opts.ServerUrl.Trim().TrimEnd('/');
            }

            dict["appliedDesktopVersion"] = InstallerMeta.DesktopVersion;

            if (!opts.PreserveExistingConfig || !dict.ContainsKey("appliedWebVersion"))
            {
                string effectiveServer = Convert.ToString(dict["serverUrl"]);
                dict["appliedWebVersion"] = TryQueryServerWebVersion(effectiveServer);
            }

            var sb = new StringBuilder();
            sb.AppendLine("{");
            int idx = 0;
            foreach (var kvp in dict)
            {
                sb.Append("  ");
                sb.Append(serializer.Serialize(kvp.Key));
                sb.Append(": ");
                sb.Append(serializer.Serialize(kvp.Value));
                idx++;
                sb.AppendLine(idx < dict.Count ? "," : "");
            }
            sb.AppendLine("}");
            File.WriteAllText(configPath, sb.ToString(), Encoding.UTF8);
        }

        private void BtnInstall_Click(object sender, EventArgs e)
        {
            btnInstall.Enabled = false;
            btnTest.Enabled = false;
            progressBar.Visible = true;
            progressBar.Value = 30;

            string serverUrl = NormalizeServerUrl(txtServerUrl.Text);

            var opts = new InstallOptions
            {
                ServerUrl = serverUrl,
                CreateDesktopShortcut = chkDesktopShortcut.Checked,
                CreateStartMenuShortcut = chkStartMenuShortcut.Checked,
                RegisterInWindows = true,
                PreserveExistingConfig = false
            };

            string error;
            progressBar.Value = 60;
            bool ok = PerformInstall(opts, out error);
            progressBar.Value = 100;

            if (ok)
            {
                MessageBox.Show(
                    "Instalação concluída com sucesso!\n\n" +
                    "O PCP Industrial Labella Sports (v" + InstallerMeta.DesktopVersion + ") foi configurado para o servidor:\n" + serverUrl + "\n\n" +
                    "Atalhos criados com sucesso na Área de Trabalho e no Menu Iniciar.",
                    "Instalação Concluída",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );

                if (chkLaunchNow.Checked)
                {
                    string targetExe = Path.Combine(GetDefaultInstallDir(), "PCP-Industrial-Labella.exe");
                    if (File.Exists(targetExe))
                    {
                        Process.Start(new ProcessStartInfo(targetExe) { WorkingDirectory = GetDefaultInstallDir() });
                    }
                }

                this.Close();
            }
            else
            {
                MessageBox.Show(
                    "Erro durante a instalação: " + error,
                    "Falha na Instalação",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                btnInstall.Enabled = true;
                btnTest.Enabled = true;
                progressBar.Visible = false;
            }
        }

        private static bool TryExtractOptionalResource(string resourceName, string targetPath)
        {
            try
            {
                ExtractEmbeddedOrCopyStatic(resourceName, targetPath);
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static void ExtractEmbeddedOrCopyStatic(string resourceName, string targetPath)
        {
            var asm = Assembly.GetExecutingAssembly();
            Stream s = asm.GetManifestResourceStream(resourceName);
            if (s == null)
            {
                foreach (string name in asm.GetManifestResourceNames())
                {
                    if (name.EndsWith(resourceName, StringComparison.OrdinalIgnoreCase))
                    {
                        s = asm.GetManifestResourceStream(name);
                        break;
                    }
                }
            }

            if (s != null)
            {
                using (s)
                using (var fs = new FileStream(targetPath, FileMode.Create, FileAccess.Write))
                {
                    byte[] buffer = new byte[8192];
                    int read;
                    while ((read = s.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        fs.Write(buffer, 0, read);
                    }
                }
                return;
            }

            string localFile = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, resourceName);
            if (File.Exists(localFile))
            {
                File.Copy(localFile, targetPath, true);
                return;
            }

            throw new FileNotFoundException("Arquivo não encontrado: " + resourceName);
        }

        private static void CreateShortcutStatic(string shortcutPath, string targetExe, string workingDir, string iconPath)
        {
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType != null)
                {
                    object shell = Activator.CreateInstance(shellType);
                    object shortcut = shellType.InvokeMember(
                        "CreateShortcut",
                        BindingFlags.InvokeMethod,
                        null,
                        shell,
                        new object[] { shortcutPath }
                    );

                    Type scType = shortcut.GetType();
                    scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetExe });
                    scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workingDir });
                    scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "PCP Industrial - Gestão Fabril e Vendas Labella Sports" });
                    if (File.Exists(iconPath))
                    {
                        scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { iconPath + ",0" });
                    }
                    scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
                }
                TryApplyShortcutAppUserModelId(shortcutPath, "LabellaSports.PCPIndustrial");
            }
            catch (Exception ex)
            {
                Console.WriteLine("Erro ao criar atalho: " + ex.Message);
            }
        }

        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        private struct PROPERTYKEY
        {
            public Guid fmtid;
            public uint pid;
            public PROPERTYKEY(Guid g, uint p) { fmtid = g; pid = p; }
        }

        [StructLayout(LayoutKind.Explicit, Size = 24)]
        private struct PROPVARIANT
        {
            [FieldOffset(0)] public ushort vt;
            [FieldOffset(8)] public IntPtr pointerValue;
            [FieldOffset(16)] public ulong reservedTail;
        }

        [ComImport]
        [Guid("00021401-0000-0000-C000-000000000046")]
        private class ShellLinkCoClass { }

        [ComImport]
        [Guid("0000010b-0000-0000-C000-000000000046")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IPersistFile
        {
            int GetClassID(out Guid pClassID);
            int IsDirty();
            int Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
            int Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
            int SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
            int GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
        }

        [ComImport]
        [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IPropertyStore
        {
            int GetCount(out uint cProps);
            int GetAt(uint iProp, out PROPERTYKEY pkey);
            int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
            int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
            int Commit();
        }

        [DllImport("ole32.dll")]
        private static extern int PropVariantClear(ref PROPVARIANT pvar);

        private static void TryApplyShortcutAppUserModelId(string shortcutPath, string appId)
        {
            object linkObj = null;
            try
            {
                if (!File.Exists(shortcutPath)) return;
                linkObj = new ShellLinkCoClass();
                var pf = (IPersistFile)linkObj;
                if (pf.Load(shortcutPath, 2) != 0) return; // STGM_READWRITE = 2

                var store = (IPropertyStore)linkObj;
                var pkey = new PROPERTYKEY(new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), 5);
                var pv = new PROPVARIANT();
                pv.vt = 31; // VT_LPWSTR
                pv.pointerValue = Marshal.StringToCoTaskMemUni(appId);
                try
                {
                    store.SetValue(ref pkey, ref pv);
                    store.Commit();
                }
                finally
                {
                    try { PropVariantClear(ref pv); } catch { }
                }
                pf.Save(shortcutPath, true);
            }
            catch { }
            finally
            {
                if (linkObj != null) { try { Marshal.ReleaseComObject(linkObj); } catch { } }
            }
        }

        private static void RegisterInWindowsStatic(string installDir, string targetExe, string iconPath)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\LabellaSportsPCPIndustrial"))
                {
                    if (key != null)
                    {
                        key.SetValue("DisplayName", "PCP Industrial - Labella Sports");
                        key.SetValue("DisplayVersion", InstallerMeta.DesktopVersion);
                        key.SetValue("Publisher", "Labella Sports");
                        key.SetValue("DisplayIcon", iconPath);
                        key.SetValue("InstallLocation", installDir);
                        key.SetValue("UninstallString", "cmd.exe /c rmdir /s /q \"" + installDir + "\"");
                    }
                }
            }
            catch { }
        }
    }

    public static class Program
    {
        [STAThread]
        public static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool silent = false;
            bool explicitServerProvided = false;
            var opts = new InstallOptions();

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                if (a.Equals("--silent", StringComparison.OrdinalIgnoreCase) ||
                    a.Equals("/S", StringComparison.OrdinalIgnoreCase) ||
                    a.Equals("-s", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                }
                else if (a.Equals("--preserve-config", StringComparison.OrdinalIgnoreCase))
                {
                    opts.PreserveExistingConfig = true;
                }
                else if (a.Equals("--no-shortcuts", StringComparison.OrdinalIgnoreCase))
                {
                    opts.CreateDesktopShortcut = false;
                    opts.CreateStartMenuShortcut = false;
                }
                else if (a.Equals("--no-registry", StringComparison.OrdinalIgnoreCase))
                {
                    opts.RegisterInWindows = false;
                }
                else if (a.StartsWith("--install-dir=", StringComparison.OrdinalIgnoreCase))
                {
                    opts.CustomInstallDir = a.Substring("--install-dir=".Length).Trim('"');
                }
                else if (a.StartsWith("--server=", StringComparison.OrdinalIgnoreCase))
                {
                    opts.ServerUrl = a.Substring("--server=".Length).Trim('"');
                    explicitServerProvided = true;
                }
                else if (a.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                         a.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                {
                    opts.ServerUrl = a;
                    explicitServerProvided = true;
                }
            }

            // Em modo silencioso sem --server explícito, preserva automaticamente o serverUrl já configurado na estação
            if (silent && !explicitServerProvided)
            {
                opts.PreserveExistingConfig = true;
            }

            if (silent)
            {
                string error;
                bool ok = InstallerForm.PerformInstall(opts, out error);
                if (!ok)
                {
                    Console.WriteLine("Erro na instalação silenciosa: " + error);
                    Environment.Exit(1);
                }
                else
                {
                    Console.WriteLine("Instalação silenciosa concluída com sucesso (v" + InstallerMeta.DesktopVersion + ") para: " + opts.ServerUrl);
                    Environment.Exit(0);
                }
                return;
            }

            Application.Run(new InstallerForm());
        }
    }
}
