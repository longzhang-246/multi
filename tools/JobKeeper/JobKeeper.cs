using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

/// <summary>
/// JobKeeper: owns a Windows Job Object for an Agent/session process tree.
/// Commands on stdin: assign <pid>, kill, list, contains <pid>, ping, exit.
/// Closing stdin (parent crash) closes the job; KILL_ON_JOB_CLOSE kills descendants.
/// </summary>
internal static class JobKeeper
{
    private const uint PROCESS_SET_QUOTA = 0x0100;
    private const uint PROCESS_TERMINATE = 0x0001;
    private const uint PROCESS_QUERY_INFORMATION = 0x0400;
    private const uint JOB_OBJECT_LIMIT_ACTIVE_PROCESS = 0x00000008;
    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
    private const int JobObjectBasicProcessIdList = 3;
    private const int JobObjectExtendedLimitInformation = 9;
    private const uint ACTIVE_PROCESS_LIMIT = 128;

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

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr securityAttributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(
        IntPtr job, int infoClass, IntPtr info, uint infoLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateJobObject(IntPtr job, uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(uint access, bool inherit, uint processId);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool QueryInformationJobObject(
        IntPtr job, int infoClass, IntPtr info, uint infoLength, out uint returnLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);

    private static void Reply(string message)
    {
        Console.Out.WriteLine(message);
        Console.Out.Flush();
    }

    private static int LastError()
    {
        return Marshal.GetLastWin32Error();
    }

    private static IntPtr MakeJob()
    {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Exception("CreateJobObject failed: " + LastError());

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
                int err = LastError();
                CloseHandle(job);
                throw new Exception("SetInformationJobObject failed: " + err);
            }
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
        return job;
    }

    private static string Assign(IntPtr job, uint pid)
    {
        IntPtr process = OpenProcess(
            PROCESS_SET_QUOTA | PROCESS_TERMINATE | PROCESS_QUERY_INFORMATION, false, pid);
        if (process == IntPtr.Zero) return "ERR open_process " + LastError();
        try
        {
            if (!AssignProcessToJobObject(job, process))
            {
                return "ERR assign " + LastError();
            }
            return "ASSIGNED " + pid;
        }
        finally
        {
            CloseHandle(process);
        }
    }

    private static string ListPids(IntPtr job)
    {
        const int capacity = 256;
        int size = 8 + capacity * IntPtr.Size;
        IntPtr buffer = Marshal.AllocHGlobal(size);
        try
        {
            Marshal.WriteInt32(buffer, 0, capacity);
            Marshal.WriteInt32(buffer, 4, 0);
            uint returned;
            if (!QueryInformationJobObject(
                job, JobObjectBasicProcessIdList, buffer, (uint)size, out returned))
            {
                return "ERR query " + LastError();
            }
            int count = Marshal.ReadInt32(buffer, 4);
            List<string> pids = new List<string>();
            for (int i = 0; i < count && i < capacity; i++)
            {
                IntPtr value = Marshal.ReadIntPtr(buffer, 8 + i * IntPtr.Size);
                pids.Add(value.ToInt64().ToString());
            }
            return "PIDS=" + string.Join(",", pids.ToArray());
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
    }

    private static string Contains(IntPtr job, uint pid)
    {
        IntPtr process = OpenProcess(PROCESS_QUERY_INFORMATION, false, pid);
        if (process == IntPtr.Zero) return "CONTAINS=false ERR_OPEN " + LastError();
        try
        {
            bool result;
            if (!IsProcessInJob(process, job, out result)) return "CONTAINS=false ERR_QUERY " + LastError();
            return "CONTAINS=" + (result ? "true" : "false");
        }
        finally
        {
            CloseHandle(process);
        }
    }

    public static int Main(string[] args)
    {
        IntPtr job;
        try
        {
            job = MakeJob();
        }
        catch (Exception ex)
        {
            Reply("ERROR " + ex.Message);
            return 2;
        }
        Reply("READY " + System.Diagnostics.Process.GetCurrentProcess().Id);

        try
        {
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                line = line.Trim();
                if (line.StartsWith("assign ", StringComparison.OrdinalIgnoreCase))
                {
                    uint pid;
                    string value = line.Substring(7).Trim();
                    if (!uint.TryParse(value, out pid)) Reply("ERR invalid_pid");
                    else Reply(Assign(job, pid));
                }
                else if (line.Equals("kill", StringComparison.OrdinalIgnoreCase))
                {
                    Reply(TerminateJobObject(job, 1) ? "KILLED" : "ERR kill " + LastError());
                }
                else if (line.Equals("list", StringComparison.OrdinalIgnoreCase))
                {
                    Reply(ListPids(job));
                }
                else if (line.StartsWith("contains ", StringComparison.OrdinalIgnoreCase))
                {
                    uint pid;
                    if (!uint.TryParse(line.Substring(9).Trim(), out pid)) Reply("ERR invalid_pid");
                    else Reply(Contains(job, pid));
                }
                else if (line.Equals("ping", StringComparison.OrdinalIgnoreCase))
                {
                    Reply("PONG");
                }
                else if (line.Equals("exit", StringComparison.OrdinalIgnoreCase))
                {
                    break;
                }
                else
                {
                    Reply("ERR unknown_command");
                }
            }
        }
        catch (Exception ex)
        {
            Reply("ERROR " + ex.Message);
            return 3;
        }
        finally
        {
            // KILL_ON_JOB_CLOSE: closing the last handle terminates remaining descendants.
            CloseHandle(job);
        }
        return 0;
    }
}
