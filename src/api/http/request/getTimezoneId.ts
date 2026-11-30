// The user's time zone, sent with API requests in the Timezone-Id header.
function getTimezoneId() {
  return window.Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export default getTimezoneId;
