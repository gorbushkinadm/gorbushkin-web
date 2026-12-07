const LAUNCH_DATA_PARAM = 'tgWebAppData';

// Telegram hands a Mini App its launch data in the fragment of the address it is opened at:
// `https://app.example/#tgWebAppData=<escaped>&tgWebAppVersion=...`. The value, unescaped once, is the string
// the signature was made over, with escapes of its own inside. It goes to the server as it is: a string that
// was parsed and put together again may differ from the signed one.
export function extractLaunchData(url: string) {
  let fragment: string;
  try {
    fragment = new URL(url).hash.slice(1);
  } catch {
    return undefined;
  }

  for (const part of fragment.split('&')) {
    const separatorIndex = part.indexOf('=');
    if (separatorIndex < 0 || part.slice(0, separatorIndex) !== LAUNCH_DATA_PARAM) continue;

    try {
      // Not `URLSearchParams`: it would also turn a plus into a space
      return decodeURIComponent(part.slice(separatorIndex + 1)) || undefined;
    } catch {
      return undefined;
    }
  }

  return undefined;
}
