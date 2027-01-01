export const leftOf = <T extends object>(now: T, sent: T): T =>
  Object.fromEntries(Object.entries(now).filter(([key, value]) => value !== sent[key as keyof T])) as T
