import assert from 'node:assert/strict';
import {runPluginProcess} from '../../src/core/multi3/plugin-host';

async function main(){await assert.rejects(()=>runPluginProcess('plugin.js',{}),/AUTHORIZATION_REQUIRED/);}
main().catch(e=>{console.error(e);process.exitCode=1;});
