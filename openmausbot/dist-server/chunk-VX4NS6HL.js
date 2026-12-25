import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
import{renameWithRetry}from"./chunk-UIZ3BIDQ.js";import{existsSync as existsSync2,readFileSync}from"node:fs";import{join as join2}from"node:path";import{DatabaseSync as DatabaseSync2}from"node:sqlite";import{chmodSync,closeSync,existsSync,openSync,rmSync}from"node:fs";import{join}from"node:path";import{DatabaseSync}from"node:sqlite";var REGISTRY_DB="registry.db",REGISTRY_DB_FILES=[REGISTRY_DB,`${REGISTRY_DB}-wal`,`${REGISTRY_DB}-shm`,`${REGISTRY_DB}-journal`],REGISTRY_DB_SIDECARS=[`${REGISTRY_DB}-wal`,`${REGISTRY_DB}-shm`,`${REGISTRY_DB}-journal`],REGISTRY_DB_VERSION=2,PRAGMAS=`
  PRAGMA busy_timeout = 100;
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA fullfsync = ON;
  PRAGMA checkpoint_fullfsync = ON;
  PRAGMA journal_size_limit = 16777216;
  PRAGMA wal_autocheckpoint = 0;
`,SCHEMA=`
  CREATE TABLE IF NOT EXISTS threads (
    thread_id   TEXT PRIMARY KEY,
    owner_kind  TEXT NOT NULL CHECK (owner_kind IN ('bot', 'group')),
    owner_id    TEXT NOT NULL,
    seq         INTEGER NOT NULL,
    record      TEXT NOT NULL CHECK (json_valid(record)),
    routine_run_id TEXT GENERATED ALWAYS AS (json_extract(record, '$.routineRunId')) VIRTUAL,
    order_at     GENERATED ALWAYS AS (coalesce(json_extract(record, '$.lastThreadOrderAt'), json_extract(record, '$.createdAt'), 0)) VIRTUAL,
    archived_at  GENERATED ALWAYS AS (json_extract(record, '$.archivedAt')) VIRTUAL,
    closed_at    GENERATED ALWAYS AS (coalesce(json_extract(record, '$.closedAt'), json_extract(record, '$.closedBy.at'))) VIRTUAL,
    deleted_at   GENERATED ALWAYS AS (json_extract(record, '$.deletedAt')) VIRTUAL,
    pinned       GENERATED ALWAYS AS (json_extract(record, '$.pinned') IS 1) VIRTUAL,
    opened_by    GENERATED ALWAYS AS (json_extract(record, '$.openedBy.threadId')) VIRTUAL,
    creation_key GENERATED ALWAYS AS (json_extract(record, '$.creationKey')) VIRTUAL
  );
  CREATE INDEX IF NOT EXISTS threads_owner ON threads(owner_kind, owner_id, seq);
  CREATE INDEX IF NOT EXISTS threads_routine_run ON threads(routine_run_id) WHERE routine_run_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS threads_list ON threads(owner_kind, owner_id, order_at DESC, seq)
    WHERE deleted_at IS NULL AND archived_at IS NULL AND routine_run_id IS NULL;
  CREATE INDEX IF NOT EXISTS threads_opened_by ON threads(opened_by) WHERE opened_by IS NOT NULL;
  CREATE INDEX IF NOT EXISTS threads_creation_key ON threads(owner_kind, owner_id, creation_key) WHERE creation_key IS NOT NULL;
  CREATE TABLE IF NOT EXISTS registry_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS tombstones (
    kind TEXT NOT NULL CHECK (kind IN ('bot', 'group', 'thread', 'orphan')),
    id   TEXT NOT NULL,
    at   INTEGER NOT NULL,
    PRIMARY KEY (kind, id)
  );
`,RegistryDbVersionError=class extends Error{version;constructor(version){super(`registry.db has schema version ${version}, newer than this release's ${REGISTRY_DB_VERSION}; thread rows stay off and the file is left alone`),this.version=version}},registryDbPath=dataDir=>join(dataDir,REGISTRY_DB);function openRegistryDb(dataDir){let file=registryDbPath(dataDir);closeSync(openSync(file,"a",384));try{chmodSync(file,384)}catch{}let db=new DatabaseSync(file);try{db.exec(PRAGMAS);let version=Number(db.
prepare("PRAGMA user_version").get().user_version);if(version>REGISTRY_DB_VERSION)throw new RegistryDbVersionError(version);if(version<REGISTRY_DB_VERSION){if(version===1){let state=folderState(dataDir);if(state.flipped||!state.files.parsed)throw new Error(state.flipped?`refusing version-1 registry.db upgrade on flipped folder (${state.reason??"flipped"})`:"refusing version-1 registry.db upgrade while registry JSON files are unreadable")}db.exec("BEGIN IMMEDIATE");try{version===1&&(db.exec("DROP\
 TABLE IF EXISTS threads"),db.exec("DELETE FROM registry_meta WHERE key IN ('backfill', 'identity.bots', 'identity.groups')")),db.exec(SCHEMA),db.exec(`PRAGMA user_version = ${REGISTRY_DB_VERSION}`),db.exec("COMMIT")}catch(error){try{db.exec("ROLLBACK")}catch{}throw error}}return db}catch(error){try{db.close()}catch{}throw error}}function quickCheck(db){let row=db.prepare("PRAGMA quick_check(1)").get();return String(row?Object.values(row)[0]:"no answer")}function removeRegistryDb(dataDir){for(let name of REGISTRY_DB_FILES)
rmSync(join(dataDir,name),{force:!0})}function moveDamagedRegistryDb(dataDir,now=Date.now){let file=registryDbPath(dataDir),moved=null;if(existsSync(file)){let stamp=Math.floor(now()),dest=join(dataDir,`${REGISTRY_DB}.damaged-${stamp}`);for(let i=1;existsSync(dest);i++)dest=join(dataDir,`${REGISTRY_DB}.damaged-${stamp}-${i}`);renameWithRetry(file,dest),moved=dest}for(let name of REGISTRY_DB_SIDECARS)rmSync(join(dataDir,name),{force:!0});return moved}function damagedDatabase(error){let code=Number(
error?.errcode);return Number.isInteger(code)?[11,26].includes(code&255):/file is not a database|database disk image is malformed/.test(error instanceof Error?error.message:String(error))}function sqliteReason(error){let errstr=error?.errstr,code=error?.code;return[typeof code=="string"?code:"",typeof errstr=="string"?errstr:error instanceof Error?error.message:String(error)].filter(Boolean).join(": ")}function inspectRegistryDb(dataDir){let file=registryDbPath(dataDir);if(!existsSync2(file))return{kind:"missing"};let db=null;try{db=new DatabaseSync2(file,{readOnly:!0,timeout:100});let version=Number(db.prepare("PRAGMA user_version").get().user_version),layout=null;if(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'registry_meta'").get()){let row=db.prepare("SELECT value FROM registry_meta WHERE key = 'layout'").get();if(typeof row?.value=="string")try{let decoded=JSON.
parse(row.value);layout=typeof decoded=="string"?decoded:row.value}catch{layout=row.value}}return{kind:"ok",version,layout}}catch(error){return{kind:"unreadable",reason:error instanceof Error?error.message:String(error)}}finally{try{db?.close()}catch{}}}function inspectRegistryFiles(dataDir){let anyFileExists=!1,parsed=!0,hasThreadsIn=!1,allInline=!0;for(let[name,kind]of[["bots.json","bot"],["groups.json","group"]]){let file=join2(dataDir,name);if(!existsSync2(file))continue;anyFileExists=!0;let raw;
try{raw=JSON.parse(readFileSync(file,"utf8"))}catch{parsed=!1,allInline=!1;continue}if(!Array.isArray(raw)){parsed=!1,allInline=!1;continue}for(let item of raw){if(!item||typeof item!="object")continue;let record=item,threadsIn=record.threadsIn;threadsIn&&typeof threadsIn=="object"&&typeof threadsIn.generation=="number"&&(hasThreadsIn=!0),!(kind==="group"&&record.dm===!0)&&!Array.isArray(record.tasks)&&(allInline=!1)}}return{anyFileExists,parsed,hasThreadsIn,allInline}}function folderState(dataDir){
let db=inspectRegistryDb(dataDir),files=inspectRegistryFiles(dataDir);return db.kind==="ok"&&db.layout!==null&&db.layout!=="json"?{flipped:!0,reason:`registry.db has layout "${db.layout}"`,db,files}:files.hasThreadsIn?{flipped:!0,reason:"registry records carry threadsIn",db,files}:db.kind==="ok"&&db.version===3?{flipped:!0,reason:`registry.db has schema version ${db.version}`,db,files}:{flipped:!1,db,files}}function mayDiscardRows(dataDir){let state=folderState(dataDir);return state.flipped?!1:state.
db.kind==="ok"?state.db.version<=REGISTRY_DB_VERSION&&(state.db.layout===null||state.db.layout==="json"):state.files.anyFileExists?state.files.parsed&&!state.files.hasThreadsIn&&state.files.allInline:!0}export{inspectRegistryDb,inspectRegistryFiles,folderState,mayDiscardRows,REGISTRY_DB,REGISTRY_DB_VERSION,RegistryDbVersionError,registryDbPath,openRegistryDb,quickCheck,removeRegistryDb,moveDamagedRegistryDb,damagedDatabase,sqliteReason};
