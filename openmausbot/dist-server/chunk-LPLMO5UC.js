import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
function releaseOnceAtExit(lease){let attempted=!1;return()=>{if(!attempted){attempted=!0;try{lease.release()}catch(error){console.error(`[data-directory] lease release failed: ${error instanceof Error?error.message:String(error)}`)}}}}export{releaseOnceAtExit};
