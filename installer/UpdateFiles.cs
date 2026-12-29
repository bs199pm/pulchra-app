using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;

// Embedded in setup so repair also works after a partial uninstall.
internal static class UpdateFiles {
    static void StopHost(string root) {
        var expected = Path.GetFullPath(Path.Combine(root, @"resources\host\pulchra-host-v2.exe"));
        foreach (var process in Process.GetProcessesByName("pulchra-host-v2")) using (process) {
            try {
                if (process.HasExited || !String.Equals(process.MainModule.FileName, expected, StringComparison.OrdinalIgnoreCase)) continue;
                process.Kill();
                if (!process.WaitForExit(10000)) throw new IOException("Timed out stopping " + expected);
            } catch (InvalidOperationException) {
                if (!process.HasExited) throw;
            } catch (System.ComponentModel.Win32Exception e) {
                if (!process.HasExited) throw new IOException("Could not stop the background host for " + expected + ". " + e.Message, e);
            }
        }
        // Process exit can precede release of the image or a scanner's read handle.
        // Probe without truncating the binary. Setup may still reuse it unchanged.
        var wait = Stopwatch.StartNew();
        while (true) {
            try {
                using (File.Open(expected, FileMode.Open, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete)) {}
                return;
            } catch (FileNotFoundException) {
                return;
            } catch (IOException e) {
                int code = e.HResult & 0xffff;
                if ((code != 32 && code != 1224) || wait.ElapsedMilliseconds >= 5000) throw;
                System.Threading.Thread.Sleep(100);
            }
        }
    }
    static string PackagePath(string root, string relative, HashSet<string> checkedDirectories) {
        if (String.IsNullOrEmpty(relative) || Path.IsPathRooted(relative) || relative.IndexOf(':') >= 0)
            throw new InvalidDataException("Invalid package path.");
        foreach (var part in relative.Split('\\'))
            if (part == "." || part == ".." || part.Length == 0 || part.EndsWith(".") || part.EndsWith(" ") || part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
                throw new InvalidDataException("Invalid package path.");
        var file = Path.Combine(root, relative);
        for (var dir = Path.GetDirectoryName(file); dir != null && checkedDirectories.Add(dir); dir = Path.GetDirectoryName(dir))
            CheckLink(dir);
        CheckLink(file);
        return file;
    }

    static void CheckLink(string path) {
        try {
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Linked installation path: " + path);
        } catch (FileNotFoundException) {} catch (DirectoryNotFoundException) {}
    }

    static int Main(string[] args) {
        try {
            if (args.Length == 2 && args[0] == "--stop-host") {
                StopHost(args[1]);
                return 0;
            }
            string root = Path.GetFullPath(args[0]).TrimEnd(Path.DirectorySeparatorChar);
            if (root.Length <= 2) throw new InvalidDataException("Expected an application directory.");
            string oldList = args[1], newList = args[2];
            var dirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var keep = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            CheckLink(oldList);
            using (var hash = SHA256.Create())
            using (var plan = File.Create(args[3])) {
                foreach (var row in File.ReadLines(newList)) {
                    var name = row.Substring(65);
                    var file = PackagePath(root, name, dirs);
                    keep.Add(name);
                    bool matches = false;
                    if (File.Exists(file)) using (var stream = File.OpenRead(file)) {
                        var digest = BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "");
                        matches = digest.Equals(row.Substring(0, 64), StringComparison.OrdinalIgnoreCase);
                    }
                    plan.WriteByte((byte)(matches ? 1 : 0));
                }
            }
            foreach (var row in File.ReadLines(oldList)) {
                var name = row.Substring(65);
                if (keep.Contains(name)) continue;
                var file = PackagePath(root, name, dirs);
                if (File.Exists(file)) File.Delete(file);
                for (var dir = Path.GetDirectoryName(file); !String.Equals(dir, root, StringComparison.OrdinalIgnoreCase); dir = Path.GetDirectoryName(dir)) {
                    if (!Directory.Exists(dir)) continue;
                    if (Directory.GetFileSystemEntries(dir).Length != 0) break;
                    Directory.Delete(dir);
                }
            }
            return 0;
        } catch (Exception e) {
            var report = Environment.GetEnvironmentVariable("PULCHRA_SETUP_ERROR_FILE");
            if (!String.IsNullOrEmpty(report)) {
                try { File.WriteAllText(report, e.Message); } catch (IOException) {} catch (UnauthorizedAccessException) {}
            }
            Console.Error.WriteLine(e.Message);
            return 1;
        }
    }
}
