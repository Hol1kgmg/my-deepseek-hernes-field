// new URL(path, base) は "//evil.example" のようなパスで宛先ホストが変わるため使わない
export function retarget(source: string, origin: string): URL {
  const { pathname, search } = new URL(source);
  const url = new URL(origin);
  url.pathname = pathname;
  url.search = search;
  return url;
}
