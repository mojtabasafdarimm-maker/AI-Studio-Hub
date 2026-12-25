import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
var BOT_PROFILE_LIMITS={name:100,title:200,description:4e3,voice:200,soul:24e3};function fitsOnOneLine(value){for(let i=0;i<value.length;i+=1){let code=value.charCodeAt(i);if(code<32||code>=127&&code<=159||code===8232||code===8233)return!1}return!0}export{BOT_PROFILE_LIMITS,fitsOnOneLine};
