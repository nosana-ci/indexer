import { ValidationError } from "../../errors";

// One call covers a batch of nodes or markets; the cap keeps the IN list and URL bounded.
export const MAX_ADDRESSES_PER_REQUEST = 100;

/**
 * Splits a comma-separated query parameter into addresses. Throws a
 * ValidationError unless it lists 1 to MAX_ADDRESSES_PER_REQUEST non-empty ones.
 */
export function parseAddressList(value: string, name: string): string[] {
  const addresses = value.split(",").map((address) => address.trim());
  if (addresses.includes("") || addresses.length > MAX_ADDRESSES_PER_REQUEST) {
    throw new ValidationError(
      `'${name}' must list 1 to ${MAX_ADDRESSES_PER_REQUEST} comma-separated addresses`,
    );
  }
  return addresses;
}
