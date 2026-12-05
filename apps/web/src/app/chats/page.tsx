'use client'

import type { JSX } from 'react'
import { useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import type { Tag } from '@ig-harness/shared'
import {
  api,
  chatApi,
  chatSnippetsApi,
  bookingIntakeApi,
  richMessagesApi,
  staffAdminApi,
  type BookingIntakeFlowApi,
  type BookingIntakeSessionApi,
  type ChatMessageApi,
  type ChatSnippet,
  type ChatStatus,
  type FollowerApi,
  type FollowerDetailApi,
  type IntakeSessionState,
  type RichMessage,
  type StaffDirectoryEntry,
} from '@/lib/api'
import { useAccount } from '@/contexts/account-context'
import { FollowerAvatar } from '@/components/follower-avatar'
import { RichBlocksCompact } from '@/components/rich-message-preview'
import ImagePickerModal from '@/components/image-picker-modal'

const ACCENT = '#E1306C'

const CHAT_STATUS_META: Record<ChatStatus, { label: string; cls: string; dot: string }> = {
  unread: { label: '未対応', cls: 'bg-[#fdf2f6] text-[#a61e4d] border-[#f9d0e0]', dot: 'bg-[#E1306C]' },
  in_progress: { label: '対応中', cls: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-500' },
  resolved: { label: '完了', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
}

const INTAKE_STATE_META: Record<IntakeSessionState, { label: string; cls: string }> = {
  in_progress: { label: '聴取中', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  confirming: { label: '顧客確認中', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  submitted: { label: '受付済・確認待ち', cls: 'bg-[#fdf2f6] text-[#a61e4d] border-[#f9d0e0]' },
  confirmed: { label: '予約確定', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rescheduling: { label: '日程調整中', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  cancelled: { label: 'キャンセル', cls: 'bg-gray-100 text-gray-500 border-gray-200' },
  expired: { label: '期限切れ', cls: 'bg-gray-100 text-gray-500 border-gray-200' },
}

function formatRemainingWindow(seconds?: number): string {
  if (!seconds || seconds <= 0) return '24時間枠外'
  const hours = Math.floor(seconds / 3600)
  const mins = Math.floor((seconds % 3600) / 60)
  if (hours >= 1) return `残り ${hours}時間${mins > 0 ? `${mins}分` : ''}`
  return `残り ${Math.max(1, mins)}分`
}

function formatCompactTime(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (sameDay) {
    return d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
  }
  return d.toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })
}

function formatDayDivider(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('ja-JP', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  })
}

function dayKey(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

function detectSourceLabel(msg: ChatMessageApi): { label: string; isAuto: boolean } {
  if (msg.direction === 'in') return { label: '', isAuto: false }
  try {
    const parsed = JSON.parse(msg.content) as Record<string, unknown>
    if (parsed?.kind === 'booking_intake') return { label: '予約聴取', isAuto: true }
  } catch { /* ignore */ }
  switch (msg.triggerSource) {
    case 'manual':
      return { label: '手動', isAuto: false }
    case 'comment_rule':
      return { label: 'コメントDM', isAuto: true }
    case 'gate':
      return { label: 'キャンペーン', isAuto: true }
    case 'scenario':
      return { label: 'シナリオ', isAuto: true }
    case 'broadcast':
      return { label: '一斉配信', isAuto: true }
    default:
      return { label: '送信', isAuto: false }
  }
}

function renderMessageContent(msg: ChatMessageApi, isManualOut: boolean): JSX.Element {
  const { content, messageType } = msg

  // Try structured JSON payloads
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>
    if (parsed && typeof parsed === 'object') {
      if (parsed.kind === 'rich' && Array.isArray(parsed.blocks)) {
        return <RichBlocksCompact blocks={parsed.blocks as never[]} />
      }
      if (parsed.kind === 'story_reply') {
        const story = parsed.story as { url?: string } | undefined
        return (
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
              ストーリーへの返信
            </div>
            {story?.url && (
              <a
                href={story.url}
                target="_blank"
                rel="noopener noreferrer"
                className="block text-[11px] text-[#0095F6] hover:underline truncate"
              >
                ストーリーを開く ↗
              </a>
            )}
            {typeof parsed.text === 'string' && parsed.text && (
              <p className="text-[13px] whitespace-pre-wrap break-words leading-relaxed">{parsed.text}</p>
            )}
          </div>
        )
      }
      if (parsed.kind === 'messaging_referral') {
        return (
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
              リンク経由でDM開始
            </span>
            <p className="text-xs text-gray-600 font-mono">
              ref: {String(parsed.ref ?? '—')}
            </p>
          </div>
        )
      }
      if (messageType === 'image' && typeof parsed.url === 'string' && parsed.url) {
        return (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={parsed.url}
            alt="送信画像"
            className="max-w-[220px] max-h-[240px] rounded-xl object-cover border border-gray-200/60"
          />
        )
      }
      if (messageType === 'quick_reply' && typeof parsed.text === 'string') {
        const replies = Array.isArray(parsed.quick_replies) ? (parsed.quick_replies as Array<{ title?: string; label?: string }>) : []
        return (
          <div className="space-y-1.5">
            <p className="text-[13px] whitespace-pre-wrap break-words leading-relaxed">
              {parsed.text || (typeof parsed.payload === 'string' ? parsed.payload : '')}
            </p>
            {msg.direction === 'in' && typeof parsed.payload === 'string' && (
              <p className="text-[10px] text-gray-400">選択ボタン押下</p>
            )}
            {replies.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {replies.map((r, i) => (
                  <span
                    key={i}
                    className={`text-[11px] px-2 py-0.5 rounded-full border ${
                      isManualOut
                        ? 'border-white/50 text-white/95 bg-white/10'
                        : 'border-[#0095F6]/50 text-[#0095F6] bg-white'
                    }`}
                  >
                    {r.title || r.label || '選択肢'}
                  </span>
                ))}
              </div>
            )}
          </div>
        )
      }
      if (typeof parsed.text === 'string') {
        return (
          <p className="text-[13px] whitespace-pre-wrap break-words leading-relaxed">
            {parsed.text}
          </p>
        )
      }
      if (messageType === 'template' && Array.isArray(parsed.elements)) {
        const first = parsed.elements[0] as { title?: string; subtitle?: string } | undefined
        return (
          <div className="text-[13px]">
            <p className="font-semibold">{first?.title ?? '[テンプレート]'}</p>
            {first?.subtitle && <p className="text-xs opacity-80 mt-0.5">{first.subtitle}</p>}
          </div>
        )
      }
    }
  } catch { /* plain text fallback */ }

  if (content.startsWith('[ボタン]')) {
    const label = content.replace('[ボタン]', '').trim()
    return (
      <div>
        <p className="text-[13px] whitespace-pre-wrap break-words leading-relaxed">{label || 'ボタン'}</p>
        <p className="text-[10px] text-gray-400 mt-0.5">ボタン押下</p>
      </div>
    )
  }

  if (messageType === 'image') {
    return <span className="text-xs opacity-80">[画像]</span>
  }

  return <p className="text-[13px] whitespace-pre-wrap break-words leading-relaxed">{content}</p>
}

// ── Snippet Manager Modal (Admin / Owner) ──

function SnippetEditorModal({
  open,
  snippets,
  onClose,
  onSaved,
}: {
  open: boolean
  snippets: ChatSnippet[]
  onClose: () => void
  onSaved: (items: ChatSnippet[]) => void
}) {
  const [draft, setDraft] = useState<ChatSnippet[]>(snippets)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setDraft(snippets.map((s) => ({ ...s })))
      setError('')
    }
  }, [open, snippets])

  if (!open) return null

  const updateItem = (idx: number, patch: Partial<ChatSnippet>) => {
    setDraft((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)))
  }

  const handleSave = async () => {
    const cleaned = draft
      .map((item) => ({
        id: item.id || crypto.randomUUID(),
        title: item.title.trim(),
        category: item.category.trim() || '一般',
        text: item.text.trim(),
      }))
      .filter((item) => item.title && item.text)
    setSaving(true)
    setError('')
    try {
      const saved = await chatSnippetsApi.save(cleaned)
      onSaved(saved)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '定型文の保存に失敗しました')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white rounded-xl border border-gray-200 w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-gray-900">アカウント共有 定型文の管理</h2>
            <p className="text-xs text-gray-500 mt-0.5">すべてのスタッフがチャット画面からワンクリックで呼び出せます</p>
          </div>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700 p-1">
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3 calm-scroll">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
          )}
          {draft.map((item, idx) => (
            <div key={item.id || idx} className="p-3 rounded-lg border border-gray-200 bg-[#f9fafb] space-y-2">
              <div className="flex gap-2">
                <input
                  value={item.title}
                  onChange={(e) => updateItem(idx, { title: e.target.value })}
                  placeholder="タイトル（例：予約確定のご案内）"
                  className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#E1306C]/20"
                />
                <input
                  value={item.category}
                  onChange={(e) => updateItem(idx, { category: e.target.value })}
                  placeholder="カテゴリ"
                  className="w-28 px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#E1306C]/20"
                />
                <button
                  type="button"
                  onClick={() => setDraft((prev) => prev.filter((_, i) => i !== idx))}
                  className="px-2 py-1 text-xs text-red-600 hover:bg-red-50 rounded"
                >
                  削除
                </button>
              </div>
              <textarea
                rows={3}
                value={item.text}
                onChange={(e) => updateItem(idx, { text: e.target.value })}
                placeholder="送信する本文..."
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#E1306C]/20"
              />
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setDraft((prev) => [...prev, { id: crypto.randomUUID(), title: '', category: '予約', text: '' }])
            }
            className="text-xs font-medium text-[#E1306C] hover:underline"
          >
            + 定型文を追加
          </button>
        </div>

        <div className="px-5 py-3 border-t border-gray-200 bg-[#f9fafb] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs font-medium text-gray-600 bg-white border border-gray-200 rounded-lg hover:bg-gray-50"
          >
            キャンセル
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-4 py-1.5 text-xs font-medium text-white rounded-lg disabled:opacity-50"
            style={{ backgroundColor: ACCENT }}
          >
            {saving ? '保存中...' : '保存する'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Customer Dossier Panel (Right Pane + Mobile Drawer) ──

function CustomerDossier({
  friend,
  detail,
  allTags,
  staffList,
  onReloadDetail,
  onInsertReply,
  onError,
}: {
  friend: FollowerApi
  detail: FollowerDetailApi | null
  allTags: Tag[]
  staffList: StaffDirectoryEntry[]
  onReloadDetail: () => Promise<void>
  onInsertReply: (text: string) => void
  onError: (msg: string) => void
}) {
  const current = detail ?? friend
  const [notes, setNotes] = useState(current.notes ?? '')
  const [savingNotes, setSavingNotes] = useState(false)
  const [notesSaved, setNotesSaved] = useState(false)

  const [selectedTagToAdd, setSelectedTagToAdd] = useState('')
  const [tagBusy, setTagBusy] = useState(false)

  const [metaKey, setMetaKey] = useState('')
  const [metaVal, setMetaVal] = useState('')
  const [metaBusy, setMetaBusy] = useState(false)

  const [intakeNoteDraft, setIntakeNoteDraft] = useState<Record<string, string>>({})
  const [intakeBusyId, setIntakeBusyId] = useState<string | null>(null)

  useEffect(() => {
    setNotes(current.notes ?? '')
    setNotesSaved(false)
  }, [current.id, current.notes])

  const saveNotes = async () => {
    setSavingNotes(true)
    setNotesSaved(false)
    try {
      await chatApi.updateChatState(String(current.id), { notes })
      setNotesSaved(true)
      await onReloadDetail()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'メモの保存に失敗しました')
    } finally {
      setSavingNotes(false)
    }
  }

  const handleAddTag = async () => {
    if (!selectedTagToAdd) return
    setTagBusy(true)
    try {
      await api.followers.addTag(String(current.id), selectedTagToAdd)
      setSelectedTagToAdd('')
      await onReloadDetail()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'タグの付与に失敗しました')
    } finally {
      setTagBusy(false)
    }
  }

  const handleRemoveTag = async (tagId: string) => {
    setTagBusy(true)
    try {
      await api.followers.removeTag(String(current.id), tagId)
      await onReloadDetail()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'タグの解除に失敗しました')
    } finally {
      setTagBusy(false)
    }
  }

  const handleAddMeta = async () => {
    if (!metaKey.trim()) return
    setMetaBusy(true)
    try {
      await chatApi.updateMetadata(String(current.id), { [metaKey.trim()]: metaVal.trim() })
      setMetaKey('')
      setMetaVal('')
      await onReloadDetail()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'メタデータの保存に失敗しました')
    } finally {
      setMetaBusy(false)
    }
  }

  const handleUpdateIntake = async (
    session: BookingIntakeSessionApi,
    nextState: 'submitted' | 'confirmed' | 'rescheduling' | 'cancelled',
  ) => {
    setIntakeBusyId(session.id)
    try {
      await bookingIntakeApi.updateSession(session.id, {
        state: nextState,
        staffNote: intakeNoteDraft[session.id] ?? session.staffNote,
      })
      await onReloadDetail()
    } catch (err) {
      onError(err instanceof Error ? err.message : '予約ステータスの更新に失敗しました')
    } finally {
      setIntakeBusyId(null)
    }
  }

  const buildConfirmReplyText = (session: BookingIntakeSessionApi) => {
    const lines = Object.entries(session.answers || {})
      .filter(([, v]) => v)
      .map(([k, v]) => `・${k}: ${v}`)
    const name = current.displayName || (current.username ? `@${current.username}` : 'お客様')
    return `${name}様\n\nご予約のご希望ありがとうございます。以下の内容で承りました。\n${lines.join('\n')}\n\n当日お会いできるのを楽しみにしております。ご変更等ございましたらこちらのDMにてお知らせください。`
  }

  const existingTagIds = new Set((current.tags ?? []).map((t) => String(t.id)))
  const availableTags = allTags.filter((t) => !existingTagIds.has(String(t.id)))
  const metaEntries = Object.entries(current.metadata ?? {}).filter(
    ([k, v]) => k !== '{}' && v !== null && v !== undefined && typeof v !== 'object',
  )
  const intakeSessions = detail?.intakeSessions ?? []

  return (
    <div className="flex flex-col h-full overflow-y-auto calm-scroll divide-y divide-gray-200/80">
      {/* Profile */}
      <div className="p-4">
        <div className="flex items-center gap-3">
          <FollowerAvatar
            igsid={current.igsid}
            username={current.username}
            displayName={current.displayName}
            size="lg"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-gray-900 truncate">
              {current.displayName || current.username || current.igsid}
            </p>
            {current.username && (
              <p className="text-xs text-gray-500 truncate">@{current.username}</p>
            )}
            <div className="flex flex-wrap gap-1.5 mt-1.5">
              <span
                className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${
                  current.isFollowing
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-gray-50 text-gray-500 border-gray-200'
                }`}
              >
                {current.isFollowing ? 'フォロー中' : '未フォロー'}
              </span>
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 tabular-nums">
                スコア {current.score}
              </span>
            </div>
          </div>
        </div>
        {current.username && (
          <a
            href={`https://instagram.com/${current.username}`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-[#E1306C] hover:underline"
          >
            Instagram プロフィールを開く ↗
          </a>
        )}
      </div>

      {/* Booking intake sessions */}
      {intakeSessions.length > 0 && (
        <div className="p-4 space-y-3 bg-[#f9fafb]/70">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
              予約聴取・受付内容
            </h3>
            <Link href="/forms" className="text-[11px] text-[#E1306C] hover:underline">
              一覧へ
            </Link>
          </div>
          {intakeSessions.slice(0, 2).map((session) => {
            const st = INTAKE_STATE_META[session.state] ?? { label: session.state, cls: 'bg-gray-100 text-gray-600 border-gray-200' }
            const noteVal = intakeNoteDraft[session.id] ?? session.staffNote ?? ''
            return (
              <div key={session.id} className="rounded-lg border border-gray-200 bg-white p-3 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-semibold text-gray-900 truncate">
                    {session.flowName || '予約聴取'}
                  </p>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${st.cls}`}>
                    {st.label}
                  </span>
                </div>
                {session.answerSummary && session.answerSummary.length > 0 ? (
                  <dl className="space-y-1 text-xs border-t border-gray-100 pt-2">
                    {session.answerSummary.map((row) => (
                      <div key={row.key} className="grid grid-cols-[88px_1fr] gap-2">
                        <dt className="text-gray-500 truncate">{row.label}</dt>
                        <dd className="text-gray-900 font-medium break-words">{row.value || '—'}</dd>
                      </div>
                    ))}
                  </dl>
                ) : Object.keys(session.answers || {}).length > 0 ? (
                  <dl className="space-y-1 text-xs border-t border-gray-100 pt-2">
                    {Object.entries(session.answers).map(([k, v]) => (
                      <div key={k} className="grid grid-cols-[88px_1fr] gap-2">
                        <dt className="text-gray-500 truncate">{k}</dt>
                        <dd className="text-gray-900 font-medium break-words">{v || '—'}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="text-[11px] text-gray-400">回答収集中（ステップ {session.currentStepIndex + 1}）</p>
                )}
                <input
                  type="text"
                  value={noteVal}
                  onChange={(e) => setIntakeNoteDraft((prev) => ({ ...prev, [session.id]: e.target.value }))}
                  placeholder="受付メモ（例：担当Dr確認済）"
                  className="w-full px-2 py-1 text-xs border border-gray-200 rounded focus:outline-none focus:ring-1 focus:ring-[#E1306C]/30"
                />
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={intakeBusyId === session.id}
                    onClick={() => handleUpdateIntake(session, 'confirmed')}
                    className="px-2 py-1 text-[11px] font-medium rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    確定
                  </button>
                  <button
                    type="button"
                    disabled={intakeBusyId === session.id}
                    onClick={() => handleUpdateIntake(session, 'rescheduling')}
                    className="px-2 py-1 text-[11px] font-medium rounded border border-gray-200 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    日程調整
                  </button>
                  <button
                    type="button"
                    disabled={intakeBusyId === session.id}
                    onClick={() => handleUpdateIntake(session, 'cancelled')}
                    className="px-2 py-1 text-[11px] font-medium rounded border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50"
                  >
                    キャンセル
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onInsertReply(buildConfirmReplyText(session))}
                  className="w-full py-1.5 text-[11px] font-medium rounded-lg border border-[#E1306C]/40 text-[#a61e4d] bg-[#fdf2f6]/60 hover:bg-[#fdf2f6] transition-colors"
                >
                  確定案内を返信欄に挿入
                </button>
              </div>
            )
          })}
        </div>
      )}

      {/* Staff internal notes */}
      <div className="p-4 space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
            スタッフ内部メモ
          </h3>
          {notesSaved && <span className="text-[11px] text-emerald-600 font-medium">保存済</span>}
        </div>
        <textarea
          rows={3}
          value={notes}
          onChange={(e) => { setNotes(e.target.value); setNotesSaved(false) }}
          placeholder="引き継ぎ事項・注意点（顧客には表示されません）"
          className="w-full px-2.5 py-2 text-xs border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E1306C]/20"
        />
        <div className="flex justify-end">
          <button
            type="button"
            disabled={savingNotes}
            onClick={saveNotes}
            className="px-3 py-1 text-xs font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            {savingNotes ? '保存中...' : 'メモを保存'}
          </button>
        </div>
      </div>

      {/* Tags */}
      <div className="p-4 space-y-2.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">タグ</h3>
        <div className="flex flex-wrap gap-1.5">
          {(current.tags ?? []).length === 0 ? (
            <span className="text-xs text-gray-400">タグなし</span>
          ) : (
            current.tags.map((tag) => (
              <span
                key={tag.id}
                className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border bg-white"
                style={{ color: tag.color || '#374151', borderColor: (tag.color || '#d1d5db') + '60' }}
              >
                {tag.name}
                <button
                  type="button"
                  disabled={tagBusy}
                  onClick={() => handleRemoveTag(String(tag.id))}
                  aria-label={`${tag.name}を外す`}
                  className="opacity-60 hover:opacity-100 ml-0.5"
                >
                  ×
                </button>
              </span>
            ))
          )}
        </div>
        {availableTags.length > 0 && (
          <div className="flex gap-1.5">
            <select
              value={selectedTagToAdd}
              onChange={(e) => setSelectedTagToAdd(e.target.value)}
              className="flex-1 text-xs px-2 py-1.5 border border-gray-200 rounded-lg bg-white"
            >
              <option value="">タグを追加...</option>
              {availableTags.map((t) => (
                <option key={t.id} value={String(t.id)}>{t.name}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedTagToAdd || tagBusy}
              onClick={handleAddTag}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-40"
            >
              追加
            </button>
          </div>
        )}
      </div>

      {/* Metadata */}
      <div className="p-4 space-y-2.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">顧客属性・メタデータ</h3>
        {metaEntries.length > 0 ? (
          <dl className="space-y-1.5 text-xs">
            {metaEntries.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2 py-0.5 border-b border-gray-100 last:border-0">
                <dt className="text-gray-500 truncate">{k}</dt>
                <dd className="text-gray-900 font-medium text-right break-words max-w-[150px]">{String(v)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-xs text-gray-400">属性なし</p>
        )}
        <div className="flex gap-1 pt-1">
          <input
            value={metaKey}
            onChange={(e) => setMetaKey(e.target.value)}
            placeholder="項目名"
            className="w-24 px-2 py-1 text-xs border border-gray-200 rounded bg-white"
          />
          <input
            value={metaVal}
            onChange={(e) => setMetaVal(e.target.value)}
            placeholder="値"
            className="flex-1 min-w-0 px-2 py-1 text-xs border border-gray-200 rounded bg-white"
          />
          <button
            type="button"
            disabled={!metaKey.trim() || metaBusy}
            onClick={handleAddMeta}
            className="px-2 py-1 text-xs font-medium rounded border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-40"
          >
            保存
          </button>
        </div>
      </div>

      {/* Scenarios & System info */}
      <div className="p-4 space-y-2.5 text-xs">
        {detail?.scenarios && detail.scenarios.length > 0 && (
          <div className="space-y-1.5 pb-2 border-b border-gray-100">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">登録シナリオ</h3>
            {detail.scenarios.map((sc) => (
              <div key={sc.id} className="flex items-center justify-between gap-2">
                <span className="text-gray-800 truncate">{sc.scenarioName || `Scenario #${sc.scenarioId}`}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 shrink-0">
                  {sc.status} (Step {sc.currentStepOrder})
                </span>
              </div>
            ))}
          </div>
        )}
        <div className="space-y-1 text-gray-500">
          <div className="flex justify-between">
            <span>担当スタッフ</span>
            <span className="text-gray-800">
              {staffList.find((s) => s.id === current.assignedStaffId)?.name || '未割当'}
            </span>
          </div>
          <div className="flex justify-between">
            <span>IGSID</span>
            <span className="font-mono text-[11px] text-gray-600">{current.igsid || '—'}</span>
          </div>
          <div className="flex justify-between">
            <span>初回接触</span>
            <span className="tabular-nums">
              {current.createdAt ? new Date(current.createdAt).toLocaleDateString('ja-JP') : '—'}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Main Chat Workspace ──

type FilterTab = 'all' | 'unread' | 'in_progress' | 'intake' | 'window'

export default function ChatsPage() {
  const { selectedAccountId } = useAccount()
  const [role, setRole] = useState<'owner' | 'admin' | 'staff'>('owner')

  const [threads, setThreads] = useState<FollowerApi[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<FollowerDetailApi | null>(null)
  const [messages, setMessages] = useState<ChatMessageApi[]>([])

  const [loadingList, setLoadingList] = useState(true)
  const [loadingMsgs, setLoadingMsgs] = useState(false)
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null)
  const [error, setError] = useState('')

  // Filters
  const [filterTab, setFilterTab] = useState<FilterTab>('all')
  const [search, setSearch] = useState('')
  const [tagFilter, setTagFilter] = useState('')

  // Reference data
  const [allTags, setAllTags] = useState<Tag[]>([])
  const [staffList, setStaffList] = useState<StaffDirectoryEntry[]>([])
  const [snippets, setSnippets] = useState<ChatSnippet[]>([])
  const [richMessages, setRichMessages] = useState<RichMessage[]>([])
  const [intakeFlows, setIntakeFlows] = useState<BookingIntakeFlowApi[]>([])
  const [intakeMasterEnabled, setIntakeMasterEnabled] = useState(false)

  // Composer state
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [sendByCmdEnter, setSendByCmdEnter] = useState(false)
  const [activePopover, setActivePopover] = useState<null | 'snippets' | 'templates' | 'quick_reply' | 'intake'>(null)
  const [imagePickerOpen, setImagePickerOpen] = useState(false)
  const [snippetModalOpen, setSnippetModalOpen] = useState(false)
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false)

  // Quick reply inline form
  const [qrText, setQrText] = useState('')
  const [qrOptions, setQrOptions] = useState<string[]>(['はい', 'いいえ'])

  const isComposingRef = useRef(false)
  const sendLockRef = useRef(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const nearBottomRef = useRef(true)
  const msgAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const rawRole = sessionStorage.getItem('igh_staff_role')
    if (rawRole === 'owner' || rawRole === 'admin' || rawRole === 'staff') setRole(rawRole)
    setSendByCmdEnter(localStorage.getItem('igh_chat_cmd_enter') === '1')
    // Read ?friendId= safely on client (static-export safe)
    const params = new URLSearchParams(window.location.search)
    const initialFriendId = params.get('friendId')
    if (initialFriendId) setSelectedId(initialFriendId)
  }, [])

  const loadReferenceData = useCallback(async () => {
    const [tagsRes, staffRes, snipRes, richRes, flowsRes, intakeSetRes] = await Promise.allSettled([
      api.tags.list(),
      staffAdminApi.directory(),
      chatSnippetsApi.list(),
      richMessagesApi.list(),
      bookingIntakeApi.listFlows(),
      bookingIntakeApi.getSettings(),
    ])
    if (tagsRes.status === 'fulfilled' && tagsRes.value.data) setAllTags(tagsRes.value.data)
    if (staffRes.status === 'fulfilled') setStaffList(staffRes.value)
    if (snipRes.status === 'fulfilled') setSnippets(snipRes.value)
    if (richRes.status === 'fulfilled') setRichMessages(richRes.value)
    if (flowsRes.status === 'fulfilled') setIntakeFlows(flowsRes.value)
    if (intakeSetRes.status === 'fulfilled') setIntakeMasterEnabled(intakeSetRes.value.enabled)
  }, [])

  const loadThreads = useCallback(async (silent = false) => {
    if (!silent) setLoadingList(true)
    try {
      const res = await chatApi.listThreads({
        limit: 100,
        search: search || undefined,
        tagId: tagFilter || undefined,
        chatStatus: filterTab === 'unread' ? 'unread' : filterTab === 'in_progress' ? 'in_progress' : '',
        hasIntake: filterTab === 'intake',
        window: filterTab === 'window' ? 'open' : '',
      })
      setThreads(res.items)
      setLastSyncedAt(new Date())
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : 'スレッドの読み込みに失敗しました')
    } finally {
      if (!silent) setLoadingList(false)
    }
  }, [search, tagFilter, filterTab])

  const loadSelectedConversation = useCallback(async (friendId: string, silent = false) => {
    msgAbortRef.current?.abort()
    const ac = new AbortController()
    msgAbortRef.current = ac
    if (!silent) setLoadingMsgs(true)
    try {
      const [msgs, det] = await Promise.all([
        chatApi.listMessages(friendId, ac.signal),
        chatApi.getDetail(friendId, ac.signal),
      ])
      if (!ac.signal.aborted) {
        setMessages(msgs)
        setDetail(det)
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (!silent) setError(err instanceof Error ? err.message : '会話の取得に失敗しました')
    } finally {
      if (!ac.signal.aborted && !silent) setLoadingMsgs(false)
    }
  }, [])

  useEffect(() => {
    loadReferenceData()
  }, [selectedAccountId, loadReferenceData])

  useEffect(() => {
    loadThreads(false)
  }, [selectedAccountId, loadThreads])

  useEffect(() => {
    if (!selectedId) {
      setMessages([])
      setDetail(null)
      return
    }
    nearBottomRef.current = true
    loadSelectedConversation(selectedId, false)
    return () => { msgAbortRef.current?.abort() }
  }, [selectedId, loadSelectedConversation])

  // Lightweight 15s polling when tab is visible
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden) return
      loadThreads(true)
      if (selectedId) loadSelectedConversation(selectedId, true)
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [loadThreads, loadSelectedConversation, selectedId])

  useEffect(() => {
    if (!messages.length) return
    if (scrollRef.current && (loadingMsgs || nearBottomRef.current)) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages, loadingMsgs])

  const selectedThread = detail ?? threads.find((f) => String(f.id) === selectedId) ?? null
  const canSendNow = selectedThread ? selectedThread.windowOpen !== false && selectedThread.messagingOwner !== 'standby' : false

  const handleStatePatch = async (patch: Parameters<typeof chatApi.updateChatState>[1]) => {
    if (!selectedId) return
    setError('')
    try {
      const updated = await chatApi.updateChatState(selectedId, patch)
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              chatStatus: updated.status,
              assignedStaffId: updated.assignedStaffId,
              notes: updated.notes,
              autoReplyPaused: updated.autoReplyPaused,
            }
          : prev,
      )
      setThreads((prev) =>
        prev.map((t) =>
          String(t.id) === selectedId
            ? {
                ...t,
                chatStatus: updated.status,
                assignedStaffId: updated.assignedStaffId,
                autoReplyPaused: updated.autoReplyPaused,
              }
            : t,
        ),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : '状態の更新に失敗しました')
    }
  }

  const handleSendText = async () => {
    if (!selectedId || !message.trim() || sending || sendLockRef.current || !canSendNow) return
    sendLockRef.current = true
    setSending(true)
    setError('')
    const text = message.trim()
    try {
      await chatApi.sendMessage(selectedId, {
        messageType: 'text',
        content: JSON.stringify({ text }),
      })
      setMessage('')
      await Promise.all([loadSelectedConversation(selectedId, true), loadThreads(true)])
    } catch (err) {
      setError(err instanceof Error ? err.message : '送信に失敗しました')
    } finally {
      setSending(false)
      sendLockRef.current = false
    }
  }

  const handleSendImage = async (url: string) => {
    if (!selectedId || !canSendNow) return
    setSending(true)
    setError('')
    try {
      await chatApi.sendMessage(selectedId, {
        messageType: 'image',
        content: JSON.stringify({ url }),
      })
      await Promise.all([loadSelectedConversation(selectedId, true), loadThreads(true)])
    } catch (err) {
      setError(err instanceof Error ? err.message : '画像送信に失敗しました')
    } finally {
      setSending(false)
    }
  }

  const handleSendRichTemplate = async (rm: RichMessage) => {
    if (!selectedId || !canSendNow) return
    setSending(true)
    setError('')
    setActivePopover(null)
    try {
      await chatApi.sendMessage(selectedId, {
        messageType: 'template',
        content: JSON.stringify({ kind: 'rich', blocks: rm.blocks }),
        richMessageId: rm.id,
      })
      await Promise.all([loadSelectedConversation(selectedId, true), loadThreads(true)])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'テンプレート送信に失敗しました')
    } finally {
      setSending(false)
    }
  }

  const handleSendQuickReply = async () => {
    if (!selectedId || !canSendNow) return
    const opts = qrOptions.map((o) => o.trim()).filter(Boolean)
    if (!qrText.trim() || opts.length === 0) return
    setSending(true)
    setError('')
    setActivePopover(null)
    try {
      await chatApi.sendMessage(selectedId, {
        messageType: 'quick_reply',
        content: JSON.stringify({
          text: qrText.trim(),
          quick_replies: opts.map((title) => ({ content_type: 'text', title, payload: title })),
        }),
      })
      setQrText('')
      setQrOptions(['はい', 'いいえ'])
      await Promise.all([loadSelectedConversation(selectedId, true), loadThreads(true)])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'クイックリプライ送信に失敗しました')
    } finally {
      setSending(false)
    }
  }

  const handleStartIntake = async (flowId: string) => {
    if (!selectedId) return
    setSending(true)
    setError('')
    setActivePopover(null)
    try {
      await bookingIntakeApi.startSession({ flowId, followerId: selectedId })
      await Promise.all([loadSelectedConversation(selectedId, true), loadThreads(true)])
    } catch (err) {
      setError(err instanceof Error ? err.message : '予約聴取の開始に失敗しました')
    } finally {
      setSending(false)
    }
  }

  const toggleSendKeyMode = () => {
    const next = !sendByCmdEnter
    setSendByCmdEnter(next)
    localStorage.setItem('igh_chat_cmd_enter', next ? '1' : '0')
  }

  return (
    <div className="-mx-4 -mt-[72px] lg:-mx-8 lg:-mt-8 -mb-6 lg:-mb-8 flex flex-col h-screen bg-[#f6f7f9]">
      {/* Top Workspace Bar */}
      <div className="px-4 lg:px-5 pt-[68px] lg:pt-2.5 pb-2.5 border-b border-gray-200 bg-white flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <div
            className="w-6 h-6 rounded-md flex items-center justify-center text-white text-[10px] font-bold shrink-0"
            style={{ background: 'linear-gradient(135deg, #f09433, #e6683c, #dc2743, #cc2366, #bc1888)' }}
          >
            DM
          </div>
          <h1 className="text-sm font-bold text-gray-900">チャットワークスペース</h1>
          <span className="text-xs text-gray-500 tabular-nums">{threads.length} 件</span>
          {!intakeMasterEnabled && (
            <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
              予約聴取：テスト待機中（OFF）
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-gray-500">
          {lastSyncedAt && (
            <span className="hidden sm:inline tabular-nums">
              最終同期 {lastSyncedAt.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              loadThreads(false)
              if (selectedId) loadSelectedConversation(selectedId, false)
            }}
            className="px-2.5 py-1 rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 font-medium transition-colors"
          >
            更新
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="px-4 py-2 bg-red-50 border-b border-red-200 text-xs text-red-700 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="text-red-500 hover:text-red-700 ml-3">
            ✕
          </button>
        </div>
      )}

      {/* 3-Pane Body */}
      <div className="flex flex-1 min-h-0">
        {/* Col 1: Thread Inbox */}
        <div
          className={`w-full lg:w-[292px] border-r border-gray-200 bg-white flex flex-col shrink-0 ${
            selectedId ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Search & Filters */}
          <div className="p-2.5 border-b border-gray-200 space-y-2 shrink-0">
            <div className="flex gap-1.5">
              <input
                type="text"
                placeholder="名前・@ユーザー名で検索..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E1306C]/20"
              />
              {allTags.length > 0 && (
                <select
                  aria-label="タグで絞り込み"
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                  className="w-24 px-1.5 py-1.5 text-xs border border-gray-200 rounded-lg bg-white text-gray-700"
                >
                  <option value="">全タグ</option>
                  {allTags.map((t) => (
                    <option key={t.id} value={String(t.id)}>{t.name}</option>
                  ))}
                </select>
              )}
            </div>
            <div className="flex gap-1 overflow-x-auto pb-0.5 calm-scroll">
              {(
                [
                  { id: 'all', label: 'すべて' },
                  { id: 'unread', label: '未対応' },
                  { id: 'in_progress', label: '対応中' },
                  { id: 'intake', label: '予約あり' },
                  { id: 'window', label: '24h枠内' },
                ] as Array<{ id: FilterTab; label: string }>
              ).map((tab) => {
                const active = filterTab === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterTab(tab.id)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-[#fdf2f6] text-[#a61e4d]'
                        : 'text-gray-500 hover:bg-gray-100 hover:text-gray-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Thread Rows */}
          <div className="flex-1 overflow-y-auto min-h-0 calm-scroll divide-y divide-gray-100">
            {loadingList ? (
              <div className="p-2.5 space-y-2">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-14 animate-pulse rounded-lg bg-gray-100" />
                ))}
              </div>
            ) : threads.length === 0 ? (
              <div className="p-6 text-center text-xs text-gray-400">該当する会話はありません</div>
            ) : (
              threads.map((f) => {
                const active = String(f.id) === selectedId
                const status = f.chatStatus ?? 'unread'
                const statusMeta = CHAT_STATUS_META[status]
                const intakeBadge = f.activeIntake ? INTAKE_STATE_META[f.activeIntake.state] : null
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setSelectedId(String(f.id))}
                    className={`w-full flex items-start gap-2.5 px-3 py-2.5 text-left transition-colors ${
                      active ? 'bg-[#fdf2f6]/80' : 'hover:bg-[#f9fafb]'
                    }`}
                  >
                    <div className="relative shrink-0 mt-0.5">
                      <FollowerAvatar
                        igsid={f.igsid}
                        username={f.username}
                        displayName={f.displayName}
                        size="sm"
                      />
                      <span
                        title={f.windowOpen ? '24時間送信枠内' : '24時間枠外'}
                        className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${
                          f.messagingOwner === 'standby'
                            ? 'bg-amber-400'
                            : f.windowOpen
                              ? 'bg-emerald-500'
                              : 'bg-gray-300'
                        }`}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <p className={`text-[13px] font-semibold truncate ${active ? 'text-[#a61e4d]' : 'text-gray-900'}`}>
                          {f.displayName || f.username || f.igsid}
                        </p>
                        <span className="text-[10px] text-gray-400 tabular-nums shrink-0">
                          {formatCompactTime(f.lastMessageAt || f.updatedAt)}
                        </span>
                      </div>
                      <p className="text-[11px] text-gray-500 truncate mt-0.5">
                        {f.lastMessagePreview || (f.username ? `@${f.username}` : 'メッセージ履歴なし')}
                      </p>
                      <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                        {status === 'unread' && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#a61e4d]">
                            <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />
                            未対応
                          </span>
                        )}
                        {status === 'in_progress' && (
                          <span className="text-[10px] font-medium text-amber-700">対応中</span>
                        )}
                        {f.autoReplyPaused && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-medium bg-amber-100 text-amber-800">
                            自動停止
                          </span>
                        )}
                        {intakeBadge && (
                          <span className={`px-1.5 py-0.2 rounded-full text-[9px] font-semibold border ${intakeBadge.cls}`}>
                            {intakeBadge.label}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </div>

        {/* Col 2: Conversation & Composer */}
        <div
          className={`flex-1 flex flex-col min-w-0 min-h-0 border-r border-gray-200 bg-[#f6f7f9] ${
            selectedId ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {!selectedId || !selectedThread ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-6">
              <div className="w-12 h-12 rounded-2xl bg-white border border-gray-200 flex items-center justify-center text-gray-400 mb-3">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                </svg>
              </div>
              <p className="text-sm font-semibold text-gray-800">左の一覧から会話を選択してください</p>
              <p className="text-xs text-gray-500 mt-1">
                24時間送信枠・予約聴取状況・タグ・メモを確認しながら応対できます
              </p>
            </div>
          ) : (
            <>
              {/* Conversation Header */}
              <div className="px-3.5 py-2.5 border-b border-gray-200 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="lg:hidden p-1.5 -ml-1 rounded-lg hover:bg-gray-100 text-gray-600"
                    aria-label="一覧へ戻る"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                    </svg>
                  </button>
                  <FollowerAvatar
                    igsid={selectedThread.igsid}
                    username={selectedThread.username}
                    displayName={selectedThread.displayName}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-bold text-gray-900 truncate">
                        {selectedThread.displayName || selectedThread.username || selectedThread.igsid}
                      </p>
                      {/* 24h Window / Standby Pill */}
                      {selectedThread.messagingOwner === 'standby' ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          他アプリ担当 (standby)
                        </span>
                      ) : selectedThread.windowOpen ? (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border tabular-nums ${
                            (selectedThread.windowRemainingSeconds ?? 99999) < 4 * 3600
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          返信可能・{formatRemainingWindow(selectedThread.windowRemainingSeconds)}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-50 text-red-700 border border-red-200">
                          24時間枠外（返信待ち）
                        </span>
                      )}
                    </div>
                    {selectedThread.username && (
                      <p className="text-[11px] text-gray-500">@{selectedThread.username}</p>
                    )}
                  </div>
                </div>

                {/* Staff Controls */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <select
                    aria-label="対応ステータス"
                    value={selectedThread.chatStatus ?? 'unread'}
                    onChange={(e) => handleStatePatch({ status: e.target.value as ChatStatus })}
                    className="text-xs px-2 py-1 rounded-lg border border-gray-200 bg-white text-gray-800 font-medium"
                  >
                    <option value="unread">未対応</option>
                    <option value="in_progress">対応中</option>
                    <option value="resolved">完了</option>
                  </select>

                  <select
                    aria-label="担当者"
                    value={selectedThread.assignedStaffId ?? ''}
                    onChange={(e) => handleStatePatch({ assignedStaffId: e.target.value || null })}
                    className="text-xs px-2 py-1 rounded-lg border border-gray-200 bg-white text-gray-700 max-w-[120px]"
                  >
                    <option value="">担当：未割当</option>
                    {staffList.filter((s) => s.isActive).map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => handleStatePatch({ autoReplyPaused: !selectedThread.autoReplyPaused })}
                    title="ONの間、この顧客への自動応答・予約聴取の自動割り込みを停止します"
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                      selectedThread.autoReplyPaused
                        ? 'bg-amber-50 text-amber-800 border-amber-300'
                        : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    {selectedThread.autoReplyPaused ? '自動応答：一時停止中' : '自動応答：稼働中'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setMobileDetailOpen(true)}
                    className="lg:hidden px-2.5 py-1 rounded-lg text-xs font-medium border border-gray-200 bg-white text-gray-700"
                  >
                    顧客詳細
                  </button>
                </div>
              </div>

              {/* Message Timeline */}
              <div
                ref={scrollRef}
                onScroll={() => {
                  const el = scrollRef.current
                  if (!el) return
                  nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
                }}
                className="flex-1 overflow-y-auto px-4 py-4 space-y-2 min-h-0 calm-scroll"
              >
                {loadingMsgs ? (
                  <div className="space-y-3 py-6">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <div key={i} className={`flex ${i % 2 ? 'justify-end' : 'justify-start'}`}>
                        <div className="h-12 w-56 rounded-2xl bg-gray-200/70 animate-pulse" />
                      </div>
                    ))}
                  </div>
                ) : messages.length === 0 ? (
                  <div className="text-center py-10 text-xs text-gray-400">まだメッセージはありません</div>
                ) : (
                  messages.map((msg, idx) => {
                    const isOut = msg.direction === 'out'
                    const source = detectSourceLabel(msg)
                    const isManualOut = isOut && !source.isAuto
                    const showDivider = idx === 0 || dayKey(messages[idx - 1].createdAt) !== dayKey(msg.createdAt)
                    return (
                      <div key={msg.id}>
                        {showDivider && (
                          <div className="flex items-center justify-center my-3">
                            <span className="px-3 py-0.5 rounded-full text-[10px] font-medium bg-gray-200/70 text-gray-600 tabular-nums">
                              {formatDayDivider(msg.createdAt)}
                            </span>
                          </div>
                        )}
                        <div className={`flex ${isOut ? 'justify-end' : 'justify-start'}`}>
                          <div
                            className={`max-w-[82%] sm:max-w-md rounded-2xl px-3.5 py-2 ${
                              isManualOut
                                ? 'bg-[#E1306C] text-white rounded-br-sm'
                                : isOut
                                  ? 'bg-[#fdf2f6] border border-[#f5c2d7] text-gray-900 rounded-br-sm'
                                  : 'bg-white border border-gray-200 text-gray-900 rounded-bl-sm'
                            }`}
                          >
                            {renderMessageContent(msg, isManualOut)}
                            <div
                              className={`flex items-center gap-1.5 mt-1 text-[10px] tabular-nums ${
                                isManualOut ? 'text-pink-100 justify-end' : 'text-gray-400'
                              }`}
                            >
                              {source.label && (
                                <span
                                  className={`px-1.5 py-0.2 rounded text-[9px] font-medium ${
                                    isManualOut
                                      ? 'bg-white/20 text-white'
                                      : 'bg-white text-[#a61e4d] border border-[#f5c2d7]'
                                  }`}
                                >
                                  {source.label}
                                </span>
                              )}
                              <span>
                                {new Date(msg.createdAt).toLocaleTimeString('ja-JP', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>

              {/* Composer Area */}
              <div className="border-t border-gray-200 bg-white px-3.5 py-2.5 shrink-0 relative">
                {/* Popovers */}
                {activePopover === 'snippets' && (
                  <div className="absolute bottom-full left-3 right-3 sm:right-auto sm:w-96 mb-2 bg-white border border-gray-200 rounded-xl shadow-lg p-3 z-30 max-h-72 flex flex-col">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-gray-800">定型文を挿入</span>
                      <div className="flex items-center gap-2">
                        {role !== 'staff' && (
                          <button
                            type="button"
                            onClick={() => { setActivePopover(null); setSnippetModalOpen(true) }}
                            className="text-[11px] font-medium text-[#E1306C] hover:underline"
                          >
                            定型文を編集
                          </button>
                        )}
                        <button type="button" onClick={() => setActivePopover(null)} className="text-xs text-gray-400">
                          ✕
                        </button>
                      </div>
                    </div>
                    <div className="overflow-y-auto space-y-1.5 calm-scroll">
                      {snippets.length === 0 ? (
                        <p className="text-xs text-gray-400 py-3 text-center">定型文がありません</p>
                      ) : (
                        snippets.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              setMessage((prev) => (prev ? `${prev}\n${s.text}` : s.text))
                              setActivePopover(null)
                            }}
                            className="w-full text-left p-2 rounded-lg border border-gray-100 hover:border-[#E1306C]/40 hover:bg-[#fdf2f6]/40 transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-gray-900">{s.title}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500">{s.category}</span>
                            </div>
                            <p className="text-[11px] text-gray-500 line-clamp-2 mt-0.5">{s.text}</p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {activePopover === 'templates' && (
                  <div className="absolute bottom-full left-3 right-3 sm:right-auto sm:w-96 mb-2 bg-white border border-gray-200 rounded-xl shadow-lg p-3 z-30 max-h-72 flex flex-col">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-gray-800">DMテンプレートを送信</span>
                      <button type="button" onClick={() => setActivePopover(null)} className="text-xs text-gray-400">✕</button>
                    </div>
                    <div className="overflow-y-auto space-y-1.5 calm-scroll">
                      {richMessages.length === 0 ? (
                        <p className="text-xs text-gray-400 py-3 text-center">
                          登録済みDMテンプレートがありません
                        </p>
                      ) : (
                        richMessages.map((rm) => (
                          <button
                            key={rm.id}
                            type="button"
                            disabled={!canSendNow || sending}
                            onClick={() => handleSendRichTemplate(rm)}
                            className="w-full text-left p-2 rounded-lg border border-gray-100 hover:border-[#E1306C]/40 hover:bg-[#fdf2f6]/40 disabled:opacity-40"
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold text-gray-900">{rm.name}</span>
                              <span className="text-[10px] text-gray-400">{rm.blocks.length} ブロック</span>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {activePopover === 'quick_reply' && (
                  <div className="absolute bottom-full left-3 right-3 sm:right-auto sm:w-96 mb-2 bg-white border border-gray-200 rounded-xl shadow-lg p-3.5 z-30 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-800">クイックリプライ送信</span>
                      <button type="button" onClick={() => setActivePopover(null)} className="text-xs text-gray-400">✕</button>
                    </div>
                    <textarea
                      rows={2}
                      value={qrText}
                      onChange={(e) => setQrText(e.target.value)}
                      placeholder="質問文（例：ご希望の時間帯をお選びください）"
                      className="w-full px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg"
                    />
                    <div className="space-y-1.5">
                      <p className="text-[11px] text-gray-500">選択肢ボタン（最大5個）</p>
                      {qrOptions.map((opt, idx) => (
                        <div key={idx} className="flex gap-1.5">
                          <input
                            value={opt}
                            onChange={(e) =>
                              setQrOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                            }
                            placeholder={`選択肢 ${idx + 1}`}
                            className="flex-1 px-2 py-1 text-xs border border-gray-200 rounded"
                          />
                          {qrOptions.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setQrOptions((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-xs text-red-500 px-1.5"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      ))}
                      {qrOptions.length < 5 && (
                        <button
                          type="button"
                          onClick={() => setQrOptions((prev) => [...prev, ''])}
                          className="text-[11px] text-[#E1306C] hover:underline"
                        >
                          + 選択肢を追加
                        </button>
                      )}
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={!canSendNow || sending || !qrText.trim()}
                        onClick={handleSendQuickReply}
                        className="px-3 py-1.5 text-xs font-medium text-white rounded-lg disabled:opacity-40"
                        style={{ backgroundColor: ACCENT }}
                      >
                        クイックリプライ送信
                      </button>
                    </div>
                  </div>
                )}

                {activePopover === 'intake' && (
                  <div className="absolute bottom-full left-3 right-3 sm:right-auto sm:w-96 mb-2 bg-white border border-gray-200 rounded-xl shadow-lg p-3.5 z-30 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-800">チャット予約聴取を開始</span>
                      <button type="button" onClick={() => setActivePopover(null)} className="text-xs text-gray-400">✕</button>
                    </div>
                    {!intakeMasterEnabled && (
                      <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800 leading-relaxed">
                        現在「チャット予約聴取」は全体設定で <strong>OFF（本番安全モード）</strong> です。有効化する場合は「設定 → 配信安全・ガードレール」からONにしてください。
                      </div>
                    )}
                    <div className="space-y-1.5 max-h-48 overflow-y-auto calm-scroll">
                      {intakeFlows.length === 0 ? (
                        <p className="text-xs text-gray-400 py-2">
                          フローが未作成です。「予約聴取・フォーム」から作成できます。
                        </p>
                      ) : (
                        intakeFlows.map((flow) => (
                          <button
                            key={flow.id}
                            type="button"
                            disabled={!intakeMasterEnabled || !canSendNow || sending}
                            onClick={() => handleStartIntake(flow.id)}
                            className="w-full text-left p-2.5 rounded-lg border border-gray-200 hover:border-[#E1306C]/50 hover:bg-[#fdf2f6]/40 disabled:opacity-45"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-gray-900">{flow.name}</span>
                              <span className="text-[10px] text-gray-500 tabular-nums">{flow.steps.length} 問</span>
                            </div>
                            {flow.description && (
                              <p className="text-[11px] text-gray-500 truncate mt-0.5">{flow.description}</p>
                            )}
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {!canSendNow ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                    {selectedThread.messagingOwner === 'standby'
                      ? '現在、他の連携アプリがこの会話の応答を担当しています（standby）。IG Harness からは送信できません。'
                      : 'Instagram の24時間メッセージ枠を過ぎています。顧客から新しいDMが届くと再び送信可能になります。'}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {/* Action Toolbar */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setActivePopover(activePopover === 'snippets' ? null : 'snippets')}
                          className={`px-2 py-1 rounded-md text-xs font-medium border transition-colors ${
                            activePopover === 'snippets'
                              ? 'border-[#E1306C] bg-[#fdf2f6] text-[#a61e4d]'
                              : 'border-gray-200 bg-[#f9fafb] text-gray-700 hover:bg-gray-100'
                          }`}
                        >
                          定型文
                        </button>
                        <button
                          type="button"
                          onClick={() => { setActivePopover(null); setImagePickerOpen(true) }}
                          className="px-2 py-1 rounded-md text-xs font-medium border border-gray-200 bg-[#f9fafb] text-gray-700 hover:bg-gray-100 transition-colors"
                        >
                          画像
                        </button>
                        <button
                          type="button"
                          onClick={() => setActivePopover(activePopover === 'templates' ? null : 'templates')}
                          className={`px-2 py-1 rounded-md text-xs font-medium border transition-colors ${
                            activePopover === 'templates'
                              ? 'border-[#E1306C] bg-[#fdf2f6] text-[#a61e4d]'
                              : 'border-gray-200 bg-[#f9fafb] text-gray-700 hover:bg-gray-100'
                          }`}
                        >
                          テンプレ
                        </button>
                        <button
                          type="button"
                          onClick={() => setActivePopover(activePopover === 'quick_reply' ? null : 'quick_reply')}
                          className={`px-2 py-1 rounded-md text-xs font-medium border transition-colors ${
                            activePopover === 'quick_reply'
                              ? 'border-[#E1306C] bg-[#fdf2f6] text-[#a61e4d]'
                              : 'border-gray-200 bg-[#f9fafb] text-gray-700 hover:bg-gray-100'
                          }`}
                        >
                          選択肢返信
                        </button>
                        <button
                          type="button"
                          onClick={() => setActivePopover(activePopover === 'intake' ? null : 'intake')}
                          className={`px-2 py-1 rounded-md text-xs font-medium border transition-colors ${
                            activePopover === 'intake'
                              ? 'border-[#E1306C] bg-[#fdf2f6] text-[#a61e4d]'
                              : 'border-gray-200 bg-[#f9fafb] text-gray-700 hover:bg-gray-100'
                          }`}
                        >
                          予約聴取を開始
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={toggleSendKeyMode}
                        className="text-[10px] text-gray-400 hover:text-gray-600"
                      >
                        {sendByCmdEnter ? '送信: Ctrl/⌘+Enter' : '送信: Enter（改行 Shift+Enter）'}
                      </button>
                    </div>

                    {/* Multiline Textarea */}
                    <div className="flex items-end gap-2">
                      <textarea
                        rows={2}
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        onCompositionStart={() => { isComposingRef.current = true }}
                        onCompositionEnd={() => { isComposingRef.current = false }}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || isComposingRef.current || e.keyCode === 229) return
                          if (sendByCmdEnter) {
                            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                              e.preventDefault()
                              handleSendText()
                            }
                          } else if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault()
                            handleSendText()
                          }
                        }}
                        placeholder="メッセージを入力..."
                        className="flex-1 resize-none border border-gray-200 rounded-xl px-3 py-2 text-sm bg-[#f9fafb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E1306C]/25 focus:border-[#E1306C]"
                      />
                      <button
                        type="button"
                        onClick={handleSendText}
                        disabled={!message.trim() || sending}
                        className="px-4 py-2.5 rounded-xl text-white text-sm font-semibold disabled:opacity-40 transition-opacity shrink-0"
                        style={{ backgroundColor: ACCENT }}
                      >
                        {sending ? '送信中...' : '送信'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Col 3: Desktop Customer Dossier */}
        <div className="hidden lg:flex w-[310px] bg-white flex-col shrink-0">
          {selectedThread ? (
            <CustomerDossier
              friend={selectedThread}
              detail={detail}
              allTags={allTags}
              staffList={staffList}
              onReloadDetail={async () => {
                if (selectedId) await Promise.all([loadSelectedConversation(selectedId, true), loadThreads(true)])
              }}
              onInsertReply={(text) => setMessage(text)}
              onError={setError}
            />
          ) : (
            <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-gray-400">
              顧客詳細・予約受付内容・メモがここに表示されます
            </div>
          )}
        </div>
      </div>

      {/* Mobile Slide-Over Customer Dossier */}
      {mobileDetailOpen && selectedThread && (
        <div className="lg:hidden fixed inset-0 z-50 flex justify-end bg-black/40" onClick={() => setMobileDetailOpen(false)}>
          <div
            className="w-full max-w-sm bg-white h-full flex flex-col shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
              <span className="text-sm font-bold text-gray-900">顧客詳細・予約管理</span>
              <button
                type="button"
                onClick={() => setMobileDetailOpen(false)}
                className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 min-h-0">
              <CustomerDossier
                friend={selectedThread}
                detail={detail}
                allTags={allTags}
                staffList={staffList}
                onReloadDetail={async () => {
                  if (selectedId) await Promise.all([loadSelectedConversation(selectedId, true), loadThreads(true)])
                }}
                onInsertReply={(text) => {
                  setMessage(text)
                  setMobileDetailOpen(false)
                }}
                onError={setError}
              />
            </div>
          </div>
        </div>
      )}

      {/* Image Picker Modal */}
      <ImagePickerModal
        open={imagePickerOpen}
        onClose={() => setImagePickerOpen(false)}
        onPick={handleSendImage}
      />

      {/* Shared Snippets Editor Modal */}
      <SnippetEditorModal
        open={snippetModalOpen}
        snippets={snippets}
        onClose={() => setSnippetModalOpen(false)}
        onSaved={(items) => setSnippets(items)}
      />
    </div>
  )
}
