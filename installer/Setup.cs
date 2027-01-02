using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Win32;

namespace Pulchra.Setup {
    public static partial class Engine {
        // Appended payload: native NSIS installer, SHA-256 (32), length (8), magic (16).
        const string Magic = "PULCHRA-SETUP-v1";
        public static string Executable { get { return Assembly.GetExecutingAssembly().Location; } }
        public static string ExtractUninstallEngine() {
            using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("UninstallEngine.exe")) {
                if (resource == null) throw new InvalidDataException("The bundled uninstaller is missing. Download setup again.");
                string directory = Path.Combine(Path.GetTempPath(), "Pulchra-Uninstall-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(directory);
                string executable = Path.Combine(directory, "Uninstall.exe");
                try {
                    using (var output = new FileStream(executable, FileMode.CreateNew, FileAccess.Write, FileShare.None)) resource.CopyTo(output);
                    return executable;
                } catch {
                    File.Delete(executable);
                    Directory.Delete(directory);
                    throw;
                }
            }
        }
        static long ReadFooter(FileStream source, out byte[] expected) {
            if (source.Length < 56) throw new InvalidDataException("The installer is incomplete. Download it again.");
            source.Position = source.Length - 56;
            var reader = new BinaryReader(source);
            expected = reader.ReadBytes(32);
            long length = reader.ReadInt64();
            if (System.Text.Encoding.ASCII.GetString(reader.ReadBytes(16)) != Magic || length <= 0 || length > source.Length - 56)
                throw new InvalidDataException("The installer is incomplete. Download it again.");
            source.Position = source.Length - 56 - length;
            return length;
        }
        public static void CopyPayload(string executable, Stream output, Action<double, string> progress = null) {
            using (var source = File.OpenRead(executable)) {
                byte[] expected;
                long length = ReadFooter(source, out expected);
                using (var hash = SHA256.Create()) {
                    byte[] buffer = new byte[1024 * 1024];
                    long remaining = length;
                    while (remaining > 0) {
                        int count = source.Read(buffer, 0, (int)Math.Min(buffer.Length, remaining));
                        if (count == 0) throw new EndOfStreamException();
                        hash.TransformBlock(buffer, 0, count, buffer, 0);
                        output.Write(buffer, 0, count);
                        remaining -= count;
                        if (progress != null) progress(100.0 * (length - remaining) / length, "Preparing Pulchra-Install.exe (" + ((length - remaining) / 1048576.0).ToString("F1") + " / " + (length / 1048576.0).ToString("F1") + " MB)");
                    }
                    hash.TransformFinalBlock(new byte[0], 0, 0);
                    if (!hash.Hash.SequenceEqual(expected)) throw new InvalidDataException("The installer could not be verified. Download it again.");
                }
            }
        }
        static Process StartEngine(ProcessStartInfo start, bool update, Action<double, string> status) {
            string engine = start.FileName, prepared = Executable + ".prepared";
            if (update && File.Exists(prepared)) {
                bool moved = false;
                try { File.Move(prepared, engine); moved = true; }
                catch (IOException) { /* The embedded engine is available if staging was interrupted. */ }
                if (moved) {
                    if ((File.GetAttributes(engine) & FileAttributes.ReparsePoint) == 0) {
                        using (var locked = File.OpenRead(engine))
                        using (var source = File.OpenRead(Executable))
                        using (var hash = SHA256.Create()) {
                            byte[] expected;
                            if (ReadFooter(source, out expected) == locked.Length && hash.ComputeHash(locked).SequenceEqual(expected))
                                return Process.Start(start);
                        }
                    }
                    File.Delete(engine);
                }
            }
            using (var output = new FileStream(engine, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                CopyPayload(Executable, output, status);
            return Process.Start(start);
        }
        public static int Run(string arguments, Action<double, string> status, bool update = false, bool silent = false) {
            Begin(arguments, update);
            string last = "Preparing setup";
            var watchdog = new System.Threading.Timer(_ => Record("No installer progress for 30 seconds: "+last),null,30000,30000);
            int code = 1;
            try {
                string reason;
                code = RunEngine(arguments, (percent, message) => {
                    watchdog.Change(30000,30000);
                    if (last != message) Record(message);
                    last = message;
                    status(percent, message);
                }, update, out reason);
                if (code == 0) { Record("Installation complete"); return 0; }
                if (reason.Length == 0) reason = "The installation engine stopped unexpectedly.";
                throw new InvalidOperationException(reason + "\r\nInstaller exit code " + code);
            } catch (Exception error) {
                string details = Record(last, error);
                if (silent) return code;
                throw new InvalidOperationException(details, error);
            } finally { watchdog.Dispose(); End(); }
        }
        static int RunEngine(string arguments, Action<double, string> status, bool update, out string reason) {
            string directory = Path.Combine(Path.GetTempPath(), "Pulchra-Setup-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(directory);
            try {
                string engine = Path.Combine(directory, "Pulchra-Install.exe");
                status(0, "Checking and preparing your installer\u2026");
                string progressFile = Path.Combine(directory, "progress.txt");
                string errorFile = Path.Combine(directory, "setup-error.txt");
                var start = new ProcessStartInfo(engine, arguments) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = directory };
                start.EnvironmentVariables["PULCHRA_SETUP_ATTEMPT"] = Attempt;
                start.EnvironmentVariables["PULCHRA_SETUP_EXECUTABLE"] = Executable;
                start.EnvironmentVariables["PULCHRA_SETUP_ERROR_FILE"] = errorFile;
                start.EnvironmentVariables["PULCHRA_SETUP_PROGRESS_FILE"] = progressFile;
                using (var process = StartEngine(start, update, status)) {
                    long position = 0;
                    string pending = "";
                    Action readProgress = () => {
                        if (!File.Exists(progressFile)) return;
                        using (var stream = new FileStream(progressFile, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) {
                            stream.Position = position;
                            // UTF-16 writers can be observed between bytes of a character.
                            int count = (int)(stream.Length - position) / 2 * 2;
                            byte[] bytes = new byte[count];
                            int read = stream.Read(bytes, 0, count);
                            position += read;
                            pending += System.Text.Encoding.Unicode.GetString(bytes, 0, read);
                        }
                        int newline;
                        string latestMessage = null;
                        double latestPercent = 0;
                        while ((newline = pending.IndexOf('\n')) >= 0) {
                            string line = pending.Substring(0, newline);
                            pending = pending.Substring(newline + 1);
                            int separator = line.IndexOf('|');
                            double percent;
                            if (separator > 0 && Double.TryParse(line.Substring(0, separator), out percent) && percent >= 0 && percent <= 100) {
                                latestPercent = percent;
                                latestMessage = line.Substring(separator + 1).TrimEnd('\r');
                            }
                        }
                        if (latestMessage != null) status(latestPercent, latestMessage);
                    };
                    while (!process.WaitForExit(100)) readProgress();
                    readProgress();
                    reason = process.ExitCode != 0 && File.Exists(errorFile) ? File.ReadAllText(errorFile).Trim() : "";
                    return process.ExitCode;
                }
            } finally {
                // Only this uniquely created setup directory is owned by this process.
                try { Directory.Delete(directory, true); } catch (IOException) {} catch (UnauthorizedAccessException) {}
            }
        }
        public static string ValidateLocation(string value) {
            if (String.IsNullOrWhiteSpace(value) || value.IndexOfAny(new char[] {'"', '\r', '\n', '\0'}) >= 0)
                throw new ArgumentException("Choose a valid installation folder.");
            if (!Path.IsPathRooted(value) || value.StartsWith(@"\\") || value.Length < 4 || value[1] != ':' || value[2] != '\\')
                throw new ArgumentException("Choose a full folder path on a local drive.");
            string full = Path.GetFullPath(value).TrimEnd('\\');
            if (full.Length <= 3 || File.Exists(full)) throw new ArgumentException("Choose a folder for Pulchra, rather than a drive or file.");
            if (full.Length > 180) throw new ArgumentException("Choose a shorter installation path (under 180 characters).");
            return full;
        }
        public static string DefaultLocation(out bool existing) {
            existing = false;
            using (var uninstall = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall")) {
                if (uninstall != null) foreach (string name in uninstall.GetSubKeyNames()) using (var entry = uninstall.OpenSubKey(name)) {
                    string nameWithVersion = entry.GetValue("DisplayName") as string;
                    Version version;
                    if (nameWithVersion != "Pulchra Desktop" &&
                        (nameWithVersion == null || !nameWithVersion.StartsWith("Pulchra Desktop ", StringComparison.Ordinal) ||
                        !Version.TryParse(nameWithVersion.Substring("Pulchra Desktop ".Length), out version))) continue;
                    string location = entry.GetValue("InstallLocation") as string;
                    // Electron-builder records a quoted UninstallString rather than InstallLocation.
                    if (String.IsNullOrWhiteSpace(location)) {
                        string command = entry.GetValue("UninstallString") as string;
                        int end = command != null && command.StartsWith("\"") ? command.IndexOf('"', 1) : -1;
                        if (end > 1) {
                            string executable = command.Substring(1, end - 1);
                            if (String.Equals(Path.GetFileName(executable), "Uninstall Pulchra Desktop.exe", StringComparison.OrdinalIgnoreCase))
                                location = Path.GetDirectoryName(executable);
                        }
                    }
                    if (!String.IsNullOrWhiteSpace(location) && File.Exists(Path.Combine(location, "Pulchra Desktop.exe"))) {
                        existing = true; return location;
                    }
                }
            }
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Pulchra Desktop");
        }
        public static bool BrowserAccessEnabled(string directory) {
            return !File.Exists(Path.Combine(directory, "disabled"));
        }
        public static string BrowserAddress(string directory) {
            string file = Path.Combine(directory, "port");
            int port;
            if (!File.Exists(file)) throw new InvalidOperationException("Browser access is still starting. Try again in a moment.");
            if (!Int32.TryParse(File.ReadAllText(file).Trim(), out port) || port < 1 || port > 65535)
                throw new InvalidOperationException("The saved browser address is invalid. Run setup again to repair browser access.");
            return "https://pulchra.mors" + (port == 443 ? "" : ":" + port);
        }
    }

    public sealed class SetupWindow {
        public readonly Window Window;
        readonly bool existing;
        readonly string installedLocation;
        string progressStatus;
        public int Page { get; private set; }
        public Task Installation { get; private set; }
        public T Control<T>(string name) where T : FrameworkElement { return (T)Window.FindName(name); }
        public SetupWindow() {
            var assembly = Assembly.GetExecutingAssembly();
            using (var xaml = assembly.GetManifestResourceStream("Setup.xaml")) Window = (Window)XamlReader.Load(xaml);
            Control<TextBlock>("Status").SizeChanged += (sender, args) => FitProgressStatus();
            using (var logo = assembly.GetManifestResourceStream("Logo.png")) {
                var bitmap = new BitmapImage(); bitmap.BeginInit(); bitmap.CacheOption = BitmapCacheOption.OnLoad; bitmap.StreamSource = logo; bitmap.EndInit();
                Control<Image>("Logo").Source = bitmap;
            }
            Control<TextBlock>("Version").Text = "WINDOWS  /  " + assembly.GetName().Version.ToString(3);
            installedLocation = Engine.DefaultLocation(out existing);
            Control<TextBox>("Location").Text = installedLocation;
            Control<CheckBox>("BrowserAccess").IsChecked = Engine.BrowserAccessEnabled(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Pulchra", "browser"));
            if (existing) {
                Control<TextBlock>("WelcomeHeading").Text = "Manage Pulchra";
                Control<TextBlock>("WelcomeDescription").Text = "Pulchra is installed on this PC. Update or reinstall it, or choose Uninstall below.";
                Control<Border>("UninstallCard").Visibility = Visibility.Visible;
                Control<Button>("Uninstall").Visibility = Visibility.Visible;
                Control<CheckBox>("Shortcut").IsChecked = File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Pulchra Desktop.lnk"));
                // NSIS upgrades preserve the registered location; don't present a choice it will ignore.
                Control<TextBox>("Location").IsReadOnly = true;
                Control<Button>("Browse").IsEnabled = false;
            }
            Control<FrameworkElement>("TitleBar").MouseLeftButtonDown += (s, e) => { if (e.OriginalSource is TextBlock || e.OriginalSource == s) Window.DragMove(); };
            Control<Button>("Minimize").Click += (s, e) => Window.WindowState = WindowState.Minimized;
            Control<Button>("Close").Click += (s, e) => Window.Close();
            Control<Button>("Uninstall").Click += (s, e) => {
                string backend = null;
                try {
                    if (!existing) return;
                    backend = Engine.ExtractUninstallEngine();
                    var removal = new UninstallWindow(backend, installedLocation);
                    removal.Window.Left = Window.Left;
                    removal.Window.Top = Window.Top;
                    removal.Window.WindowStartupLocation = WindowStartupLocation.Manual;
                    removal.Window.Closed += (sender, closed) => {
                        try { File.Delete(backend); Directory.Delete(Path.GetDirectoryName(backend)); }
                        catch (IOException) {} catch (UnauthorizedAccessException) {}
                        if (removal.ExitCode == 0) Window.Close();
                        else { Window.Show(); Window.Activate(); }
                    };
                    removal.Window.Show();
                    Window.Hide();
                } catch (Exception error) {
                    if (backend != null) {
                        try { File.Delete(backend); Directory.Delete(Path.GetDirectoryName(backend)); }
                        catch (IOException) {} catch (UnauthorizedAccessException) {}
                    }
                    Control<TextBlock>("Hint").Text = error.Message;
                }
            };
            Window.Closing += (s, e) => { if (Page == 2) e.Cancel = true; };
            Control<Button>("Back").Click += (s, e) => {
                if (Page != 4) { Show(0); return; }
                try {
                    Clipboard.SetText(Control<TextBlock>("FailureText").Text);
                    Control<Button>("Back").Content = "Copied";
                } catch (System.Runtime.InteropServices.COMException) {
                    Control<TextBlock>("Hint").Text = "Clipboard busy. Try again.";
                }
            };
            Control<Button>("Next").Click += (s, e) => {
                if (Page == 0 || Page == 4) { Show(1); if (existing) Control<TextBlock>("Hint").Text = "Updating your existing installation. Account data is kept."; }
                else if (Page == 1) Installation = Install();
                else if (Page == 3) Window.Close();
            };
            Control<Button>("Browse").Click += (s, e) => {
                using (var dialog = new System.Windows.Forms.FolderBrowserDialog()) {
                    dialog.Description = "Choose where to install Pulchra Desktop";
                    dialog.SelectedPath = Control<TextBox>("Location").Text;
                    if (dialog.ShowDialog() == System.Windows.Forms.DialogResult.OK) Control<TextBox>("Location").Text = dialog.SelectedPath;
                }
            };
            Control<Button>("ExportLog").Click += (s, e) => {
                try { Process.Start("explorer.exe", "/select,\"" + Engine.ExportReport() + "\""); }
                catch (Exception error) { Control<TextBlock>("Hint").Text = "Could not export. "+error.Message; }
            };
            Control<Button>("ShowLog").Click += (s, e) => {
                try { Process.Start("explorer.exe", "/select,\"" + Engine.FailureLog + "\""); }
                catch (Exception error) { Control<TextBlock>("Hint").Text = error.Message; }
            };
            Control<Button>("OpenDesktop").Click += (s, e) => Launch(Path.Combine(Control<TextBox>("Location").Text, "Pulchra Desktop.exe"));
            Control<Button>("OpenBrowser").Click += (s, e) => {
                try { Launch(Engine.BrowserAddress(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Pulchra", "browser"))); }
                catch (Exception error) { Engine.Record("Opening browser access", error); Control<TextBlock>("Hint").Text = error.Message; }
            };
            Show(0);
        }
        void Launch(string target) {
            try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true, Arguments = target.StartsWith("https://") ? "" : "--setup-attempt=" + Engine.Attempt }); Window.Close(); }
            catch (Exception error) { Engine.Record("Launching installed application", error); Control<TextBlock>("Hint").Text = "Couldn't open Pulchra: " + error.Message; }
        }
        public void Show(int page) {
            Page = page;
            string[] panels = {"Welcome", "Options", "Progress", "Finished", "Failure"};
            for (int i = 0; i < panels.Length; i++) Control<StackPanel>(panels[i]).Visibility = i == page ? Visibility.Visible : Visibility.Collapsed;
            Control<Button>("Back").Visibility = page == 1 || page == 4 ? Visibility.Visible : Visibility.Collapsed;
            Control<Button>("Back").Content = page == 4 ? "Copy details" : "Back";
            Control<Button>("Next").Visibility = page == 2 ? Visibility.Collapsed : Visibility.Visible;
            Control<Button>("Close").IsEnabled = page != 2;
            Control<Button>("Next").Content = page == 0 ? (existing ? "Update / reinstall" : "Continue") : page == 1 ? (existing ? "Update / reinstall" : "Install Pulchra") : page == 3 ? "Finish" : "Review options";
            Control<TextBlock>("Hint").Text = "";
            bool browser = Control<CheckBox>("BrowserAccess").IsChecked == true;
            Control<Button>("OpenBrowser").Visibility = browser ? Visibility.Visible : Visibility.Collapsed;
            Control<TextBlock>("FinishedDescription").Text = browser ? "Open Pulchra on your desktop or in your browser." : "Open Pulchra on your desktop. Browser access is turned off.";
            for (int i = 1; i <= 3; i++) Control<TextBlock>("Step" + i).Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString(i == (page == 0 ? 1 : page == 1 || page == 4 ? 2 : 3) ? "#FFFFFF" : "#AD92C9"));
        }
        void FitProgressStatus() {
            if (progressStatus == null) return;
            var label = Control<TextBlock>("Status");
            var face = new Typeface(label.FontFamily, label.FontStyle, label.FontWeight, label.FontStretch);
            Func<string, double> width = measured => new FormattedText(measured, System.Globalization.CultureInfo.CurrentCulture,
                FlowDirection.LeftToRight, face, label.FontSize, label.Foreground).WidthIncludingTrailingWhitespace;
            string value = progressStatus;
            if (label.ActualWidth > 0 && width(value) > label.ActualWidth) {
                int low = 0, high = value.Length;
                while (low < high) {
                    int middle = (low + high) / 2;
                    if (width("…" + value.Substring(middle)) <= label.ActualWidth) high = middle;
                    else low = middle + 1;
                }
                value = "…" + value.Substring(low);
            }
            label.Text = value;
            label.ToolTip = progressStatus;
        }
        public void UpdateProgress(double percent, string text) {
            var count = System.Text.RegularExpressions.Regex.Match(text, @" \(\d+ of \d+\)$");
            progressStatus = count.Success ? text.Substring(0, count.Index) : text;
            FitProgressStatus();
            Control<TextBlock>("ProgressDetail").Text = text.StartsWith("Configuring") ? "Windows configuration - waiting for completion"
                : percent.ToString("F0") + "% of current stage" + count.Value;
            Control<ProgressBar>("ProgressBar").Value = percent;
        }
        public int RunUpdate(string arguments) {
            var app = new Application();
            int result = 1;
            Window.Title = "Updating Pulchra";
            Control<TextBlock>("ProgressHeading").Text = "Updating Pulchra";
            Show(2);
            UpdateProgress(0, "Preparing the update");
            Window.ContentRendered += async delegate {
                try {
                    result = await Task.Run(() => Engine.Run(arguments, (percent, text) =>
                        Window.Dispatcher.Invoke(new Action(() => UpdateProgress(percent, text))), true));
                } catch (Exception error) {
                    result = 1;
                    MessageBox.Show(Window, error.Message, "Pulchra update failed", MessageBoxButton.OK, MessageBoxImage.Error);
                } finally { Page = 3; Window.Close(); }
            };
            app.Run(Window);
            return result;
        }
        async Task Install() {
            string location;
            try { location = Engine.ValidateLocation(Control<TextBox>("Location").Text); }
            catch (Exception error) { Engine.Record("Checking installation folder", error); Control<TextBlock>("Hint").Text = error.Message; Control<TextBox>("Location").Focus(); return; }
            Control<TextBox>("Location").Text = location;
            bool browser = Control<CheckBox>("BrowserAccess").IsChecked == true;
            string args = "/S --currentuser" + (Control<CheckBox>("Shortcut").IsChecked == true ? "" : " --no-desktop-shortcut")
                + (browser ? " --enable-browser-access" : " --disable-browser-access") + " /D=" + location;
            Control<ProgressBar>("ProgressBar").Value = 0;
            Control<TextBlock>("ProgressDetail").Text = "Preparing installer";
            Show(2);
            try {
                await Task.Run(() => Engine.Run(args, (percent, text) => Window.Dispatcher.Invoke(new Action(() => {
                    UpdateProgress(percent, text);
                }))));
                Show(3);
            } catch (Exception error) {
                Control<Button>("ExportLog").Visibility = Control<Button>("ShowLog").Visibility = Engine.LogSaved ? Visibility.Visible : Visibility.Collapsed;
                Control<TextBlock>("FailureText").Text = error.Message;
                Show(4);
            }
        }
    }

    public static class Program {
        [STAThread] public static int Main(string[] args) {
            return Run(args, @"Local\Pulchra-Branded-Setup");
        }

        internal static int Run(string[] args, string installMutex) {
            try {
                if (args.Length == 1 && args[0] == "--verify-payload") {
                    Engine.CopyPayload(Engine.Executable, Stream.Null);
                    return 0;
                }
                Engine.Record("Starting Windows setup");
                AppDomain.CurrentDomain.UnhandledException += (sender, eventArgs) =>
                    Engine.Record("Unhandled setup error", eventArgs.ExceptionObject as Exception);
                bool created;
                using (var mutex = new Mutex(true, installMutex, out created)) {
                    if (!created) {
                        var report = Engine.Record("Starting Windows setup", new InvalidOperationException("Another setup is running (1618)."));
                        if (!args.Contains("/S")) MessageBox.Show(report, "Pulchra Setup", MessageBoxButton.OK, MessageBoxImage.Error);
                        return 1618;
                    }
                    if (args.Any(a => a == "/S")) {
                        // Preserve the original NSIS command line, especially its unquoted final /D= path.
                        string raw = Environment.CommandLine;
                        int start = raw[0] == '"' ? raw.IndexOf('"', 1) + 1 : raw.IndexOf(' ');
                        string arguments = start < 0 ? "/S" : raw.Substring(start).Trim();
                        if (args.Contains("--updated") && args.Contains("--force-run"))
                            return new SetupWindow().RunUpdate(arguments);
                        return Engine.Run(arguments, (percent, text) => {}, silent: true);
                    }
                    var app = new Application();
                    return app.Run(new SetupWindow().Window);
                }
            } catch (Exception error) {
                string details = Engine.Record("Starting setup or verifying installer", error);
                if (!args.Any(a => a == "/S" || a == "--verify-payload")) MessageBox.Show(details, "Pulchra Setup", MessageBoxButton.OK, MessageBoxImage.Error);
                return 1;
            }
        }
    }
}

