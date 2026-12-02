/**
 * A new build on the server. The deployed page knows its own version (the
 * build writes it into index.html as <meta name="armlab-version">) and asks
 * for version.json now and then: when the server has another, the page says
 * so and offers to reload. In development there is no meta and no checking.
 *
 * The CDN in front of the site keeps copies for a while, so every request
 * here carries a fresh query string: it is never served from its cache. The
 * reload does the same for the page, and the page then loads its code from
 * the new build's own folder (v/<version>/), so old and new modules never mix.
 */

export const OWN_VERSION = document.querySelector('meta[name="armlab-version"]')?.content ?? null;

const bust = () => Date.now().toString(36);

/** The server's version now, or null if it cannot be told. */
export async function serverVersion() {
  try {
    const response = await fetch(`version.json?t=${bust()}`, { cache: 'no-store' });
    if (!response.ok) return null;
    return (await response.json()).version ?? null;
  } catch {
    return null;
  }
}

/**
 * Call `onUpdate(version)` once, when the server has a build other than this
 * page's: checked a little after start, then every `every` ms while the page
 * is visible, and whenever it comes back into view.
 */
export function watchForUpdate(onUpdate, { every = 60_000, first = 15_000 } = {}) {
  if (!OWN_VERSION) return () => {};
  let told = false;
  const check = async () => {
    if (told || document.hidden) return;
    const version = await serverVersion();
    if (version && version !== OWN_VERSION && !told) {
      told = true;
      onUpdate(version);
    }
  };
  const timer = setInterval(check, every);
  const onVisible = () => !document.hidden && check();
  document.addEventListener('visibilitychange', onVisible);
  setTimeout(check, first);
  return check;
}

/** Reload past every cache: the same page with a fresh query string. */
export function reloadFresh(version = bust()) {
  const url = new URL(location.href);
  url.searchParams.set('v', version);
  location.replace(url.toString());
}
