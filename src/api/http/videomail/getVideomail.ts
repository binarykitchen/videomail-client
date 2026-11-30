import type { VideomailClientOptions } from "../../../types/options";
import type { VideomailThread } from "../../../types/thread";
import type { Videomail, VideomailIdentifierType } from "../../../types/Videomail";
import createApiError from "../error/createApiError";
import getFromApi from "../request/getFromApi";

// Which videomail to load: found by its alias or key, alone or with its whole thread.
interface VideomailLookup {
  identifierName: "alias" | "key";
  identifierValue: string;
  identifierType: VideomailIdentifierType;
}

async function getVideomail(lookup: VideomailLookup, options: VideomailClientOptions) {
  const { identifierName, identifierValue, identifierType } = lookup;
  const encodedIdentifier = encodeURIComponent(identifierValue);
  const url = `${options.apiUrl}/videomail/${identifierName}/${encodedIdentifier}/${identifierType}`;

  try {
    const response = await getFromApi(url, options);

    if (identifierType === "thread") {
      const thread = response.body as VideomailThread;
      return thread;
    }

    const videomail = response.body as Videomail;
    return videomail;
  } catch (exc) {
    throw createApiError(exc, options);
  }
}

export default getVideomail;
