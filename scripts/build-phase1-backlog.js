#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const backlogPath = path.join(root, 'docs', 'evidence', 'MULTI-1.0-PHASE1-BACKLOG.json');
if (fs.existsSync(backlogPath) && JSON.parse(fs.readFileSync(backlogPath, 'utf8')).gate1Freeze?.status === 'FROZEN') {
  throw new Error('The original backlog generator cannot overwrite a frozen baseline');
}
const req = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'evidence', 'MULTI-REQ-001-requirements.json'), 'utf8'));
const supplements = [
  { id:'REQ-M01-007', system:'M01', title:'完整真实项目交付与BOSS验收', source:'USER', status:'NOT_STARTED', layer:'L1', bossApproved:false },
  { id:'REQ-M01-008', system:'M01', title:'L1/L2/L3需求基线治理', source:'USER', status:'NOT_STARTED', layer:'L1', bossApproved:false },
  { id:'REQ-M03-009', system:'M03', title:'考试中心完整UI', source:'USER', status:'PARTIAL', layer:'L1', bossApproved:false },
  { id:'REQ-M03-010', system:'M03', title:'团队能力聚合', source:'USER', status:'NOT_STARTED', layer:'L1', bossApproved:false },
  { id:'REQ-M04-007', system:'M04', title:'BOSS正式岗位任命记录', source:'USER', status:'NOT_STARTED', layer:'L1', bossApproved:false },
  { id:'REQ-M05-007', system:'M05', title:'付费调用/Provider切换/重试策略', source:'USER', status:'NOT_STARTED', layer:'L1', bossApproved:false },
  { id:'REQ-M08-010', system:'M08', title:'真实项目验收证据', source:'USER', status:'NOT_STARTED', layer:'L1', bossApproved:false },
  { id:'REQ-M12-007', system:'M12', title:'安装包独立运行/升级/回滚', source:'USER', status:'PARTIAL', layer:'L1', bossApproved:false },
  { id:'REQ-M12-008', system:'M12', title:'历史版本/证据保留', source:'USER', status:'PARTIAL', layer:'L1', bossApproved:false },
  { id:'REQ-M13-006', system:'M13', title:'安装版/正式数据provenance', source:'USER', status:'UNKNOWN', layer:'L1', bossApproved:false },
];
const byId = new Map([...req.requirements, ...supplements].map((r) => [r.id, r]));
const packages = [
  { id:'WP-P1-01', name:'需求台账与L1/L2/L3治理', stage:1, system:'M01', reqIds:['REQ-M01-001','REQ-M01-002','REQ-M01-003','REQ-M01-004','REQ-M01-005','REQ-M01-006','REQ-M01-007','REQ-M01-008'], deps:[] },
  { id:'WP-P1-02', name:'项目记忆的需求引用边界', stage:1, system:'M10', reqIds:['REQ-M10-001','REQ-M10-002'], deps:['WP-P1-01'] },
  { id:'WP-P1-03', name:'重复模块/重复需求收口', stage:1, system:'M08', reqIds:['REQ-M08-009'], deps:[] },
  { id:'WP-P2-01', name:'考试、档案与能力控制', stage:2, system:'M03', reqIds:['REQ-M03-001','REQ-M03-002','REQ-M03-003','REQ-M03-004','REQ-M03-005','REQ-M03-006','REQ-M03-007','REQ-M03-008','REQ-M03-009','REQ-M03-010'], deps:['WP-P1-01'] },
  { id:'WP-P2-02', name:'组织岗位与BOSS任命', stage:2, system:'M04', reqIds:['REQ-M04-001','REQ-M04-002','REQ-M04-003','REQ-M04-004','REQ-M04-005','REQ-M04-006','REQ-M04-007'], deps:['WP-P2-01'] },
  { id:'WP-P2-03', name:'Task/Run与统一任务中心', stage:2, system:'M06', reqIds:['REQ-M06-001','REQ-M06-002','REQ-M06-003','REQ-M06-004','REQ-M06-005','REQ-M06-006'], deps:['WP-P2-04'] },
  { id:'WP-P2-04', name:'权限、日志、安全与provenance', stage:2, system:'M13', reqIds:['REQ-M13-001','REQ-M13-002','REQ-M13-003','REQ-M13-004','REQ-M13-005','REQ-M13-006'], deps:['WP-P1-01'] },
  { id:'WP-P2-05', name:'工作履历与成本', stage:2, system:'M11', reqIds:['REQ-M11-001','REQ-M11-002','REQ-M11-003','REQ-M11-004'], deps:['WP-P2-01','WP-P2-03'] },
  { id:'WP-P3-01', name:'调度、协作、交接与恢复', stage:3, system:'M05', reqIds:['REQ-M05-001','REQ-M05-002','REQ-M05-003','REQ-M05-004','REQ-M05-005','REQ-M05-006','REQ-M05-007'], deps:['WP-P2-01','WP-P2-02','WP-P2-03'] },
  { id:'WP-P3-02', name:'真实开发执行与Provider修复', stage:3, system:'M07', reqIds:['REQ-M07-001','REQ-M07-002','REQ-M07-003','REQ-M07-004','REQ-M07-005','REQ-M07-006'], deps:['WP-P2-03','WP-P2-04'] },
  { id:'WP-P3-03', name:'上下文续接与项目记忆', stage:3, system:'M10', reqIds:['REQ-M10-003','REQ-M10-004','REQ-M10-005'], deps:['WP-P2-03'] },
  { id:'WP-P3-04', name:'GPT总指挥与架构协作边界', stage:3, system:'M02', reqIds:['REQ-M02-001','REQ-M02-002','REQ-M02-003','REQ-M02-004','REQ-M02-005'], deps:['WP-P2-01','WP-P2-02','WP-P2-03'] },
  { id:'WP-P4-01', name:'Evidence与L3/L4/L5质量审查', stage:4, system:'M08', reqIds:['REQ-M08-001','REQ-M08-002','REQ-M08-003','REQ-M08-004','REQ-M08-005','REQ-M08-006','REQ-M08-007','REQ-M08-008','REQ-M08-010'], deps:['WP-P3-01','WP-P3-02'] },
  { id:'WP-P4-02', name:'实时成品预览', stage:4, system:'M09', reqIds:['REQ-M09-001','REQ-M09-002','REQ-M09-003','REQ-M09-004','REQ-M09-005'], deps:['WP-P4-01','WP-P3-02'] },
  { id:'WP-P5-01', name:'版本、发布、安装与回滚', stage:5, system:'M12', reqIds:['REQ-M12-001','REQ-M12-002','REQ-M12-003','REQ-M12-004','REQ-M12-005','REQ-M12-006','REQ-M12-007','REQ-M12-008'], deps:['WP-P4-01','WP-P4-02','WP-P1-01'] },
];
const refs = [];
for (const p of packages) for (const id of p.reqIds) refs.push({ id, packageId:p.id });
const assigned = new Map();
for (const r of refs) { if (assigned.has(r.id)) throw new Error('duplicate assignment '+r.id); assigned.set(r.id,r.packageId); }
const allIds = [...byId.keys()];
const missing = allIds.filter((id)=>!assigned.has(id));
if (missing.length) throw new Error('unmapped '+missing.join(','));
const extra = [...assigned.keys()].filter((id)=>!byId.has(id));
if (extra.length) throw new Error('unknown req '+extra.join(','));
for (const p of packages) {
  p.counts = p.reqIds.reduce((m,id)=>{const r=byId.get(id);m[r.status]=(m[r.status]||0)+1;return m;},{});
  p.openRequirements = p.reqIds.filter((id)=>['NOT_STARTED','DEFECT','UNKNOWN','DUPLICATE','PARTIAL'].includes(byId.get(id).status)).length;
}
const bossDecisions = [
  ['BOSS-001','REQ-M04-002','按真实考试结果分配岗位'],
  ['BOSS-002','REQ-M09-004','预览的成员/任务/版本/回退范围'],
  ['BOSS-003','REQ-M12-004','回滚/备份/保留历史版本口径'],
  ['BOSS-004','REQ-M01-007','完整真实项目交付/BOSS验收'],
  ['BOSS-005','REQ-M01-008','L1/L2/L3治理'],
  ['BOSS-006','REQ-M03-009','考试中心完整UI'],
  ['BOSS-007','REQ-M03-010','团队能力'],
  ['BOSS-008','REQ-M04-007','BOSS正式任命记录'],
  ['BOSS-009','REQ-M05-007','付费调用/Provider切换/重试策略'],
  ['BOSS-010','REQ-M08-010','真实项目验收证据'],
  ['BOSS-011','REQ-M12-007','安装包独立运行/升级/回滚'],
  ['BOSS-012','REQ-M12-008','历史版本/证据保留'],
  ['BOSS-013','REQ-M13-006','安装版/正式数据provenance'],
].map(([id,reqId,title])=>({id,reqId,title,status:'PENDING_BOSS'}));
const stageCounts = {};
for (const p of packages) {
  const s=String(p.stage); stageCounts[s]??={packages:0,requirements:0,openRequirements:0};
  stageCounts[s].packages++; stageCounts[s].requirements+=p.reqIds.length; stageCounts[s].openRequirements+=p.openRequirements;
}
const statusCounts = [...byId.values()].reduce((m,r)=>{m[r.status]=(m[r.status]||0)+1;return m;},{});
const data={schemaVersion:1,generatedAt:new Date().toISOString(),baselineHead:'4119f61',stage1Status:'AWAITING_BOSS',requirements:{orig:req.requirements.length,supplements:supplements.length,total:allIds.length,byStatus:statusCounts},packages,stages:stageCounts,bossDecisions,knownIssues:20,cycles:4,phase1Tasks:[{id:'P1-T01',title:'核实仓库/分支/HEAD/历史',status:'DONE'},{id:'P1-T02',title:'87需求去重/映射',status:'DONE'},{id:'P1-T03',title:'五阶段施工包',status:'DONE'},{id:'P1-T04',title:'BOSS决策清单',status:'DONE'},{id:'P1-T05',title:'JSON/依赖/唯一性校验',status:'DONE'},{id:'P1-T06',title:'BOSS确认并冻结需求',status:'BLOCKED'}]};
fs.writeFileSync(path.join(root,'docs','evidence','MULTI-1.0-PHASE1-BACKLOG.json'),JSON.stringify(data,null,2));
console.log(JSON.stringify({total:data.requirements.total,statusCounts,stageCounts,packages:packages.length,boss:bossDecisions.length,missing:missing.length},null,2));
