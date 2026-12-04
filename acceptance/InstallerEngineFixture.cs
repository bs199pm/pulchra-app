using System;
using System.IO;
public static class Fixture {
    public static int Main() {
        string raw = Environment.CommandLine;
        int marker = raw.IndexOf("/D=", StringComparison.Ordinal);
        if (marker < 0) return 99;
        string location = raw.Substring(marker + 3);
        Directory.CreateDirectory(location);
        File.WriteAllText(Path.Combine(location, "arguments.txt"), raw);
        if (File.Exists(Path.Combine(location, "browser-fail"))) {
            string script = Environment.GetEnvironmentVariable("PULCHRA_TEST_SETUP_SCRIPT");
            string state = Path.Combine(location, "broken-browser");
            Directory.CreateDirectory(state);
            File.WriteAllText(Path.Combine(state, "tls.json"), "invalid json");
            using (var process = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("powershell.exe",
                "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + script + "\" -Action Prepare -StateDirectory \"" + state + "\" -TestOnly") { UseShellExecute = false, CreateNoWindow = true })) {
                process.WaitForExit(); return process.ExitCode;
            }
        }
        return File.Exists(Path.Combine(location, "fail")) ? 23 : 0;
    }
}
