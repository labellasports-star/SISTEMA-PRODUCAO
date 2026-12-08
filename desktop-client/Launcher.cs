using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

#if DESKTOP_V230
[assembly: AssemblyVersion("2.3.0.0")]
[assembly: AssemblyFileVersion("2.3.0.0")]
#else
[assembly: AssemblyVersion("2.2.0.0")]
[assembly: AssemblyFileVersion("2.2.0.0")]
#endif
[assembly: AssemblyTitle("PCP Industrial - Labella Sports")]
[assembly: AssemblyProduct("PCP Industrial Labella Sports")]
[assembly: AssemblyCompany("Labella Sports")]

namespace LabellaSports.PCPIndustrial
{
    public static class AppConstants
    {
#if DESKTOP_V230
        public const string CompiledDesktopVersion = "2.3.0";
#else
        public const string CompiledDesktopVersion = "2.2.0";
#endif
        public const string DefaultWebVersion = "2.2.0";
        public const string DefaultServerUrl = "http://192.168.15.15:4000";

        // Thumbprint confiável corporativo (vazio até emissão do certificado Code Signing da Labella Sports)
        public const string CompiledTrustedSignerThumbprint = "";
    }

    public static class BrandingHelper
    {
        public static Icon LoadOfficialIcon()
        {
            try
            {
                Icon embedded = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (embedded != null)
                {
                    return embedded;
                }
                string iconFileV5 = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app-v5.ico");
                if (File.Exists(iconFileV5))
                {
                    return new Icon(iconFileV5);
                }
                string iconFileV4 = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app-v4.ico");
                if (File.Exists(iconFileV4))
                {
                    return new Icon(iconFileV4);
                }
                string iconFileV3 = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app-v3.ico");
                if (File.Exists(iconFileV3))
                {
                    return new Icon(iconFileV3);
                }
                string iconFileV2 = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app-v2.ico");
                if (File.Exists(iconFileV2))
                {
                    return new Icon(iconFileV2);
                }
                string iconFile = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app.ico");
                if (File.Exists(iconFile))
                {
                    return new Icon(iconFile);
                }
                return null;
            }
            catch
            {
                return null;
            }
        }

        public static string ResolveOfficialIconPath()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string[] candidates = new string[]
            {
                Path.Combine(baseDir, "app-v5.ico"),
                Path.Combine(baseDir, "app-v4.ico"),
                Path.Combine(baseDir, "app-v3.ico"),
                Path.Combine(baseDir, "app.ico")
            };
            foreach (string c in candidates)
            {
                if (File.Exists(c)) return c;
            }
            return null;
        }

        public static Image LoadOfficialLogoImage(int size)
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

