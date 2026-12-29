export function pictureKey(path: string): string {
  const [place = '', query = ''] = path.split('?')
  const wishes = new URLSearchParams(query)
  for (const name of ['at', 'v']) wishes.delete(name)
  wishes.sort()
  return wishes.size > 0 ? `${place}?${wishes}` : place
}
