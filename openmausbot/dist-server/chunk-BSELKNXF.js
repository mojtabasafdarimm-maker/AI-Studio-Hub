import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
import{performance}from"node:perf_hooks";var LATE_TIMER_MS=2e3;function pausedNotStalled(intervalMs,lateMs,waitedMs){return waitedMs===null||lateMs<LATE_TIMER_MS?!1:Math.max(0,intervalMs+lateMs-waitedMs)<lateMs/2}var loopIdleMs=()=>performance.eventLoopUtilization().idle;export{LATE_TIMER_MS,pausedNotStalled,loopIdleMs};
