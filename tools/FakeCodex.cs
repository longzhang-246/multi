using System;
using System.IO;
class FakeCodex {
  static void Log(string text) { try { File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "fake-codex-invocations.log"), DateTime.UtcNow.ToString("o") + " " + text + Environment.NewLine); } catch {} }
  static int Main(string[] args) {
    Log(string.Join(" ", args));
    if (args.Length > 0 && args[0] == "--version") { Console.WriteLine("codex-cli 0.0.0-fake"); return 0; }
    if (args.Length > 0 && args[0] == "login") { Console.WriteLine("Logged in (fixture)"); return 0; }
    if (args.Length > 0 && args[0] == "exec") { Console.Error.WriteLine("injected codex process failure"); return 1; }
    Console.WriteLine("fake codex"); return 0;
  }
}
