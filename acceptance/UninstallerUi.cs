using System;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Pulchra.Setup;

// Test entry point only: the NSIS fixture launches this in place of the production entry point.
public static class UninstallerUi {
    static void Check(bool value, string message) { if (!value) throw new Exception(message); }
    static void Click(UninstallWindow ui, string name) { ui.Control<Button>(name).RaiseEvent(new RoutedEventArgs(Button.ClickEvent)); }
    static void Capture(UninstallWindow ui, string name) {
        ui.Window.UpdateLayout();
        var bitmap = new RenderTargetBitmap(860, 590, 96, 96, PixelFormats.Pbgra32);
        bitmap.Render(ui.Window);
        var encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using (var stream = File.Create(Path.Combine(Environment.GetEnvironmentVariable("PULCHRA_TEST_REPORTS"), name + ".png"))) encoder.Save(stream);
    }
    [STAThread] public static int Main(string[] args) {
        var app = new Application();
        var ui = new UninstallWindow(args[0], args[1]);
        int code = 1;
        ui.Window.ContentRendered += async (s, e) => {
            try {
                Check(ui.Window.Title == "Uninstall Pulchra", "Branded uninstall window missing");
                Check(ui.Control<RadioButton>("KeepData").IsChecked == true, "Keep data must be the default");
                Check(!ui.Control<CheckBox>("Acknowledge").IsEnabled, "Acknowledgment should be disabled");
                Capture(ui, "uninstall-options");
                string mode = Environment.GetEnvironmentVariable("PULCHRA_TEST_UNINSTALL_MODE");
                if (mode == "cancel") { code = 0; ui.Window.Close(); return; }
                if (mode == "full") {
                    ui.Control<RadioButton>("RemoveData").IsChecked = true;
                    Check(!ui.Control<Button>("Next").IsEnabled, "Full removal allowed without acknowledgment");
                    ui.Control<CheckBox>("Acknowledge").IsChecked = true;
                    ui.Control<RadioButton>("KeepData").IsChecked = true;
                    Check(ui.Control<CheckBox>("Acknowledge").IsChecked == false, "Acknowledgment was retained");
                    ui.Control<RadioButton>("RemoveData").IsChecked = true;
                    ui.Control<CheckBox>("Acknowledge").IsChecked = true;
                    Capture(ui, "uninstall-full-options");
                }
                Click(ui, "Next");
                Check(!ui.Control<Button>("Close").IsEnabled, "Removal can be interrupted");
                Capture(ui, "uninstall-progress");
                await ui.Removal;
                if (mode == "failure") {
                    Check(ui.Page == 4 && ui.Control<TextBlock>("FailureText").Text.Contains("23"), "Backend failure missing");
                    Capture(ui, "uninstall-failure");
                    Click(ui, "Next");
                    Check(ui.Page == 1, "Retry options missing");
                } else {
                    Check(ui.Page == 3, "Uninstall failed: " + ui.Control<TextBlock>("FailureText").Text);
                    Check(ui.Control<Button>("OpenDesktop").Visibility == Visibility.Collapsed, "Removed app launch is offered");
                    Capture(ui, "uninstall-finished");
                }
                code = 0;
            } catch (Exception error) {
                File.WriteAllText(Path.Combine(Environment.GetEnvironmentVariable("PULCHRA_TEST_REPORTS"), "uninstall-ui-error.txt"), error.ToString());
            } finally { ui.Window.Close(); }
        };
        app.Run(ui.Window);
        return code;
    }
}
