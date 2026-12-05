'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import DeliveryStatus from '@/components/delivery-status'
import Header from '@/components/layout/header'
import { api, bookingIntakeApi, chatApi } from '@/lib/api'

interface DashboardStats {
  unreadChatsCount: number | null
  pendingIntakeCount: number | null
  followerCount: number | null
  instagramFollowerCount: number | null
  activeCommentRulesCount: number | null
  activeScenariosCount: number | null
  intakeMasterEnabled: boolean
}

function StatCard({
  title,
  value,
  loading,
  href,
  note,
  highlight = false,
}: {
  title: string
  value: number | null
  loading: boolean
  href: string
  note?: string
  highlight?: boolean
}) {
  return (
    <Link
      href={href}
      className={`block bg-white rounded-xl border p-5 transition-colors group ${
        highlight
          ? 'border-[#E1306C]/40 hover:border-[#E1306C]'
          : 'border-gray-200 hover:border-gray-300'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-semibold text-gray-500">{title}</p>
        {highlight && (
          <span className="w-2 h-2 rounded-full bg-[#E1306C] shrink-0 mt-1" aria-hidden="true" />
        )}
      </div>
      {loading ? (
        <div className="h-8 w-20 bg-gray-100 rounded animate-pulse mt-2" />
      ) : (
        <p className={`text-3xl font-bold tabular-nums mt-1.5 ${highlight ? 'text-[#a61e4d]' : 'text-gray-900'}`}>
          {value !== null ? value.toLocaleString('ja-JP') : '—'}
        </p>
      )}
      {note && <p className="text-[11px] text-gray-500 mt-1.5">{note}</p>}
      <p className="text-xs text-gray-400 mt-3 group-hover:text-[#E1306C] transition-colors">
        開く →
      </p>
    </Link>
  )
}

export default function DashboardPage() {
  const [role, setRole] = useState<'owner' | 'admin' | 'staff'>('owner')
  const [stats, setStats] = useState<DashboardStats>({
    unreadChatsCount: null,
    pendingIntakeCount: null,
    followerCount: null,
    instagramFollowerCount: null,
    activeCommentRulesCount: null,
    activeScenariosCount: null,
    intakeMasterEnabled: false,
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const raw = sessionStorage.getItem('igh_staff_role')
    if (raw === 'owner' || raw === 'admin' || raw === 'staff') setRole(raw)
  }, [])

  useEffect(() => {
    const load = async () => {
      setLoading(true)
      setError('')
      try {
        const [followerCountRes, commentRulesRes, scenariosRes, unreadRes, intakeRes, intakeSetRes] =
          await Promise.allSettled([
            api.followers.count(),
            api.commentRules.list(),
            api.scenarios.list(),
            chatApi.listThreads({ chatStatus: 'unread', limit: 1 }),
            bookingIntakeApi.summary(),
            bookingIntakeApi.getSettings(),
          ])

        setStats({
          unreadChatsCount: unreadRes.status === 'fulfilled' ? unreadRes.value.total : null,
          pendingIntakeCount: intakeRes.status === 'fulfilled' ? intakeRes.value.submitted : null,
          followerCount:
            followerCountRes.status === 'fulfilled' && followerCountRes.value.success
              ? (followerCountRes.value.data as { count: number }).count
              : null,
          instagramFollowerCount:
            followerCountRes.status === 'fulfilled' && followerCountRes.value.success
              ? ((followerCountRes.value.data as { instagramFollowerCount?: number | null }).instagramFollowerCount ?? null)
              : null,
          activeCommentRulesCount:
            commentRulesRes.status === 'fulfilled' && commentRulesRes.value.success
              ? (commentRulesRes.value.data as { isActive: boolean }[]).filter((r) => r.isActive).length
              : null,
          activeScenariosCount:
            scenariosRes.status === 'fulfilled' && scenariosRes.value.success
              ? (scenariosRes.value.data as { isActive: boolean }[]).filter((s) => s.isActive).length
              : null,
          intakeMasterEnabled:
            intakeSetRes.status === 'fulfilled' ? intakeSetRes.value.enabled : false,
        })
      } catch {
        setError('データの読み込みに失敗しました')
      } finally {
        setLoading(false)
      }
    }

    load()
  }, [])

  const isAdmin = role === 'owner' || role === 'admin'

  return (
    <div>
      <Header
        title="ダッシュボード"
        description="日々の顧客応対・予約受付状況と、Instagram DM 自動応答の稼働状態を一覧します"
        badge={
          <span
            className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
              stats.intakeMasterEnabled
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            予約聴取: {stats.intakeMasterEnabled ? 'ON（本番稼働）' : 'OFF（テスト待機中）'}
          </span>
        }
      />

      {error && (
        <div className="mb-5 p-3.5 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs">{error}</div>
      )}

      {/* Primary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        <StatCard
          title="未対応チャット"
          value={stats.unreadChatsCount}
          loading={loading}
          href="/chats"
          note="返信待ちのDMスレッド"
          highlight={(stats.unreadChatsCount ?? 0) > 0}
        />
        <StatCard
          title="確認待ちの予約受付"
          value={stats.pendingIntakeCount}
          loading={loading}
          href="/forms"
          note="チャット予約聴取の受付済み件数"
          highlight={(stats.pendingIntakeCount ?? 0) > 0}
        />
        <StatCard
          title="Instagram フォロワー"
          value={stats.instagramFollowerCount}
          loading={loading}
          href="/followers"
          note={`CRM接触ユーザー ${stats.followerCount !== null ? stats.followerCount.toLocaleString('ja-JP') : '—'}人`}
        />
        <StatCard
          title="稼働中の自動応答"
          value={
            stats.activeCommentRulesCount !== null || stats.activeScenariosCount !== null
              ? (stats.activeCommentRulesCount ?? 0) + (stats.activeScenariosCount ?? 0)
              : null
          }
          loading={loading}
          href={isAdmin ? '/comment-rules' : '/chats'}
          note={`コメントルール ${stats.activeCommentRulesCount ?? '—'} ／ シナリオ ${stats.activeScenariosCount ?? '—'}`}
        />
      </div>

      {/* Quick Actions */}
      <section className="mb-6 bg-white rounded-xl border border-gray-200 p-5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-3">クイックアクション</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <Link
            href="/chats"
            className="p-3.5 rounded-xl border border-gray-200 hover:border-[#E1306C]/50 hover:bg-[#fdf2f6]/40 transition-colors"
          >
            <p className="text-sm font-semibold text-gray-900">チャットワークスペース</p>
            <p className="text-xs text-gray-500 mt-0.5">24h枠確認・定型文・テンプレ返信・予約確認</p>
          </Link>
          <Link
            href="/forms"
            className="p-3.5 rounded-xl border border-gray-200 hover:border-[#E1306C]/50 hover:bg-[#fdf2f6]/40 transition-colors"
          >
            <p className="text-sm font-semibold text-gray-900">予約聴取・フォーム</p>
            <p className="text-xs text-gray-500 mt-0.5">受付一覧の確認・チャット聴取シミュレーター</p>
          </Link>
          {isAdmin && (
            <>
              <Link
                href="/settings?tab=messenger-profile"
                className="p-3.5 rounded-xl border border-gray-200 hover:border-[#E1306C]/50 hover:bg-[#fdf2f6]/40 transition-colors"
              >
                <p className="text-sm font-semibold text-gray-900">DM入口設定（Messenger Profile）</p>
                <p className="text-xs text-gray-500 mt-0.5">アイスブレーカー・常設メニュー・挨拶文</p>
              </Link>
              <Link
                href="/settings?tab=moderation"
                className="p-3.5 rounded-xl border border-gray-200 hover:border-[#E1306C]/50 hover:bg-[#fdf2f6]/40 transition-colors"
              >
                <p className="text-sm font-semibold text-gray-900">コメント保護（NGワード）</p>
                <p className="text-xs text-gray-500 mt-0.5">スパム自動非表示・非表示ログの復元</p>
              </Link>
              <Link
                href="/scenarios"
                className="p-3.5 rounded-xl border border-gray-200 hover:border-[#E1306C]/50 hover:bg-[#fdf2f6]/40 transition-colors"
              >
                <p className="text-sm font-semibold text-gray-900">シナリオ編集</p>
                <p className="text-xs text-gray-500 mt-0.5">ステップ配信・条件分岐・登録者状況</p>
              </Link>
              <Link
                href="/settings?tab=team-data"
                className="p-3.5 rounded-xl border border-gray-200 hover:border-[#E1306C]/50 hover:bg-[#fdf2f6]/40 transition-colors"
              >
                <p className="text-sm font-semibold text-gray-900">スタッフ・権限管理</p>
                <p className="text-xs text-gray-500 mt-0.5">ログイン用APIキー発行・ロール分離</p>
              </Link>
            </>
          )}
        </div>
      </section>

      {isAdmin && (
        <div className="mb-6">
          <DeliveryStatus />
        </div>
      )}
    </div>
  )
}
