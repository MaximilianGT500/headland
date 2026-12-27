import { ownLanguage } from '../speech.ts'

export const either = (german: string, english: string) => (ownLanguage() === 'de' ? german : english)
