import fs from 'node:fs';
import path from 'node:path';

const runtime = path.resolve(process.argv[2] || '');
const policySrc = path.resolve(process.argv[3] || '');
if (!runtime || !policySrc) throw new Error('Usage: node patch-0.1.215.mjs <openmausbotDir> <hubAccountPolicyMjs>');

const pkg = JSON.parse(fs.readFileSync(path.join(runtime, 'package.json'), 'utf8'));
if (pkg.version !== '0.1.215') throw new Error(`Expected OpenMausBot 0.1.215, got ${pkg.version}`);

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const parts = source.split(before);
  if (parts.length !== 2) throw new Error(`Anchor "${label}" matched ${parts.length - 1} times (expected 1).`);
  return source.replace(before, () => after);
}

function findSingleFile(dir, needle, label) {
  const hits = fs.readdirSync(dir)
    .filter((f) => f.endsWith('.js'))
    .filter((f) => fs.readFileSync(path.join(dir, f), 'utf8').includes(needle));
  if (hits.length !== 1) throw new Error(`Expected 1 file for "${label}", found ${hits.length}: ${hits.join(', ')}`);
  return path.join(dir, hits[0]);
}

const distServer = path.join(runtime, 'dist-server');
const distAssets = path.join(runtime, 'dist', 'assets');

// 1. dist-server/index.js
const backendPath = path.join(distServer, 'index.js');
let backend = fs.readFileSync(backendPath, 'utf8');
const guardImport = 'import { hubAccountDisabledMessage, isHubAccountAllowed } from "./hub-account-policy.mjs";';
if (!backend.startsWith(guardImport)) backend = guardImport + '\n' + backend;

backend = replaceOnce(
  backend,
  'function policyModelRefusal(instance){let engine=',
  `function policyModelRefusal(instance){
  const policyFile = process.env.AI_STUDIO_HUB_ACCOUNT_POLICY;
  if (!isHubAccountAllowed(policyFile, instance.instanceId)) return hubAccountDisabledMessage(instance.instanceId);
let engine=`,
  'account execution policy'
);

backend = replaceOnce(
  backend,
  ':named2;if(hostedModels&&!hostedModels.allows(selection4))',
  `:named2;
if (!isHubAccountAllowed(process.env.AI_STUDIO_HUB_ACCOUNT_POLICY, selection4.instanceId)) {
  return { ok: false, status: 409, error: hubAccountDisabledMessage(selection4.instanceId) };
}
if (/carbon|haiku/i.test(selection4.model) || selection4.model === "gemini-pro-orchestrator") {
  return { ok: false, status: 400, error: \`Model "\${selection4.model}" is disabled.\` };
}
if(hostedModels&&!hostedModels.allows(selection4))`,
  'account selection policy'
);

backend = replaceOnce(
  backend,
  'function turnLimitScope(event,flags,cause){return signedOutStop(event.stopReason,cause)?"signed-out":flags?.limit??(event.stopReason!=="tool_error"&&classifyError({text:cause??""}).reason==="quota"?"engine":void 0)}',
  `function turnLimitScope(event, flags, cause) {
  if (signedOutStop(event.stopReason, cause)) return "signed-out";
  if (flags?.limit) return flags.limit;
  if (event.stopReason === "tool_error") return;
  const text = cause ?? "";
  const reason = classifyError({ text }).reason;
  if (reason === "quota") return "engine";
  if (["overloaded", "rate_limited", "request_too_large"].includes(reason) ||
      event.stopReason === "max_tokens" ||
      /\\bno capacity\\b|\\boverloaded\\b|\\bcontext.?length\\b|\\btoo many tokens\\b|\\bprompt is too long\\b|\\btoken limit\\b|\\bexceeds the maximum number of tokens\\b|\\bresource_exhausted\\b/i.test(text)) return "model";
}`,
  'model failover classification'
);

backend = replaceOnce(
  backend,
  'bot&&!replayed&&limitTakeover.noteRuntimeEvent(bot.id,',
  `if (bot && !replayed && (event.type === "turn.started" || quickFallback.routedModel(event.threadId) !== undefined)) {
  const task = store.taskByThread(bot.id, event.threadId);
  const selection = runningTurnEngines.get(event.threadId) ?? task?.modelSelection ?? bot.modelSelection;
  const model = quickFallback.routedModel(event.threadId) ?? task?.modelSelection?.model ?? bot.modelSelection.model;
  if (task && (task.runningModel?.instanceId !== selection.instanceId || task.runningModel?.model !== model)) {
    store.patchTask(bot.id, event.threadId, { runningModel: { instanceId: selection.instanceId, model } });
  }
}
bot&&!replayed&&limitTakeover.noteRuntimeEvent(bot.id,`,
  'active model reporting'
);

backend = replaceOnce(
  backend,
  'store.patchTask(bot.id,event.threadId,{lastContextModel:Number.isFinite',
  'store.patchTask(bot.id,event.threadId,{runningModel:void 0,lastContextModel:Number.isFinite',
  'active model cleanup'
);

