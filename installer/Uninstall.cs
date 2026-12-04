using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Pulchra.Setup {
    public sealed class UninstallWindow {
        public readonly Window Window;
        readonly string engine, location;
        public int Page { get; private set; }
        public int ExitCode { get; private set; }
        public Task Removal { get; private set; }
        public T Control<T>(string name) where T : FrameworkElement { return (T)Window.FindName(name); }
        public UninstallWindow(string engine, string location) {
            this.engine = Path.GetFullPath(engine);
            this.location = Engine.ValidateLocation(location);
            ExitCode = 1; // Closing before completion is cancellation, not success.
            var assembly = Assembly.GetExecutingAssembly();
            using (var xaml = assembly.GetManifestResourceStream("Setup.xaml")) Window = (Window)XamlReader.Load(xaml);
            using (var logo = assembly.GetManifestResourceStream("Logo.png")) {
                var bitmap = new BitmapImage(); bitmap.BeginInit(); bitmap.CacheOption = BitmapCacheOption.OnLoad; bitmap.StreamSource = logo; bitmap.EndInit();
                Control<Image>("Logo").Source = bitmap;
            }
            Window.Title = "Uninstall Pulchra";
            Control<TextBlock>("TitleLabel").Text = "PULCHRA  /  DESKTOP UNINSTALL";
            Control<TextBlock>("SidebarDescription").Text = "Desktop uninstall";
            Control<TextBlock>("Version").Text = "WINDOWS  /  " + assembly.GetName().Version.ToString(3);
            Control<TextBlock>("Step1").Text = "01   Options";
            Control<TextBlock>("Step2").Text = "02   Removal";
            Control<TextBlock>("Step3").Text = "03   Complete";
            Control<TextBlock>("ProgressHeading").Text = "Uninstalling Pulchra";
            Control<TextBlock>("FinishedHeading").Text = "Uninstall complete";
            Control<TextBlock>("FailureHeading").Text = "Uninstall failed";
            Control<TextBlock>("FinishedNote").Text = "You can close this window when you're ready.";
            Control<Button>("OpenDesktop").Visibility = Visibility.Collapsed;
            Control<Button>("OpenBrowser").Visibility = Visibility.Collapsed;
            System.Windows.Automation.AutomationProperties.SetName(Control<Button>("Close"), "Close uninstall");
            Control<FrameworkElement>("TitleBar").MouseLeftButtonDown += (s, e) => { if (e.OriginalSource is TextBlock || e.OriginalSource == s) Window.DragMove(); };
            Control<Button>("Minimize").Click += (s, e) => Window.WindowState = WindowState.Minimized;
            Control<Button>("Close").Click += (s, e) => Window.Close();
            Window.Closing += (s, e) => { if (Page == 2) e.Cancel = true; };
            Control<RadioButton>("KeepData").Checked += ChoiceChanged;
            Control<RadioButton>("RemoveData").Checked += ChoiceChanged;
            Control<CheckBox>("Acknowledge").Checked += (s, e) => UpdateConsent();
            Control<CheckBox>("Acknowledge").Unchecked += (s, e) => UpdateConsent();
            Control<Button>("Next").Click += (s, e) => {
                if (Page == 1) Removal = Remove();
                else if (Page == 4) Show(1);
                else if (Page == 3) Window.Close();
            };
            Show(1);
        }
        void ChoiceChanged(object sender, RoutedEventArgs e) {
            Control<CheckBox>("Acknowledge").IsChecked = false;
            UpdateConsent();
        }
        void UpdateConsent() {
            bool full = Control<RadioButton>("RemoveData").IsChecked == true;
            Control<CheckBox>("Acknowledge").IsEnabled = full;
            Control<Button>("Next").IsEnabled = Page != 1 || !full || Control<CheckBox>("Acknowledge").IsChecked == true;
        }
        void Show(int page) {
            Page = page;
            foreach (string name in new[] {"Welcome", "Options", "UninstallOptions", "Progress", "Finished", "Failure"})
                Control<StackPanel>(name).Visibility = name == (page == 1 ? "UninstallOptions" : page == 2 ? "Progress" : page == 3 ? "Finished" : "Failure") ? Visibility.Visible : Visibility.Collapsed;
            Control<Button>("Next").Content = page == 1 ? "Uninstall Pulchra" : page == 3 ? "Finish" : "Review options";
            Control<Button>("Next").Visibility = page == 2 ? Visibility.Collapsed : Visibility.Visible;
            Control<Button>("Close").IsEnabled = page != 2;
            for (int i = 1; i <= 3; i++) Control<TextBlock>("Step" + i).Foreground =
                new SolidColorBrush((Color)ColorConverter.ConvertFromString(i == (page == 4 ? 1 : page) ? "#FFFFFF" : "#AD92C9"));
            UpdateConsent();
        }
        async Task Remove() {
            bool full = Control<RadioButton>("RemoveData").IsChecked == true;
            if (full && Control<CheckBox>("Acknowledge").IsChecked != true) return;
            Control<TextBlock>("Status").Text = "Removing the app and its Windows configuration\u2026";
            Control<TextBlock>("ProgressDetail").Text = full ? "Removing local account data" : "Keeping your account data";
            Control<ProgressBar>("ProgressBar").IsIndeterminate = true;
            Show(2);
            try {
                int result = await Task.Run(() => {
                    // NSIS owns removal, shortcuts, registration, browser cleanup and credentials.
                    // _?= must be last and unquoted; it prevents a second temporary relaunch.
                    var start = new ProcessStartInfo(engine, "/S /currentuser _?=" + location) {
                        UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetDirectoryName(engine)
                    };
                    start.EnvironmentVariables["PULCHRA_FULL_UNINSTALL_CONFIRMED"] = full ? "1" : "0";
                    string errorFile = Path.Combine(Path.GetTempPath(), "Pulchra-Uninstall-" + Guid.NewGuid().ToString("N") + ".txt");
                    start.EnvironmentVariables["PULCHRA_SETUP_ERROR_FILE"] = errorFile;
                    try {
                        using (var process = Process.Start(start)) {
                            process.WaitForExit();
                            if (process.ExitCode != 0 && File.Exists(errorFile))
                                throw new InvalidOperationException(File.ReadAllText(errorFile));
                            return process.ExitCode;
                        }
                    } finally { if (File.Exists(errorFile)) File.Delete(errorFile); }
                });
                if (result != 0) throw new InvalidOperationException("Removal did not complete (code " + result + "). Close any programs using Pulchra files, review any Windows permission prompts, and retry.");
                Control<TextBlock>("FinishedDescription").Text = full
                    ? "Pulchra and its local account data have been removed from this PC."
                    : "Pulchra has been removed. Your accounts, messages, settings, and saved sign-in credentials are kept for reinstalling.";
                ExitCode = 0;
                Show(3);
            } catch (Exception error) {
                Control<TextBlock>("FailureText").Text = error.Message;
                Control<TextBlock>("FailureNote").Text = full ? "Some selected data may already have been removed." : "Your account data was kept.";
                Show(4);
            }
        }
    }

    public static class UninstallProgram {
        [STAThread] public static int Main(string[] args) {
            if (args.Length != 2) return 2;
            try {
                var app = new Application();
                var ui = new UninstallWindow(args[0], args[1]);
                app.Run(ui.Window);
                return ui.ExitCode;
            } catch (Exception error) {
                MessageBox.Show(error.Message, "Pulchra Uninstall", MessageBoxButton.OK, MessageBoxImage.Error);
                return 1;
            }
        }
    }
}
