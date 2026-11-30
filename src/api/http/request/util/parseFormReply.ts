// Superagent's own form parser: "+" stays a plus, and repeated keys keep the last value.
function parseFormReply(text: string) {
  const fields: Record<string, string> = {};

  for (const pair of text.split("&")) {
    const separator = pair.indexOf("=");

    if (separator === -1) {
      fields[decodeURIComponent(pair)] = "";
    } else {
      const name = decodeURIComponent(pair.slice(0, separator));
      fields[name] = decodeURIComponent(pair.slice(separator + 1));
    }
  }

  return fields;
}

export default parseFormReply;
