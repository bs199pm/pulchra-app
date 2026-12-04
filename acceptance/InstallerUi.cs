using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Pulchra.Setup;

// Separate test entry point: never included in the shipped installer.
public static class InstallerUi {
    static void Check(bool value, string message) { if (!value) throw new Exception(message); }
    static void Click(SetupWindow ui, string name) { ui.Control<Button>(name).RaiseEvent(new RoutedEventArgs(Button.ClickEvent)); }
    static void Capture(SetupWindow ui, string file) {
        ui.Window.UpdateLayout();
        var bitmap = new RenderTargetBitmap(860, 590, 96, 96, PixelFormats.Pbgra32);
        bitmap.Render(ui.Window);
        var encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using (var stream = File.Create(file)) encoder.Save(stream);
    }
    [STAThread] public static int Main(string[] args) {
        string output = args[0], location = args[1];
        var app = new Application();
        var ui = new SetupWindow();
        int code = 1;
        ui.Window.ContentRendered += async (s, e) => {
            try {
                Capture(ui, Path.Combine(output, "installer-welcome.png"));
                Check(ui.Page == 0, "Welcome missing"); Click(ui, "Next");
                Check(ui.Page == 1, "Options missing");
                Check(ui.Control<CheckBox>("BrowserAccess") != null, "Browser access option missing");
                string preference = Path.Combine(location, "browser-preference");
                Directory.CreateDirectory(preference);
                Check(Engine.BrowserAccessEnabled(preference), "Fresh installs should offer browser access by default");
                File.WriteAllText(Path.Combine(preference, "disabled"), "");
                Check(!Engine.BrowserAccessEnabled(preference), "Saved browser choice was ignored");
                File.WriteAllText(Path.Combine(preference, "port"), "54321");
                Check(Engine.BrowserAddress(preference) == "https://pulchra.mors:54321", "Browser action ignored the selected port");
                File.WriteAllText(Path.Combine(preference, "port"), "443");
                Check(Engine.BrowserAddress(preference) == "https://pulchra.mors", "Standard HTTPS address changed");
                Click(ui, "Back"); Check(ui.Page == 0, "Back failed"); Click(ui, "Next");
                ui.Control<TextBox>("Location").Text = "relative-folder";
                Click(ui, "Next"); await ui.Installation;
                Check(ui.Page == 1 && ui.Control<TextBlock>("Hint").Text.Contains("full folder"), "Invalid folder was accepted");
                ui.Control<TextBox>("Location").Text = location;
                ui.Control<CheckBox>("Shortcut").IsChecked = false;
                ui.Control<CheckBox>("BrowserAccess").IsChecked = false;
                Capture(ui, Path.Combine(output, "installer-options.png"));
                ui.Show(2); ui.Window.UpdateLayout();
                string longPath = "Installing resources\\ui\\" + new string('x', 180) + "\\ATTRIBUTION.txt";
                ui.UpdateProgress(96, longPath + " (428 of 4489)"); ui.Window.UpdateLayout();
                Check(ui.Control<TextBlock>("ProgressDetail").Text == "96% of current stage (428 of 4489)", "Count must accompany percentage");
                Check(ui.Control<TextBlock>("ProgressDetail").TextAlignment == TextAlignment.Right, "Progress detail must align right");
                Check(ui.Control<TextBlock>("Status").Text.StartsWith("…") && ui.Control<TextBlock>("Status").Text.EndsWith("ATTRIBUTION.txt"), "Long path must retain its ending");
                Check(ui.Control<TextBlock>("Status").ActualHeight < 25, "Path must stay on one line");
                Capture(ui, Path.Combine(output, "installer-long-path.png"));
                ui.Show(1);
                bool fileProgress = false;
                ui.Control<ProgressBar>("ProgressBar").ValueChanged += async (sender, change) => {
                    if (change.NewValue > 0 && change.NewValue < 100 && ui.Control<TextBlock>("Status").Text.Contains("second-文件.dat")) {
                        fileProgress = true;
                        await Task.Delay(150);
                        Capture(ui, Path.Combine(output, "installer-file-progress.png"));
                    }
                };
                Click(ui, "Next");
                Check(ui.Page == 2 && !ui.Control<Button>("Close").IsEnabled, "Installation can be interrupted");
                Check(!ui.Control<ProgressBar>("ProgressBar").IsIndeterminate, "Installation progress is indeterminate");
                Capture(ui, Path.Combine(output, "installer-progress.png"));
                await ui.Installation;
                Check(ui.Page == 3, "Install failed: " + ui.Control<TextBlock>("FailureText").Text);
                Check(fileProgress, "Native file progress did not reach the rendered installer");
                Check(File.ReadAllBytes(Path.Combine(location, "second-文件.dat")).Length == 1048576, "Native file installation incomplete");
                string command = File.ReadAllText(Path.Combine(location, "arguments.txt"));
                Check(command.Contains("/S --currentuser --no-desktop-shortcut --disable-browser-access /D=" + location), "Options not passed to engine: " + command);
                Check(ui.Control<Button>("OpenBrowser").Visibility == Visibility.Collapsed, "Disabled browser action is visible");
                Capture(ui, Path.Combine(output, "installer-finished.png"));
                File.WriteAllText(Path.Combine(location, "fail"), "1");
                ui.Show(1); Click(ui, "Next"); await ui.Installation;
                Check(ui.Page == 4 && ui.Control<TextBlock>("FailureText").Text.Contains("code 23"), "Engine failure was not displayed");
                Capture(ui, Path.Combine(output, "installer-failure.png"));
                Click(ui, "Next"); Check(ui.Page == 1, "Retry options unavailable");
                File.Delete(Path.Combine(location, "fail"));
                File.WriteAllText(Path.Combine(location, "browser-fail"), "1");
                ui.Control<CheckBox>("BrowserAccess").IsChecked = true;
                Click(ui, "Next"); await ui.Installation;
                string failure = ui.Control<TextBlock>("FailureText").Text;
                Check(ui.Page == 4 && failure.Contains("reading browser settings") && failure.Contains("Invalid JSON") && failure.Contains("turn off"), "Browser setup reason missing: " + failure);
                Check(ui.Control<TextBlock>("Status").Text.Contains("Configuring Windows: reading browser settings"), "Windows configuration progress was not displayed");
                Capture(ui, Path.Combine(output, "installer-browser-failure.png"));
                File.Delete(Path.Combine(location, "browser-fail"));
                Click(ui, "Next");
                ui.Control<CheckBox>("Shortcut").IsChecked = true;
                ui.Control<CheckBox>("BrowserAccess").IsChecked = true;
                Click(ui, "Next"); await ui.Installation;
                Check(ui.Page == 3, "Retry failed");
                Check(!File.ReadAllText(Path.Combine(location, "arguments.txt")).Contains("--no-desktop-shortcut"), "Shortcut choice ignored");
                Check(File.ReadAllText(Path.Combine(location, "arguments.txt")).Contains("--enable-browser-access"), "Browser choice ignored");
                Check(ui.Control<Button>("OpenBrowser").Visibility == Visibility.Visible, "Enabled browser action missing");
                File.WriteAllText(Path.Combine(output, "installer-ui.json"), "{\"guidedFlow\":true,\"fileProgress\":true,\"optionsForwarded\":true,\"failureAndRetry\":true,\"backend\":\"native file installation with disposable configuration fixture\",\"osRegistrationChanged\":false}");
                code = 0;
            } catch (Exception error) { File.WriteAllText(Path.Combine(output, "installer-ui-error.txt"), error.ToString()); }
            finally { ui.Show(0); ui.Window.Close(); }
        };
        app.Run(ui.Window); return code;
    }
}

// Exercise the shipped command dispatcher with a mutex private to the fixture.
public static class SetupCommandFixture {
    [STAThread] public static int Main(string[] args) {
        string name = @"Local\Pulchra-Test-" + typeof(SetupCommandFixture).Module.ModuleVersionId;
        if (args.Length == 1 && args[0] == "--verify-payload") {
            using (var held = new System.Threading.Mutex(true, name)) {
                if (Pulchra.Setup.Program.Run(new[] {"/S"}, name) != 1618) return 2;
                return Pulchra.Setup.Program.Run(args, name);
            }
        }
        return Pulchra.Setup.Program.Run(args, name);
    }
}