                string localPng = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "logo-pcp.png");
                if (File.Exists(localPng))
                {
                    using (var src = Image.FromFile(localPng))
                    {
                        return new Bitmap(src, new Size(size, size));
                    }
                }

                Icon ico = LoadOfficialIcon();
                if (ico != null)
                {
                    return ico.ToBitmap();
                }
            }
            catch { }
            return null;
        }
    }

    public class Config
    {
        public string ServerUrl = AppConstants.DefaultServerUrl;
        public string AppliedDesktopVersion = AppConstants.CompiledDesktopVersion;
        public string AppliedWebVersion = AppConstants.DefaultWebVersion;
        public Dictionary<string, object> ExtraSettings = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);

        public static string GetDefaultInstallDir()
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs", "LabellaSports", "PCPIndustrial"
            );
        }

        public static string GetConfigPath()
        {
            string localPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "config.json");
            try
            {
                if (File.Exists(localPath)) return localPath;
                // Testa permissão de escrita no diretório do executável
                string probe = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, ".write_probe_" + Guid.NewGuid().ToString("N"));
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
                return localPath;
            }
            catch { }

            string appData = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "LabellaSports", "PCPIndustrial"
            );
            if (!Directory.Exists(appData))
            {
                Directory.CreateDirectory(appData);
            }
            return Path.Combine(appData, "config.json");
        }

        public static Config Load()
        {
            var cfg = new Config();
            string path = GetConfigPath();
            if (File.Exists(path))
            {
                try
                {
                    string content = File.ReadAllText(path, Encoding.UTF8);
                    var serializer = new JavaScriptSerializer();
                    var dict = serializer.Deserialize<Dictionary<string, object>>(content);
                    if (dict != null)
                    {
                        foreach (var kvp in dict)
                        {
                            if (string.Equals(kvp.Key, "serverUrl", StringComparison.OrdinalIgnoreCase))
                            {
                                string val = Convert.ToString(kvp.Value);
                                if (!string.IsNullOrEmpty(val))
                                    cfg.ServerUrl = val.Trim().TrimEnd('/');
                            }
                            else if (string.Equals(kvp.Key, "appliedDesktopVersion", StringComparison.OrdinalIgnoreCase))
                            {
                                string val = Convert.ToString(kvp.Value);
                                if (!string.IsNullOrEmpty(val))
                                    cfg.AppliedDesktopVersion = val.Trim();
                            }
                            else if (string.Equals(kvp.Key, "appliedWebVersion", StringComparison.OrdinalIgnoreCase))
                            {
                                string val = Convert.ToString(kvp.Value);
                                if (!string.IsNullOrEmpty(val))
                                    cfg.AppliedWebVersion = val.Trim();
                            }
                            else
                            {
                                cfg.ExtraSettings[kvp.Key] = kvp.Value;
                            }
                        }
                    }
                }
                catch { }
            }
            return cfg;
        }

        public void Save()
        {
            string path = GetConfigPath();
            var output = new Dictionary<string, object>();
            output["serverUrl"] = ServerUrl.Trim().TrimEnd('/');
            output["appliedDesktopVersion"] = AppliedDesktopVersion;
            output["appliedWebVersion"] = AppliedWebVersion;
            foreach (var kvp in ExtraSettings)
            {
                if (!output.ContainsKey(kvp.Key))
                {
                    output[kvp.Key] = kvp.Value;
                }
            }

            var serializer = new JavaScriptSerializer();
            string json = serializer.Serialize(output);
            File.WriteAllText(path, FormatPrettyJson(output, serializer, json), Encoding.UTF8);
        }

        private static string FormatPrettyJson(Dictionary<string, object> dict, JavaScriptSerializer ser, string fallback)
        {
            try
            {
                var sb = new StringBuilder();
                sb.AppendLine("{");
                int idx = 0;
                foreach (var kvp in dict)
                {
                    sb.Append("  ");
                    sb.Append(ser.Serialize(kvp.Key));
                    sb.Append(": ");
                    sb.Append(ser.Serialize(kvp.Value));
                    idx++;
                    sb.AppendLine(idx < dict.Count ? "," : "");
                }
                sb.AppendLine("}");
                return sb.ToString();
            }
            catch
            {
                return fallback;
            }
        }
    }

    public class ServerVersionManifest
    {
        public string WebVersion = "";
        public string WebBuildHash = "";
        public string DesktopVersion = "";
        public string InstallerUrl = "/download/instalador";
        public string InstallerSha256 = "";
        public long InstallerSize = 0;
        public bool InstallerSigned = false;
        public bool AutoExeDistributionEnabled = false;
        public string TrustedSignerThumbprint = "";
        public string TrustedSignerSubject = "";
        public string PendingAutoExeReason = "";
    }

    public static class WinTrustVerifier
    {
        private static readonly Guid WINTRUST_ACTION_GENERIC_VERIFY_V2 =
            new Guid("{00AAC56B-CD44-11d0-8CC2-00C04FC295EE}");

        private const uint WTD_UI_NONE = 2;
        private const uint WTD_REVOKE_NONE = 0;
        private const uint WTD_CHOICE_FILE = 1;
        private const uint WTD_STATEACTION_VERIFY = 1;
        private const uint WTD_STATEACTION_CLOSE = 2;
        private const uint WTD_CACHE_ONLY_URL_RETRIEVAL = 0x00001000;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct WINTRUST_FILE_INFO
        {
            public uint cbStruct;
            [MarshalAs(UnmanagedType.LPWStr)]
            public string pcwszFilePath;
            public IntPtr hFile;
            public IntPtr pgKnownSubject;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct WINTRUST_DATA
        {
            public uint cbStruct;
            public IntPtr pPolicyCallbackData;
            public IntPtr pSIPClientData;
            public uint dwUIChoice;
            public uint fdwRevocationChecks;
            public uint dwUnionChoice;
            public IntPtr pFile;
            public uint dwStateAction;
            public IntPtr hWVTStateData;
            public IntPtr pwszURLReference;
            public uint dwProvFlags;
            public uint dwUIContext;
            public IntPtr pSignatureSettings;
        }

        [DllImport("wintrust.dll", ExactSpelling = true, SetLastError = false, CharSet = CharSet.Unicode)]
        private static extern int WinVerifyTrust(
            IntPtr hwnd,
            [MarshalAs(UnmanagedType.LPStruct)] Guid pgActionID,
            ref WINTRUST_DATA pWVTData
        );

        public static int CheckAuthenticodeHResult(string filePath)
        {
            var fileInfo = new WINTRUST_FILE_INFO();
            fileInfo.cbStruct = (uint)Marshal.SizeOf(typeof(WINTRUST_FILE_INFO));
            fileInfo.pcwszFilePath = filePath;
            fileInfo.hFile = IntPtr.Zero;
            fileInfo.pgKnownSubject = IntPtr.Zero;

            IntPtr pFileInfo = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(WINTRUST_FILE_INFO)));
            Marshal.StructureToPtr(fileInfo, pFileInfo, false);

            var data = new WINTRUST_DATA();
            data.cbStruct = (uint)Marshal.SizeOf(typeof(WINTRUST_DATA));
            data.dwUIChoice = WTD_UI_NONE;
            data.fdwRevocationChecks = WTD_REVOKE_NONE;
            data.dwUnionChoice = WTD_CHOICE_FILE;
            data.pFile = pFileInfo;
            data.dwStateAction = WTD_STATEACTION_VERIFY;
            data.dwProvFlags = WTD_CACHE_ONLY_URL_RETRIEVAL;

            try
            {
                return WinVerifyTrust(IntPtr.Zero, WINTRUST_ACTION_GENERIC_VERIFY_V2, ref data);
            }
            finally
            {
                data.dwStateAction = WTD_STATEACTION_CLOSE;
                try { WinVerifyTrust(IntPtr.Zero, WINTRUST_ACTION_GENERIC_VERIFY_V2, ref data); } catch { }
                Marshal.FreeHGlobal(pFileInfo);
            }
        }

        public static bool VerifyTrustedPackage(
            string filePath,
            ServerVersionManifest manifest,
            out string failureReason
        )
        {
            failureReason = null;

            if (!manifest.AutoExeDistributionEnabled)
            {
                failureReason = !string.IsNullOrEmpty(manifest.PendingAutoExeReason)
                    ? manifest.PendingAutoExeReason
                    : "A distribuição automática do executável está pendente: falta certificado de assinatura digital confiável configurado no servidor.";
                return false;
            }

            int hr = CheckAuthenticodeHResult(filePath);
            const int TRUST_E_NOSIGNATURE = unchecked((int)0x800B0100);
            const int TRUST_E_BAD_DIGEST = unchecked((int)0x80096010);
            const int CERT_E_UNTRUSTEDROOT = unchecked((int)0x800B0109);

            if (hr == TRUST_E_NOSIGNATURE)
            {
                failureReason = "O pacote baixado não possui assinatura digital Authenticode. Atualização bloqueada por segurança.";
                return false;
            }

            if (hr == TRUST_E_BAD_DIGEST)
            {
                failureReason = "Assinatura digital inválida ou binário adulterado (TRUST_E_BAD_DIGEST). Atualização bloqueada.";
                return false;
            }

#if SANDBOX_PINNED_TEST_CERT
            // Somente para binário isolado de teste automatizado em sandbox temporário:
            // Exige assinatura Authenticode íntegra (hr == 0 ou hr == CERT_E_UNTRUSTEDROOT) + correspondência exata do certificado de teste fixado.
            if (hr != 0 && hr != CERT_E_UNTRUSTEDROOT)
            {
                failureReason = "Falha na verificação criptográfica Authenticode em ambiente de teste (0x" + hr.ToString("X8") + ").";
                return false;
            }
#else
            // Produção: exige validação completa do Windows (cadeia confiável no Root Store do sistema operacional: hr == 0)
            if (hr != 0)
            {
                if (hr == CERT_E_UNTRUSTEDROOT)
                {
                    failureReason = "O certificado da assinatura digital não pertence a uma Autoridade Certificadora confiável nesta estação (CERT_E_UNTRUSTEDROOT).";
                }
                else
                {
                    failureReason = "Falha na validação da assinatura digital Authenticode (código 0x" + hr.ToString("X8") + ").";
                }
                return false;
            }
#endif

            try
            {
                X509Certificate basicCert = X509Certificate.CreateFromSignedFile(filePath);
                var signerCert = new X509Certificate2(basicCert);

                string expectedThumb = !string.IsNullOrEmpty(AppConstants.CompiledTrustedSignerThumbprint)
                    ? AppConstants.CompiledTrustedSignerThumbprint
                    : manifest.TrustedSignerThumbprint;

                if (string.IsNullOrEmpty(expectedThumb))
                {
                    failureReason = "Identidade confiável (Thumbprint do certificado) não configurada para validar o instalador.";
                    return false;
                }

                string actualThumb = (signerCert.Thumbprint ?? "").Replace(" ", "").ToUpperInvariant();
                string cleanExpected = expectedThumb.Replace(" ", "").ToUpperInvariant();
                if (!string.Equals(actualThumb, cleanExpected, StringComparison.OrdinalIgnoreCase))
                {
                    failureReason = "O certificado assinante do pacote (" + actualThumb + ") não corresponde à identidade confiável autorizada da Labella Sports.";
                    return false;
                }

                if (!string.IsNullOrEmpty(manifest.TrustedSignerSubject))
                {
                    if ((signerCert.Subject ?? "").IndexOf(manifest.TrustedSignerSubject, StringComparison.OrdinalIgnoreCase) < 0)
                    {
                        failureReason = "O titular do certificado digital não corresponde à identidade esperada (" + manifest.TrustedSignerSubject + ").";
                        return false;
                    }
                }

                return true;
            }
            catch (Exception ex)
            {
                failureReason = "Não foi possível validar o certificado digital do pacote: " + ex.Message;
                return false;
            }
        }
    }

    public class UpdatePromptForm : Form
    {
        public UpdatePromptForm(string currentWeb, string newWeb, string currentDesktop, string newDesktop)
        {
            this.Icon = BrandingHelper.LoadOfficialIcon();
            this.Text = "Atualização Obrigatória - PCP Industrial Labella Sports";
            this.Name = "UpdatePromptForm";
            this.Size = new Size(540, 300);
            this.StartPosition = FormStartPosition.CenterScreen;
            this.FormBorderStyle = FormBorderStyle.FixedDialog;
            this.MaximizeBox = false;
            this.MinimizeBox = false;
            this.BackColor = Color.FromArgb(15, 23, 42);
            this.ForeColor = Color.White;

            PictureBox picLogo = new PictureBox();
            picLogo.Image = BrandingHelper.LoadOfficialLogoImage(56);
            picLogo.SizeMode = PictureBoxSizeMode.Zoom;
            picLogo.Location = new Point(24, 22);
            picLogo.Size = new Size(56, 56);
            this.Controls.Add(picLogo);

            Label lblMessage = new Label();
            lblMessage.Name = "lblPromptMessage";
            lblMessage.Text = "Uma nova versão do PCP Industrial está disponível. Deseja atualizar agora?";
            lblMessage.Font = new Font("Segoe UI", 11F, FontStyle.Bold);
            lblMessage.ForeColor = Color.White;
            lblMessage.Location = new Point(94, 24);
            lblMessage.Size = new Size(410, 54);
            this.Controls.Add(lblMessage);

            var details = new StringBuilder();
            if (!string.Equals(currentWeb, newWeb, StringComparison.OrdinalIgnoreCase))
            {
                details.AppendLine("• Interface Web: v" + currentWeb + " → v" + newWeb);
            }
            if (!string.Equals(currentDesktop, newDesktop, StringComparison.OrdinalIgnoreCase))
            {
                details.AppendLine("• Aplicativo Windows: v" + currentDesktop + " → v" + newDesktop);
            }
            details.Append("As configurações da estação e o endereço do servidor serão preservados.");

            Label lblDetails = new Label();
            lblDetails.Name = "lblVersionDetails";
            lblDetails.Text = details.ToString();
            lblDetails.Font = new Font("Segoe UI", 9F);
            lblDetails.ForeColor = Color.FromArgb(148, 163, 184);
            lblDetails.Location = new Point(24, 96);
            lblDetails.Size = new Size(480, 76);
            this.Controls.Add(lblDetails);

            Button btnYes = new Button();
            btnYes.Name = "btnUpdateNow";
            btnYes.Text = "Sim, atualizar agora";
            btnYes.Font = new Font("Segoe UI", 9.5F, FontStyle.Bold);
            btnYes.BackColor = Color.FromArgb(2, 132, 199);
            btnYes.ForeColor = Color.White;
            btnYes.FlatStyle = FlatStyle.Flat;
            btnYes.FlatAppearance.BorderSize = 0;
            btnYes.Location = new Point(176, 194);
            btnYes.Size = new Size(178, 40);
            btnYes.Click += (s, e) =>
            {
                this.DialogResult = DialogResult.Yes;
                this.Close();
            };
            this.Controls.Add(btnYes);

            Button btnNo = new Button();
            btnNo.Name = "btnCloseWithoutUpdate";
            btnNo.Text = "Não, fechar";
            btnNo.Font = new Font("Segoe UI", 9.5F);
            btnNo.BackColor = Color.FromArgb(51, 65, 85);
            btnNo.ForeColor = Color.White;
            btnNo.FlatStyle = FlatStyle.Flat;
            btnNo.FlatAppearance.BorderSize = 0;
            btnNo.Location = new Point(366, 194);
            btnNo.Size = new Size(138, 40);
            btnNo.Click += (s, e) =>
            {
                this.DialogResult = DialogResult.No;
                this.Close();
            };
            this.Controls.Add(btnNo);

            this.AcceptButton = btnYes;
            this.CancelButton = btnNo;
        }
    }

    public class UpdateErrorForm : Form
    {
        public UpdateErrorForm(string titleText, string errorDetail, Config currentConfig)
        {
            this.Icon = BrandingHelper.LoadOfficialIcon();
            this.Text = "Falha na Atualização / Verificação - PCP Industrial";
            this.Name = "UpdateErrorForm";
            this.Size = new Size(560, 330);
            this.StartPosition = FormStartPosition.CenterScreen;
            this.FormBorderStyle = FormBorderStyle.FixedDialog;
            this.MaximizeBox = false;
            this.MinimizeBox = false;
            this.BackColor = Color.FromArgb(15, 23, 42);
            this.ForeColor = Color.White;

            PictureBox picLogo = new PictureBox();
            picLogo.Image = BrandingHelper.LoadOfficialLogoImage(48);
            picLogo.SizeMode = PictureBoxSizeMode.Zoom;
            picLogo.Location = new Point(24, 20);
            picLogo.Size = new Size(48, 48);
            this.Controls.Add(picLogo);

            Label lblHeading = new Label();
            lblHeading.Name = "lblErrorHeading";
            lblHeading.Text = titleText;
            lblHeading.Font = new Font("Segoe UI", 10.5F, FontStyle.Bold);
            lblHeading.ForeColor = Color.FromArgb(248, 113, 113);
            lblHeading.Location = new Point(84, 20);
            lblHeading.Size = new Size(440, 48);
            this.Controls.Add(lblHeading);

            TextBox txtDetails = new TextBox();
            txtDetails.Name = "txtErrorDetails";
            txtDetails.Text = errorDetail.Replace("\n", "\r\n");
            txtDetails.Multiline = true;
            txtDetails.ReadOnly = true;
            txtDetails.ScrollBars = ScrollBars.Vertical;
            txtDetails.Font = new Font("Segoe UI", 8.75F);
            txtDetails.BackColor = Color.FromArgb(30, 41, 59);
            txtDetails.ForeColor = Color.FromArgb(226, 232, 240);
            txtDetails.BorderStyle = BorderStyle.FixedSingle;
            txtDetails.Location = new Point(24, 82);
            txtDetails.Size = new Size(500, 132);
            this.Controls.Add(txtDetails);

            Button btnConfig = new Button();
            btnConfig.Name = "btnConfigServer";
            btnConfig.Text = "Configurar Servidor";
            btnConfig.Font = new Font("Segoe UI", 8.5F);
            btnConfig.BackColor = Color.FromArgb(30, 41, 59);
            btnConfig.ForeColor = Color.FromArgb(148, 163, 184);
            btnConfig.FlatStyle = FlatStyle.Flat;
            btnConfig.FlatAppearance.BorderColor = Color.FromArgb(71, 85, 105);
            btnConfig.Location = new Point(24, 232);
            btnConfig.Size = new Size(150, 38);
            btnConfig.Click += (s, e) =>
            {
                var cfgForm = new ConfigForm(currentConfig);
                cfgForm.ShowDialog(this);
            };
            this.Controls.Add(btnConfig);

            Button btnRetry = new Button();
            btnRetry.Name = "btnRetryUpdate";
            btnRetry.Text = "Tentar novamente";
            btnRetry.Font = new Font("Segoe UI", 9.5F, FontStyle.Bold);
            btnRetry.BackColor = Color.FromArgb(2, 132, 199);
            btnRetry.ForeColor = Color.White;
            btnRetry.FlatStyle = FlatStyle.Flat;
            btnRetry.FlatAppearance.BorderSize = 0;
            btnRetry.Location = new Point(230, 232);
            btnRetry.Size = new Size(165, 38);
            btnRetry.Click += (s, e) =>
            {
                this.DialogResult = DialogResult.Retry;
                this.Close();
            };
            this.Controls.Add(btnRetry);

            Button btnClose = new Button();
            btnClose.Name = "btnCloseOnError";
            btnClose.Text = "Fechar";
            btnClose.Font = new Font("Segoe UI", 9.5F);
            btnClose.BackColor = Color.FromArgb(51, 65, 85);
            btnClose.ForeColor = Color.White;
            btnClose.FlatStyle = FlatStyle.Flat;
            btnClose.FlatAppearance.BorderSize = 0;
            btnClose.Location = new Point(406, 232);
            btnClose.Size = new Size(118, 38);
            btnClose.Click += (s, e) =>
            {
                this.DialogResult = DialogResult.Cancel;
                this.Close();
            };
            this.Controls.Add(btnClose);

            this.AcceptButton = btnRetry;
            this.CancelButton = btnClose;
        }
    }

    public class ConfigForm : Form
    {
        private TextBox txtServerUrl;
        private Label lblStatus;
        private Button btnTest;
        private Button btnSave;
        private Button btnCancel;
        private Config currentConfig;

        public ConfigForm(Config config)
        {
            currentConfig = config;
            this.Icon = BrandingHelper.LoadOfficialIcon();
            InitializeComponent();
        }

        private void InitializeComponent()
        {
            this.Text = "Configurar Servidor - PCP Industrial Labella Sports";
            this.Size = new Size(520, 320);
            this.StartPosition = FormStartPosition.CenterScreen;
            this.FormBorderStyle = FormBorderStyle.FixedDialog;
            this.MaximizeBox = false;
            this.MinimizeBox = false;
            this.BackColor = Color.FromArgb(15, 23, 42);
            this.ForeColor = Color.White;

            PictureBox picLogo = new PictureBox();
            picLogo.Image = BrandingHelper.LoadOfficialLogoImage(44);
            picLogo.SizeMode = PictureBoxSizeMode.Zoom;
            picLogo.Location = new Point(20, 18);
            picLogo.Size = new Size(44, 44);
            this.Controls.Add(picLogo);

            Label lblTitle = new Label();
            lblTitle.Text = "Configuração de Conexão - Servidor Central";
            lblTitle.Font = new Font("Segoe UI", 12F, FontStyle.Bold);
            lblTitle.ForeColor = Color.FromArgb(56, 189, 248);
            lblTitle.Location = new Point(74, 16);
            lblTitle.Size = new Size(410, 26);
            this.Controls.Add(lblTitle);

            Label lblDesc = new Label();
            lblDesc.Text = "Informe o endereço IP e porta da máquina servidora na rede interna.\nExemplo de produção: http://192.168.15.15:4000";
            lblDesc.Font = new Font("Segoe UI", 8.5F);
            lblDesc.ForeColor = Color.FromArgb(148, 163, 184);
            lblDesc.Location = new Point(74, 44);
            lblDesc.Size = new Size(410, 38);
            this.Controls.Add(lblDesc);

            Label lblUrl = new Label();
            lblUrl.Text = "URL do Servidor Central:";
            lblUrl.Font = new Font("Segoe UI", 9F, FontStyle.Bold);
            lblUrl.ForeColor = Color.White;
            lblUrl.Location = new Point(20, 95);
            lblUrl.Size = new Size(460, 20);
            this.Controls.Add(lblUrl);

            txtServerUrl = new TextBox();
            txtServerUrl.Text = currentConfig.ServerUrl;
            txtServerUrl.Font = new Font("Segoe UI", 10F);
            txtServerUrl.BackColor = Color.FromArgb(30, 41, 59);
            txtServerUrl.ForeColor = Color.White;
            txtServerUrl.BorderStyle = BorderStyle.FixedSingle;
            txtServerUrl.Location = new Point(20, 118);
            txtServerUrl.Size = new Size(340, 26);
            this.Controls.Add(txtServerUrl);

            btnTest = new Button();
            btnTest.Text = "Testar Conexão";
            btnTest.Font = new Font("Segoe UI", 8.5F, FontStyle.Bold);
            btnTest.BackColor = Color.FromArgb(30, 41, 59);
            btnTest.ForeColor = Color.FromArgb(56, 189, 248);
            btnTest.FlatStyle = FlatStyle.Flat;
            btnTest.FlatAppearance.BorderColor = Color.FromArgb(56, 189, 248);
            btnTest.Location = new Point(370, 117);
            btnTest.Size = new Size(115, 29);
            btnTest.Click += BtnTest_Click;
            this.Controls.Add(btnTest);

            lblStatus = new Label();
            lblStatus.Text = "Status: Aguardando teste de conectividade...";
            lblStatus.Font = new Font("Segoe UI", 8.5F);
            lblStatus.ForeColor = Color.FromArgb(203, 213, 225);
            lblStatus.Location = new Point(20, 155);
            lblStatus.Size = new Size(465, 45);
            this.Controls.Add(lblStatus);

            btnSave = new Button();
            btnSave.Text = "Salvar";
            btnSave.Font = new Font("Segoe UI", 9.5F, FontStyle.Bold);
            btnSave.BackColor = Color.FromArgb(2, 132, 199);
            btnSave.ForeColor = Color.White;
            btnSave.FlatStyle = FlatStyle.Flat;
            btnSave.FlatAppearance.BorderSize = 0;
            btnSave.Location = new Point(230, 222);
            btnSave.Size = new Size(140, 36);
            btnSave.Click += BtnSave_Click;
            this.Controls.Add(btnSave);

            btnCancel = new Button();
            btnCancel.Text = "Cancelar";
            btnCancel.Font = new Font("Segoe UI", 9F);
            btnCancel.BackColor = Color.FromArgb(51, 65, 85);
            btnCancel.ForeColor = Color.White;
            btnCancel.FlatStyle = FlatStyle.Flat;
            btnCancel.FlatAppearance.BorderSize = 0;
            btnCancel.Location = new Point(380, 222);
            btnCancel.Size = new Size(105, 36);
            btnCancel.Click += (s, e) => this.Close();
            this.Controls.Add(btnCancel);
        }

        private void BtnTest_Click(object sender, EventArgs e)
        {
            lblStatus.ForeColor = Color.FromArgb(203, 213, 225);
            lblStatus.Text = "Conectando ao servidor central...";
            Application.DoEvents();

            string url = NormalizeUrl(txtServerUrl.Text);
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
                        lblStatus.Text = string.Format("OK! Conexão estabelecida com sucesso ({0} ms).\nServidor PCP Industrial online.", sw.ElapsedMilliseconds);
                    }
                    else
                    {
                        lblStatus.ForeColor = Color.FromArgb(251, 146, 60);
                        lblStatus.Text = "Servidor respondeu com código HTTP " + (int)res.StatusCode;
                    }
                }
            }
            catch (Exception ex)
            {
                lblStatus.ForeColor = Color.FromArgb(248, 113, 113);
                lblStatus.Text = "Falha ao conectar: " + ex.Message;
            }
        }

        private void BtnSave_Click(object sender, EventArgs e)
        {
            currentConfig.ServerUrl = NormalizeUrl(txtServerUrl.Text);
            currentConfig.Save();
            this.DialogResult = DialogResult.OK;
            this.Close();
        }

        public static string NormalizeUrl(string raw)
        {
            string url = (raw ?? "").Trim().TrimEnd('/');
            if (!url.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                !url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                url = "http://" + url;
            }
            return url;
        }
    }

    public static class Program
    {
        private static Config config;

        [STAThread]
        public static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            CleanupOldBinaryAfterUpgrade();

            config = Config.Load();

            bool forceConfig = false;
            foreach (string a in args)
            {
                if (a.Equals("--config", StringComparison.OrdinalIgnoreCase) || a.Equals("-c", StringComparison.OrdinalIgnoreCase))
                {
                    forceConfig = true;
                }
            }

            if (forceConfig || (Control.ModifierKeys & Keys.Shift) == Keys.Shift)
            {
                var form = new ConfigForm(config);
                if (form.ShowDialog() != DialogResult.OK)
                {
                    return;
                }
            }

            RunMandatoryVersionFlow();
        }

        private static void CleanupOldBinaryAfterUpgrade()
        {
            try
            {
                string oldFile = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "PCP-Industrial-Labella.exe.old");
                if (File.Exists(oldFile))
                {
                    File.Delete(oldFile);
                }
            }
            catch { }
        }

        private static void RunMandatoryVersionFlow()
        {
            while (true)
            {
                ServerVersionManifest manifest;
                string queryError;
                if (!TryFetchServerVersion(config.ServerUrl, out manifest, out queryError))
                {
                    LogStationEvent("VERSION_CHECK_ERROR", queryError);
                    var errDialog = new UpdateErrorForm(
                        "Não foi possível verificar a versão publicada no servidor central.",
                        "Servidor configurado: " + config.ServerUrl + "\nMotivo: " + queryError +
                        "\n\nA instalação atual da estação foi mantida intacta.",
                        config
                    );
                    if (errDialog.ShowDialog() == DialogResult.Retry)
                    {
                        continue;
                    }
                    Environment.ExitCode = 2;
                    return;
                }

                string localDesktop = string.IsNullOrEmpty(config.AppliedDesktopVersion)
                    ? AppConstants.CompiledDesktopVersion
                    : config.AppliedDesktopVersion;
                string localWeb = string.IsNullOrEmpty(config.AppliedWebVersion)
                    ? AppConstants.DefaultWebVersion
                    : config.AppliedWebVersion;

                bool desktopChanged = !string.Equals(manifest.DesktopVersion, localDesktop, StringComparison.OrdinalIgnoreCase);
                bool webChanged = !string.Equals(manifest.WebVersion, localWeb, StringComparison.OrdinalIgnoreCase);

                // Enquanto o pacote .exe estiver sem assinatura confiável (autoExeDistributionEnabled=false),
                // a troca do executável permanece manual sem bloquear as estações que já usam o PCP.
                bool desktopAutoUpdateRequired = desktopChanged && manifest.AutoExeDistributionEnabled;

                if (desktopChanged && !manifest.AutoExeDistributionEnabled)
                {
                    LogStationEvent(
                        "DESKTOP_MANUAL_UPDATE_AVAILABLE",
                        string.Format("LocalDesktop={0} ServerDesktop={1} (instalacao manual enquanto sem assinatura confiavel)",
                            localDesktop, manifest.DesktopVersion)
                    );
                }

                // Estação já está atualizada (ou apenas atualização manual de .exe sem assinatura): abre normalmente sem bloquear
                if (!desktopAutoUpdateRequired && !webChanged)
                {
                    LogStationEvent("ALREADY_UPDATED", "Web=" + localWeb + " Desktop=" + localDesktop);
                    LaunchSystemWindow(config.ServerUrl, manifest.WebVersion);
                    return;
                }

                string promptTargetDesktop = desktopAutoUpdateRequired ? manifest.DesktopVersion : localDesktop;
                LogStationEvent(
                    "UPDATE_AVAILABLE",
                    string.Format("Local(Web={0},Desktop={1}) -> Server(Web={2},Desktop={3}) AutoExe={4}",
                        localWeb, localDesktop, manifest.WebVersion, manifest.DesktopVersion, manifest.AutoExeDistributionEnabled)
                );

                var prompt = new UpdatePromptForm(localWeb, manifest.WebVersion, localDesktop, promptTargetDesktop);
                DialogResult choice = prompt.ShowDialog();
                if (choice != DialogResult.Yes)
                {
                    // “Não, fechar” — encerra sem abrir a tela de login e mantém atualização pendente para a próxima abertura
                    LogStationEvent("UPDATE_DECLINED_CLOSED", "User selected Nao, fechar");
                    Environment.ExitCode = 3;
                    return;
                }

                // Usuário confirmou “Sim, atualizar agora”
                while (true)
                {
                    string applyError;
                    if (desktopAutoUpdateRequired)
                    {
                        bool launchedUpdatedExe;
                        if (TryApplyExecutableUpdate(config, manifest, out launchedUpdatedExe, out applyError))
                        {
                            if (!launchedUpdatedExe)
                            {
                                LaunchSystemWindow(config.ServerUrl, manifest.WebVersion);
                            }
                            return;
                        }
                    }
                    else
                    {
                        if (TryApplyWebOnlyUpdate(config, manifest, out applyError))
                        {
                            LaunchSystemWindow(config.ServerUrl, manifest.WebVersion);
                            return;
                        }
                    }

                    LogStationEvent("UPDATE_APPLY_ERROR", applyError);
                    var applyErr = new UpdateErrorForm(
                        "Falha ao aplicar a atualização obrigatória do PCP Industrial.",
                        applyError + "\n\nA instalação e versão anteriores da estação foram integralmente preservadas.",
                        config
                    );
                    if (applyErr.ShowDialog() == DialogResult.Retry)
                    {
                        // Reconsulta o servidor antes da nova tentativa
                        ServerVersionManifest refreshed;
                        string refreshErr;
                        if (TryFetchServerVersion(config.ServerUrl, out refreshed, out refreshErr))
                        {
                            manifest = refreshed;
                            desktopChanged = !string.Equals(manifest.DesktopVersion, localDesktop, StringComparison.OrdinalIgnoreCase);
                            webChanged = !string.Equals(manifest.WebVersion, localWeb, StringComparison.OrdinalIgnoreCase);
                            desktopAutoUpdateRequired = desktopChanged && manifest.AutoExeDistributionEnabled;
                            if (!desktopAutoUpdateRequired && !webChanged)
                            {
                                LaunchSystemWindow(config.ServerUrl, manifest.WebVersion);
                                return;
                            }
                            continue;
                        }
                        applyError = "Erro ao reconsultar servidor: " + refreshErr;
                        continue;
                    }

                    Environment.ExitCode = 4;
                    return;
                }
            }
        }

        public static bool TryFetchServerVersion(string baseUrl, out ServerVersionManifest manifest, out string error)
        {
            manifest = null;
            error = null;
            try
            {
                string endpoint = baseUrl.TrimEnd('/') + "/api/app-version?_t=" + DateTime.UtcNow.Ticks
                    + "&clientDesktop=" + Uri.EscapeDataString(AppConstants.CompiledDesktopVersion);
                var req = (HttpWebRequest)WebRequest.Create(endpoint);
                req.Timeout = 5000;
                req.ReadWriteTimeout = 5000;
                req.Method = "GET";
                req.Headers["Cache-Control"] = "no-cache, no-store";
                req.Headers["Pragma"] = "no-cache";
                req.Headers["X-PCP-Desktop-Version"] = AppConstants.CompiledDesktopVersion;

                using (var res = (HttpWebResponse)req.GetResponse())
                {
                    if (res.StatusCode != HttpStatusCode.OK)
                    {
                        error = "Servidor retornou HTTP " + (int)res.StatusCode;
                        return false;
                    }

                    using (var reader = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
                    {
                        string json = reader.ReadToEnd();
                        var serializer = new JavaScriptSerializer();
                        var dict = serializer.Deserialize<Dictionary<string, object>>(json);
                        if (dict == null)
                        {
                            error = "Resposta inválida do manifesto de versão.";
                            return false;
                        }

                        var m = new ServerVersionManifest();
                        m.WebVersion = ReadStr(dict, "webVersion");
                        m.WebBuildHash = ReadStr(dict, "webBuildHash");
                        m.DesktopVersion = ReadStr(dict, "desktopVersion");
                        m.InstallerUrl = ReadStr(dict, "installerUrl");
                        if (string.IsNullOrEmpty(m.InstallerUrl)) m.InstallerUrl = "/download/instalador";
                        m.InstallerSha256 = ReadStr(dict, "installerSha256");
                        m.InstallerSize = ReadLong(dict, "installerSize");
                        m.InstallerSigned = ReadBool(dict, "installerSigned");
                        m.AutoExeDistributionEnabled = ReadBool(dict, "autoExeDistributionEnabled");
                        m.TrustedSignerThumbprint = ReadStr(dict, "trustedSignerThumbprint");
                        m.TrustedSignerSubject = ReadStr(dict, "trustedSignerSubject");
                        m.PendingAutoExeReason = ReadStr(dict, "pendingAutoExeReason");

                        if (string.IsNullOrEmpty(m.WebVersion) || string.IsNullOrEmpty(m.DesktopVersion))
                        {
                            error = "Manifesto de versão incompleto (webVersion ou desktopVersion ausente).";
                            return false;
                        }

                        manifest = m;
                        return true;
                    }
                }
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }
        }

        private static bool TryApplyWebOnlyUpdate(Config cfg, ServerVersionManifest manifest, out string error)
        {
            error = null;
            try
            {
                // Confirma que a versão publicada da interface web responde com integridade antes de registrar a atualização
                string checkUrl = cfg.ServerUrl.TrimEnd('/') + "/?_v=" + Uri.EscapeDataString(manifest.WebVersion) + "&_t=" + DateTime.UtcNow.Ticks;
                var req = (HttpWebRequest)WebRequest.Create(checkUrl);
                req.Timeout = 6000;
                req.Method = "GET";
                req.Headers["Cache-Control"] = "no-cache, no-store";
                req.Headers["Pragma"] = "no-cache";

                using (var res = (HttpWebResponse)req.GetResponse())
                {
                    if (res.StatusCode != HttpStatusCode.OK)
                    {
                        error = "A interface web publicada retornou status HTTP " + (int)res.StatusCode;
                        return false;
                    }
                    using (var sr = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
                    {
                        string html = sr.ReadToEnd();
                        if (string.IsNullOrEmpty(html) || html.IndexOf("root", StringComparison.OrdinalIgnoreCase) < 0)
                        {
                            error = "O conteúdo HTML da nova interface web é inválido ou está incompleto.";
                            return false;
                        }
                    }
                }

                // Limpa apenas o cache HTTP temporário do perfil do aplicativo para carregar os novos bundles,
                // preservando todas as configurações e dados da estação
                PurgeWebHttpCacheOnly();

                // Registra a nova versão web somente após a conclusão validada, preservando serverUrl e ExtraSettings
                cfg.AppliedWebVersion = manifest.WebVersion;
                cfg.Save();

                LogStationEvent("WEB_UPDATE_APPLIED", "AppliedWebVersion=" + manifest.WebVersion);
                return true;
            }
            catch (Exception ex)
            {
                error = "Erro ao carregar a nova versão da interface web: " + ex.Message;
                return false;
            }
        }

        private static bool TryApplyExecutableUpdate(
            Config cfg,
            ServerVersionManifest manifest,
            out bool launchedUpdatedExe,
            out string error
        )
        {
            launchedUpdatedExe = false;
            error = null;

            string downloadUrl = manifest.InstallerUrl.StartsWith("http", StringComparison.OrdinalIgnoreCase)
                ? manifest.InstallerUrl
                : cfg.ServerUrl.TrimEnd('/') + "/" + manifest.InstallerUrl.TrimStart('/');

            string stagingPath = Path.Combine(
                Path.GetTempPath(),
                "PCPIndustrial_Update_" + Guid.NewGuid().ToString("N") + ".exe"
            );

            try
            {
                // 1. Download do pacote para área temporária isolada (sem tocar na instalação atual)
                var req = (HttpWebRequest)WebRequest.Create(downloadUrl);
                req.Timeout = 15000;
                req.ReadWriteTimeout = 15000;
                req.Method = "GET";
                req.Headers["Cache-Control"] = "no-cache, no-store";

                using (var res = (HttpWebResponse)req.GetResponse())
                {
                    if (res.StatusCode != HttpStatusCode.OK)
                    {
                        error = "Falha ao baixar o instalador (HTTP " + (int)res.StatusCode + ").";
                        return false;
                    }

                    using (var netStream = res.GetResponseStream())
                    using (var fs = new FileStream(stagingPath, FileMode.Create, FileAccess.Write, FileShare.None))
                    {
                        byte[] buf = new byte[16384];
                        int read;
                        while ((read = netStream.Read(buf, 0, buf.Length)) > 0)
                        {
                            fs.Write(buf, 0, read);
                        }
                    }
                }

                // 2. Verificação de integridade (tamanho e SHA-256)
                var fi = new FileInfo(stagingPath);
                if (!fi.Exists || fi.Length == 0)
                {
                    error = "O arquivo de atualização baixado está vazio.";
                    return false;
                }

                if (manifest.InstallerSize > 0 && fi.Length != manifest.InstallerSize)
                {
                    error = string.Format(
                        "Falha de integridade: tamanho do pacote baixado ({0} bytes) difere do publicado ({1} bytes).",
                        fi.Length, manifest.InstallerSize
                    );
                    return false;
                }

                if (string.IsNullOrEmpty(manifest.InstallerSha256) || manifest.InstallerSha256.Length != 64)
                {
                    error = "Manifesto de atualização não contém hash SHA-256 válido para verificação de integridade.";
                    return false;
                }

                string actualSha256 = ComputeSha256Hex(stagingPath);
                if (!string.Equals(actualSha256, manifest.InstallerSha256, StringComparison.OrdinalIgnoreCase))
                {
                    error = "Falha de integridade criptográfica: o checksum SHA-256 do pacote baixado não confere com o publicado.";
                    return false;
                }

                // 3. Verificação da assinatura digital Authenticode com identidade confiável
                string sigFailure;
                if (!WinTrustVerifier.VerifyTrustedPackage(stagingPath, manifest, out sigFailure))
                {
                    error = sigFailure;
                    return false;
                }

                // 4. Backup local para rollback seguro antes de instalar
                string installDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
                string rollbackDir = Path.Combine(installDir, ".rollback_backup");
                string currentExe = Path.Combine(installDir, "PCP-Industrial-Labella.exe");
                string oldExe = Path.Combine(installDir, "PCP-Industrial-Labella.exe.old");
                string currentIco = Path.Combine(installDir, "app.ico");
                string currentCfg = Config.GetConfigPath();

                if (Directory.Exists(rollbackDir))
                {
                    try { Directory.Delete(rollbackDir, true); } catch { }
                }
                Directory.CreateDirectory(rollbackDir);

                if (File.Exists(currentExe)) File.Copy(currentExe, Path.Combine(rollbackDir, "PCP-Industrial-Labella.exe"), true);
                if (File.Exists(currentIco)) File.Copy(currentIco, Path.Combine(rollbackDir, "app.ico"), true);
                if (File.Exists(currentCfg)) File.Copy(currentCfg, Path.Combine(rollbackDir, "config.json"), true);

                try
                {
                    if (File.Exists(oldExe)) File.Delete(oldExe);
                    if (File.Exists(currentExe)) File.Move(currentExe, oldExe);

                    bool isDefaultInstall = string.Equals(
                        Path.GetFullPath(installDir).TrimEnd('\\', '/'),
                        Path.GetFullPath(Config.GetDefaultInstallDir()).TrimEnd('\\', '/'),
                        StringComparison.OrdinalIgnoreCase
                    );

                    var argBuilder = new StringBuilder();
                    argBuilder.Append("--silent --preserve-config ");
                    argBuilder.Append("--install-dir=\"").Append(installDir).Append("\" ");
                    argBuilder.Append("--server=\"").Append(cfg.ServerUrl).Append("\"");
                    if (!isDefaultInstall)
                    {
                        argBuilder.Append(" --no-shortcuts --no-registry");
                    }

                    var psi = new ProcessStartInfo(stagingPath, argBuilder.ToString());
                    psi.UseShellExecute = false;
                    psi.CreateNoWindow = true;
                    using (Process proc = Process.Start(psi))
                    {
                        proc.WaitForExit(30000);
                        if (!proc.HasExited)
                        {
                            try { proc.Kill(); } catch { }
                            throw new Exception("Tempo limite excedido ao executar o instalador de atualização.");
                        }
                        if (proc.ExitCode != 0)
                        {
                            throw new Exception("O instalador retornou código de erro " + proc.ExitCode + ".");
                        }
                    }

                    if (!File.Exists(currentExe) || new FileInfo(currentExe).Length == 0)
                    {
                        throw new Exception("O novo executável não foi gravado corretamente na estação.");
                    }

                    // 5. Somente após conclusão com sucesso, grava as novas versões preservando todas as configurações da estação
                    cfg.AppliedDesktopVersion = manifest.DesktopVersion;
                    cfg.AppliedWebVersion = manifest.WebVersion;
                    cfg.Save();

                    PurgeWebHttpCacheOnly();
                    try { Directory.Delete(rollbackDir, true); } catch { }

                    LogStationEvent(
                        "EXE_UPDATE_APPLIED",
                        "AppliedDesktopVersion=" + manifest.DesktopVersion + " AppliedWebVersion=" + manifest.WebVersion
                    );

                    // Inicia o novo executável atualizado (que verá a versão atualizada e abrirá o PCP normalmente)
                    Process.Start(new ProcessStartInfo(currentExe) { WorkingDirectory = installDir, UseShellExecute = false });
                    launchedUpdatedExe = true;
                    return true;
                }
                catch (Exception installEx)
                {
                    // Rollback integral da instalação anterior
                    try
                    {
                        string backupExe = Path.Combine(rollbackDir, "PCP-Industrial-Labella.exe");
                        string backupIco = Path.Combine(rollbackDir, "app.ico");
                        string backupCfg = Path.Combine(rollbackDir, "config.json");
                        if (File.Exists(backupExe))
                        {
                            if (File.Exists(currentExe)) File.Delete(currentExe);
                            File.Copy(backupExe, currentExe, true);
                        }
                        else if (File.Exists(oldExe) && !File.Exists(currentExe))
                        {
                            File.Move(oldExe, currentExe);
                        }
                        if (File.Exists(backupIco)) File.Copy(backupIco, currentIco, true);
                        if (File.Exists(backupCfg)) File.Copy(backupCfg, currentCfg, true);
                        if (File.Exists(oldExe) && File.Exists(currentExe))
                        {
                            try { File.Delete(oldExe); } catch { }
                        }
                        try { Directory.Delete(rollbackDir, true); } catch { }
                    }
                    catch { }

                    error = "Falha durante a instalação da atualização: " + installEx.Message;
                    return false;
                }
            }
            catch (Exception ex)
            {
                error = "Erro ao baixar ou validar o pacote de atualização: " + ex.Message;
                return false;
            }
            finally
            {
                try
                {
                    if (File.Exists(stagingPath)) File.Delete(stagingPath);
                }
                catch { }
            }
        }

        private static string ComputeSha256Hex(string filePath)
        {
            using (var sha = new SHA256Managed())
            using (var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                byte[] hash = sha.ComputeHash(fs);
                var sb = new StringBuilder(hash.Length * 2);
                foreach (byte b in hash)
                {
                    sb.Append(b.ToString("x2"));
                }
                return sb.ToString();
            }
        }

        private static string GetLaunchProfilesRootDirectory()
        {
            string localCfg = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "config.json");
            bool isDefaultInstall = string.Equals(
                Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd('\\', '/'),
                Path.GetFullPath(Config.GetDefaultInstallDir()).TrimEnd('\\', '/'),
                StringComparison.OrdinalIgnoreCase
            );

            if (!isDefaultInstall && File.Exists(localCfg))
            {
                return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "LaunchProfiles");
            }

            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "LabellaSports", "PCPIndustrial", "LaunchProfiles"
            );
        }

        private static void CleanupStaleLaunchProfiles()
        {
            try
            {
                // Remove perfil persistente legado (EdgeProfile) se não estiver bloqueado
                string legacyProfile = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "LabellaSports", "PCPIndustrial", "EdgeProfile"
                );
                if (Directory.Exists(legacyProfile))
                {
                    try { Directory.Delete(legacyProfile, true); } catch { }
                }

                string root = GetLaunchProfilesRootDirectory();
                if (!Directory.Exists(root)) return;

                foreach (string dir in Directory.GetDirectories(root, "run_*"))
                {
                    try
                    {
                        Directory.Delete(dir, true);
                    }
                    catch
                    {
                        // Se ainda houver uma janela aberta usando esta pasta específica, o Windows mantém lock e ignora com segurança
                    }
                }
            }
            catch { }
        }

        private static void PurgeWebHttpCacheOnly()
        {
            CleanupStaleLaunchProfiles();
        }

        public static void LaunchSystemWindow(string baseUrl, string webVersion)
        {
            // Gera um identificador único exclusivo para ESTA abertura do aplicativo (Login por Abertura)
            string launchId = Guid.NewGuid().ToString("N");
            string cleanBase = baseUrl.TrimEnd('/');
            string versionParam = string.IsNullOrEmpty(webVersion) ? AppConstants.DefaultWebVersion : webVersion;
            string targetUrl = string.Format(
                "{0}/?v={1}&launch={2}&srv={3}",
                cleanBase,
                Uri.EscapeDataString(versionParam),
                launchId,
                Uri.EscapeDataString(cleanBase)
            );

            LogStationEvent("OPEN_PCP_WINDOW", targetUrl);

            string edgePath = FindEdgePath();
            string profilesRoot = GetLaunchProfilesRootDirectory();
            string currentFolderName = "run_" + DateTime.UtcNow.ToString("yyyyMMddHHmmss") + "_" + launchId.Substring(0, 8);
            string isolatedRunProfile = Path.Combine(profilesRoot, currentFolderName);

            try
            {
                if (!Directory.Exists(isolatedRunProfile))
                {
                    Directory.CreateDirectory(isolatedRunProfile);
                }

                // Arquivo sentinela nativo do Chromium para suprimir tela de boas-vindas em perfil isolado
                string firstRunSentinel = Path.Combine(isolatedRunProfile, "First Run");
                if (!File.Exists(firstRunSentinel))
                {
                    File.WriteAllText(firstRunSentinel, "");
                }

                if (!string.IsNullOrEmpty(edgePath) && File.Exists(edgePath))
                {
                    // Captura HWNDs ja existentes antes de iniciar esta instancia isolada do Edge --app
                    HashSet<IntPtr> preExistingHwnds = EdgeWindowIconEnforcer.SnapshotVisibleChromeWindows();

                    // Perfil isolado por abertura + desativação de restauração de sessão e de execução em segundo plano:
                    // garante novo login ao fechar pelo X (mesmo com outras janelas do Edge abertas) ou reiniciar o PC,
                    // mantendo a sessão intacta em F5, minimizar, troca de tela e bloqueio do Windows.
                    string args = string.Format(
                        "--app=\"{0}\" --user-data-dir=\"{1}\" --no-first-run --no-default-browser-check --disable-restore-session-state --disable-background-mode --disable-sync --disable-features=TranslateUI --window-size=1366,768",
                        targetUrl,
                        isolatedRunProfile
                    );
                    Process edgeProc = Process.Start(edgePath, args);

                    // Limpa perfis antigos ja encerrados antes de monitorar esta janela
                    CleanupStaleLaunchProfilesExcept(currentFolderName);

                    // Aplica e mantem o icone nativo em alta resolucao (.ico) diretamente no HWND do Edge --app
                    // (evitando que o Edge reduza o favicon para 16x16 e amplie borrado na barra de tarefas)
                    // e configura AppUserModelID + RelaunchIconResource para unificar e permitir fixacao nitida.
                    EdgeWindowIconEnforcer.AttachAndMaintainCrispTaskbarIcon(edgeProc, preExistingHwnds, isolatedRunProfile);
                    return;
                }
                else
                {
                    Process.Start(targetUrl);
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show("Erro ao abrir aplicativo: " + ex.Message, "PCP Industrial", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }

            // Limpa perfis de aberturas encerradas anteriormente sem atrasar a abertura da janela atual
            CleanupStaleLaunchProfilesExcept(currentFolderName);
        }

        private static void CleanupStaleLaunchProfilesExcept(string activeFolderName)
        {
            try
            {
                string legacyProfile = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "LabellaSports", "PCPIndustrial", "EdgeProfile"
                );
                if (Directory.Exists(legacyProfile))
                {
                    try { Directory.Delete(legacyProfile, true); } catch { }
                }

                string root = GetLaunchProfilesRootDirectory();
                if (!Directory.Exists(root)) return;

                foreach (string dir in Directory.GetDirectories(root, "run_*"))
                {
                    if (!string.IsNullOrEmpty(activeFolderName) &&
                        string.Equals(Path.GetFileName(dir), activeFolderName, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }
                    try { Directory.Delete(dir, true); } catch { }
                }
            }
            catch { }
        }

        private static void LogStationEvent(string eventType, string detail)
        {
            try
            {
                string logDir = Path.GetDirectoryName(Config.GetConfigPath());
                string logFile = Path.Combine(logDir, "launcher.log");
                string line = string.Format("[{0:yyyy-MM-dd HH:mm:ss.fff}] [{1}] [Exe={2}] {3}{4}",
                    DateTime.Now, eventType, AppConstants.CompiledDesktopVersion, detail, Environment.NewLine);
                File.AppendAllText(logFile, line, Encoding.UTF8);
            }
            catch { }
        }

        private static string FindEdgePath()
        {
            string[] possiblePaths = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Microsoft", "Edge", "Application", "msedge.exe")
            };

            foreach (string p in possiblePaths)
            {
                if (File.Exists(p)) return p;
            }
            return null;
        }

        private static string ReadStr(Dictionary<string, object> dict, string key)
        {
            object val;
            if (dict.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToString(val).Trim();
            }
            return "";
        }

        private static bool ReadBool(Dictionary<string, object> dict, string key)
        {
            object val;
            if (dict.TryGetValue(key, out val) && val != null)
            {
                try { return Convert.ToBoolean(val); } catch { }
            }
            return false;
        }

        private static long ReadLong(Dictionary<string, object> dict, string key)
        {
            object val;
            if (dict.TryGetValue(key, out val) && val != null)
            {
                try { return Convert.ToInt64(val); } catch { }
            }
            return 0;
        }
    }

    internal static class EdgeWindowIconEnforcer
    {
        public const string AppUserModelId = "LabellaSports.PCPIndustrial";

        private const uint WM_GETICON = 0x007F;
        private const uint WM_SETICON = 0x0080;
        private const uint IMAGE_ICON = 1;
        private const uint LR_LOADFROMFILE = 0x00000010;
        private const uint SMTO_ABORTIFHUNG = 0x0002;

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr LoadImage(IntPtr hInst, string lpszName, uint uType, int cxDesired, int cyDesired, uint fuLoad);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool DestroyIcon(IntPtr hIcon);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr SendMessageTimeout(
            IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam,
            uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

        [DllImport("user32.dll")]
        private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("user32.dll")]
        private static extern uint GetDpiForWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        private static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        [DllImport("gdi32.dll")]
        private static extern int GetDeviceCaps(IntPtr hdc, int nIndex);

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

        [DllImport("shell32.dll", SetLastError = true)]
        private static extern int SHGetPropertyStoreForWindow(
            IntPtr hwnd,
            ref Guid iid,
            [MarshalAs(UnmanagedType.Interface)] out IPropertyStore propertyStore);

        [DllImport("ole32.dll")]
        private static extern int PropVariantClear(ref PROPVARIANT pvar);

        private static readonly Guid FMTID_AppUserModel = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
        private static readonly PROPERTYKEY PKEY_AppUserModel_RelaunchCommand = new PROPERTYKEY(FMTID_AppUserModel, 2);
        private static readonly PROPERTYKEY PKEY_AppUserModel_RelaunchIconResource = new PROPERTYKEY(FMTID_AppUserModel, 3);
        private static readonly PROPERTYKEY PKEY_AppUserModel_RelaunchDisplayNameResource = new PROPERTYKEY(FMTID_AppUserModel, 4);
        private static readonly PROPERTYKEY PKEY_AppUserModel_ID = new PROPERTYKEY(FMTID_AppUserModel, 5);

        public static HashSet<IntPtr> SnapshotVisibleChromeWindows()
        {
            var set = new HashSet<IntPtr>();
            try
            {
                EnumWindows((h, l) =>
                {
                    if (!IsWindowVisible(h)) return true;
                    var cls = new StringBuilder(64);
                    GetClassName(h, cls, cls.Capacity);
                    if (string.Equals(cls.ToString(), "Chrome_WidgetWin_1", StringComparison.OrdinalIgnoreCase))
                    {
                        set.Add(h);
                    }
                    return true;
                }, IntPtr.Zero);
            }
            catch { }
            return set;
        }

        private static IntPtr FindSpawnedEdgeWindow(int expectedPid, HashSet<IntPtr> preExisting)
        {
            IntPtr byPid = IntPtr.Zero;
            IntPtr byNewTitle = IntPtr.Zero;
            try
            {
                EnumWindows((h, l) =>
                {
                    if (!IsWindowVisible(h)) return true;
                    var cls = new StringBuilder(64);
                    GetClassName(h, cls, cls.Capacity);
                    if (!string.Equals(cls.ToString(), "Chrome_WidgetWin_1", StringComparison.OrdinalIgnoreCase))
                    {
                        return true;
                    }

                    uint pid;
                    GetWindowThreadProcessId(h, out pid);
                    if (expectedPid > 0 && (int)pid == expectedPid)
                    {
                        byPid = h;
                        return false;
                    }

                    if (preExisting != null && !preExisting.Contains(h))
                    {
                        var title = new StringBuilder(256);
                        GetWindowText(h, title, title.Capacity);
                        string t = title.ToString();
                        if (t.IndexOf("PCP Industrial", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            byNewTitle = h;
                        }
                    }
                    return true;
                }, IntPtr.Zero);
            }
            catch { }
            return byPid != IntPtr.Zero ? byPid : byNewTitle;
        }

        private static int ReadEffectiveDpi(IntPtr hwnd)
        {
            try
            {
                uint d = GetDpiForWindow(hwnd);
                if (d >= 72 && d <= 480) return (int)d;
            }
            catch { }
            try
            {
                IntPtr hdc = GetDC(IntPtr.Zero);
                if (hdc != IntPtr.Zero)
                {
                    int dpiX = GetDeviceCaps(hdc, 88);
                    ReleaseDC(IntPtr.Zero, hdc);
                    if (dpiX >= 72 && dpiX <= 480) return dpiX;
                }
            }
            catch { }
            return 96;
        }

        private static void ResolveTaskbarIconSizesForDpi(int dpi, out int bigPx, out int smallPx)
        {
            // Tamanhos exatos da barra de tarefas do Windows por escala DPI (casando 1:1 com os frames do app.ico!)
            // 100% (96)  -> 24px (taskbar) / 16px (titulo)
            // 125% (120) -> 30px (taskbar) / 24px (titulo -> ou 20px, frame 24 nitido)
            // 150% (144) -> 36px (taskbar) / 24px (titulo)
            // >=175%     -> 48px (taskbar) / 32px (titulo)
            if (dpi <= 108)
            {
                bigPx = 24;
                smallPx = 16;
            }
            else if (dpi <= 132)
            {
                bigPx = 30;
                smallPx = 24;
            }
            else if (dpi <= 156)
            {
                bigPx = 36;
                smallPx = 24;
            }
            else
            {
                bigPx = 48;
                smallPx = 32;
            }
        }

        private static void SetPropString(IPropertyStore store, PROPERTYKEY key, string value)
        {
            var pv = new PROPVARIANT();
            pv.vt = 31; // VT_LPWSTR
            pv.pointerValue = Marshal.StringToCoTaskMemUni(value ?? "");
            try
            {
                store.SetValue(ref key, ref pv);
            }
            finally
            {
                try { PropVariantClear(ref pv); } catch { }
            }
        }

        private static void ApplyWindowPropertyStore(IntPtr hwnd, string icoPath)
        {
            try
            {
                Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
                IPropertyStore store;
                int hr = SHGetPropertyStoreForWindow(hwnd, ref iid, out store);
                if (hr == 0 && store != null)
                {
                    try
                    {
                        string exePath = Application.ExecutablePath;
                        SetPropString(store, PKEY_AppUserModel_ID, AppUserModelId);
                        SetPropString(store, PKEY_AppUserModel_RelaunchCommand, "\"" + exePath + "\"");
                        SetPropString(store, PKEY_AppUserModel_RelaunchDisplayNameResource, "PCP Industrial - Labella Sports");
                        if (!string.IsNullOrEmpty(icoPath) && File.Exists(icoPath))
                        {
                            SetPropString(store, PKEY_AppUserModel_RelaunchIconResource, icoPath + ",0");
                        }
                        store.Commit();
                    }
                    finally
                    {
                        Marshal.ReleaseComObject(store);
                    }
                }
            }
            catch { }
        }

        private static void EnforceIconsIfChanged(IntPtr hwnd, IntPtr hBig, IntPtr hSmall)
        {
            IntPtr curBig, curSmall, dummy;
            if (hBig != IntPtr.Zero)
            {
                if (SendMessageTimeout(hwnd, WM_GETICON, new IntPtr(1), IntPtr.Zero, SMTO_ABORTIFHUNG, 300, out curBig) != IntPtr.Zero)
                {
                    if (curBig != hBig)
                    {
                        SendMessageTimeout(hwnd, WM_SETICON, new IntPtr(1), hBig, SMTO_ABORTIFHUNG, 500, out dummy);
                    }
                }
            }
            if (hSmall != IntPtr.Zero)
            {
                if (SendMessageTimeout(hwnd, WM_GETICON, IntPtr.Zero, IntPtr.Zero, SMTO_ABORTIFHUNG, 300, out curSmall) != IntPtr.Zero)
                {
                    if (curSmall != hSmall)
                    {
                        SendMessageTimeout(hwnd, WM_SETICON, IntPtr.Zero, hSmall, SMTO_ABORTIFHUNG, 500, out dummy);
                    }
                }
            }
        }

        public static void AttachAndMaintainCrispTaskbarIcon(Process edgeProc, HashSet<IntPtr> preExistingHwnds, string isolatedRunProfile)
        {
            string icoPath = BrandingHelper.ResolveOfficialIconPath();
            if (string.IsNullOrEmpty(icoPath) || !File.Exists(icoPath))
            {
                return;
            }

            // Ativa Per-Monitor DPI Awareness v2 apenas nesta thread de monitoramento (nao afeta caixas WinForms ja exibidas)
            try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch { }

            int expectedPid = 0;
            try { if (edgeProc != null) expectedPid = edgeProc.Id; } catch { }

            // Aguarda ate 15s pela abertura da janela principal do Edge --app
            IntPtr hwnd = IntPtr.Zero;
            var swWait = Stopwatch.StartNew();
            while (swWait.ElapsedMilliseconds < 15000)
            {
                hwnd = FindSpawnedEdgeWindow(expectedPid, preExistingHwnds);
                if (hwnd != IntPtr.Zero) break;
                Thread.Sleep(120);
            }

            if (hwnd == IntPtr.Zero)
            {
                return;
            }

            ApplyWindowPropertyStore(hwnd, icoPath);

            IntPtr hBig = IntPtr.Zero;
            IntPtr hSmall = IntPtr.Zero;
            int currentBigPx = 0;
            int currentSmallPx = 0;

            try
            {
                var swLife = Stopwatch.StartNew();
                while (IsWindow(hwnd))
                {
                    int dpi = ReadEffectiveDpi(hwnd);
                    int wantBig, wantSmall;
                    ResolveTaskbarIconSizesForDpi(dpi, out wantBig, out wantSmall);

                    if (wantBig != currentBigPx || hBig == IntPtr.Zero)
                    {
                        IntPtr nextBig = LoadImage(IntPtr.Zero, icoPath, IMAGE_ICON, wantBig, wantBig, LR_LOADFROMFILE);
                        if (nextBig != IntPtr.Zero)
                        {
                            IntPtr oldBig = hBig;
                            hBig = nextBig;
                            currentBigPx = wantBig;
                            IntPtr dummy;
                            SendMessageTimeout(hwnd, WM_SETICON, new IntPtr(1), hBig, SMTO_ABORTIFHUNG, 500, out dummy);
                            if (oldBig != IntPtr.Zero) DestroyIcon(oldBig);
                        }
                    }

                    if (wantSmall != currentSmallPx || hSmall == IntPtr.Zero)
                    {
                        IntPtr nextSmall = LoadImage(IntPtr.Zero, icoPath, IMAGE_ICON, wantSmall, wantSmall, LR_LOADFROMFILE);
                        if (nextSmall != IntPtr.Zero)
                        {
                            IntPtr oldSmall = hSmall;
                            hSmall = nextSmall;
                            currentSmallPx = wantSmall;
                            IntPtr dummy;
                            SendMessageTimeout(hwnd, WM_SETICON, IntPtr.Zero, hSmall, SMTO_ABORTIFHUNG, 500, out dummy);
                            if (oldSmall != IntPtr.Zero) DestroyIcon(oldSmall);
                        }
                    }

                    EnforceIconsIfChanged(hwnd, hBig, hSmall);

                    // Primeiros 10s: checa rapido (150ms) porque o Edge sobrescreve o icone quando o favicon termina de baixar;
                    // depois disso: 1000ms (0% CPU, mas recupera instantaneamente apos qualquer F5!)
                    Thread.Sleep(swLife.ElapsedMilliseconds < 10000 ? 150 : 1000);
                }
            }
            catch { }
            finally
            {
                if (hBig != IntPtr.Zero) { try { DestroyIcon(hBig); } catch { } }
                if (hSmall != IntPtr.Zero) { try { DestroyIcon(hSmall); } catch { } }

                // Ao fechar a janela do PCP Industrial, remove o perfil efemero desta sessao
                if (!string.IsNullOrEmpty(isolatedRunProfile))
                {
                    try
                    {
                        Thread.Sleep(500);
                        if (Directory.Exists(isolatedRunProfile))
                        {
                            Directory.Delete(isolatedRunProfile, true);
                        }
                    }
                    catch { }
                }
            }
        }
    }
}
