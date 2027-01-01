import { createContext, lazy, Suspense, use, useEffect, useRef, type ReactNode } from 'react'
import type { Right } from '@shared/rights.ts'
import type { Me, Session } from '@shared/types.ts'
import { forgetAnswers, useApi } from '../lib/api.ts'
import { t, wanted } from '../lib/i18n.ts'
import { forgetJobs } from '../lib/live.ts'
import { Empty, Loading, Page, Problem } from '../ui/layout.tsx'
import { takeBrand, takeLook } from '../lib/theme.ts'
import { InvitePage, ResetPage, SecondGate, SetUpPage, SignInPage } from './door.tsx'
import { canCreate, has, isStaff } from './nav.ts'

const SecondSteps = lazy(() => import('./second.tsx').then(({ SecondSteps }) => ({ default: SecondSteps })))

const MeContext = createContext<Me | null>(null)

export function useMe(): Me {
  const me = use(MeContext)
  if (!me) throw new Error(t`Hier ist niemand angemeldet`)
  return me
}

function useOwnAnswers(session: Session | undefined) {
  const person = useRef<string | null | undefined>(undefined)
  if (!session) return
  const now = session.me?.id ?? null
  if (person.current !== undefined && person.current !== now) {
    forgetAnswers()
    forgetJobs()
  }
  person.current = now
}

function Reload() {
  useEffect(() => location.reload(), [])
  return null
}

export function SignedIn({ children }: { children: ReactNode }) {
  const session = useApi<Session>('session')
  useOwnAnswers(session.data)
  const look = session.data?.me?.look
  const brand = session.data?.brand
  useEffect(() => takeLook(look ?? null), [look])
  useEffect(() => {
    if (brand) takeBrand(brand)
  }, [brand])
  if (session.error && !session.data)
    return (
      <div className="px-6">
        <Problem error={session.error} retry={() => void session.refetch()} />
      </div>
    )
  if (!session.data)
    return (
      <div className="px-6">
        <Loading />
      </div>
    )
  if (!session.data.setUp) return <SetUpPage />
  if (location.pathname === '/passwort') return <ResetPage />
  if (!session.data.me) return location.pathname === '/einladung' ? <InvitePage /> : <SignInPage />
  if (session.data.me.language && session.data.me.language !== wanted) return <Reload />
  if (session.data.me.owes)
    return (
      <SecondGate>
        <Suspense fallback={<Loading />}>
          <SecondSteps onDone={() => void session.refetch()} />
        </Suspense>
      </SecondGate>
    )
  return (
    <MeContext key={session.data.me.id} value={session.data.me}>
      {children}
    </MeContext>
  )
}

function Closed({ title }: { title: string }) {
  return (
    <Page title={title}>
      <Empty title={t`Dafür fehlt dir das Recht`}>{t`Bitte jemanden aus der Verwaltung um Hilfe.`}</Empty>
    </Page>
  )
}

export function Only({ right, title, children }: { right: Right | 'staff'; title: string; children: ReactNode }) {
  const me = useMe()
  return (right === 'staff' ? isStaff(me) : has(me, right)) ? children : <Closed title={title} />
}

export function Creators({ title, children }: { title: string; children: ReactNode }) {
  return canCreate(useMe()) ? children : <Closed title={title} />
}

export function AdminOnly({ title, children }: { title: string; children: ReactNode }) {
  return useMe().admin ? children : <Closed title={title} />
}
