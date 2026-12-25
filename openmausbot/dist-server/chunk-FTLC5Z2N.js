import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
var CITATION_MARKER_RE=/<!--omb-citation-v1:([A-Za-z0-9_-]{1,100000})-->/g,CITATION_MARKER_LINE_RE=/<!--omb-citation-v1:[A-Za-z0-9_-]+-->\n?/g;function boundedString(value,max,allowEmpty=!1){return typeof value=="string"&&value.length<=max&&(allowEmpty||value.length>0)}function isCitationAttachment(value){if(!value||typeof value!="object")return!1;let citation=value,source=citation.source;return citation.kind==="citation"&&citation.version===1&&boundedString(citation.id,200)&&boundedString(citation.
quote,12e3)&&(citation.comment===void 0||boundedString(citation.comment,4e3,!0))&&typeof citation.size=="number"&&Number.isFinite(citation.size)&&citation.size>=0&&!!source&&(source.ownerType==="bot"||source.ownerType==="group")&&boundedString(source.ownerId,200)&&boundedString(source.threadId,200)&&boundedString(source.messageId,200)&&Number.isSafeInteger(source.start)&&Number(source.start)>=0&&Number.isSafeInteger(source.end)&&Number(source.end)>=Number(source.start)&&boundedString(source.prefix,
64,!0)&&boundedString(source.suffix,64,!0)}function base64UrlDecode(value){let padded=value.replaceAll("-","+").replaceAll("_","/").padEnd(Math.ceil(value.length/4)*4,"="),binary=atob(padded);return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary,character=>character.charCodeAt(0))))}function citationFallback(citation){return`> Quoted message:
${citation.quote.split(`
`).map(line=>`> ${line}`).join(`
`)}${citation.comment?`

Comment:
${citation.comment}`:""}`}function splitTranscriptCitations(text){let citations=[],display="",cursor=0;for(let match of text.matchAll(CITATION_MARKER_RE)){if(match.index<cursor)continue;let citation;try{let decoded=base64UrlDecode(match[1]);if(!isCitationAttachment(decoded))continue;citation=decoded}catch{continue}let block=`${match[0]}
${citationFallback(citation)}`;text.startsWith(block,match.index)&&(display+=text.slice(cursor,match.index),cursor=match.index+block.length,citations.push(citation))}return{display:`${display}${text.slice(cursor)}`.trim(),citations}}function withoutCitationMarkers(text){return text.replace(CITATION_MARKER_LINE_RE,"")}export{splitTranscriptCitations,withoutCitationMarkers};
