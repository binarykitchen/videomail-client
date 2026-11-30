// Like encodeURIComponent, but also escapes !'()*, as qs did (RFC 3986).
function encodeFormComponent(text: string) {
  return encodeURIComponent(text).replace(
    /[!'()*]/gu,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export default encodeFormComponent;
