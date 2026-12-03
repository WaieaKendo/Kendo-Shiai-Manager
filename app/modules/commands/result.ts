// What a command returns (docs/COMMANDS.md section 2): a refusal is a result, never a throw. The caller decides
// whether to show a message.
export type CommandResult={ok:true}|{ok:false,reason:string};
export const OK:CommandResult=Object.freeze({ok:true as const});
export const refuse=(reason:string):CommandResult=>({ok:false,reason});
