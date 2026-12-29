import { lazy, Suspense, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ChatIcon, SparkleIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'
import { useAuth } from '@/store/auth'
import { usePremium } from '@/store/premium'
import { useUi } from '@/store/ui'

// The chat view is only loaded after Promo Premium is active, so a locked build never downloads it.
const ChatView = lazy(() => import('@/views/ChatView').then((m) => ({ default: m.ChatView })))

/**
 * Route gate for `/chat`. Chat stays locked until a valid promo code grants active Premium.
 * When Premium expires or is inactive again, the route shows the locked card with a link to
 * redeem a promo code on the Premium page.
 */
export function ChatGate() {
  const t = useT()
  const userId = useAuth((s) => s.userId)
  const guest = useAuth((s) => s.guest)
  const active = usePremium((s) => s.active)
  const reconcile = usePremium((s) => s.reconcile)

  useEffect(() => {
    reconcile()
    const timer = window.setInterval(() => reconcile(), 60000)
    return () => window.clearInterval(timer)
  }, [reconcile])

  // Guest mode (no account) must sign in first, before Premium activation or chat.
  if (!userId && guest) {
    return (
      <section
        className="mx-auto flex min-h-[55dvh] max-w-md flex-col items-center justify-center px-1 py-8 text-center"
        aria-label={t('chat.title')}
      >
        <div className="w-full min-w-0 rounded-3xl border border-white/[0.06] bg-white/[0.02] p-6 backdrop-blur-md sm:p-8">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-accent/15 text-accent">
            <ChatIcon size={20} />
          </span>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-fg">{t('chat.needSignIn.title')}</h1>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-dim">
            {t('chat.needSignIn.body')}
          </p>
          <button
            type="button"
            onClick={() => useUi.getState().openAuth()}
            className="mt-6 inline-flex min-h-11 items-center justify-center rounded-full bg-accent px-5 text-sm font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            {t('chat.signIn')}
          </button>
        </div>
      </section>
    )
  }

  if (!active) {
    return (
      <section
        className="mx-auto flex min-h-[55dvh] max-w-md flex-col items-center justify-center px-1 py-8 text-center"
        aria-label={t('chat.title')}
      >
        <div className="w-full min-w-0 rounded-3xl border border-white/[0.06] bg-white/[0.02] p-6 backdrop-blur-md sm:p-8">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-accent/15 text-accent">
            <ChatIcon size={20} />
          </span>
          <span className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-dim">
            <SparkleIcon size={12} className="text-accent" />
            {t('chat.premiumTag')}
          </span>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-fg">{t('chat.needSelfPremium.title')}</h1>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-dim">
            {t('chat.needSelfPremium.body')}
          </p>
          <Link
            to="/premium"
            className="mt-6 inline-flex min-h-11 items-center justify-center rounded-full bg-accent px-5 text-sm font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            {t('chat.goPremium')}
          </Link>
        </div>
      </section>
    )
  }

  return (
    <Suspense fallback={null}>
      <ChatView />
    </Suspense>
  )
}
