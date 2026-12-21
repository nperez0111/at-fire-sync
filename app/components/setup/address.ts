// Allow wrapping after the scheme and subdomains, keeping the final two labels together.
export function addressParts(origin: string) {
  return origin.split(/(?<=:\/\/)|(?<=\.)(?=[^.]+\.)/)
}
