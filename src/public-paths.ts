/** URL for a file relative to the app's public directory. */
export function publicAsset(path: string): string {
  return `${import.meta.env.BASE_URL}${path}`;
}

/** Existing pack manifests store paths relative to the origin. Rebase their local pack files. */
export function importedPackAsset(url: string): string {
  return url.startsWith('/packs/') ? publicAsset(url.slice(1)) : url;
}
