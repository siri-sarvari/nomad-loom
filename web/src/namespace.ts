export function validNamespace(namespace: string) {
  return /^[a-zA-Z0-9-]{1,128}$/.test(namespace);
}
