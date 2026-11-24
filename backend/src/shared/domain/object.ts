/** Drops keys whose value is undefined. Needed because `exactOptionalPropertyTypes` forbids assigning undefined to optional fields. */
export function compact<T extends object>(input: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };
}
