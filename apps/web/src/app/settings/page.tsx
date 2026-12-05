'use client'

import { useEffect, useState } from 'react'
import Header from '@/components/layout/header'
import IgAccountsSection from '@/components/settings/ig-accounts-section'
import MessengerProfileSection from '@/components/settings/messenger-profile-section'
import DeliverySafetySection from '@/components/settings/delivery-safety-section'
import CommentModerationSection from '@/components/settings/comment-moderation-section'
import LineConnectionsSection from '@/components/settings/line-connections-section'
import TeamAndDataSection from '@/components/settings/team-and-data-section'

type SettingsTabId =
  | 'accounts'
  | 'messenger-profile'
  | 'delivery-safety'
  | 'moderation'
  | 'line-connections'
  | 'team-data'

const TABS: Array<{
  id: SettingsTabId
  label: string
  sub: string
  ownerBadge?: boolean
}> = [
  { id: 'accounts', label: 'Instagram アカウント', sub: 'トークン・資格情報・Webhook' },
  { id: 'messenger-profile', label: 'DM入口・顧客体験', sub: 'アイスブレーカー・常設メニュー' },
  { id: 'delivery-safety', label: '配信安全・ガードレール', sub: '非常停止・予約聴取ON/OFF・時間帯' },
  { id: 'moderation', label: 'コメント保護', sub: 'NGワード自動非表示・復元' },
  { id: 'line-connections', label: '外部連携（LINE）', sub: 'LINE Harness 接続先管理', ownerBadge: true },
  { id: 'team-data', label: 'チーム・データ管理', sub: 'スタッフ権限・APIキー・削除申請', ownerBadge: true },
]

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('accounts')
  const [role, setRole] = useState<'owner' | 'admin' | 'staff'>('owner')

  useEffect(() => {
    const rawRole = sessionStorage.getItem('igh_staff_role')
    if (rawRole === 'owner' || rawRole === 'admin' || rawRole === 'staff') setRole(rawRole)
    const tabParam = new URLSearchParams(window.location.search).get('tab') as SettingsTabId | null
    if (tabParam && TABS.some((t) => t.id === tabParam)) {
      setActiveTab(tabParam)
    }
  }, [])

  const selectTab = (id: SettingsTabId) => {
    setActiveTab(id)
    const url = new URL(window.location.href)
    url.searchParams.set('tab', id)
    window.history.replaceState({}, '', url.toString())
  }

  return (
    <div>
      <Header
        title="設定ハブ"
        description="アカウント連携・顧客DM入口・配信ガードレール・コメント保護・スタッフ権限を一元管理します"
        badge={
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-gray-100 text-gray-700 border border-gray-200">
            権限: {role === 'owner' ? 'オーナー' : role === 'admin' ? '管理者' : 'スタッフ'}
          </span>
        }
      />

      {role === 'staff' ? (
        <div className="bg-white rounded-xl border border-gray-200 p-6 text-sm text-gray-600">
          システム設定の変更は管理者・オーナー権限が必要です。日々の顧客応対は「チャット」「予約聴取・フォーム」から行ってください。
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-6 items-start">
          {/* Left sub-navigation (desktop) / Horizontal tabs (mobile) */}
          <nav
            aria-label="設定カテゴリ"
            className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible pb-2 lg:pb-0 lg:sticky lg:top-6 calm-scroll"
          >
            {TABS.map((tab) => {
              const active = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => selectTab(tab.id)}
                  className={`shrink-0 lg:shrink text-left px-3.5 py-2.5 rounded-xl border transition-colors ${
                    active
                      ? 'bg-white border-[#E1306C]/40 text-[#a61e4d] shadow-2xs'
                      : 'bg-transparent border-transparent text-gray-600 hover:bg-white/70 hover:text-gray-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold whitespace-nowrap">{tab.label}</span>
                    {tab.ownerBadge && (
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-gray-100 text-gray-500 font-medium">
                        Owner
                      </span>
                    )}
                  </div>
                  <p className="hidden lg:block text-[11px] text-gray-500 mt-0.5 truncate">{tab.sub}</p>
                </button>
              )
            })}
          </nav>

          {/* Active panel */}
          <div className="min-w-0">
            {activeTab === 'accounts' && <IgAccountsSection />}
            {activeTab === 'messenger-profile' && <MessengerProfileSection />}
            {activeTab === 'delivery-safety' && <DeliverySafetySection />}
            {activeTab === 'moderation' && <CommentModerationSection />}
            {activeTab === 'line-connections' && <LineConnectionsSection />}
            {activeTab === 'team-data' && <TeamAndDataSection />}
          </div>
        </div>
      )}
    </div>
  )
}
