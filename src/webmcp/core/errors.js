// @ts-check
// The error a tool fails with on purpose (#667). Its message is meant for the agent, so the core
// gives it back as the tool's result and does not log it; any other error is a bug, and is logged.

export class ToolError extends Error {}

/**
 * Fails with a message for the agent
 * @param {string} message
 * @returns {never}
 */
export const fail = message => { throw new ToolError(message); };
