import isVideomailCommand from "./isVideomailCommand";

/*
 * The server talks to the recorder in JSON commands, such as
 * { "command": "confirmFrame", "args": { "frame": 42 } }.
 *
 * Throws when the text isn't JSON or has no command name.
 */
function parseServerCommand(text: string) {
  const command: unknown = JSON.parse(text);

  if (!isVideomailCommand(command)) {
    throw new TypeError("The server message has no command name.");
  }

  return command;
}

export default parseServerCommand;
