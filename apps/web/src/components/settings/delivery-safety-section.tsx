'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { bookingIntakeApi, fetchApi } from '@/lib/api'
import { useAccount } from '@/contexts/account-context'

type GuardrailsData = {
  paused: boolean
  presenceEnabled: boolean
  window: { startHourJst: number; endHourJst: number; within: boolean; nowJst: string; scope?: 'scenario_only' }
  followers: { eligible: number; windowExpired: number; standby: number }
  volume: { dmOut24h: number; pendingBroadcastRecipients: number; pendingCommentJobs: number; activeScenarios: number }
}

export default function DeliverySafetySection() {
  const { selectedAccountId } = useAccount()
  const [data, setData] = useState<GuardrailsData | null>(null)
  const [intakeEnabled, setIntakeEnabled] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [startHour, setStartHour] = useState('0')
  const [endHour, setEndHour] = useState('24')

  const load = useCallback(async () => {
    if (!selectedAccountId) return
    setLoading(true)
    setError('')
    try {
      const [gRes, intakeRes] = await Promise.all([
        fetchApi<{ data: GuardrailsData }>('/api/delivery-guardrails'),
        bookingIntakeApi.getSettings().catch(() => ({ enabled: false })),
      ])
      setData(gRes.data)
      setStartHour(String(gRes.data.window.startHourJst))
      setEndHour(String(gRes.data.window.endHourJst))
      setIntakeEnabled(intakeRes.enabled)
    } catch (err) {
      setError(err instanceof Error ? err.message : '配信安全設定を取得できませんでした')
    } finally {
      setLoading(false)
    }
  }, [selectedAccountId])

  useEffect(() => {
    load()
  }, [load])

  const handleTogglePause = async () => {
    if (!data) return
    const next = !data.paused
    if (next && !confirm('全経路の自動送信を一時停止しますか？（受信ログは記録され、再開後に待ち行列が再開されます）')) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fetchApi('/api/delivery-guardrails/pause', { method: 'POST', body: JSON.stringify({ paused: next }) })
      setNotice(next ? '全経路の自動送信を一時停止しました' : '自動送信を再開しました')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '切替に失敗しました')
    } finally {
      setBusy(false)
    }
  }

  const handleTogglePresence = async () => {
    if (!data) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fetchApi('/api/delivery-guardrails/presence', {
        method: 'POST',
        body: JSON.stringify({ enabled: !data.presenceEnabled }),
      })
      setNotice(!data.presenceEnabled ? '既読・入力中表示を ON にしました' : '既読・入力中表示を OFF にしました')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '切替に失敗しました')
    } finally {
      setBusy(false)
    }
  }

  const handleSaveWindow = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fetchApi('/api/delivery-guardrails/window', {
        method: 'POST',
        body: JSON.stringify({ startHourJst: Number(startHour), endHourJst: Number(endHour) }),
      })
      setNotice('シナリオ送信時間帯を保存しました')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存に失敗しました')
    } finally {
      setBusy(false)
    }
  }

  const handleToggleIntakeMaster = async () => {
    const next = !intakeEnabled
    if (
      next &&
      !confirm(
        'このアカウントで「チャット形式の予約聴取」を本番有効化しますか？\n有効化すると、公開中の予約聴取フローに一致するDMに対して自動聴取が動作します（既存のコメント自動返信・キャンペーンは維持されます）。',
      )
    ) {
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const updated = await bookingIntakeApi.setSettings(next)
      setIntakeEnabled(updated.enabled)
      setNotice(
        updated.enabled
          ? 'チャット形式の予約聴取を有効化しました'
          : 'チャット形式の予約聴取を OFF（テスト待機モード）に戻しました',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : '切替に失敗しました')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      {error && (
        <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {notice}
        </div>
      )}

      {/* Conversational Booking Intake Master Switch (Default OFF!) */}
      <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-gray-900">チャット形式の予約聴取（マスタースイッチ）</h2>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  intakeEnabled
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                {intakeEnabled ? '本番稼働中（ON）' : 'テスト待機中（OFF・既定）'}
              </span>
            </div>
            <p className="text-xs text-gray-500 mt-1 leading-relaxed">
              OFF の間は既存の自動返答（コメントルール・キャンペーン・既存シナリオ）のみが従来通り動作し、予約聴取は一切介入しません。
              「予約聴取・フォーム」画面のスマホシミュレーターで事前確認してから、必要なタイミングで ON にできます。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/forms"
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
            >
              フロー設定・シミュレーターへ
            </Link>
            <button
              type="button"
              disabled={busy || loading}
              onClick={handleToggleIntakeMaster}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 ${
                intakeEnabled
                  ? 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'bg-[#E1306C] text-white hover:opacity-90'
              }`}
            >
              {intakeEnabled ? 'OFF（待機）に戻す' : '本番で有効化する'}
            </button>
          </div>
        </div>
      </section>

      {/* Emergency Pause Switch */}
      <section
        className={`rounded-xl border p-5 space-y-3 ${
          data?.paused ? 'bg-red-50/70 border-red-300' : 'bg-white border-gray-200'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-gray-900">全経路の送信非常停止スイッチ</h2>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  data?.paused
                    ? 'bg-red-100 text-red-700 border-red-300'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}
              >
                {data?.paused ? '停止中' : '送信許可中'}
              </span>
            </div>
            <p className="text-xs text-gray-600 mt-1">
              停止中はすべての自動DM送信・一斉配信・シナリオ・コメントDMを一時停止します（顧客からの受信ログは保持され、解除後に待ち行列を再開します）。
            </p>
          </div>
          <button
            type="button"
            disabled={busy || !data}
            onClick={handleTogglePause}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 ${
              data?.paused
                ? 'bg-red-600 text-white border-red-600 hover:bg-red-700'
                : 'bg-white text-red-600 border-red-200 hover:bg-red-50'
            }`}
          >
            {data?.paused ? '送信を再開する' : '全経路の送信を停止する'}
          </button>
        </div>

        {data && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-gray-200/70 text-xs">
            <div className="rounded-lg bg-white/80 border border-gray-200/80 p-3">
              <p className="text-gray-500">24h返信可能</p>
              <p className="text-lg font-bold text-gray-900 tabular-nums mt-0.5">{data.followers.eligible} 人</p>
            </div>
            <div className="rounded-lg bg-white/80 border border-gray-200/80 p-3">
              <p className="text-gray-500">直近24h DM送信</p>
              <p className="text-lg font-bold text-gray-900 tabular-nums mt-0.5">{data.volume.dmOut24h} 件</p>
            </div>
            <div className="rounded-lg bg-white/80 border border-gray-200/80 p-3">
              <p className="text-gray-500">待機中コメントDM</p>
              <p className="text-lg font-bold text-gray-900 tabular-nums mt-0.5">{data.volume.pendingCommentJobs} 件</p>
            </div>
            <div className="rounded-lg bg-white/80 border border-gray-200/80 p-3">
              <p className="text-gray-500">実行中シナリオ</p>
              <p className="text-lg font-bold text-gray-900 tabular-nums mt-0.5">{data.volume.activeScenarios} 件</p>
            </div>
          </div>
        )}
      </section>

      {/* Human Touch Presence */}
      <section className="bg-white rounded-xl border border-gray-200 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">既読マーク＋「入力中...」の自然な演出</h3>
          <p className="text-xs text-gray-500 mt-0.5">
            自動DMの送信前に「既読」と文字数に応じた短い「入力中」インジケーターを表示し、機械的な即レス感を和らげます（既定ON）。
          </p>
        </div>
        <button
          type="button"
          disabled={busy || !data}
          onClick={handleTogglePresence}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
            data?.presenceEnabled
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
              : 'bg-gray-100 text-gray-600 border-gray-200 hover:bg-gray-200'
          }`}
        >
          {data?.presenceEnabled ? 'ON（有効）' : 'OFF（無効）'}
        </button>
      </section>

      {/* Scenario Delivery Window (JST) */}
      <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">シナリオ配信の送信時間帯（JST）</h3>
          <p className="text-xs text-gray-500 mt-0.5">
            深夜帯のステップ配信を避けたい場合に設定します。コメントDM・通常チャット返信には制限がかかりません（既定 0:00〜24:00 制限なし）。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="number"
            min={0}
            max={23}
            value={startHour}
            onChange={(e) => setStartHour(e.target.value)}
            aria-label="開始時"
            className="w-16 px-2.5 py-1.5 border border-gray-200 rounded-lg tabular-nums bg-white"
          />
          <span className="text-gray-500">:00 〜</span>
          <input
            type="number"
            min={1}
            max={24}
            value={endHour}
            onChange={(e) => setEndHour(e.target.value)}
            aria-label="終了時"
            className="w-16 px-2.5 py-1.5 border border-gray-200 rounded-lg tabular-nums bg-white"
          />
          <span className="text-gray-500">:00（JST）</span>
          <button
            type="button"
            disabled={busy}
            onClick={handleSaveWindow}
            className="px-3.5 py-1.5 rounded-lg font-medium text-white bg-[#E1306C] hover:opacity-90 disabled:opacity-50"
          >
            時間帯を保存
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => { setStartHour('0'); setEndHour('24') }}
            className="px-2.5 py-1.5 text-gray-500 hover:text-gray-800 underline"
          >
            24時間（制限なし）に戻す
          </button>
        </div>
      </section>
    </div>
  )
}
