// What a command returns (docs/COMMANDS.md section 2): a refusal is a result, never a throw. The caller decides
// whether to show a message.
/** @typedef {{ok:true}|{ok:false,reason:string}} CommandResult */
/** @type {CommandResult} */
export const OK=Object.freeze({ok:true});
/** @param {string} reason @returns {CommandResult} */
export const refuse=reason=>({ok:false,reason});
