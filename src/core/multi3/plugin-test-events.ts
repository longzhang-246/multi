import { DefaultSerializer, deserialize } from 'node:v8';
import fs from 'node:fs';

// Node 20's child-v8 protocol separates test events from arbitrary console text.
// Keep original bytes even if this runtime changes its framing.
export function testEvents(bytes: Buffer, eventsFile: string) {
  const serializer = new DefaultSerializer(); serializer.writeHeader();
  const header = serializer.releaseBuffer();
  let offset=0, passed=0, failed=0, skipped=0, plans=0, completed=0, top=0;
  let valid=true;
  const events: unknown[]=[];
  while (offset < bytes.length) {
    const start=bytes.indexOf(header,offset);
    if (start<0) break;
    const lengthAt=start+header.length;
    if (lengthAt+4>bytes.length) {valid=false;break;}
    const length=bytes.readUInt32BE(lengthAt);
    offset=lengthAt+4+length;
    if(length===0 || offset>bytes.length) {valid=false;break;}
    try {
      const {type,data}=deserialize(bytes.subarray(lengthAt+4,offset));
      events.push({type,data});
      if(type==='test:plan' && data.nesting===0) {plans++; if (data.count!==top) valid=false;}
      if(type==='test:complete' && data.details?.type!=='suite') completed++;
      if(type==='test:pass' || type==='test:fail') {
        if(data.nesting===0) top++;
        if(data.details?.type==='suite') continue;
        if(type==='test:fail') failed++; else if(data.skip||data.todo) skipped++; else passed++;
      }
    } catch {valid=false;break;}
  }
  fs.writeFileSync(eventsFile,events.map(e=>JSON.stringify(e)).join('\n'),{flag:'wx'});
  return {passed,failed,skipped,valid:valid && plans===1 && completed===passed+failed+skipped && passed+failed>0};
}
