using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

/// <summary>
/// SuspendedLauncher: creates a child with CREATE_SUSPENDED, assigns it to a
/// kill-on-close Job Object, then resumes it. The child never executes outside
/// the Job Object. stdout/stderr/stdin are inherited from this launcher.
/// Usage: SuspendedLauncher.exe <exe> [args...]
/// </summary>
internal static class SuspendedLauncher
{
    private const uint CREATE_SUSPENDED = 0x00000004;
    private const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
    private const uint CREATE_NO_WINDOW = 0x08000000;
    private const uint JOB_OBJECT_LIMIT_ACTIVE_PROCESS = 0x00000008;
    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
    private const int JobObjectExtendedLimitInformation = 9;
    private const uint ACTIVE_PROCESS_LIMIT = 128;
    private const uint INFINITE = 0xFFFFFFFF;
    private const int STD_INPUT_HANDLE = -10;
    private const int STD_OUTPUT_HANDLE = -11;
    private const int STD_ERROR_HANDLE = -12;
    private const int STARTF_USESTDHANDLES = 0x00000100;

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS
    {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
        public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public int cb;
        public string lpReserved, lpDesktop, lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION
    {
        public IntPtr hProcess, hThread;
        public int dwProcessId, dwThreadId;
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet=CharSet.Unicode)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint length);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateJobObject(IntPtr job, uint exitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int handle);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateProcess(IntPtr process, uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(uint access, bool inherit, int pid);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFOEX {
        public STARTUPINFO Startup;
        public IntPtr Attributes;
    }
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool UpdateProcThreadAttribute(IntPtr list, int flags, IntPtr key, IntPtr value, IntPtr size, IntPtr previous, IntPtr output);
    [DllImport("kernel32.dll")]
    private static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", EntryPoint="CreateProcessW", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool CreateProcessWithJob(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit,
        uint flags, IntPtr env, string cwd, ref STARTUPINFOEX startup, out PROCESS_INFORMATION process);

