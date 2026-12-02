// Gate popup capture before requesting injection.
export function isFixtureUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "http:" &&
      url.hostname === "127.0.0.1" &&
      !!url.port &&
      url.pathname === "/poc-01/fixture.html" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      value === url.origin + url.pathname
    );
  } catch {
    return false;
  }
}
