import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
var MANAGED_CUSTOM_AUTH_TOOLKITS=new Set(["twitter","x"]);function managedConnectorUnavailableReason(mode,slug){return mode!=="managed"||!MANAGED_CUSTOM_AUTH_TOOLKITS.has(slug.trim().toLowerCase())?null:"Twitter/X needs your own X Developer app and Composio auth config. Use self-hosted connected apps for now."}var AUTH_CONFIG_ID=/^ac_[A-Za-z0-9_-]{4,64}$/;function managedCustomAuthReason(slug){return`${slug} needs your own OAuth app. Add your Composio project key in Settings \u2192 AI \u2192 Other service\
s; OpenMausBot then uses your ${slug} auth config from that project. Connect again.`}export{managedConnectorUnavailableReason,AUTH_CONFIG_ID,managedCustomAuthReason};
