'use client'

import { useCallback, useEffect, useState } from 'react'
import type { Tag } from '@ig-harness/shared'
import Header from '@/components/layout/header'
import { api, broadcastsApi, type BroadcastApi, type BroadcastStatus } from '@/lib/api'
import { formatDateTime, metaErrorHint } from '@/lib/meta-errors'

const ACCENT = '#E1306C'

const STATUS: Record<BroadcastStatus, { label: string; cls: string }> = {
  draft: { label: '下書き', cls: 'bg-gray-100 text-gray-600 border-gray-200' },
  scheduled: { label: '予約済み', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  sending: { label: '送信中', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  sent: { label: '送信完了', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
}

const RECIPIENT_STATUS: Record<string, string> = {
  sent: '送信済み',
  pending: '未送信',
  processing: '処理中',
  skipped: '対象外',
  failed: '失敗',
  uncertain: '要確認',
}

const RECIPIENT_REASON: Record<string, string> = {
  window_closed: '24時間の送信枠外',
  interrupted: '処理中断',
  rate_limited: 'Metaの制限',
}

function messageText(b: BroadcastApi): string {
  try {
    const parsed = JSON.parse(b.body) as { text?: string; url?: string }
    return parsed.text ?? parsed.url ?? ''
  } catch {
    return ''
  }
}

function tagIdOf(b: BroadcastApi): string | null {
  if (!b.tagFilter) return null
  try {
    const v = (JSON.parse(b.tagFilter) as { tagId?: string | number }).tagId
    return v === undefined ? null : String(v)
  } catch {
    return null
  }
}

function Summary({ b }: { b: BroadcastApi }) {
  if (!b.deliverySummary || b.deliverySummary.length === 0) {
    return b.status === 'sent' ? <p className="text-xs text-gray-500 tabular-nums">送信数: {b.totalSent}</p> : null
  }
  return (
    <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-500 tabular-nums">
      {b.deliverySummary.map((r, i) => (
        <li key={i}>
          {RECIPIENT_STATUS[r.status] ?? r.status}
          {r.reason && `（${RECIPIENT_REASON[r.reason] ?? r.reason}）`}
          {r.errorCode !== null && <span title={metaErrorHint(r.errorCode) ?? undefined}>［Metaコード {r.errorCode}］</span>}
          : <strong className="text-gray-900">{r.count}</strong>
        </li>
      ))}
    </ul>
  )
}

export default function BroadcastsPage() {
  const [items, setItems] = useState<BroadcastApi[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [name, setName] = useState('')
  const [messageType, setMessageType] = useState<'text' | 'image' | 'quick_reply'>('text')
  const [text, setText] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [quickOptions, setQuickOptions] = useState('')
  const [tagId, setTagId] = useState('')
  const [scheduledAt, setScheduledAt] = useState('')
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [list, tagRes] = await Promise.all([broadcastsApi.list(), api.tags.list().catch(() => null)])
      setItems(list)
      setTags(tagRes?.data ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : '一斉配信の読み込みに失敗しました')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const tagName = (id: string | null) => (id ? tags.find((t) => String(t.id) === id)?.name ?? `タグ ${id}` : null)

  const handleCreate = async () => {
    if (!name.trim()) return
    let bodyJson = ''
    if (messageType === 'text') {
      if (!text.trim()) return
      bodyJson = JSON.stringify({ text: text.trim() })
    } else if (messageType === 'image') {
      if (!imageUrl.trim()) return
      bodyJson = JSON.stringify({ url: imageUrl.trim() })
    } else {
      const opts = quickOptions.split(/[,、]/).map((s) => s.trim()).filter(Boolean)
      if (!text.trim() || opts.length === 0) {
        setError('本文とクイックリプライの選択肢を入力してください')
        return
      }
      bodyJson = JSON.stringify({
        text: text.trim(),
        quick_replies: opts.map((title) => ({ content_type: 'text', title, payload: title })),
      })
    }

    setSaving(true)
    setError('')
    setNotice('')
    try {
      const isoSchedule = scheduledAt ? `${scheduledAt}:00+09:00` : null
      await broadcastsApi.create({
        name: name.trim(),
        messageType,
        body: bodyJson,
        tagId: tagId || null,
        scheduledAt: isoSchedule,
      })
      setName('')
      setText('')
      setImageUrl('')
      setQuickOptions('')
      setTagId('')
      setScheduledAt('')
      setNotice(isoSchedule ? '予約配信を登録しました' : '下書きを作成しました')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '作成に失敗しました')
    } finally {
      setSaving(false)
    }
  }

  const handleSend = async (b: BroadcastApi) => {
    const target = tagName(tagIdOf(b)) ? `タグ「${tagName(tagIdOf(b))}」のフォロワー` : '全フォロワー'
    if (!confirm(`「${b.name}」を${target}に今すぐ送信しますか？\n\n※Instagramの仕様上、最後のやり取りから24時間以内の相手にのみ届きます。送信後は取り消せません。`)) return
    setBusyId(b.id)
    setError('')
    setNotice('')
    try {
      const res = await broadcastsApi.send(b.id)
      setNotice(res?.status === 'sent' ? '送信が完了しました' : '送信を開始しました（残りは順次送信されます）')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '送信に失敗しました')
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (b: BroadcastApi) => {
    if (!confirm(`配信「${b.name}」を削除しますか？`)) return
    setBusyId(b.id)
    setError('')
    try {
      await broadcastsApi.remove(b.id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '削除に失敗しました')
    } finally {
      setBusyId(null)
    }
  }

  const loadDetail = async (b: BroadcastApi) => {
    try {
      const full = await broadcastsApi.get(b.id)
      setItems((prev) => prev.map((x) => (x.id === b.id ? full : x)))
    } catch {
      setError('配信結果の取得に失敗しました')
    }
  }

  return (
    <div>
      <Header
        title="一斉配信"
        description="24時間以内にやり取りしたフォロワーへテキスト・画像・選択肢DMを即時または予約配信します"
      />
      {error && <div role="alert" className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-xs">{error}</div>}
      {notice && <div role="status" className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-xs">{notice}</div>}

      <section className="mb-6 bg-white rounded-xl border border-gray-200 p-5 space-y-4">
        <h2 className="text-sm font-bold text-gray-900">新しい配信を作成</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs max-w-2xl">
          <div>
            <label htmlFor="bc-name" className="block font-medium text-gray-600 mb-1">配信名（管理用）*</label>
            <input
              id="bc-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例: 12月キャンペーン告知"
              className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
            />
          </div>
          <div>
            <label htmlFor="bc-type" className="block font-medium text-gray-600 mb-1">メッセージ種別</label>
            <select
              id="bc-type"
              value={messageType}
              onChange={(e) => setMessageType(e.target.value as 'text' | 'image' | 'quick_reply')}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white"
            >
              <option value="text">テキスト</option>
              <option value="quick_reply">クイックリプライ（選択肢ボタン付き）</option>
              <option value="image">画像 URL</option>
            </select>
          </div>
          {messageType === 'image' ? (
            <div className="sm:col-span-2">
              <label className="block font-medium text-gray-600 mb-1">画像 URL *</label>
              <input
                type="url"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 font-mono border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
              />
            </div>
          ) : (
            <div className="sm:col-span-2">
              <label htmlFor="bc-text" className="block font-medium text-gray-600 mb-1">メッセージ本文 *</label>
              <textarea
                id="bc-text"
                rows={4}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="送信するDMの本文"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white resize-none"
              />
            </div>
          )}
          {messageType === 'quick_reply' && (
            <div className="sm:col-span-2">
              <label className="block font-medium text-gray-600 mb-1">選択肢ボタン（カンマ区切り）*</label>
              <input
                value={quickOptions}
                onChange={(e) => setQuickOptions(e.target.value)}
                placeholder="例：詳細を見る, 予約を相談する"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
              />
            </div>
          )}
          <div>
            <label htmlFor="bc-tag" className="block font-medium text-gray-600 mb-1">送信対象タグ（任意）</label>
            <select
              id="bc-tag"
              value={tagId}
              onChange={(e) => setTagId(e.target.value)}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white"
            >
              <option value="">すべてのフォロワー（24h枠内）</option>
              {tags.map((t) => <option key={t.id} value={String(t.id)}>{t.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="bc-schedule" className="block font-medium text-gray-600 mb-1">予約配信日時（JST・空欄なら下書き保存）</label>
            <input
              id="bc-schedule"
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
            />
          </div>
        </div>
        <div>
          <button
            type="button"
            disabled={saving || !name.trim()}
            onClick={handleCreate}
            className="px-4 py-2 rounded-lg text-xs font-semibold text-white disabled:opacity-50"
            style={{ backgroundColor: ACCENT }}
          >
            {saving ? '保存中...' : scheduledAt ? '予約配信を登録' : '下書きを作成'}
          </button>
        </div>
      </section>

      <section className="bg-white rounded-xl border border-gray-200 p-5">
        <h2 className="text-sm font-bold text-gray-900 mb-3">配信一覧</h2>
        {loading ? (
          <p className="text-xs text-gray-400">読み込み中...</p>
        ) : items.length === 0 ? (
          <p className="text-xs text-gray-400">まだ配信がありません</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {items.map((b) => {
              const st = STATUS[b.status] ?? { label: b.status, cls: 'bg-gray-100 text-gray-600 border-gray-200' }
              const tName = tagName(tagIdOf(b))
              return (
                <li key={b.id} className="py-3.5 flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-gray-900">{b.name}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${st.cls}`}>
                        {st.label}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-gray-100 text-[10px] text-gray-600">{b.messageType}</span>
                      {tName && <span className="text-xs text-gray-500">タグ: {tName}</span>}
                    </div>
                    <p className="text-xs text-gray-600 mt-1 line-clamp-2 whitespace-pre-wrap">{messageText(b)}</p>
                    <p className="text-[11px] text-gray-400 mt-1 tabular-nums">
                      {b.scheduledAt ? `予約日時: ${formatDateTime(b.scheduledAt)} ／ ` : ''}
                      作成: {formatDateTime(b.createdAt)}
                    </p>
                    <Summary b={b} />
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {(b.status === 'draft' || b.status === 'scheduled') && (
                      <button
                        type="button"
                        disabled={busyId === b.id}
                        onClick={() => handleSend(b)}
                        className="px-3 py-1.5 text-xs font-semibold text-white rounded-lg disabled:opacity-50"
                        style={{ backgroundColor: ACCENT }}
                      >
                        今すぐ送信
                      </button>
                    )}
                    {b.status !== 'draft' && (
                      <button
                        type="button"
                        onClick={() => loadDetail(b)}
                        className="px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg bg-white hover:bg-gray-50"
                      >
                        結果詳細
                      </button>
                    )}
                    {(b.status === 'draft' || b.status === 'scheduled') && (
                      <button
                        type="button"
                        disabled={busyId === b.id}
                        onClick={() => handleDelete(b)}
                        className="px-2.5 py-1.5 text-xs text-red-600 border border-red-200 rounded-lg bg-white hover:bg-red-50"
                      >
                        削除
                      </button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