    private static void SpawnInJob(IntPtr job, StringBuilder command, uint flags, STARTUPINFO startup, out PROCESS_INFORMATION process) {
        IntPtr size=IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref size);
        IntPtr list=Marshal.AllocHGlobal(size), value=Marshal.AllocHGlobal(IntPtr.Size);
        bool initialized=false;
        try {
            initialized=InitializeProcThreadAttributeList(list,1,0,ref size);
            if (!initialized) throw new Exception("InitializeProcThreadAttributeList "+LastError());
            Marshal.WriteIntPtr(value,job);
            if (!UpdateProcThreadAttribute(list,0,new IntPtr(0x2000d),value,new IntPtr(IntPtr.Size),IntPtr.Zero,IntPtr.Zero))
                throw new Exception("PROC_THREAD_ATTRIBUTE_JOB_LIST "+LastError());
            startup.cb=Marshal.SizeOf(typeof(STARTUPINFOEX));
            var extended=new STARTUPINFOEX { Startup=startup, Attributes=list };
            if (!CreateProcessWithJob(null,command,IntPtr.Zero,IntPtr.Zero,true,flags|0x80000,IntPtr.Zero,
                Environment.CurrentDirectory,ref extended,out process)) throw new Exception("CreateProcessWithJob "+LastError());
        } finally {
            if (initialized) DeleteProcThreadAttributeList(list);
            Marshal.FreeHGlobal(value); Marshal.FreeHGlobal(list);
        }
    }

    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool GetProcessTimes(IntPtr process,out long creation,out long exit,out long kernel,out long user);

    private static int PrintProcessStart(string input) {
        int pid;
        if (!int.TryParse(input,out pid)||pid<=0) return 126;
        var process=OpenProcess(0x1000,false,pid);
        if(process==IntPtr.Zero) return LastError()==87?3:126;
        try {
            uint code;
            if(!GetExitCodeProcess(process,out code)) return 126;
            if(code!=259) return 3;
            long creation,exit,kernel,user;
            if(!GetProcessTimes(process,out creation,out exit,out kernel,out user)) return 126;
            Console.WriteLine(creation);
            return 0;
        } finally { CloseHandle(process); }
    }

    private static int LastError()
    {
        return Marshal.GetLastWin32Error();
    }

    private static string Quote(string value)
    {
        var result = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in value) {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') result.Append('\\', slashes * 2 + 1);
            else result.Append('\\', slashes);
            result.Append(c);
            slashes = 0;
        }
        return result.Append('\\', slashes * 2).Append('"').ToString();
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Accounting {
        public long User, Kernel, PeriodUser, PeriodKernel;
        public uint Faults, Total, Active, Terminated;
    }
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    private static extern IntPtr OpenJobObject(uint access, bool inherit, string name);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool QueryInformationJobObject(IntPtr job, int info, out Accounting accounting, int length, IntPtr actual);
    private static bool ValidJob(string name) {
        return System.Text.RegularExpressions.Regex.IsMatch(name,@"^Local\\Multi3Runner-[a-f0-9]{32}$");
    }
    private static int ProbeJob(string name) {
        if (!ValidJob(name)) return 126;
        IntPtr job=OpenJobObject(4,false,name);
        if(job==IntPtr.Zero) return LastError()==2 ? 0 : 126;
        try {
            Accounting status;
            if (!QueryInformationJobObject(job,1,out status,Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero)) return 126;
            return status.Active==0 ? 0 : 125;
        } finally { CloseHandle(job); }
    }
    private static IntPtr CreateJob(string name)
    {
        IntPtr job = CreateJobObject(IntPtr.Zero, name);
        int error=LastError();
        if (job == IntPtr.Zero) throw new Exception("CreateJobObject " + error);
        if (name!=null && error==183) {
            CloseHandle(job);
            throw new Exception("JOB_ALREADY_ACTIVE");
        }
        var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        info.BasicLimitInformation.LimitFlags =
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
        info.BasicLimitInformation.ActiveProcessLimit = ACTIVE_PROCESS_LIMIT;
        int size = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
        IntPtr buffer = Marshal.AllocHGlobal(size);
        try
        {
            Marshal.StructureToPtr(info, buffer, false);
            if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, buffer, (uint)size))
                throw new Exception("SetInformationJobObject " + LastError());
        }
        finally { Marshal.FreeHGlobal(buffer); }
        return job;
    }

    public static int Main(string[] args)
    {
        if (args.Length < 1)
        {
            Console.Error.WriteLine("Usage: SuspendedLauncher.exe <exe> [args...]");
            return 2;
        }
        if (args.Length==2 && args[0]=="--probe-job") return ProbeJob(args[1]);
        if (args.Length==2 && args[0]=="--process-start") return PrintProcessStart(args[1]);
        IntPtr owner = IntPtr.Zero;
        int first = 0;
        if (args.Length >= 3 && args[0] == "--owner") {
            int pid;
            if (!int.TryParse(args[1], out pid)) return 126;
            owner = OpenProcess(0x00100000, false, pid);
            if (owner == IntPtr.Zero) return 126;
            first = 2;
        }
        string jobName=null;
        if(first==2 && args.Length>=5 && args[first]=="--job") {
            jobName=args[first+1];
            if(!ValidJob(jobName)) {CloseHandle(owner);return 126;}
            first+=2;
        }
        IntPtr job = IntPtr.Zero;
        PROCESS_INFORMATION process = new PROCESS_INFORMATION();
        try
        {
            job = CreateJob(jobName);
            var startup = new STARTUPINFO
            {
                cb = Marshal.SizeOf(typeof(STARTUPINFO)),
                dwFlags = STARTF_USESTDHANDLES,
                hStdInput = GetStdHandle(STD_INPUT_HANDLE),
                hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE),
                hStdError = GetStdHandle(STD_ERROR_HANDLE),
            };
            var command = new StringBuilder();
            command.Append(Quote(args[first]));
            for (int i = first + 1; i < args.Length; i++) command.Append(' ').Append(Quote(args[i]));
            uint flags = CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW;
            SpawnInJob(job,command,flags,startup,out process);
            if (owner != IntPtr.Zero && WaitForSingleObject(owner, 0) != 258) return 126;
            if (ResumeThread(process.hThread) == 0xFFFFFFFF)
            {
                TerminateProcess(process.hProcess, 126);
                throw new Exception("ResumeThread " + LastError());
            }
            if (owner == IntPtr.Zero) WaitForSingleObject(process.hProcess, INFINITE);
            else {
                while (WaitForSingleObject(process.hProcess, 50) == 258) {
                    if (WaitForSingleObject(owner, 0) != 258) return 125;
                }
            }
            uint exitCode;
            if (!GetExitCodeProcess(process.hProcess, out exitCode)) exitCode = 1;
            return unchecked((int)exitCode);
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("[suspended-launcher] " + error.Message);
            return 126;
        }
        finally
        {
            try { if (job != IntPtr.Zero) { TerminateJobObject(job, 1); CloseHandle(job); } } catch { }
            if (owner != IntPtr.Zero) CloseHandle(owner);
            try { if (process.hThread != IntPtr.Zero) CloseHandle(process.hThread); } catch { }
            try { if (process.hProcess != IntPtr.Zero) CloseHandle(process.hProcess); } catch { }
        }
    }
}
