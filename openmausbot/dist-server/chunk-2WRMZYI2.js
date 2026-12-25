import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
function harnessMcpTokenEnv(kind){return`OMB_MCP_TOKEN_${kind.toUpperCase()}`}export{harnessMcpTokenEnv};
