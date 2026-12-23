import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
function cliPrefix(env=process.env,script=process.argv[1]??""){let fixed=env.OMB_CLI_PREFIX?.trim();return fixed||(env.npm_lifecycle_event==="omb"?"pnpm omb":/[\\/]_npx[\\/]/.test(script)?"npx openmausbot":"openmausbot")}function cliCommand(rest,env,script){return`${cliPrefix(env,script)} ${rest}`}export{cliPrefix,cliCommand};
