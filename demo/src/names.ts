export function pictureKey(path: string): string {
  const [place = '', query = ''] = path.split('?')
  const wishes = new URLSearchParams(query)
  for (const name of ['at', 'v']) wishes.delete(name)
  wishes.sort()
  return wishes.size > 0 ? `${place}?${wishes}` : place
}

export function nameIn(hash: string): string {
  const name = hash.replace(/^#/, '')
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}
