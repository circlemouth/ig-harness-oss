'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  commentModerationApi,
  type CommentModerationSettingsApi,
  type HiddenCommentEntryApi,
} from '@/lib/api'
import { formatDateTime } from '@/lib/meta-errors'

export default function CommentModerationSection() {
  const [isOwner, setIsOwner] = useState(false)
  const [settings, setSettings] = useState<CommentModerationSettingsApi>({
    enabled: false,
    words: [],
    mediaIds: null,
  })
  const [hidden, setHidden] = useState<HiddenCommentEntryApi[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [unhidingId, setUnhidingId] = useState<string | null>(null)
  const [wordInput, setWordInput] = useState('')
  const [mediaIdsInput, setMediaIdsInput] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    setIsOwner(sessionStorage.getItem('igh_staff_role') === 'owner')
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await commentModerationApi.get()
      setSettings(res.settings)
      setHidden(res.hidden)
      setMediaIdsInput((res.settings.mediaIds ?? []).join(', '))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'コメント保護設定を取得できませんでした')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const addWords = () => {
    const parts = wordInput
      .split(/[,、\n]/)
      .map((w) => w.trim())
      .filter(Boolean)
    if (!parts.length) return
    const next = Array.from(new Set([...settings.words, ...parts])).slice(0, 200)
    setSettings((prev) => ({ ...prev, words: next }))
    setWordInput('')
  }

  const handleSave = async () => {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const parsedMedia = mediaIdsInput
        .split(/[,、\s]+/)
        .map((m) => m.trim())
        .filter(Boolean)
      const saved = await commentModerationApi.save({
        enabled: settings.enabled,
        words: settings.words,
        mediaIds: parsedMedia.length > 0 ? parsedMedia : null,
      })
      setSettings(saved)
      setNotice('コメント自動モデレーション設定を保存しました')
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存に失敗しました')
    } finally {
      setSaving(false)
    }
  }

  const handleUnhide = async (commentId: string) => {
    setUnhidingId(commentId)
    setError('')
    setNotice('')
    try {
      await commentModerationApi.unhide(commentId)
      setNotice('コメントの非表示を解除しました')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '非表示解除に失敗しました')
    } finally {
      setUnhidingId(null)
    }
  }

  return (
    <div className="space-y-5">
      <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-gray-900">コメント自動モデレーション（NGワード自動非表示）</h2>
            <p className="text-xs text-gray-500 mt-1">
              スパムや誹謗中傷などのNGワードを含むコメントを検知すると自動で非表示にし、キャンペーン／コメントDMの発火も抑止します。
              非表示はいつでも下の履歴から元に戻せます。
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-800 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isOwner || loading}
              checked={settings.enabled}
              onChange={(e) => setSettings((prev) => ({ ...prev, enabled: e.target.checked }))}
              className="rounded border-gray-300 text-[#E1306C] focus:ring-[#E1306C]"
            />
            自動非表示を有効にする
          </label>
        </div>

        {!isOwner && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            閲覧モード：NGワードの編集および非表示解除はオーナー権限が必要です。
          </p>
        )}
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

        {/* NG words */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-gray-700">
              NGワード一覧（部分一致・大文字小文字区別なし）
            </label>
            <span className="text-[11px] text-gray-400 tabular-nums">{settings.words.length} / 200 語</span>
          </div>

          {isOwner && (
            <div className="flex gap-2">
              <input
                value={wordInput}
                onChange={(e) => setWordInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addWords() } }}
                placeholder="NGワードを入力（カンマ区切りで複数追加可）"
                className="flex-1 px-3 py-1.5 text-xs border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E1306C]/20"
              />
              <button
                type="button"
                onClick={addWords}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white hover:bg-gray-50"
              >
                追加
              </button>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5 min-h-[36px] p-2.5 rounded-lg bg-[#f9fafb] border border-gray-200">
            {settings.words.length === 0 ? (
              <span className="text-xs text-gray-400">NGワードは未登録です</span>
            ) : (
              settings.words.map((word) => (
                <span
                  key={word}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-white border border-gray-200 text-gray-800"
                >
                  {word}
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() =>
                        setSettings((prev) => ({ ...prev, words: prev.words.filter((w) => w !== word) }))
                      }
                      className="text-gray-400 hover:text-red-600"
                      aria-label={`${word}を削除`}
                    >
                      ×
                    </button>
                  )}
                </span>
              ))
            )}
          </div>
        </div>

        {/* Media scope */}
        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-gray-700">
            対象投稿 ID（任意・空欄ですべての投稿に適用）
          </label>
          <input
            disabled={!isOwner}
            value={mediaIdsInput}
            onChange={(e) => setMediaIdsInput(e.target.value)}
            placeholder="特定投稿のみに限定する場合は Media ID をカンマ区切りで入力"
            className="w-full px-3 py-1.5 text-xs font-mono border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white disabled:bg-gray-100"
          />
        </div>

        {isOwner && (
          <div className="flex justify-end pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#E1306C] hover:opacity-90 disabled:opacity-50"
            >
              {saving ? '保存中...' : 'モデレーション設定を保存'}
            </button>
          </div>
        )}
      </section>

      {/* Hidden comments audit log */}
      <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">自動非表示ログ（直近100件）</h3>
            <p className="text-xs text-gray-500 mt-0.5">誤検知があった場合は「非表示を解除」で復元できます。</p>
          </div>
          <button
            type="button"
            onClick={load}
            className="text-xs text-gray-500 hover:text-gray-800 underline"
          >
            更新
          </button>
        </div>

        {loading ? (
          <div className="h-16 bg-gray-100 rounded-lg animate-pulse" />
        ) : hidden.length === 0 ? (
          <p className="text-xs text-gray-400 text-center py-6 border border-dashed border-gray-200 rounded-lg">
            自動非表示されたコメントはありません
          </p>
        ) : (
          <div className="divide-y divide-gray-100">
            {hidden.map((entry) => (
              <div key={entry.commentId} className="py-3 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <span className="font-semibold text-gray-900">
                      {entry.username ? `@${entry.username}` : 'ユーザー'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 text-[10px] font-medium">
                      一致: {entry.matchedWord}
                    </span>
                    <span className="text-[11px] text-gray-400 tabular-nums">
                      {formatDateTime(entry.hiddenAt)}
                    </span>
                  </div>
                  <p className="text-xs text-gray-700 break-words">{entry.textSnippet}</p>
                </div>
                <div className="shrink-0">
                  {entry.undoneAt ? (
                    <span className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-1 rounded-md">
                      復元済
                    </span>
                  ) : isOwner ? (
                    <button
                      type="button"
                      disabled={unhidingId === entry.commentId}
                      onClick={() => handleUnhide(entry.commentId)}
                      className="px-2.5 py-1 text-xs font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                      {unhidingId === entry.commentId ? '解除中...' : '非表示を解除'}
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
