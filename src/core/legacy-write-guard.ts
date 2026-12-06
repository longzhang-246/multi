import fs from 'node:fs';
import path from 'node:path';

function canonical(value: string): string {
  const full = path.resolve(value);
  try { return fs.realpathSync.native(full); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const parent=path.dirname(full);
    return parent===full?full:path.join(canonical(parent),path.basename(full));
  }
}
function overlaps(a: string,b: string): boolean {
  const relative=path.relative(a,b);
  return !relative || (!path.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..'+path.sep));
}
function gitMetadata(target:string):string|undefined {
  let folder=target;
  for (;;) {
    const marker=path.join(folder,'.git');
    const info=fs.statSync(marker,{throwIfNoEntry:false});
    if (info?.isDirectory()) return canonical(marker);
    if (info?.isFile() && info.size<=4096) {
      const pointer=/^gitdir: (.+)$/m.exec(fs.readFileSync(marker,'utf8'));
      if (pointer) {
        const admin=canonical(path.resolve(folder,pointer[1].trim()));
        const common=path.join(admin,'commondir');
        if(fs.statSync(common,{throwIfNoEntry:false})?.isFile()) return canonical(path.resolve(admin,fs.readFileSync(common,'utf8').trim()));
        return admin;
      }
    }
    const parent=path.dirname(folder);
    if(parent===folder) return;
    folder=parent;
  }
}
export function assertLegacyWrite(dataDir:string, root:string, projectId?: string): void {
  const file=path.join(dataDir,'multi3.db');
  if (!fs.existsSync(file)) return;
  const Database=require('better-sqlite3');
  const db=new Database(file,{readonly:true,fileMustExist:true});
  try {
    const target=canonical(root);
    const projects=db.prepare('SELECT id,root_path FROM projects').all() as {id:string;root_path:string}[];
    const targetGit=gitMetadata(target);
    if(projects.some(p=>{
      if (p.id===projectId) return true;
      const managed=canonical(p.root_path);
      const managedGit=targetGit && gitMetadata(managed);
      return overlaps(managed,target)||overlaps(target,managed)||Boolean(managedGit && path.relative(managedGit,targetGit!)==='');
    })) throw new Error('LEGACY_MULTI3_WRITE_DENIED');
  } finally {db.close();}
}