// 2. Wire/task serialization chunk
const wirePath = findSingleFile(distServer, 'contextFloor:_contextFloor', 'wire chunk');
let wire = fs.readFileSync(wirePath, 'utf8');
wire = replaceOnce(
  wire,
  'contextFloor:_contextFloor,lastContextModel:_lastContextModel,surfaceSource,askedAt:_askedAt,...stored}=task,wire={...stored,modelSelection:structuredClone(task.modelSelection??botModel)',
  'contextFloor:_contextFloor,lastContextModel,surfaceSource,askedAt:_askedAt,...stored}=task,wire={...stored,lastContextModel,modelSelection:structuredClone(task.modelSelection??botModel)',
  'task model serialization'
);
wire = replaceOnce(
  wire,
  '"lastContextModel","usage","setupRequest"',
  '"lastContextModel","runningModel","usage","setupRequest"',
  'active model persistence'
);

// 3. Model catalog chunk (exclude Claude Haiku & Gemini Carbon/Hydrogen/generic Orchestrator)
const catPath = findSingleFile(distServer, 'function catalogFromAntigravityConfigOptions', 'catalog chunk');
let cat = fs.readFileSync(catPath, 'utf8');
cat = replaceOnce(
  cat,
  'function engineCatalogFrom(manifest,engine){let section2=manifest.engines[engine];if(!section2)return null;let current=section2.models.filter(model=>model.status==="current")',
  'function engineCatalogFrom(manifest,engine){let section2=manifest.engines[engine];if(!section2)return null;let current=section2.models.filter(model=>model.status==="current"&&!/haiku|carbon/i.test(`${model.id} ${model.name}`))',
  'engine catalog haiku/carbon filter'
);
cat = replaceOnce(
  cat,
  'options=modelOptions(model?.options);if(!options.length)return null;let current=typeof model?.currentValue=="string"?model.currentValue:""',
  'options=modelOptions(model?.options).filter(option2=>!/carbon|hydrogen/i.test(`${option2.id} ${option2.label}`)&&option2.id!=="gemini-pro-orchestrator");if(!options.length)return null;let rawCurrent=typeof model?.currentValue=="string"?model.currentValue:"",current=!/carbon|hydrogen/i.test(rawCurrent)&&rawCurrent!=="gemini-pro-orchestrator"&&options.some(option2=>option2.id===rawCurrent)?rawCurrent:""',
  'antigravity catalog carbon/hydrogen filter'
);

cat = replaceOnce(
  cat,
  'return{default:official2.default,options}}var HOOK_HELPER_PATH=',
  'options=options.filter(option2=>!/haiku|carbon/i.test(`${option2.id} ${option2.label}`));return{default:official2.default,options}}var HOOK_HELPER_PATH=',
  'claude catalog extras haiku/carbon filter'
);
cat = replaceOnce(
  cat,
  'let label2=typeof row.displayName=="string"&&row.displayName.trim()!==""?row.displayName.trim():id;options.push({id,label:label2,custom:!0})}',
  'let label2=typeof row.displayName=="string"&&row.displayName.trim()!==""?row.displayName.trim():id;if(/haiku|carbon/i.test(`${id} ${resolved2} ${label2}`))continue;options.push({id,label:label2,custom:!0})}',
  'claude account models haiku/carbon filter'
);
// 4. Windows taskkill timeout fallback in procs chunk
const procsPath = findSingleFile(distServer, 'async function stopCliTree', 'procs chunk');
let procs = fs.readFileSync(procsPath, 'utf8');
procs = replaceOnce(
  procs,
  'execFile3("taskkill",["/PID",String(pid),"/T","/F"],{windowsHide:!0},',
  'execFile3("taskkill",["/PID",String(pid),"/T","/F"],{windowsHide:!0,timeout:Math.max(1e3,timeoutMs)},',
  'windows taskkill timeout'
);

// 5. Frontend LiveDesktop touch tap & drain batching
const browserPath = findSingleFile(distAssets, 'async drain()', 'LiveDesktop asset');
let browser = fs.readFileSync(browserPath, 'utf8');
browser = replaceOnce(
  browser,
  'l.push({...p}),T()},async drain()',
  'l.push({...p});if(l.length===1&&!f)queueMicrotask(T)},async drain()',
  'browser input batching'
);
browser = replaceOnce(
  browser,
  'S({type:"mouse",action:"move",...B,button:"none",buttons:0,clickCount:0}),S({type:"mouse",action:"down",...B',
  'S({type:"mouse",action:"down",...B',
  'fast touch tap'
);

fs.copyFileSync(policySrc, path.join(distServer, 'hub-account-policy.mjs'));
for (const [file, body] of [
  [backendPath, backend],
  [wirePath, wire],
  [catPath, cat],
  [procsPath, procs],
  [browserPath, browser],
]) {
  fs.writeFileSync(file, body, 'utf8');
}
console.log(`Patched OpenMausBot ${pkg.version} cleanly:`, {
  wire: path.basename(wirePath),
  catalog: path.basename(catPath),
  procs: path.basename(procsPath),
  liveDesktop: path.basename(browserPath),
});


