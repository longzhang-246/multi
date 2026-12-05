using System;
using System.IO;
using System.Management;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using System.Security.Principal;
using System.Security.AccessControl;
using System.Runtime.InteropServices;
using System.ComponentModel;
using System.Web.Script.Serialization;

// Operator-run provisioning only. There is no API for accepting a username, password, or command from an AI.
internal static class PrepareAccount {
    const string UserName="MultiWorkerDev";
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]struct UserInfo {
        public string name,password; public uint passwordAge,privilege;
        public string home,comment;public uint flags;public string script;
    }
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]struct Member {public string name;}
    [DllImport("Netapi32.dll",CharSet=CharSet.Unicode)]static extern int NetUserAdd(string server,int level,ref UserInfo data,out uint parameter);
    [DllImport("Netapi32.dll",CharSet=CharSet.Unicode)]static extern int NetUserGetInfo(string server,string name,int level,out IntPtr buffer);
    [DllImport("Netapi32.dll",CharSet=CharSet.Unicode)]static extern int NetUserGetLocalGroups(string server,string name,int level,int flags,out IntPtr buffer,int max,out int read,out int total);
    [DllImport("Netapi32.dll",CharSet=CharSet.Unicode)]static extern int NetLocalGroupAddMembers(string server,string group,int level,ref Member member,int total);
    [DllImport("Netapi32.dll")]static extern int NetApiBufferFree(IntPtr buffer);
    static string Alias(string sid) {
        string full=((NTAccount)new SecurityIdentifier(sid).Translate(typeof(NTAccount))).Value;
        return full.Substring(full.LastIndexOf('\\')+1);
    }
    static bool IsEligibleGuest() {
        bool guest=false,workstation=false;
        using(var query=new ManagementObjectSearcher("SELECT Manufacturer,Model,PartOfDomain FROM Win32_ComputerSystem"))
        using(var items=query.Get())foreach(ManagementObject item in items)using(item) {
            guest=Convert.ToString(item["Manufacturer"])=="Microsoft Corporation" &&
                Convert.ToString(item["Model"])=="Virtual Machine" && !Convert.ToBoolean(item["PartOfDomain"]);
        }
        using(var query=new ManagementObjectSearcher("SELECT ProductType FROM Win32_OperatingSystem"))
        using(var items=query.Get())foreach(ManagementObject item in items)using(item)workstation=Convert.ToInt32(item["ProductType"])==1;
        return guest&&workstation;
    }
    static int AccountState() {
        IntPtr buffer=IntPtr.Zero;
        try{return NetUserGetInfo(null,UserName,0,out buffer);}
        finally{if(buffer!=IntPtr.Zero)NetApiBufferFree(buffer);}
    }
    static bool VerifyOrdinaryAccount() {
        IntPtr buffer=IntPtr.Zero;
        try {
            int read,total;int status=NetUserGetLocalGroups(null,UserName,0,1,out buffer,-1,out read,out total);
            if(status!=0||read!=total)throw new Win32Exception(status);
            bool users=false;string admins=Alias("S-1-5-32-544"),ordinary=Alias("S-1-5-32-545");
            for(int i=0;i<read;i++) {
                string group=Marshal.PtrToStringUni(Marshal.ReadIntPtr(buffer,i*IntPtr.Size));
                if(String.Equals(group,admins,StringComparison.OrdinalIgnoreCase))return false;
                if(String.Equals(group,ordinary,StringComparison.OrdinalIgnoreCase))users=true;
            }
            return users;
        }finally{if(buffer!=IntPtr.Zero)NetApiBufferFree(buffer);}
    }
    static string Receipt(string status,string accountSid,string reason) {
        // Create a fresh receipt directory under Program Files to avoid elevating
        // writes through a user-controlled profile or reusing a preexisting folder.
        var programFiles=new DirectoryInfo(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles));
        for(var parent=programFiles;parent!=null;parent=parent.Parent) {
            if((parent.Attributes&FileAttributes.ReparsePoint)!=0)
                throw new IOException("Receipt path cannot contain a reparse point");
        }
        var security=new DirectorySecurity();
        security.SetAccessRuleProtection(true,false);
        foreach(string sid in new[]{"S-1-5-18","S-1-5-32-544"}) {
            security.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid),
                FileSystemRights.FullControl,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,
                PropagationFlags.None,AccessControlType.Allow));
        }
        string dir=Path.Combine(programFiles.FullName,"MultiWorker-Account-Provisioning-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir,security);
        string file=Path.Combine(dir,"receipt.json");
        var record=new {at=DateTime.UtcNow.ToString("o"),status=status,machine=Environment.MachineName,account=UserName,
            accountSid=accountSid,ordinaryAccountVerified=status=="CREATED",reason=reason,passwordSaved=false,
            existingAccountChanged=false,hostChanges=false};
        using(var output=new StreamWriter(new FileStream(file,FileMode.CreateNew,FileAccess.Write,FileShare.None),new System.Text.UTF8Encoding(false)))
            output.WriteLine(new JavaScriptSerializer().Serialize(record));
        return file;
    }
    [STAThread]static int Main(string[] args) {
        try {
            bool guest=IsEligibleGuest();
            bool admin;
            using(var identity=WindowsIdentity.GetCurrent())admin=new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
            if(args.Length==1&&args[0]=="--check-json") {
                using(var output=new StreamWriter(Console.OpenStandardOutput(),new System.Text.UTF8Encoding(false)))
                    output.WriteLine(new JavaScriptSerializer().Serialize(new {eligibleGuest=guest,administrativeToken=admin,
                        targetAccount=UserName,changesMade=false}));
                return guest?0:126;
            }
            if(args.Length>1||(args.Length==1&&args[0]!="--elevated"))return 126;
            if(!guest) {MessageBox.Show("此工具只允许在未加入域的 Hyper-V Windows 工作站虚拟机中运行。没有修改账号。","未执行");return 126;}
            if(!admin) {
                var start=new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName,"--elevated");
                start.UseShellExecute=true;start.Verb="runas";
                using(var elevated=Process.Start(start)) { elevated.WaitForExit();return elevated.ExitCode; }
            }
            int existing=AccountState();
            if(existing==0) {
                MessageBox.Show("MultiWorkerDev 已经存在。本工具不会修改账号或重置密码。\n请保留现场并确认账号归属。","没有更改现有账号");return 2;
            }
            if(existing!=2221)throw new Win32Exception(existing);
            Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
            using(var form=new Form()) {
                form.Text="Multi 虚拟机普通开发账号";form.ClientSize=new Size(510,360);form.StartPosition=FormStartPosition.CenterScreen;
                form.FormBorderStyle=FormBorderStyle.FixedDialog;form.MaximizeBox=false;form.MinimizeBox=false;
                form.BackColor=Color.White;form.Font=new Font("Microsoft YaHei UI",10);
                var title=new Label{Left=24,Top=20,Width=460,Height=60,Text="在当前虚拟机中创建普通账号 MultiWorkerDev。\n现有账号保留，新账号不加入管理员组。"};
                var passwordLabel=new Label{Left=24,Top=102,Width=140,Text="设置新账号密码"};
                var first=new TextBox{Left=175,Top=98,Width=300,UseSystemPasswordChar=true,MaxLength=127};
                var confirmLabel=new Label{Left=24,Top=150,Width=140,Text="再次输入密码"};
                var second=new TextBox{Left=175,Top=146,Width=300,UseSystemPasswordChar=true,MaxLength=127};
                var detail=new Label{Left=24,Top=200,Width=460,Height=65,Text="请设置至少 12 位密码并自行记住。\n密码只交给虚拟机 Windows，不保存到日志，也不发送到控制中心。"};
                var create=new Button{Left=240,Top=290,Width=150,Height=38,Text="创建普通开发账号"};
                var cancel=new Button{Left=400,Top=290,Width=80,Height=38,Text="取消",DialogResult=DialogResult.Cancel};
                bool created=false;
                bool completed=false;
                create.Click+=(sender,e)=>{
                    if(first.Text.Length<12||first.Text!=second.Text||first.Text.IndexOf('\0')>=0) {
                        MessageBox.Show("请设置至少 12 位密码，并确保两次输入相同。","检查密码");return;
                    }
                    if(AccountState()!=2221) {MessageBox.Show("账号状态已变化，已拒绝覆盖。","没有执行");return;}
                    create.Enabled=false;
                    string sid=null;
                    try {
                        var user=new UserInfo{name=UserName,password=first.Text,privilege=1,flags=0x0201,comment="Multi3 isolated VM development account"};
                        uint parameter;int status=NetUserAdd(null,1,ref user,out parameter);
                        user.password=null;
                        if(status!=0)throw new Win32Exception(status);
                        created=true;
                        sid=((SecurityIdentifier)new NTAccount(Environment.MachineName,UserName).Translate(typeof(SecurityIdentifier))).Value;
                        var member=new Member{name=Environment.MachineName+"\\"+UserName};
                        status=NetLocalGroupAddMembers(null,Alias("S-1-5-32-545"),3,ref member,1);
                        if(status!=0&&status!=1378)throw new Win32Exception(status);
                        if(!VerifyOrdinaryAccount())throw new InvalidOperationException("普通用户组核对未通过；保留账号供人工处理");
                        string receipt=Receipt("CREATED",sid,null);
                        completed=true;
                        MessageBox.Show("普通账号 MultiWorkerDev 已创建，已核对不属于管理员组。\n请保留原管理员账号。\n记录位置："+receipt,"创建完成");
                        form.Close();
                    }catch(Exception error) {
                        if(created) {
                            try{Receipt("PARTIAL",sid,error.Message);}catch{}
                            MessageBox.Show("账号已创建，但后续核对未完成。账号已保留，不会自动删除或重置。\n"+error.Message,"需要人工核对");form.Close();
                        }else{MessageBox.Show(error.Message,"未创建账号");create.Enabled=true;}
                    }finally{first.Clear();second.Clear();}
                };
                form.Controls.AddRange(new Control[]{title,passwordLabel,first,confirmLabel,second,detail,create,cancel});
                form.AcceptButton=create;form.CancelButton=cancel;form.ShowDialog();return completed?0:created?1:2;
            }
        }catch(Win32Exception error){if(error.NativeErrorCode==1223)return 2;MessageBox.Show(error.Message,"未完成账号准备");return 1;}
        catch(Exception error){MessageBox.Show(error.Message,"未完成账号准备");return 1;}
    }
}
