using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Win32;
using Pulchra.Setup;

// Redirect registry reads in this process only; never touch the installed app's registration.
public static class SetupMaintenanceUi {
    [DllImport("advapi32.dll")] static extern int RegOverridePredefKey(IntPtr key, IntPtr replacement);
    static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
    static void Click(SetupWindow ui, string name) { ui.Control<Button>(name).RaiseEvent(new RoutedEventArgs(Button.ClickEvent)); }
    [STAThread] public static int Main(string[] args) {
        string location = args[0], reports = args[1];
        string keyName = @"Software\Pulchra-Acceptance-" + Guid.NewGuid().ToString("N");
        var currentUser = new IntPtr(unchecked((int)0x80000001));
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        int code = 1;
        try {
            SetupWindow ui;
            using (var isolated = Registry.CurrentUser.CreateSubKey(keyName)) {
                try {
                    Check(RegOverridePredefKey(currentUser, isolated.Handle.DangerousGetHandle()) == 0, "Registry isolation failed");
                    var fresh = new SetupWindow();
                    Check(fresh.Control<Button>("Uninstall") != null, "Setup has no Uninstall entry point");
                    Check(fresh.Control<Button>("Uninstall").Visibility == Visibility.Collapsed, "Fresh setup offers uninstall");
                    fresh.Window.Close();
                    using (var entry = isolated.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\PulchraFixture")) {
                        // Actual electron-builder registration includes the version and no InstallLocation.
                        entry.SetValue("DisplayName", "Pulchra Desktop 0.1.137");
                        entry.SetValue("UninstallString", "\"" + Path.Combine(location, "Uninstall Pulchra Desktop.exe") + "\" /currentuser");
                    }
                    ui = new SetupWindow();
                } finally { RegOverridePredefKey(currentUser, IntPtr.Zero); }
            }
            ui.Window.ContentRendered += async (s, e) => {
                try {
                    Check(ui.Control<Button>("Uninstall").Visibility == Visibility.Visible, "Installed setup hides uninstall");
                    Check(ui.Control<TextBlock>("WelcomeHeading").Text == "Manage Pulchra", "Maintenance heading missing");
                    ui.Window.UpdateLayout();
                    var bitmap = new RenderTargetBitmap(860, 590, 96, 96, PixelFormats.Pbgra32);
                    bitmap.Render(ui.Window);
                    var encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(bitmap));
                    using (var stream = File.Create(Path.Combine(reports, "setup-maintenance.png"))) encoder.Save(stream);
                    Click(ui, "Next");
                    Check(ui.Page == 1 && ui.Control<TextBox>("Location").Text == location, "Update lost installed location");
                    Click(ui, "Back");
                    Check(ui.Page == 0, "Maintenance back navigation failed");
                    Click(ui, "Uninstall");
                    var removal = app.Windows.Cast<Window>().SingleOrDefault(w => w.Title == "Uninstall Pulchra");
                    Check(removal != null, "Setup handed off to an external uninstaller instead of its own styled window");
                    Check(File.Exists(Path.Combine(location, "app.dat")), "Opening options removed the app");
                    removal.Close();
                    Check(ui.Window.IsVisible, "Cancellation did not return to setup");
                    Click(ui, "Uninstall");
                    removal = app.Windows.Cast<Window>().Single(w => w.Title == "Uninstall Pulchra");
                    if (args[2] == "full") {
                        ((RadioButton)removal.FindName("RemoveData")).IsChecked = true;
                        Check(!((Button)removal.FindName("Next")).IsEnabled, "Full removal lacks consent");
                        ((CheckBox)removal.FindName("Acknowledge")).IsChecked = true;
                    }
                    removal.UpdateLayout();
                    bitmap = new RenderTargetBitmap(860, 590, 96, 96, PixelFormats.Pbgra32);
                    bitmap.Render(removal);
                    encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(bitmap));
                    using (var stream = File.Create(Path.Combine(reports, "setup-uninstall-options.png"))) encoder.Save(stream);
                    ((Button)removal.FindName("Next")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                    for (int i = 0; i < 200 && ((StackPanel)removal.FindName("Progress")).Visibility == Visibility.Visible; i++) await Task.Delay(100);
                    Check(((StackPanel)removal.FindName("Finished")).Visibility == Visibility.Visible,
                        "Bundled engine failed: " + ((TextBlock)removal.FindName("FailureText")).Text);
                    Check(!File.Exists(Path.Combine(location, "app.dat")), "Bundled engine did not remove the app");
                    Check(!File.Exists(Path.Combine(location, "old-uninstaller-launched")), "Older installed uninstaller was launched");
                    removal.Close();
                    File.WriteAllText(Path.Combine(reports, "setup-maintenance.json"), "{\"freshInstall\":true,\"installedChoices\":true,\"updateNavigation\":true,\"ownStyledUninstall\":true,\"bundledRemovalEngine\":true,\"oldUninstallerNotLaunched\":true}");
                    code = 0;
                } catch (Exception error) { File.WriteAllText(Path.Combine(reports, "setup-maintenance-error.txt"), error.ToString()); }
                finally { app.Shutdown(); }
            };
            ui.Window.Show();
            app.Run();
        } catch (Exception error) { File.WriteAllText(Path.Combine(reports, "setup-maintenance-error.txt"), error.ToString()); }
        finally { Registry.CurrentUser.DeleteSubKeyTree(keyName, false); }
        return code;
    }
}
