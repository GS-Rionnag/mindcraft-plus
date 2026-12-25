# Takes pictures of the windows of test games, for windows.js. It only looks: it sends no input and moves no window.
#
# A line "id pid width since" comes in: the window of the game that belongs to the test run with that process. A line "id <base64
# of a JPEG>" goes out, or "id -" when there is no window to see.
#
# The owner's own game must never be shown, so all of this has to be true of a window, and what cannot be told counts as no:
# - the process of the run is not younger than the run (since, in ms of 1970): Windows gives numbers of ended processes out again
# - its game is connected to a process the run started, as every test game is to its test, over parents older than their children
# - the game was started by the build of the mod, with files of fabric-loom or loom-cache on its command line. A game from a launcher never has those
# - the window still belongs to that same process

Add-Type -ReferencedAssemblies System.Drawing, System.Management -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;

public static class Windows {
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct ENTRY {
        public uint size, usage, pid; public IntPtr heap; public uint module, threads, parent; public int priority; public uint flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string exe;
    }
    delegate bool EachWindow(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(EachWindow each, IntPtr data);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out RECT rect);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int most);
    [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snapshot, ref ENTRY entry);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snapshot, ref ENTRY entry);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("iphlpapi.dll")] static extern uint GetExtendedTcpTable(IntPtr table, ref int size, bool sorted, int family, int kind, int reserved);

    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr process, out long began, out long ended, out long kernel, out long user);

    class Game { public IntPtr window; public uint pid; public long began; }
    const long YOUNGER = 3L * 10000000;
    const uint CLIENT_ONLY = 1, FULL_CONTENT = 2;
    // by the process of the run and when that began
    static readonly Dictionary<string, Game> known = new Dictionary<string, Game>();
    static readonly Dictionary<string, DateTime> looked = new Dictionary<string, DateTime>();
    static ImageCodecInfo jpeg;
    static EncoderParameters quality;

    static Windows() {
        SetProcessDPIAware();
        foreach (var codec in ImageCodecInfo.GetImageEncoders()) if (codec.MimeType == "image/jpeg") jpeg = codec;
        quality = new EncoderParameters(1);
        quality.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 72L);
    }

    static Dictionary<uint, uint> Parents() {
        var parents = new Dictionary<uint, uint>();
        IntPtr snapshot = CreateToolhelp32Snapshot(2, 0);
        var entry = new ENTRY();
        entry.size = (uint)Marshal.SizeOf(typeof(ENTRY));
        for (bool more = Process32FirstW(snapshot, ref entry); more; more = Process32NextW(snapshot, ref entry)) parents[entry.pid] = entry.parent;
        CloseHandle(snapshot);
        return parents;
    }

    /** When a process began, in the ticks of a file time. 0 when that cannot be told. */
    static long Began(uint pid) {
        IntPtr process = OpenProcess(0x1000, false, pid);
        if (process == IntPtr.Zero) return 0;
        long began, ended, kernel, user;
        bool told = GetProcessTimes(process, out began, out ended, out kernel, out user);
        CloseHandle(process);
        return told ? began : 0;
    }

    static bool StartedBy(uint pid, uint run, Dictionary<uint, uint> parents) {
        long child = Began(pid);
        for (int steps = 0; steps < 12 && child != 0; steps++) {
            if (pid == run) return true;
            if (!parents.TryGetValue(pid, out pid) || pid == 0) return false;
            long parent = Began(pid);
            if (parent > child) return false; // the parent has ended, and this one only has its number
            child = parent;
        }
        return false;
    }

    static bool IsTestGame(uint pid) {
        using (var found = new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE ProcessId=" + pid).Get())
            foreach (ManagementObject process in found) {
                string line = process["CommandLine"] as string;
                return line != null && (line.IndexOf("fabric-loom", StringComparison.OrdinalIgnoreCase) >= 0 || line.IndexOf("loom-cache", StringComparison.OrdinalIgnoreCase) >= 0);
            }
        return false;
    }

    /** The processes that are connected on this computer to one the run started. */
    static HashSet<uint> Connected(uint run) {
        int size = 0;
        GetExtendedTcpTable(IntPtr.Zero, ref size, false, 2, 4, 0);
        size += 4096;
        IntPtr table = Marshal.AllocHGlobal(size);
        var found = new HashSet<uint>();
        try {
            if (GetExtendedTcpTable(table, ref size, false, 2, 4, 0) != 0) return found;
            int count = Marshal.ReadInt32(table);
            var owner = new Dictionary<string, uint>(); // by "own port, other port"
            var rows = new List<int[]>();
            for (int i = 0; i < count; i++) {
                IntPtr row = table + 4 + i * 24;
                // state 5 is connected, and 127.0.0.1 is 0x0100007f
                if (Marshal.ReadInt32(row) != 5 || Marshal.ReadInt32(row, 4) != 0x0100007f || Marshal.ReadInt32(row, 12) != 0x0100007f) continue;
                int own = Marshal.ReadInt32(row, 8), other = Marshal.ReadInt32(row, 16), pid = Marshal.ReadInt32(row, 20);
                owner[own + "," + other] = (uint)pid;
                rows.Add(new[] { own, other, pid });
            }
            var parents = Parents();
            foreach (var row in rows) {
                uint peer;
                if (StartedBy((uint)row[2], run, parents) && owner.TryGetValue(row[1] + "," + row[0], out peer)) found.Add(peer);
            }
        } finally {
            Marshal.FreeHGlobal(table);
        }
        return found;
    }

    static bool Belongs(Game game) {
        uint pid;
        return IsWindow(game.window) && GetWindowThreadProcessId(game.window, out pid) != 0 && pid == game.pid && Began(pid) == game.began;
    }

    static IntPtr Find(uint run, long since) {
        long began = Began(run);
        if (began == 0 || began > since + YOUNGER) return IntPtr.Zero;
        string name_of_run = run + " " + began;
        Game found;
        if (known.TryGetValue(name_of_run, out found) && Belongs(found)) return found.window;
        known.Remove(name_of_run);
        DateTime last;
        if (looked.TryGetValue(name_of_run, out last) && (DateTime.UtcNow - last).TotalSeconds < 2) return IntPtr.Zero;
        looked[name_of_run] = DateTime.UtcNow;
        var processes = Connected(run);
        Game game = null;
        EnumWindows((each, data) => {
            uint pid;
            GetWindowThreadProcessId(each, out pid);
            if (!processes.Contains(pid) || !IsWindowVisible(each)) return true;
            var name = new StringBuilder(64);
            GetClassName(each, name, 64);
            if (!name.ToString().StartsWith("GLFW")) return true;
            if (!IsTestGame(pid)) return true;
            game = new Game { window = each, pid = pid, began = Began(pid) };
            return false;
        }, IntPtr.Zero);
        if (game == null || game.began == 0) return IntPtr.Zero;
        known[name_of_run] = game;
        return game.window;
    }

    public static string Picture(uint run, int width, long since) {
        IntPtr window = Find(run, DateTimeOffset.FromUnixTimeMilliseconds(since).ToFileTime());
        RECT rect;
        if (window == IntPtr.Zero || IsIconic(window) || !IsWindowVisible(window) || IsHungAppWindow(window) || !GetClientRect(window, out rect)) return "-";
        int w = rect.right, h = rect.bottom;
        if (w < 16 || h < 16) return "-";
        using (var full = new Bitmap(w, h, PixelFormat.Format32bppRgb)) {
            using (var draw = Graphics.FromImage(full)) {
                IntPtr dc = draw.GetHdc();
                bool done = PrintWindow(window, dc, CLIENT_ONLY | FULL_CONTENT);
                draw.ReleaseHdc(dc);
                if (!done) return "-";
            }
            if (width >= w) return Encode(full);
            using (var small = new Bitmap(width, Math.Max(1, h * width / w), PixelFormat.Format24bppRgb)) {
                using (var draw = Graphics.FromImage(small)) {
                    draw.InterpolationMode = InterpolationMode.Bilinear;
                    draw.CompositingMode = CompositingMode.SourceCopy;
                    draw.DrawImage(full, 0, 0, small.Width, small.Height);
                }
                return Encode(small);
            }
        }
    }

    static string Encode(Bitmap picture) {
        using (var into = new MemoryStream()) {
            picture.Save(into, jpeg, quality);
            return Convert.ToBase64String(into.GetBuffer(), 0, (int)into.Length);
        }
    }

    public static void Serve() {
        for (string line = Console.In.ReadLine(); line != null; line = Console.In.ReadLine()) {
            string[] words = line.Split(' ');
            string answer = "-";
            try { answer = Picture(uint.Parse(words[1]), int.Parse(words[2]), long.Parse(words[3])); } catch (Exception) { }
            Console.Out.WriteLine(words[0] + " " + answer);
            Console.Out.Flush();
        }
    }
}
'@
[Windows]::Serve()
