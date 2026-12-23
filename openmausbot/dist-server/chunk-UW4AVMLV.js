import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
var DataFailure=class extends Error{error;constructor(error){super(error.message),this.name="DataFailure",this.error=error}};export{DataFailure};
