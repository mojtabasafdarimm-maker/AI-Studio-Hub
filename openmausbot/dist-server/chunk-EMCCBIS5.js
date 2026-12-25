import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
var NO_PASSKEY_AUTHENTICATOR={protocol:"ctap2",ctap2Version:"ctap2_1",transport:"internal",hasResidentKey:!0,hasUserVerification:!0,isUserVerified:!1,automaticPresenceSimulation:!0},NO_PASSKEY_COMMANDS=[["WebAuthn.enable",{enableUI:!1}],["WebAuthn.addVirtualAuthenticator",{options:NO_PASSKEY_AUTHENTICATOR}]];export{NO_PASSKEY_COMMANDS};
