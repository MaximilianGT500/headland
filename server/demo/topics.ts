export type Topic = 'trouble' | 'slow' | 'fit'

const SLOW = /langsam|ruckel|slow|\blag|lent[eo]?\b|traag|woln/i
const FIT = /zusammen|together|ensemble|insieme|juntos|combin|samen|razem|pasuj/i

export const topicOf = (question: string): Topic => (SLOW.test(question) ? 'slow' : FIT.test(question) ? 'fit' : 'trouble')
