import assert from 'node:assert/strict';
import {fixture} from './plugin-fixture';
import {PluginExamService} from '../../src/core/multi3/plugin-exams';
import {catalog} from '../../src/core/multi3/plugin-catalog';
async function main(){const f=fixture('exam',['file-tool']);const ex=new PluginExamService(f.db),entry=catalog('file-tool').entry;assert.throws(()=>ex.run('file-tool',entry,[{name:'fake',passed:true}]),/CALLER_EXAM_RESULT_DENIED/);ex.assertQualified('file-tool',entry);f.registry.disable('file-tool');f.registry.enable('file-tool');assert.throws(()=>ex.assertQualified('file-tool',entry),/RE_EXAM/);f.db.close();}
main().catch(e=>{console.error(e);process.exitCode=1;});
