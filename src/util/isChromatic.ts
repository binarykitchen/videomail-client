const CHROMATIC_PATTERN = /\bChromatic capture\b/iu;

function isChromatic(userAgent = navigator.userAgent) {
  return CHROMATIC_PATTERN.test(userAgent);
}

export default isChromatic;
