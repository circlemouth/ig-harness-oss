'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { logoutAdmin } from '@/lib/api'
import { Button } from '@cloudflare/kumo/components/button'
import { BrandMark } from '@/components/brand'
import { usePathname } from 'next/navigation'
import { useAccount } from '@/contexts/account-context'
import type { AccountWithStats } from '@/contexts/account-context'

// ─── Instagram Harness navigation (role-aware & grouped) ───

type StaffRole = 'owner' | 'admin' | 'staff'

type MenuItem = {
  href: string
  label: string
  icon: string
  minRole?: StaffRole
}

const ROLE_ORDER: Record<StaffRole, number> = {
  staff: 1,
  admin: 2,
  owner: 3,
}

const ROLE_META: Record<StaffRole, { label: string; cls: string }> = {
  owner: { label: 'オーナー', cls: 'bg-[#fdf2f6] text-[#a61e4d] border-[#f9d0e0]' },
  admin: { label: '管理者', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  staff: { label: 'スタッフ', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
}

const menuGroups: Array<{ title: string; items: MenuItem[] }> = [
  {
    title: '顧客対応',
    items: [
      { href: '/', label: 'ダッシュボード', icon: 'M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6' },
      { href: '/chats', label: 'チャット', icon: 'M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z' },
      { href: '/followers', label: 'フォロワー', icon: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z' },
      { href: '/forms', label: '予約聴取・フォーム', icon: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4' },
    ],
  },
  {
    title: '自動応答',
    items: [
      { href: '/campaigns', label: 'キャンペーン', icon: 'M13 10V3L4 14h7v7l9-11h-7z', minRole: 'admin' },
      { href: '/comment-rules', label: 'コメントルール', icon: 'M17 8h2a2 2 0 012 2v6a2 2 0 01-2 2h-2v4l-4-4H9a1.994 1.994 0 01-1.414-.586m0 0L11 14h4a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2v4l.586-.586z', minRole: 'admin' },
      { href: '/scenarios', label: 'シナリオ', icon: 'M4 6h16M4 12h10M4 18h6m10-6l-4 4 4 4', minRole: 'admin' },
    ],
  },
  {
    title: '配信・コンテンツ',
    items: [
      { href: '/broadcasts', label: '一斉配信', icon: 'M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z', minRole: 'admin' },
      { href: '/rich-messages', label: 'DMテンプレート', icon: 'M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z', minRole: 'admin' },
      { href: '/posts', label: '投稿', icon: 'M12 4v16m8-8H4', minRole: 'admin' },
      { href: '/links', label: '計測リンク', icon: 'M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1', minRole: 'admin' },
      { href: '/tags', label: 'タグ', icon: 'M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z', minRole: 'admin' },
      { href: '/images', label: '画像ギャラリー', icon: 'M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z', minRole: 'admin' },
    ],
  },
  {
    title: 'システム',
    items: [
      { href: '/connection', label: '接続状態', icon: 'M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z', minRole: 'admin' },
      { href: '/settings', label: '設定', icon: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065zM15 12a3 3 0 11-6 0 3 3 0 016 0z', minRole: 'admin' },
    ],
  },
]

const IG_COLOR = '#E1306C'
const IG_GRADIENT = 'linear-gradient(135deg, #f09433, #e6683c, #dc2743, #cc2366, #bc1888)'

function NavIcon({ d, active }: { d: string; active: boolean }) {
  return (
    <svg
      className={`w-[18px] h-[18px] shrink-0 transition-colors ${active ? 'text-[#E1306C]' : 'text-gray-400 group-hover:text-gray-600'}`}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.85} d={d} />
    </svg>
  )
}

function AccountAvatar({ account, size = 28 }: { account: AccountWithStats; size?: number }) {
  const displayName = account.displayName || account.name
  if (account.pictureUrl) {
    return (
      <img
        src={account.pictureUrl}
        alt={displayName}
        className="rounded-full object-cover shrink-0"
        style={{ width: size, height: size }}
      />
    )
  }
  const initial = displayName.replace(/^@/, '').charAt(0).toUpperCase() || '?'
  return (
    <div
      className="rounded-full flex items-center justify-center text-white font-bold shrink-0"
      style={{ width: size, height: size, background: IG_GRADIENT, fontSize: size * 0.4 }}
    >
      {initial}
    </div>
  )
}

function AccountSwitcher() {
  const { accounts, selectedAccount, selectedAccountId, setSelectedAccountId, loading } = useAccount()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  if (loading) {
    return (
      <div className="mt-3" aria-hidden="true">
        <div className="w-full h-[44px] rounded-lg bg-gray-100 animate-pulse" />
      </div>
    )
  }
  if (accounts.length === 0) return null

  const displayName = selectedAccount?.displayName || selectedAccount?.name || ''

  return (
    <div ref={ref} className="mt-3 relative">
      <Button
        onClick={() => setOpen(!open)}
        aria-label="アカウント切替"
        className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg bg-[#f9fafb] border border-gray-200 hover:bg-gray-100/80 transition-colors"
      >
        {selectedAccount && <AccountAvatar account={selectedAccount} size={26} />}
        <div className="flex-1 text-left min-w-0">
          <p className="text-[13px] font-medium text-gray-900 truncate leading-tight">{displayName}</p>
          {selectedAccount && !selectedAccount.isActive && (
            <p className="text-[10px] text-amber-700 mt-0.5">停止中</p>
          )}
        </div>
        <svg
          className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </Button>

      {open && (
        <div className="mt-1 bg-white border border-gray-200 rounded-lg shadow-md overflow-hidden z-20 relative">
          {accounts.map((account) => {
            const isSelected = account.id === selectedAccountId
            const name = account.displayName || account.name
            return (
              <Button
                key={account.id}
                onClick={() => {
                  setOpen(false)
                  if (account.id === selectedAccountId) return
                  setSelectedAccountId(account.id)
                  window.location.href = '/'
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-left transition-colors ${
                  isSelected ? 'bg-[#fdf2f6]' : 'hover:bg-gray-50'
                }`}
              >
                <AccountAvatar account={account} size={22} />
                <div className="flex-1 min-w-0">
                  <p className={`text-[13px] truncate ${isSelected ? 'font-semibold text-[#a61e4d]' : 'text-gray-800'}`}>
                    {name}
                  </p>
                  {!account.isActive && (
                    <p className="text-[10px] text-gray-500 truncate">停止中</p>
                  )}
                </div>
                {isSelected && (
                  <svg className="w-4 h-4 shrink-0" style={{ color: IG_COLOR }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                )}
              </Button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function Sidebar() {
  const pathname = usePathname()
  const [isOpen, setIsOpen] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [staffName, setStaffName] = useState<string | null>(null)
  const [staffRole, setStaffRole] = useState<StaffRole>('owner')

  useEffect(() => {
    setStaffName(sessionStorage.getItem('igh_staff_name'))
    const raw = sessionStorage.getItem('igh_staff_role')
    if (raw === 'owner' || raw === 'admin' || raw === 'staff') {
      setStaffRole(raw)
    }
  }, [])

  useEffect(() => { setIsOpen(false) }, [pathname])
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setIsOpen(false) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [])
  useEffect(() => {
    document.body.style.overflow = isOpen ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [isOpen])

  const isActive = (href: string) => href === '/' ? pathname === '/' : pathname.startsWith(href)

  const canSee = (item: MenuItem) => {
    if (!item.minRole) return true
    return ROLE_ORDER[staffRole] >= ROLE_ORDER[item.minRole]
  }

  const visibleGroups = menuGroups
    .map((group) => ({ ...group, items: group.items.filter(canSee) }))
    .filter((group) => group.items.length > 0)

  const roleBadge = ROLE_META[staffRole]

  const sidebarContent = (
    <>
      {/* Logo */}
      <div className="px-5 py-4 border-b border-gray-200">
        <div className="flex items-center gap-2.5">
          <BrandMark size={30} />
          <div>
            <p className="text-sm font-bold text-gray-900 leading-tight tracking-tight">IG Harness</p>
            <p className="text-[11px] text-gray-500">DM 顧客応対・運用管理</p>
          </div>
        </div>
        <AccountSwitcher />
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-3 overflow-y-auto calm-scroll space-y-4">
        {visibleGroups.map((group) => (
          <div key={group.title}>
            <p className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
              {group.title}
            </p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const active = isActive(item.href)
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`group relative flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors ${
                      active
                        ? 'bg-[#fdf2f6] text-[#a61e4d]'
                        : 'text-gray-600 hover:bg-gray-100/80 hover:text-gray-900'
                    }`}
                    aria-current={active ? 'page' : undefined}
                  >
                    {active && (
                      <span
                        className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[#E1306C]"
                        aria-hidden="true"
                      />
                    )}
                    <NavIcon d={item.icon} active={active} />
                    <span className="truncate">{item.label}</span>
                  </Link>
                )
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer */}
      <div className="border-t border-gray-200 bg-[#f9fafb]">
        {staffName && (
          <div className="px-4 py-2.5 border-b border-gray-200/80 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-gray-900 truncate">{staffName}</p>
              <p className="text-[10px] text-gray-500">ログイン中</p>
            </div>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${roleBadge.cls}`}>
              {roleBadge.label}
            </span>
          </div>
        )}
        <div className="px-4 py-3 space-y-2">
          <div className="flex items-center justify-between text-[11px] text-gray-400">
            <span className="tabular-nums">v{process.env.APP_VERSION || '0.0.0'}</span>
            <a
              href="https://harness-wiki.pages.dev/article/ig-harness-complete-setup-guide"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[#E1306C] transition-colors"
            >
              セットアップガイド ↗
            </a>
          </div>
          <Button
            onClick={async () => {
              try { await logoutAdmin(); window.location.href = '/login' }
              catch { setLogoutError('ログアウトできませんでした。もう一度お試しください。') }
            }}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs text-gray-600 hover:text-red-600 hover:border-red-200 hover:bg-red-50/50 transition-colors"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
            ログアウト
          </Button>
          {logoutError && <p role="alert" className="text-[11px] text-red-600">{logoutError}</p>}
        </div>
      </div>
    </>
  )

  return (
    <>
      {/* Mobile: hamburger header */}
      <div className="lg:hidden fixed top-0 left-0 right-0 z-50 bg-white border-b border-gray-200 px-4 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Button
            onClick={() => setIsOpen(!isOpen)}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-gray-100 transition-colors"
            aria-label="メニュー"
            aria-expanded={isOpen}
          >
            <svg className="w-5 h-5 text-gray-800" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              {isOpen
                ? <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                : <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              }
            </svg>
          </Button>
          <BrandMark size={26} />
          <p className="text-sm font-bold text-gray-900">IG Harness</p>
        </div>
        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${roleBadge.cls}`}>
          {roleBadge.label}
        </span>
      </div>

      {/* Mobile: overlay */}
      {isOpen && <div className="lg:hidden fixed inset-0 z-40 bg-black/40" onClick={() => setIsOpen(false)} />}

      {/* Mobile: slide-in sidebar */}
      <aside className={`lg:hidden fixed top-0 left-0 z-50 w-72 bg-white flex flex-col h-screen transform transition-transform duration-200 ease-out border-r border-gray-200 ${isOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="absolute top-3 right-3 z-10">
          <Button onClick={() => setIsOpen(false)} className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg hover:bg-gray-100" aria-label="閉じる">
            <svg className="w-5 h-5 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </Button>
        </div>
        {sidebarContent}
      </aside>

      {/* Desktop: always visible */}
      <aside className="hidden lg:flex w-64 bg-white border-r border-gray-200 flex-col h-screen sticky top-0 shrink-0">
        {sidebarContent}
      </aside>
    </>
  )
}
