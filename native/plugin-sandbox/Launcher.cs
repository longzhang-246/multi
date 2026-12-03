using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ComponentModel;
using System.Collections.Generic;

// This trusted helper receives a private disposable copy made by the broker.
// Only that copy receives an ephemeral package SID. No project ACL is changed.
internal static class Launcher {
    const string K = "kernel32.dll";
    [StructLayout(LayoutKind.Sequential)] struct Startup {
        public uint size; public IntPtr reserved, desktop, title;
        public uint x,y,width,height,cols,rows,fill,flags; public ushort show, reservedSize;
        public IntPtr reservedBytes, stdin, stdout, stderr, attributes;
    }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr process,thread; public uint pid,tid; }
    [StructLayout(LayoutKind.Sequential)] struct Caps { public IntPtr sid,capabilities; public uint count,reserved; }
    [StructLayout(LayoutKind.Sequential)] struct Limits {
        public long processTime,jobTime; public uint flags; public UIntPtr minSet,maxSet; public uint processes;
        public UIntPtr affinity; public uint priority,scheduling;
        public ulong readOps,writeOps,otherOps,readBytes,writeBytes,otherBytes;
        public UIntPtr processMemory,jobMemory,peakProcess,peakJob;
    }
    [StructLayout(LayoutKind.Sequential)] struct Accounting {
        public long totalUser,totalKernel,periodUser,periodKernel;
        public uint pageFaults,totalProcesses,activeProcesses,terminatedProcesses;
    }
    [DllImport(K,SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job,int cls,out Accounting value,int size,IntPtr length);
    [StructLayout(LayoutKind.Sequential)] struct Cpu { public uint flags,rate; }
    [DllImport("userenv.dll", CharSet=CharSet.Unicode)] static extern int CreateAppContainerProfile(string name,string display,string description,IntPtr capabilities,uint count,out IntPtr sid);
    [DllImport("userenv.dll", CharSet=CharSet.Unicode)] static extern int DeleteAppContainerProfile(string name);
    [DllImport("advapi32.dll")] static extern IntPtr FreeSid(IntPtr sid);
    [DllImport(K,SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
    [DllImport(K,SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,int flags,IntPtr key,IntPtr value,IntPtr size,IntPtr prev,IntPtr ret);
    [DllImport(K)] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport(K,SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CreateProcess(string app,StringBuilder command,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref Startup startup,out ProcessInfo pi);
    [DllImport(K,SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr sa,string name);
    [DllImport(K,SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int cls,IntPtr value,int size);
    [DllImport(K,SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr p,out uint code);
    [DllImport(K)] static extern uint WaitForSingleObject(IntPtr p,uint timeout);
    [DllImport(K)] static extern bool CloseHandle(IntPtr h);
    [DllImport(K,SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,uint code);
    [DllImport(K)] static extern IntPtr GetStdHandle(int id);
    [DllImport(K)] static extern IntPtr GetCurrentProcess();
    [DllImport(K,SetLastError=true)] static extern bool DuplicateHandle(IntPtr src,IntPtr handle,IntPtr dest,out IntPtr copy,uint access,bool inherit,uint options);
    static readonly List<IntPtr> buffers=new List<IntPtr>();
    static IntPtr Memory(object value) {
        var p=Marshal.AllocHGlobal(Marshal.SizeOf(value)); buffers.Add(p); Marshal.StructureToPtr(value,p,false); return p;
    }
    static void Check(bool success,string op) { if(!success) throw new Win32Exception(Marshal.GetLastWin32Error(),op+" failed: "+Marshal.GetLastWin32Error()); }
    static void Attribute(IntPtr list,int key,IntPtr data,int length) {
        Check(UpdateProcThreadAttribute(list,0,new IntPtr(key),data,new IntPtr(length),IntPtr.Zero,IntPtr.Zero),"attribute "+key);
    }
    static void JobLimit(IntPtr job,int cls,object value) { Check(SetInformationJobObject(job,cls,Memory(value),Marshal.SizeOf(value)),"job limit "+cls); }
    static string Quote(string value) {
        var result=new StringBuilder("\""); int slashes=0;
        foreach(char c in value) {
            if(c=='\\') { slashes++; continue; }
            if(c=='"') result.Append('\\',slashes*2+1); else result.Append('\\',slashes);
            result.Append(c); slashes=0;
        }
        return result.Append('\\',slashes*2).Append('"').ToString();
    }
    static void EnsurePrivateDirectory(string directory) {
        var user=WindowsIdentity.GetCurrent().User;
        var system=new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null);
        if(!Directory.Exists(directory)) {
            var acl=new DirectorySecurity(); acl.SetAccessRuleProtection(true,false);
            foreach(var sid in new[]{user,system}) acl.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.FullControl,
                InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
            Directory.CreateDirectory(directory,acl);
        }
        if((File.GetAttributes(directory)&FileAttributes.ReparsePoint)!=0) throw new IOException("private directory is a reparse point");
        var actual=Directory.GetAccessControl(directory);
        if(!actual.AreAccessRulesProtected) throw new IOException("private ACL required");
        foreach(FileSystemAccessRule rule in actual.GetAccessRules(true,true,typeof(SecurityIdentifier))) {
            if(rule.AccessControlType==AccessControlType.Allow && !user.Equals(rule.IdentityReference) && !system.Equals(rule.IdentityReference))
                throw new IOException("unexpected principal on private directory");
        }
    }
    static int Main(string[] args) {
        string name="Multi3.Plugin."+Guid.NewGuid().ToString("N");
        IntPtr sid=IntPtr.Zero,job=IntPtr.Zero,list=IntPtr.Zero;
        var handles=new List<IntPtr>(); ProcessInfo pi=new ProcessInfo(); bool initialized=false;
        try {
            if(args.Length==2 && args[0]=="--private-dir") { EnsurePrivateDirectory(args[1]); return 0; }
            if(args.Length<5) throw new ArgumentException("stage, receipt, process limit, script arguments required");
            string stage=Path.GetFullPath(args[0]), receipt=Path.GetFullPath(args[1]);
            string temp=Path.GetFullPath(Path.GetTempPath()).TrimEnd('\\');
            if(!String.Equals(Path.GetDirectoryName(stage),temp,StringComparison.OrdinalIgnoreCase) ||
                !System.Text.RegularExpressions.Regex.IsMatch(Path.GetFileName(stage),@"^m3-sandbox-[a-f0-9]{32}$") ||
                (File.GetAttributes(stage)&FileAttributes.ReparsePoint)!=0) throw new ArgumentException("invalid staging directory");
            int max=int.Parse(args[2]); if(max!=1 && max!=2) throw new ArgumentException("invalid process limit");
            int hr=CreateAppContainerProfile(name,name,"Disposable Multi3 plugin",IntPtr.Zero,0,out sid);
            if(hr!=0) Marshal.ThrowExceptionForHR(hr);
            SecurityIdentifier identity=new SecurityIdentifier(sid);
            var acl=Directory.GetAccessControl(stage);
            acl.AddAccessRule(new FileSystemAccessRule(identity,FileSystemRights.ReadAndExecute,
                InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
            Directory.SetAccessControl(stage,acl);
            job=CreateJobObject(IntPtr.Zero,null); Check(job!=IntPtr.Zero,"CreateJobObject");
            // KILL_ON_JOB_CLOSE | ACTIVE_PROCESS | JOB_MEMORY.
            JobLimit(job,9,new Limits{flags=0x2208,processes=(uint)max,jobMemory=new UIntPtr(768u*1024*1024)});
            JobLimit(job,15,new Cpu{flags=5,rate=5000});
            int count=max==1?4:3; IntPtr size=IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero,count,0,ref size);
            list=Marshal.AllocHGlobal(size);
            Check(InitializeProcThreadAttributeList(list,count,0,ref size),"initialize attributes"); initialized=true;
            var caps=new Caps{sid=sid};
            Attribute(list,0x20009,Memory(caps),Marshal.SizeOf(caps));
            // No capabilities: projects and broker state receive no package grant.
            Attribute(list,0x2000d,Memory(job),IntPtr.Size); // atomic job assignment at creation.
            if(max==1) Attribute(list,0x2000e,Memory(1),4);
            foreach(int std in new[]{-10,-11,-12}) {
                IntPtr copy; Check(DuplicateHandle(GetCurrentProcess(),GetStdHandle(std),GetCurrentProcess(),out copy,0,true,2),"duplicate stdio"); handles.Add(copy);
            }
            IntPtr allowed=Marshal.AllocHGlobal(3*IntPtr.Size); buffers.Add(allowed);
            Marshal.Copy(handles.ToArray(),0,allowed,3); Attribute(list,0x20002,allowed,3*IntPtr.Size);
            string app=Path.Combine(stage,"node.exe");
            var command=new StringBuilder(String.Join(" ",new[]{app}.Concat(args.Skip(3)).Select(Quote)));
            var startup=new Startup{size=(uint)Marshal.SizeOf(typeof(Startup)),flags=0x100,stdin=handles[0],stdout=handles[1],stderr=handles[2],attributes=list};
            Check(CreateProcess(app,command,IntPtr.Zero,IntPtr.Zero,true,0x00080008,IntPtr.Zero,Path.Combine(stage,"project"),ref startup,out pi),"CreateProcess AppContainer");
            uint wait;
            while ((wait=WaitForSingleObject(pi.process,50))==258) {
                if(File.Exists(receipt+".cancel")) {
                    Check(TerminateJobObject(job,124),"terminate job"); break;
                }
            }
            Check(WaitForSingleObject(pi.process,5000)==0,"wait");
            uint code; Check(GetExitCodeProcess(pi.process,out code),"exit status");
            Accounting accounting;
            Check(QueryInformationJobObject(job,1,out accounting,Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero),"job accounting");
            using(var file=new StreamWriter(new FileStream(receipt,FileMode.CreateNew,FileAccess.Write,FileShare.None)))
                file.WriteLine("{\"pid\":"+pi.pid+",\"exitCode\":"+code+",\"sid\":\""+identity.Value+"\",\"processLimit\":"+max+",\"totalProcesses\":"+accounting.totalProcesses+",\"activeProcesses\":"+accounting.activeProcesses+",\"memoryMiB\":768,\"cpuPercent\":50}");
            return unchecked((int)code);
        } catch(Exception e) { Console.Error.WriteLine("SANDBOX_LAUNCH_ERROR "+e.Message); return 125; }
        finally {
            if(job!=IntPtr.Zero) CloseHandle(job);
            if(pi.process!=IntPtr.Zero) CloseHandle(pi.process); if(pi.thread!=IntPtr.Zero) CloseHandle(pi.thread);
            foreach(var h in handles) CloseHandle(h);
            if(initialized) DeleteProcThreadAttributeList(list); if(list!=IntPtr.Zero) Marshal.FreeHGlobal(list);
            foreach(var p in buffers) Marshal.FreeHGlobal(p);
            if(sid!=IntPtr.Zero) { FreeSid(sid); DeleteAppContainerProfile(name); }
        }
    }
}
