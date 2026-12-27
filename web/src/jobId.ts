export function validJobId(id: string) {
  return (
    id.length > 0 &&
    !/^\.{1,3}$/.test(id) &&
    !id.includes("/") &&
    !id.includes(" ") &&
    !id.includes("\0")
  );
}
