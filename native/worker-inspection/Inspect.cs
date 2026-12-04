using System;
using System.IO;
using System.Management;
using System.Collections.Generic;
using System.Security.Principal;
using System.Web.Script.Serialization;
using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Win32;

// Read-only, fixed Windows API queries. It changes no account, registry, firewall, sharing, or ACL setting.
internal static class WorkerInspection {
    [DllImport("Netapi32.dll",CharSet=CharSet.Unicode)]
    static extern int NetUserGetLocalGroups(string server,string user,int level,int flags,out IntPtr buffer,int maxBytes,out int read,out int total);
    [DllImport("Netapi32.dll")]static extern int NetApiBufferFree(IntPtr buffer);
    static bool? AccountAdministratorMembership(string account) {
        // A filtered/restricted token alone does not prove that the underlying account is non-admin.
        // https://learn.microsoft.com/windows/win32/api/lmaccess/nf-lmaccess-netusergetlocalgroups
        IntPtr buffer=IntPtr.Zero;
        try {
            int slash=account.IndexOf('\\');
            if(slash<1 || !String.Equals(account.Substring(0,slash),Environment.MachineName,StringComparison.OrdinalIgnoreCase))return null;
            string localUser=account.Substring(slash+1);
            int read,total;
            int status=NetUserGetLocalGroups(null,localUser,0,1,out buffer,-1,out read,out total);
            if(status!=0 || read!=total)return null;
            var admin=(NTAccount)new SecurityIdentifier("S-1-5-32-544").Translate(typeof(NTAccount));
            string adminName=admin.Value.Substring(admin.Value.LastIndexOf('\\')+1);
            for(int index=0;index<read;index++) {
                string group=Marshal.PtrToStringUni(Marshal.ReadIntPtr(buffer,index*IntPtr.Size));
                if(String.Equals(group,adminName,StringComparison.OrdinalIgnoreCase))return true;
            }
            return false;
        }catch{return null;}
        finally{if(buffer!=IntPtr.Zero)NetApiBufferFree(buffer);}
    }
    static object Query(string scope,string query,string[] fields) {
        try {
            var rows=new List<Dictionary<string,object>>();
            using(var search=new ManagementObjectSearcher(scope,query))
            using(var items=search.Get())foreach(ManagementObject item in items)using(item) {
                var row=new Dictionary<string,object>();
                foreach(var field in fields)row[field]=item[field];
                rows.Add(row);
            }
            return rows;
        }catch(Exception error){return new {status="UNKNOWN",reason=error.Message};}
    }
    static object Firewall() {
        object policy=null;
        try {
            var type=Type.GetTypeFromProgID("HNetCfg.FwPolicy2");
            policy=Activator.CreateInstance(type);
            var profiles=new List<object>();
            foreach(int profile in new[]{1,2,4})profiles.Add(new {
                profileMask=profile,
                enabled=type.InvokeMember("FirewallEnabled",BindingFlags.GetProperty,null,policy,new object[]{profile}),
                defaultOutboundActionRaw=type.InvokeMember("DefaultOutboundAction",BindingFlags.GetProperty,null,policy,new object[]{profile})
            });
            return new {source="Windows Firewall COM API",profiles=profiles,
                isolation="UNPROVEN: enabled firewall or a default action alone does not prove task network isolation"};
        }catch(Exception error){return new {status="UNKNOWN",reason=error.Message};}
        finally{if(policy!=null&&Marshal.IsComObject(policy))Marshal.FinalReleaseComObject(policy);}
    }
    static int Main(string[] args) {
        try {
            Console.OutputEncoding=new System.Text.UTF8Encoding(false);
            if(args.Length!=1 || (args[0]!="--inspect"&&args[0]!="--require-execution-identity"))return 126;
            string manufacturer=null,model=null;
            using(var search=new ManagementObjectSearcher("SELECT Manufacturer,Model FROM Win32_ComputerSystem"))
            using(var items=search.Get())foreach(ManagementObject item in items)using(item) {
                manufacturer=Convert.ToString(item["Manufacturer"]);model=Convert.ToString(item["Model"]);
            }
            bool hyperVGuest=manufacturer=="Microsoft Corporation"&&model=="Virtual Machine";
            bool administratorGroup=false,elevated=false,system=false;
            bool? accountAdministrator=null;
            using(var identity=WindowsIdentity.GetCurrent()) {
                elevated=new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
                system=identity.IsSystem;
                accountAdministrator=AccountAdministratorMembership(identity.Name);
                foreach(var group in identity.Groups)if(group.Value=="S-1-5-32-544")administratorGroup=true;
            }
            var drives=new List<object>();
            foreach(var drive in DriveInfo.GetDrives())drives.Add(new {name=drive.Name,type=drive.DriveType.ToString()});
            object secureBoot=null;
            using(var key=Registry.LocalMachine.OpenSubKey("SYSTEM\\CurrentControlSet\\Control\\SecureBoot\\State"))
                if(key!=null)secureBoot=key.GetValue("UEFISecureBootEnabled");
            bool identityEligible=hyperVGuest&&accountAdministrator==false&&!administratorGroup&&!elevated&&!system;
            var report=new {
                schemaVersion=1,collectedAt=DateTime.UtcNow.ToString("o"),
                machine=new {manufacturer=manufacturer,model=model,isHyperVGuest=hyperVGuest},
                executionIdentity=new {administratorGroupPresent=administratorGroup,elevatedAdministrator=elevated,isSystem=system,
                    accountAdministratorMembership=accountAdministrator,
                    standardGuestIdentityEligible=identityEligible},
                operatingSystem=Query("root\\cimv2","SELECT Caption,Version,BuildNumber FROM Win32_OperatingSystem",new[]{"Caption","Version","BuildNumber"}),
                network=Query("root\\cimv2","SELECT Description,IPAddress,DefaultIPGateway FROM Win32_NetworkAdapterConfiguration WHERE IPEnabled=True",
                    new[]{"Description","IPAddress","DefaultIPGateway"}),
                defender=Query("root\\Microsoft\\Windows\\Defender","SELECT AMServiceEnabled,AntivirusEnabled,RealTimeProtectionEnabled FROM MSFT_MpComputerStatus",
                    new[]{"AMServiceEnabled","AntivirusEnabled","RealTimeProtectionEnabled"}),
                visibleDrives=drives,secureBootRegistryDword=secureBoot,firewall=Firewall(),
                fileIsolation="UNPROVEN",networkIsolation="UNPROVEN",clipboardIsolation="UNPROVEN",
                executionAuthorization="NOT_GRANTED: identity facts alone never authorize a task"
            };
            Console.WriteLine(new JavaScriptSerializer().Serialize(report));
            return args[0]=="--require-execution-identity"&&!identityEligible ? 126 : 0;
        }catch(Exception error) {
            Console.WriteLine(new JavaScriptSerializer().Serialize(new {status="UNKNOWN",reason=error.Message,executionAuthorization="DENIED"}));
            return 126;
        }
    }
}
