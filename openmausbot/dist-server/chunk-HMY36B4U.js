import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
function offeredEffortLevels(instance,model){return(model?instance?.models?.options?.find(candidate=>candidate.id===model):void 0)?.effortLevels??instance?.capabilities?.effortLevels??instance?.adapter?.capabilities?.effortLevels??[]}export{offeredEffortLevels};
