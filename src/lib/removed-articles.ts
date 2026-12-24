// The articles inherited from GitDiagram lived at /compare/{tool} and
// /guides/{slug} and were removed. GitHub reserves both names, so these
// addresses are never /{owner}/{repo}: they answer 404 instead.
export function isRemovedArticlePath(pathname: string): boolean {
  return /^\/(?:compare|guides)\//i.test(pathname);
}
