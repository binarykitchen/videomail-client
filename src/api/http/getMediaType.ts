// A Content-Type may also include parameters such as a charset.
function getMediaType(headers: Headers) {
  const [mediaType = ""] = (headers.get("Content-Type") ?? "").split(";", 1);
  return mediaType.trim().toLowerCase();
}

export default getMediaType;
