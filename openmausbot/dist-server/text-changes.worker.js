import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
import{changeList,compareTexts}from"./chunk-6O2SEKPE.js";import"./chunk-4ZPZTLNQ.js";import{parentPort}from"node:worker_threads";parentPort.once("message",request=>{try{let result=compareTexts(request.original,request.edited);parentPort.postMessage(result.ok?{list:changeList(result)}:{reason:result.reason})}catch{parentPort.postMessage({reason:"failed"})}});
