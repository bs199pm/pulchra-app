using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace Pulchra.Setup {
    public static partial class Engine {
        internal static string FailureLog = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Pulchra", "Logs", "installation.log");
        internal static bool LogSaved;
        internal static string Attempt = Guid.NewGuid().ToString("N");
        static readonly Stopwatch Clock = Stopwatch.StartNew();
        static readonly object LogLock = new object();
        static string lastStage, pending;
        static long lastChange;
        static bool temporary;
        static string VersionText { get { return Assembly.GetExecutingAssembly().GetName().Version.ToString(3); } }

        static string Clean(string value) {
            string text = Regex.Replace(value, @"(?i)-----BEGIN [^-]+-----[\s\S]*|(?:https?|pulchra)://\S+|Bearer\s+\S+|[0-9a-f]{64,}|[\w.+-]+@[\w.-]+\.\w+", "[redacted]");
            return Regex.Replace(text, @"(?i)(?:password|passphrase|token|secret|authorization|cookie|api[_-]?key|private[_-]?key|content_base64|focus_pin)[""']?\s*[:= ]\s*[^\r\n]+", "[redacted]");
        }
        static string Share(string text) {
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            return String.IsNullOrEmpty(home) ? Clean(text) : Regex.Replace(Clean(text), Regex.Escape(home), "~", RegexOptions.IgnoreCase);
        }
        static void Append(string text) {
            Directory.CreateDirectory(Path.GetDirectoryName(FailureLog));
            if (File.Exists(FailureLog) && new FileInfo(FailureLog).Length > 1024 * 1024) {
                if (File.Exists(FailureLog + ".previous")) File.Replace(FailureLog, FailureLog + ".previous", null);
                else File.Move(FailureLog, FailureLog + ".previous");
            }
            File.AppendAllText(FailureLog, text + Environment.NewLine);
        }
        internal static string Record(string stage, Exception error = null) {
            lock (LogLock) {
                string details = (error == null ? "" : error.Message + "\r\n\r\n") + "Last progress: " + stage +
                    "\r\nPulchra Setup " + VersionText + "  |  " + DateTimeOffset.UtcNow.ToString("o") + "  |  " + Environment.OSVersion;
                try {
                    long now = Clock.ElapsedMilliseconds;
                    string diagnostic = error == null ? "" : error.ToString();
                    if (diagnostic.Length > 16384) diagnostic = diagnostic.Substring(0,16384);
                    var native = error == null ? null : error.GetBaseException() as System.ComponentModel.Win32Exception;
                    var record = new {attemptId=Attempt, win32Error=native == null ? (int?)null : native.NativeErrorCode, time=DateTimeOffset.UtcNow.ToString("o"), version=VersionText,
                        os=Environment.OSVersion.ToString(), arch=Environment.GetEnvironmentVariable("PROCESSOR_ARCHITEW6432") ?? Environment.GetEnvironmentVariable("PROCESSOR_ARCHITECTURE"),
                        pid=Process.GetCurrentProcess().Id, stage=Share(stage), previousStage=lastStage, elapsedMs=now-lastChange, totalMs=now,
                        hresult=error==null ? null : "0x"+error.HResult.ToString("X8"), error=Share(diagnostic)};
                    string line = new JavaScriptSerializer().Serialize(record);
                    lastStage = record.stage; lastChange = now;
                    // Retain the exact failing path locally for repair. The ZIP contains only JSON records.
                    if (error != null) line += Environment.NewLine + Clean(details);
                    try { Append(line); }
                    catch (Exception writeError) {
                        if (temporary) throw;
                        string dir = Path.Combine(Path.GetTempPath(),"Pulchra-Setup-"+Guid.NewGuid().ToString("N"));
                        FailureLog = Path.Combine(dir,"installation.log");
                        temporary = true;
                        Append("Primary log unavailable: "+writeError.GetType().Name+Environment.NewLine+line);
                    }
                    LogSaved = true;
                    if (pending != null) {
                        try { File.WriteAllText(pending, Attempt+" "+record.time+" "+VersionText+" "+record.stage); } catch {}
                    }
                    return details + "\r\nReport saved to " + FailureLog;
                } catch (Exception) {
                    LogSaved = false;
                    return details + "\r\nCould not save the report. Check disk space and folder permissions.";
                }
            }
        }
        static string Storage(string location) {
            try {
                string folder = Path.GetFullPath(location);
                while (!Directory.Exists(folder)) folder = Path.GetDirectoryName(folder);
                long free = new DriveInfo(Path.GetPathRoot(folder)).AvailableFreeSpace / 1048576;
                string probe = Path.Combine(folder, ".pulchra-"+Guid.NewGuid().ToString("N"));
                using (var file = new FileStream(probe,FileMode.CreateNew,FileAccess.Write,FileShare.None,1,FileOptions.DeleteOnClose)) file.WriteByte(0);
                return free+" MiB free, writable";
            } catch (Exception e) { return e.GetType().Name+" 0x"+e.HResult.ToString("X8"); }
        }
        static void Begin(string args, bool update) {
            if (lastStage != null && lastStage != "Starting Windows setup") {
                Attempt=Guid.NewGuid().ToString("N");
                lastStage=null;
                lastChange=0;
                Clock.Restart();
            }
            try {
                string marker = Path.Combine(Path.GetDirectoryName(FailureLog),"setup.pending");
                if (File.Exists(marker)) {
                    string previous = File.ReadAllText(marker);
                    Record("Interrupted installation: "+previous.Substring(0,Math.Min(1024,previous.Length)));
                }
                pending = marker;
                Record("Preparing installation");
                int i=args.LastIndexOf(" /D=",StringComparison.OrdinalIgnoreCase);
                bool existing;
                string folder=i<0 ? DefaultLocation(out existing) : args.Substring(i+4).Trim('"');
                string app=Path.Combine(folder,"Pulchra Desktop.exe");
                string mode=update?"update":"fresh";
                if (File.Exists(app)) {
                    var info=FileVersionInfo.GetVersionInfo(app);
                    var previous=new Version(info.FileMajorPart,info.FileMinorPart,info.FileBuildPart);
                    int comparison=new Version(VersionText).CompareTo(previous);
                    mode=(comparison==0?"repair or reinstall":comparison>0?"upgrade":"downgrade")+" from "+previous;
                }
                Record("Preflight "+mode+", destination "+Storage(folder)+", temp "+Storage(Path.GetTempPath())+
                    ", 64-bit OS "+Environment.Is64BitOperatingSystem);
            } catch (Exception e) { Record("Checking installation environment",e); }
        }
        static void End() {
            if (pending != null) { try { File.Delete(pending); } catch {} pending=null; }
        }
        internal static string ExportReport() {
            lock (LogLock) {
                string zip = Path.Combine(Path.GetDirectoryName(FailureLog),"Pulchra-"+Attempt.Substring(0,8)+"-"+DateTime.UtcNow.Ticks+".zip");
                using (var stream = new FileStream(zip,FileMode.CreateNew,FileAccess.Write))
                using (var archive = new ZipArchive(stream,ZipArchiveMode.Create))
                using (var writer = new StreamWriter(archive.CreateEntry("installation.log").Open(),new UTF8Encoding(false))) {
                    foreach (string file in new[]{FailureLog+".previous",FailureLog}) {
                        if (File.Exists(file)) foreach (string line in File.ReadLines(file)) {
                            if (!line.StartsWith("{") || !line.Contains(Attempt)) continue;
                            var json = new JavaScriptSerializer();
                            try {
                                var row = json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(line);
                                object id;
                                if (row.TryGetValue("attemptId",out id) && Attempt.Equals(id)) writer.WriteLine(line);
                            } catch (ArgumentException) { /* Interrupted write */ }
                        }
                    }
                }
                return zip;
            }
        }
    }
}
