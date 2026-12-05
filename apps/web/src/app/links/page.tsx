'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import type { Tag } from '@ig-harness/shared'
import Header from '@/components/layout/header'
import {
  api,
  trackedLinksApi,
  type ScenarioApi,
  type TrackedLinkApi,
} from '@/lib/api'
import { formatDateTime } from '@/lib/meta-errors'

const ACCENT = '#E1306C'

export default function TrackedLinksPage() {
  const [links, setLinks] = useState<TrackedLinkApi[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [scenarios, setScenarios] = useState<ScenarioApi[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Create form
  const [name, setName] = useState('')
  const [originalUrl, setOriginalUrl] = useState('')
  const [tagId, setTagId] = useState('')
  const [scenarioId, setScenarioId] = useState('')
  const [saving, setSaving] = useState(false)

  // Detail click log
  const [openDetailId, setOpenDetailId] = useState<string | null>(null)
  const [detailData, setDetailData] = useState<TrackedLinkApi | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [lList, tRes, sRes] = await Promise.all([
        trackedLinksApi.list(),
        api.tags.list().catch(() => ({ success: false, data: [] as Tag[] })),
        api.scenarios.list().catch(() => ({ success: false, data: [] as ScenarioApi[] })),
      ])
      setLinks(lList)
      if (tRes.data) setTags(tRes.data)
      if (sRes.data) setScenarios(sRes.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : '計測リンクの読み込みに失敗しました')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const handleCreate = async () => {
    if (!name.trim() || !originalUrl.trim()) {
      setError('リンク名と遷移先URLを入力してください')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await trackedLinksApi.create({
        name: name.trim(),
        originalUrl: originalUrl.trim(),
        tagId: tagId || null,
        scenarioId: scenarioId || null,
      })
      setName('')
      setOriginalUrl('')
      setTagId('')
      setScenarioId('')
      setNotice('計測リンクを作成しました。DMやテンプレートに貼り付けると自動でフォロワー別の署名が付与されます。')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '作成に失敗しました')
    } finally {
      setSaving(false)
    }
  }

  const handleOpenClicks = async (id: string) => {
    if (openDetailId === id) {
      setOpenDetailId(null)
      setDetailData(null)
      return
    }
    setOpenDetailId(id)
    try {
      setDetailData(await trackedLinksApi.get(id))
    } catch {
      setError('クリック履歴の取得に失敗しました')
    }
  }

  const copyUrl = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopiedId(id)
      window.setTimeout(() => setCopiedId(null), 1800)
    } catch { /* ignore */ }
  }

  return (
    <div>
      <Header
        title="計測リンク"
        description="クリック計測・自動タグ付与・シナリオ連動が可能なリダイレクトURLを作成・管理します"
      />

      {error && <div role="alert" className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
      {notice && <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{notice}</div>}

      {/* Create form */}
      <section className="mb-6 bg-white rounded-xl border border-gray-200 p-5 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-gray-900">新しい計測リンクを作成</h2>
          <p className="text-xs text-gray-500 mt-0.5">
            作成された <code className="font-mono">/t/...</code> URLを DM・一斉配信・シナリオに貼ると、送信時にフォロワー別の署名トークンが自動付与されます。
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-medium text-gray-600 mb-1">リンク名 *</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例：Web予約ページ案内"
              className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
            />
          </div>
          <div>
            <label className="block font-medium text-gray-600 mb-1">遷移先 URL (https://...) *</label>
            <input
              type="url"
              value={originalUrl}
              onChange={(e) => setOriginalUrl(e.target.value)}
              placeholder="https://example.com/reserve"
              className="w-full px-3 py-2 font-mono border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
            />
          </div>
          <div>
            <label className="block font-medium text-gray-600 mb-1">クリック時に自動付与するタグ（任意）</label>
            <select value={tagId} onChange={(e) => setTagId(e.target.value)} className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white">
              <option value="">なし</option>
              {tags.map((t) => <option key={t.id} value={String(t.id)}>{t.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-medium text-gray-600 mb-1">クリック時に起動するシナリオ（任意）</label>
            <select value={scenarioId} onChange={(e) => setScenarioId(e.target.value)} className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white">
              <option value="">なし</option>
              {scenarios.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
            </select>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={saving || !name.trim() || !originalUrl.trim()}
            onClick={handleCreate}
            className="px-4 py-2 rounded-lg text-xs font-semibold text-white disabled:opacity-50"
            style={{ backgroundColor: ACCENT }}
          >
            {saving ? '作成中...' : '計測リンクを作成'}
          </button>
        </div>
      </section>

      {/* Links list */}
      <section className="bg-white rounded-xl border border-gray-200 p-5">
        <h2 className="text-sm font-bold text-gray-900 mb-3">登録済み計測リンク（{links.length}）</h2>
        {loading ? (
          <div className="h-24 bg-gray-100 rounded-lg animate-pulse" />
        ) : links.length === 0 ? (
          <p className="text-xs text-gray-400 text-center py-8 border border-dashed border-gray-200 rounded-lg">
            計測リンクはまだ作成されていません
          </p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {links.map((link) => {
              const linkedTag = tags.find((t) => String(t.id) === String(link.tagId))
              const linkedScenario = scenarios.find((s) => String(s.id) === String(link.scenarioId))
              return (
                <li key={link.id} className="py-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-gray-900">{link.name}</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#fdf2f6] text-[#a61e4d] tabular-nums">
                          {link.clickCount} クリック
                        </span>
                        {linkedTag && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] bg-gray-100 text-gray-700">
                            タグ: {linkedTag.name}
                          </span>
                        )}
                        {linkedScenario && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] bg-gray-100 text-gray-700">
                            シナリオ: {linkedScenario.name}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-mono text-[#a61e4d] truncate">{link.trackingUrl}</p>
                      <p className="text-[11px] font-mono text-gray-400 truncate">→ {link.originalUrl}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => copyUrl(link.id, link.trackingUrl)}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                      >
                        {copiedId === link.id ? 'コピー済' : 'URLコピー'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenClicks(link.id)}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                      >
                        {openDetailId === link.id ? '履歴を閉じる' : 'クリック履歴'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!confirm(`「${link.name}」を削除しますか？`)) return
                          await trackedLinksApi.remove(link.id)
                          await load()
                        }}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50"
                      >
                        削除
                      </button>
                    </div>
                  </div>

                  {openDetailId === link.id && detailData && (
                    <div className="rounded-lg border border-gray-200 bg-[#f9fafb] p-3 text-xs space-y-1.5">
                      <p className="font-semibold text-gray-700">クリック履歴（{detailData.clicks?.length ?? 0}件）</p>
                      {!detailData.clicks || detailData.clicks.length === 0 ? (
                        <p className="text-gray-400">まだクリック履歴はありません</p>
                      ) : (
                        <ul className="divide-y divide-gray-200/70">
                          {detailData.clicks.map((c) => (
                            <li key={c.id} className="py-1.5 flex items-center justify-between gap-2">
                              <span className="text-gray-800">
                                {c.friendDisplayName || (c.friendId ? `フォロワー #${c.friendId}` : '匿名クリック')}
                              </span>
                              <div className="flex items-center gap-3">
                                <span className="text-gray-400 tabular-nums">{formatDateTime(c.clickedAt)}</span>
                                {c.friendId && (
                                  <Link href={`/chats?friendId=${encodeURIComponent(c.friendId)}`} className="text-[#E1306C] hover:underline">
                                    チャット
                                  </Link>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
