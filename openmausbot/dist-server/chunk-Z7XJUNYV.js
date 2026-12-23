import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
function readStdioLines(input,onLine,onClose){let decoder=new TextDecoder("utf-8",{ignoreBOM:!0}),rest="",scanned=0,open=!0,deliver=line=>onLine(line.endsWith("\r")?line.slice(0,-1):line),take=text=>{rest+=text;for(let newline=rest.indexOf(`
`,scanned);open&&newline!==-1;newline=rest.indexOf(`
`)){let line=rest.slice(0,newline);rest=rest.slice(newline+1),scanned=0,deliver(line)}scanned=rest.length},onData=chunk=>take(typeof chunk=="string"?chunk:decoder.decode(chunk,{stream:!0})),onEnd=()=>{take(decoder.decode()),open&&rest&&deliver(rest),close()};function close(){open&&(open=!1,rest="",input.off("data",onData),input.off("end",onEnd),input.pause(),onClose?.())}return input.on("data",onData),input.on("end",onEnd),{close}}export{readStdioLines};
