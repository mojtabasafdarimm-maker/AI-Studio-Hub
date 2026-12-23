import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
import{EXIT,HEADLESS_VERBS,HeadlessError}from"./chunk-F5NQOYAK.js";function routeCli(argv){return argv[0]==="account"?{headless:!1,argv:["login","logout","status"].includes(argv[1]??"")?argv.slice(1):["--help"]}:argv[0]==="login"&&argv.some(arg=>/^--(?:email|relay)(?:=|$)/.test(arg))?{headless:!1,argv:[...argv]}:{headless:HEADLESS_VERBS.has((argv[0]==="help"?argv[1]:argv[0])??""),argv:[...argv]}}var HEADLESS_USAGE=`Drive a running workspace (scripts, CI, other agents):
  openmausbot login [SERVER]            sign this terminal in once: MausBot shows a card to allow it (logout, whoami, use NAME, servers)
  openmausbot status                    every bot at a glance: working, waiting on you, paused, failed or idle, and its computer
  openmausbot bots delete|pause|resume|stop (BOT\u2026 | --team T | --all)   act on bots; delete asks first (--yes, --dry-run)
  openmausbot stop (BOT\u2026 | --team T | --all)   stop their work now, without pausing
  openmausbot threads list|clear|delete|archive|unarchive BOT   a bot's conversations
  openmausbot computers list|start|sleep       the bots' cloud computers
  openmausbot doctor                    check the server answers and an engine is ready
  openmausbot doctor --host             check this Linux machine can run a server (exit 7 if not)
  openmausbot doctor --data [--fix]     check (and safely repair) this computer's data folder (exit 8 if a problem is left)
  openmausbot bots | channels | models  your bots, your rooms, the engines and their models
  openmausbot run BOT "do this"         give a bot one job and wait until it and every teammate it asked are done
  openmausbot send BOT "text"           send one message and return at once
  openmausbot wait BOT                  wait on work already running
  openmausbot messages BOT              the latest messages of a conversation
  openmausbot interrupt BOT [--tree]    press Stop (--tree: and every teammate on its job)
  openmausbot export BOT --out DIR      write a job's transcripts, files and screens to DIR
  openmausbot events [--job THREAD]     the server's live events as JSON lines
  openmausbot team apply FILE           make the workspace match a team file (team export writes one)
  openmausbot engine set claude --key-env ANTHROPIC_API_KEY   give it an engine without a screen
  openmausbot connect URL --code CODE --out FILE              get a token for a workspace elsewhere
  openmausbot token create NAME --out FILE [--expires 90d]    a token for CI that ends on its date (token list, token revoke ID)
  openmausbot new-bot | new-channel | set-model | edit | mcp

  Server: --url URL (or OPENMAUSBOT_URL), --port N (or OMB_PORT), else the one you signed in to, else this computer's.
  Token: your openmausbot login, or OPENMAUSBOT_TOKEN or --token-file FILE for scripts. --json prints one JSON document;
  progress goes to stderr (--quiet drops it). Exit: 0 done, 1 failed, 2 usage, 4 needs login, 5 not allowed,
  6 busy, 7 not found. openmausbot help VERB for the details.`;function usage(prefix="openmausbot"){return USAGE.split(`
`).map(line=>line.replace(/^(\s+)openmausbot(?= )/,`$1${prefix}`)).join(`
`)}var USAGE=`openmausbot \u2014 your team of AI bots, ready in a few steps

  openmausbot                         set up once, then open your workspace
  openmausbot setup [--data-dir DIR]
  openmausbot start [the same options as serve]
  openmausbot serve [--port 8799] [--data-dir DIR] [--label NAME]
                    [--public-url https://host | --domain HOST | --tunnel | --tailscale] [--lan] [--relay]
  openmausbot pair  [--label NAME] [--phone [ios|android]] [--ttl 24h] [--public-url https://host]
  openmausbot devices [revoke ID]
  openmausbot --version
  openmausbot account login [--email you@example.com] [--relay] | logout | status
  openmausbot access list | add EMAIL [--chat-only] | remove EMAIL
  openmausbot service install [the same way-in options as serve] [--port N] [--data-dir DIR] | uninstall
                    [--sentinel]   (the health scan below, every two minutes, instead of the server)
  openmausbot sentinel [--data-dir DIR] [--out DIR] [--once] [--json]   (read-only health scan; see --help)
  openmausbot config backups | restore NAME    (dated copies of the settings file; see --help)
  openmausbot browser install [--with-deps] | status
  openmausbot fleet init --domain HOST [--operator USER] | create NAME --admin EMAIL [--member EMAIL] [--brand FILE]
                    [--anthropic-key-file FILE] [--cap USD] [--license-key KEY] [--memory 1G]
                  | list | users NAME add|remove EMAIL [--chat-only] | suspend NAME | resume NAME
                  | delete NAME --yes [--keep-data] | upgrade   (all take --dry-run)
                  | agent [--socket PATH] [--group USER]   (root; installed by init --operator)

setup   choose AI access and optional phone access; keep existing bots and chats
start   same as openmausbot: use your saved settings and open the workspace
serve   starts the server without prompts; in a terminal it prints a pairing
        code, the link to paste into the desktop app (\uFF0B \u2192 Connect to a
        server) and a QR for a phone
pair    a new pairing code for the running server, with its link and QR
        (--phone: chat and approvals only; --ttl keeps it open up to 24h,
        still single use)
devices lists paired devices; "devices revoke ID" signs one out
account login signs this machine in to an OpenMausBot account (an emailed
        code) and reserves its public address for --tunnel; with --relay it
        reserves none, for serve --relay. account logout releases that
        address and signs out. account status: the running server, the
        address others reach it at, and whether that address answers as it
access  who may sign in with an emailed code at /pair: an address or
        @domain; --chat-only gives chat and approvals without settings.
        Takes effect at once, no restart.
service keep the server running across reboots: writes a systemd unit
        (Linux) or a launchd agent (macOS) for the same serve options and
        prints the commands that install it. Run from npx, it first
        installs a copy of this version next to your data for the service.
browser install: the bots' browser engine (agent-browser, pinned) into the
        data dir, and Chrome for Testing into the user's browser cache.
        --with-deps also installs
        the Linux libraries Chrome needs (run as root once). Then run
        browser install as the user running serve, from that user's home.
        status: what the current user and data directory have.
fleet   many client workspaces on one Linux server, each its own account,
        service, data folder, brand, sign-in list and keys at NAME.HOST
        behind the system Caddy. Plans are printed unless run as root;
        --dry-run always prints. Install the package permanently first.
        init --operator USER also installs the fleet agent, a root service
        on a Unix socket only USER may open, so the workspace running as
        USER manages the others from Settings \u2192 Installations.

Ways in (pick one; --lan can join any):
--public-url you already have HTTPS in front (cloudflared, Caddy, nginx):
             the link uses that address, after checking it reaches this
             server. http:// is accepted only for a private network address.
--lan        this network only, plain http: listens on this machine's
             private addresses and answers nobody on the open internet
--tailscale  serve over your tailnet: Tailscale terminates HTTPS and the
             link uses this machine's MagicDNS name (needs Tailscale signed in
             and HTTPS certificates enabled for the tailnet); the share ends
             when serve stops
--tunnel     serve at a public https://c-\u2026 address through a
             Cloudflare tunnel: no domain, no proxy, no open port. Run
             \`openmausbot account login\` once on this machine first.
--domain     serve at https://HOST on your own domain: a pinned Caddy is
             downloaded once and run alongside the server, and gets the
             certificate itself. Point the domain's DNS at this machine and
             open ports 80 and 443.

--relay      phones only, and it can join any of the above except --tunnel:
             the MausBot phone app pairs by QR through MausBot Relay,
             end-to-end encrypted, with no address, open port or VPN. Run
             \`openmausbot account login --relay\` once on this machine first. Not on a
             machine with a tunnel address: the relay stays off there.

--no-open   do not open a browser window
--no-pair   do not print a pairing code
--local     start locally this time, ignoring saved remote-access settings

${HEADLESS_USAGE}

Install once with \`npm install -g openmausbot\`, then type \`openmausbot\`.
Or run without a global install: \`npx openmausbot\`. Node 24+ is required.
`;var TURN_VARIABLES=["OMB_ENGINE_TAG","OMB_COMMS_TOKEN","OMB_HOOK_TOKEN_FILE","OMB_HOOK_URL","OMB_HARNESS_URL","OMB_BOT_ID"];function inBotShell(env){return env.OMB_DESKTOP_PARENT==="1"||TURN_VARIABLES.some(name=>!!env[name]?.trim())}var BOT_SHELL_REFUSAL="inside a bot's shell the openmausbot command acts as that bot, so it does not sign in or use your saved sign-in",BOT_SHELL_HINT="run this in your own terminal, or ask the person to do it";import{spawnSync}from"node:child_process";import{chmodSync,existsSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync}from"node:fs";import{join}from"node:path";var KEYCHAIN_SERVICE="openmausbot-cli",NAME=/^[\w.-]{1,80}$/,runSecurity=(args,stdin)=>{let result=spawnSync("/usr/bin/security",[...args],{input:stdin,encoding:"utf8",timeout:15e3});return{status:result.status,stdout:result.stdout??""}};function cliConfigDir(env,platform=process.platform){if(env.XDG_CONFIG_HOME?.trim())return join(env.XDG_CONFIG_HOME.trim(),"openmausbot");if(platform==="win32"&&env.APPDATA?.trim())return join(env.APPDATA.trim(),"openmausbot");let home=env.HOME?.trim()||env.USERPROFILE?.
trim();return home?join(home,".config","openmausbot"):null}var quoted=value=>`"${value.replace(/["\\]/g,"\\$&")}"`,SavedServers=class{dir;platform;security;constructor(options){this.platform=options.platform??process.platform,this.dir=cliConfigDir(options.env,this.platform),this.security=options.security??runSecurity}get file(){return this.dir?join(this.dir,"servers.json"):null}read(){let file=this.file;if(!file||!existsSync(file))return{servers:{}};try{let parsed=JSON.parse(readFileSync(file,"u\
tf8"));return{...typeof parsed.current=="string"?{current:parsed.current}:{},servers:parsed.servers&&typeof parsed.servers=="object"?parsed.servers:{}}}catch{throw new HeadlessError(`${file} could not be read`,EXIT.failed,"fix or remove it, then run openmausbot login again")}}write(saved){let file=this.file;if(!file||!this.dir)throw new HeadlessError("no home folder to keep the sign-in in",EXIT.failed,"set HOME");mkdirSync(this.dir,{recursive:!0,mode:448});let temporary=`${file}.${process.pid}.t\
mp`;writeFileSync(temporary,`${JSON.stringify(saved,null,2)}
`,{mode:384}),this.platform!=="win32"&&chmodSync(temporary,384),renameSync(temporary,file)}list(){let saved=this.read();return{current:saved.current??null,servers:Object.entries(saved.servers).map(([name,server])=>({name,...server}))}}get(name){return this.read().servers[name]??null}current(){let saved=this.read(),server=saved.current?saved.servers[saved.current]:void 0;return server&&saved.current?{name:saved.current,...server}:null}at(origin){return this.list().servers.find(server=>server.url===
origin)??null}use(name){let saved=this.read();if(!saved.servers[name])throw new HeadlessError(`no saved server named "${name}"`,EXIT.notFound,"openmausbot servers lists them");this.write({...saved,current:name})}save(name,server,token){if(!NAME.test(name))throw new HeadlessError(`"${name}" is not a usable name: letters, digits, dots and dashes`,EXIT.usage);let store=this.putToken(name,token),saved=this.read();return this.write({current:name,servers:{...saved.servers,[name]:{...server,store}}}),store}forget(name){
let saved=this.read(),server=saved.servers[name];if(!server)return;this.removeToken(name,server.store);let{[name]:_gone,...rest}=saved.servers;this.write({...saved.current&&saved.current!==name?{current:saved.current}:{},servers:rest})}token(name){let server=this.get(name);if(!server)return null;if(server.store==="keychain"){let found=this.security(["find-generic-password","-s",KEYCHAIN_SERVICE,"-a",name,"-w"]);return found.status===0&&found.stdout.trim()?found.stdout.trim():null}let file=this.tokenFile(
name);try{return readFileSync(file,"utf8").trim()||null}catch{return null}}tokenFile(name){return join(this.dir,"sessions",name)}putToken(name,token){if(this.platform==="darwin"&&this.security(["-i"],`add-generic-password -U -s ${quoted(KEYCHAIN_SERVICE)} -a ${quoted(name)} -l ${quoted(`OpenMausBot CLI: ${name}`)} -w ${quoted(token)}
`).status===0)return"keychain";if(!this.dir)throw new HeadlessError("no home folder to keep the sign-in in",EXIT.failed,"set HOME");mkdirSync(join(this.dir,"sessions"),{recursive:!0,mode:448});let file=this.tokenFile(name);return rmSync(file,{force:!0}),writeFileSync(file,`${token}
`,{mode:384,flag:"wx"}),this.platform!=="win32"&&chmodSync(file,384),"file"}removeToken(name,store){store==="keychain"?this.security(["delete-generic-password","-s",KEYCHAIN_SERVICE,"-a",name]):this.dir&&rmSync(this.tokenFile(name),{force:!0})}},classicHeaders=new Map;function savedSessionHeaders(origin,env=process.env){if(inBotShell(env))return Promise.resolve({});let known=classicHeaders.get(origin);if(known)return known;let looked=(async()=>{let saved=new SavedServers({env}),server=saved.at(origin);
if(!server)return{};let token=(await fetch(`${origin}/.well-known/openmausbot/environment`,{signal:AbortSignal.timeout(3e3)}).then(response=>response.json(),()=>null))?.environmentId===server.environmentId?saved.token(server.name):null;return token?{authorization:`Bearer ${token}`}:{}})().catch(()=>({}));return classicHeaders.set(origin,looked),looked}export{routeCli,HEADLESS_USAGE,usage,inBotShell,BOT_SHELL_REFUSAL,BOT_SHELL_HINT,SavedServers,savedSessionHeaders};
