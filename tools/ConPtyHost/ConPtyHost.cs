using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

/// <summary>
/// ConPtyHost: creates a ConPTY, creates the shell suspended, assigns it to a
/// Windows Job Object, then resumes it. The process is never running outside
/// the Job Object.
///
/// stdout handshake: READY <port> <shellPid>
/// TCP: host -> client raw ConPTY output; client -> host framed input:
///   [type:1][length:4 big endian][payload]
///   type 1 = stdin bytes, type 2 = resize (cols:4, rows:4 big endian)
/// </summary>
internal static class ConPtyHost
{
    private const uint JOB_OBJECT_LIMIT_ACTIVE_PROCESS = 0x00000008;
    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
    private const uint ACTIVE_PROCESS_LIMIT = 128;
    private const int JobObjectExtendedLimitInformation = 9;
    private const uint CREATE_SUSPENDED = 0x00000004;
    private const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
    private const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
    private const ulong PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE = 0x00020016;
    private const uint INFINITE = 0xFFFFFFFF;
    private const uint TOKEN_QUERY = 0x0008;
    private const int TokenElevation = 20;

    [StructLayout(LayoutKind.Sequential)]
    private struct TOKEN_ELEVATION
    {
        public int TokenIsElevated;
    }

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool GetTokenInformation(
        IntPtr token, int infoClass, out TOKEN_ELEVATION info, int length, out int returnLength);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [StructLayout(LayoutKind.Sequential)]
    private struct COORD
    {
        public short X;
        public short Y;
        public COORD(short x, short y) { X = x; Y = y; }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct STARTUPINFOEX
    {
        public STARTUPINFO StartupInfo;
        public IntPtr lpAttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION
    {
        public IntPtr hProcess;
        public IntPtr hThread;
        public uint dwProcessId;
        public uint dwThreadId;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr securityAttributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(
        IntPtr job, int infoClass, IntPtr info, uint infoLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateJobObject(IntPtr job, uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CreatePipe(
        out IntPtr readPipe, out IntPtr writePipe, IntPtr attributes, uint size);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern int CreatePseudoConsole(
        COORD size, IntPtr input, IntPtr output, uint flags, out IntPtr pseudoConsole);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern int ResizePseudoConsole(IntPtr pseudoConsole, COORD size);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern void ClosePseudoConsole(IntPtr pseudoConsole);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(
        IntPtr attributeList, int attributeCount, int flags, ref IntPtr size);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(
        IntPtr attributeList, uint flags, UIntPtr attribute,
        IntPtr value, UIntPtr size, IntPtr previousValue, IntPtr returnSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern void DeleteProcThreadAttributeList(IntPtr attributeList);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CreateProcessW(
        string applicationName,
        StringBuilder commandLine,
        IntPtr processAttributes,
        IntPtr threadAttributes,
        bool inheritHandles,
        uint creationFlags,
        IntPtr environment,
        string currentDirectory,
        ref STARTUPINFOEX startupInfo,
        out PROCESS_INFORMATION processInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr thread);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateProcess(IntPtr process, uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool ReadFile(
        IntPtr file, byte[] buffer, uint numberOfBytesToRead,
        out uint numberOfBytesRead, IntPtr overlapped);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool WriteFile(
        IntPtr file, byte[] buffer, uint numberOfBytesToWrite,
        out uint numberOfBytesWritten, IntPtr overlapped);

    private static int LastError() { return Marshal.GetLastWin32Error(); }

    private static bool IsElevated()
    {
        IntPtr token;
        if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, out token)) return true;
        try
        {
            TOKEN_ELEVATION elevation;
            int returned;
            if (!GetTokenInformation(token, TokenElevation, out elevation, Marshal.SizeOf(typeof(TOKEN_ELEVATION)), out returned))
                return true;
            return elevation.TokenIsElevated != 0;
        }
        finally
        {
            CloseHandle(token);
        }
    }

    private static IntPtr CreateJob()
    {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Exception("CreateJobObject " + LastError());
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        info.BasicLimitInformation.LimitFlags =
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
        info.BasicLimitInformation.ActiveProcessLimit = ACTIVE_PROCESS_LIMIT;
        int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
        IntPtr buffer = Marshal.AllocHGlobal(length);
        try
        {
            Marshal.StructureToPtr(info, buffer, false);
            if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, buffer, (uint)length))
            {
                int error = LastError();
                CloseHandle(job);
                throw new Exception("SetInformationJobObject " + error);
            }
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
        return job;
    }

    private static void WriteAll(IntPtr pipe, byte[] data, int offset, int count)
    {
        int sent = 0;
        while (sent < count)
        {
            byte[] chunk = new byte[count - sent];
            Buffer.BlockCopy(data, offset + sent, chunk, 0, chunk.Length);
            uint written;
            if (!WriteFile(pipe, chunk, (uint)chunk.Length, out written, IntPtr.Zero) || written == 0)
            {
                throw new IOException("WriteFile " + LastError());
            }
            sent += (int)written;
        }
    }

    private static byte[] ReadExact(Stream stream, int count)
    {
        byte[] buffer = new byte[count];
        int read = 0;
        while (read < count)
        {
            int n = stream.Read(buffer, read, count - read);
            if (n <= 0) throw new EndOfStreamException();
            read += n;
        }
        return buffer;
    }

    private static int ReadInt32BigEndian(byte[] data, int offset)
    {
        return (data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3];
    }

    private static void ControlLoop(
        TcpClient client, IntPtr inputWrite, IntPtr pseudoConsole, IntPtr job)
    {
        try
        {
            NetworkStream stream = client.GetStream();
            while (true)
            {
                byte[] header = ReadExact(stream, 5);
                byte type = header[0];
                int length = ReadInt32BigEndian(header, 1);
                if (length < 0 || length > 16 * 1024 * 1024) throw new InvalidDataException("bad frame");
                byte[] payload = ReadExact(stream, length);
                if (type == 1)
                {
                    if (payload.Length > 0) WriteAll(inputWrite, payload, 0, payload.Length);
                }
                else if (type == 2)
                {
                    if (payload.Length != 4) throw new InvalidDataException("bad resize");
                    short cols = (short)((payload[0] << 8) | payload[1]);
                    short rows = (short)((payload[2] << 8) | payload[3]);
                    ResizePseudoConsole(pseudoConsole, new COORD(cols, rows));
                }
            }
        }
        catch
        {
            // client disconnect is the normal shutdown path
        }
        finally
        {
            TerminateJobObject(job, 1);
            try { client.Close(); } catch { }
        }
    }

    private static void OutputLoop(IntPtr outputRead, TcpClient client)
    {
        try
        {
            NetworkStream stream = client.GetStream();
            byte[] buffer = new byte[8192];
            while (true)
            {
                uint read;
                bool ok = ReadFile(outputRead, buffer, (uint)buffer.Length, out read, IntPtr.Zero);
                if (!ok || read == 0) break;
                stream.Write(buffer, 0, (int)read);
                stream.Flush();
            }
        }
        catch
        {
            // socket/PTY closed
        }
        finally
        {
            try { client.Close(); } catch { }
        }
    }

    private static int Run(string shell, string cwd, short cols, short rows)
    {
        IntPtr job = IntPtr.Zero;
        IntPtr inputRead = IntPtr.Zero, inputWrite = IntPtr.Zero;
        IntPtr outputRead = IntPtr.Zero, outputWrite = IntPtr.Zero;
        IntPtr pseudoConsole = IntPtr.Zero;
        IntPtr attributeList = IntPtr.Zero;
        PROCESS_INFORMATION processInfo = new PROCESS_INFORMATION();
        TcpListener listener = null;
        TcpClient client = null;
        try
        {
            if (IsElevated())
            {
                Console.Error.WriteLine("ConPtyHost refuses elevated token; run the console as a normal user");
                return 3;
            }
            job = CreateJob();
            if (!CreatePipe(out inputRead, out inputWrite, IntPtr.Zero, 0)) throw new Exception("CreatePipe input " + LastError());
            if (!CreatePipe(out outputRead, out outputWrite, IntPtr.Zero, 0)) throw new Exception("CreatePipe output " + LastError());
            SetHandleInformation(inputWrite, 1, 0);
            SetHandleInformation(outputRead, 1, 0);

            int hr = CreatePseudoConsole(new COORD(cols, rows), inputRead, outputWrite, 0, out pseudoConsole);
            if (hr != 0) throw new Exception("CreatePseudoConsole HRESULT 0x" + hr.ToString("X8"));
            // ConPTY owns/duplicates its ends; close the local ends so the child sees only the pty.
            CloseHandle(inputRead);
            inputRead = IntPtr.Zero;
            CloseHandle(outputWrite);
            outputWrite = IntPtr.Zero;

            IntPtr attributeSize = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref attributeSize);
            attributeList = Marshal.AllocHGlobal(attributeSize);
            if (!InitializeProcThreadAttributeList(attributeList, 1, 0, ref attributeSize))
                throw new Exception("InitializeProcThreadAttributeList " + LastError());
            if (!UpdateProcThreadAttribute(
                attributeList, 0, (UIntPtr)PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
                pseudoConsole, (UIntPtr)IntPtr.Size, IntPtr.Zero, IntPtr.Zero))
                throw new Exception("UpdateProcThreadAttribute " + LastError());

            STARTUPINFOEX startup = new STARTUPINFOEX();
            startup.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEX));
            startup.lpAttributeList = attributeList;
            // 父进程 stdout 被重定向时，子进程可能继承并优先使用父 std handles，从而绕过 ConPTY。
            // 显式提供 INVALID_HANDLE_VALUE，强制子进程使用 pseudoconsole。
            startup.StartupInfo.dwFlags = 0x00000100; // STARTF_USESTDHANDLES
            startup.StartupInfo.hStdInput = new IntPtr(-1);
            startup.StartupInfo.hStdOutput = new IntPtr(-1);
            startup.StartupInfo.hStdError = new IntPtr(-1);
            StringBuilder commandLine = new StringBuilder("\"" + shell + "\"");
            if (!CreateProcessW(
                null, commandLine, IntPtr.Zero, IntPtr.Zero, false,
                CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
                IntPtr.Zero, cwd, ref startup, out processInfo))
            {
                throw new Exception("CreateProcessW " + LastError());
            }

            if (!AssignProcessToJobObject(job, processInfo.hProcess))
            {
                int error = LastError();
                TerminateProcess(processInfo.hProcess, 126);
                throw new Exception("AssignProcessToJobObject " + error);
            }
            if (ResumeThread(processInfo.hThread) == 0xFFFFFFFF)
            {
                int error = LastError();
                TerminateProcess(processInfo.hProcess, 126);
                throw new Exception("ResumeThread " + error);
            }

            listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start();
            int port = ((IPEndPoint)listener.LocalEndpoint).Port;
            Console.Out.WriteLine("READY " + port + " " + processInfo.dwProcessId);
            Console.Out.Flush();

            // 客户端必须在 15 秒内连接，否则终止 Job。
            IAsyncResult accept = listener.BeginAcceptTcpClient(null, null);
            if (!accept.AsyncWaitHandle.WaitOne(15000))
            {
                TerminateJobObject(job, 1);
                throw new Exception("client connect timeout");
            }
            client = listener.EndAcceptTcpClient(accept);
            listener.Stop();

            Thread.Sleep(500);
            uint earlyCode;
            if (GetExitCodeProcess(processInfo.hProcess, out earlyCode) && earlyCode != 259)
            {
                Console.Error.WriteLine("shell exited early: " + earlyCode);
            }

            Thread output = new Thread(() => OutputLoop(outputRead, client));
            output.IsBackground = true;
            output.Start();
            Thread control = new Thread(() => ControlLoop(client, inputWrite, pseudoConsole, job));
            control.IsBackground = true;
            control.Start();

            WaitForSingleObject(processInfo.hProcess, INFINITE);
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("ConPtyHost error: " + error.Message);
            return 2;
        }
        finally
        {
            try { TerminateJobObject(job, 1); } catch { }
            try { if (client != null) client.Close(); } catch { }
            try { if (listener != null) listener.Stop(); } catch { }
            try { if (pseudoConsole != IntPtr.Zero) ClosePseudoConsole(pseudoConsole); } catch { }
            try { if (attributeList != IntPtr.Zero) DeleteProcThreadAttributeList(attributeList); } catch { }
            try { if (attributeList != IntPtr.Zero) Marshal.FreeHGlobal(attributeList); } catch { }
            try { if (inputRead != IntPtr.Zero) CloseHandle(inputRead); } catch { }
            try { if (inputWrite != IntPtr.Zero) CloseHandle(inputWrite); } catch { }
            try { if (outputRead != IntPtr.Zero) CloseHandle(outputRead); } catch { }
            try { if (outputWrite != IntPtr.Zero) CloseHandle(outputWrite); } catch { }
            try { if (processInfo.hThread != IntPtr.Zero) CloseHandle(processInfo.hThread); } catch { }
            try { if (processInfo.hProcess != IntPtr.Zero) CloseHandle(processInfo.hProcess); } catch { }
            try { if (job != IntPtr.Zero) CloseHandle(job); } catch { }
        }
    }

    public static int Main(string[] args)
    {
        string shell = Environment.GetEnvironmentVariable("ComSpec") ?? "cmd.exe";
        string cwd = Environment.CurrentDirectory;
        short cols = 100;
        short rows = 30;
        try
        {
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--shell" && i + 1 < args.Length) shell = args[++i];
                else if (args[i] == "--cwd" && i + 1 < args.Length) cwd = args[++i];
                else if (args[i] == "--cols" && i + 1 < args.Length) cols = short.Parse(args[++i]);
                else if (args[i] == "--rows" && i + 1 < args.Length) rows = short.Parse(args[++i]);
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("args: " + error.Message);
            return 2;
        }
        return Run(shell, cwd, cols, rows);
    }
}
