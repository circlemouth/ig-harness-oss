'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import type { Tag } from '@ig-harness/shared'
import { api, chatApi } from '@/lib/api'
import type { FollowerApi } from '@/lib/api'
import Header from '@/components/layout/header'
import { FollowerAvatar } from '@/components/follower-avatar'

const PAGE_SIZE = 20

function TagBadge({ tag, onRemove }: { tag: Tag; onRemove?: () => void }) {
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border bg-white"
      style={{ color: tag.color || '#374151', borderColor: (tag.color || '#d1d5db') + '66' }}
    >
      {tag.name}
      {onRemove && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onRemove() }}
          className="opacity-60 hover:opacity-100 ml-0.5"
          aria-label={`${tag.name}を外す`}
        >
          ×
        </button>
      )}
    </span>
  )
}

interface FollowerDetailModalProps {
  follower: FollowerApi
  allTags: Tag[]
  onUpdated: () => Promise<void>
  onClose: () => void
}

function FollowerDetailModal({ follower, allTags, onUpdated, onClose }: FollowerDetailModalProps) {
  const [selectedTagId, setSelectedTagId] = useState('')
  const [metaKey, setMetaKey] = useState('')
  const [metaVal, setMetaVal] = useState('')
  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  const existingTagIds = new Set((follower.tags ?? []).map((t) => String(t.id)))
  const availableTags = allTags.filter((t) => !existingTagIds.has(String(t.id)))
  const metaEntries = Object.entries(follower.metadata ?? {}).filter(
    ([k, v]) => k !== '{}' && v !== null && v !== undefined && typeof v !== 'object',
  )

  const handleAddTag = async () => {
    if (!selectedTagId) return
    setBusy(true)
    setErrMsg('')
    try {
      await api.followers.addTag(String(follower.id), selectedTagId)
      setSelectedTagId('')
      await onUpdated()
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'タグの付与に失敗しました')
    } finally {
      setBusy(false)
    }
  }

  const handleRemoveTag = async (tagId: string) => {
    setBusy(true)
    setErrMsg('')
    try {
      await api.followers.removeTag(String(follower.id), tagId)
      await onUpdated()
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'タグの解除に失敗しました')
    } finally {
      setBusy(false)
    }
  }

  const handleSaveMeta = async () => {
    if (!metaKey.trim()) return
    setBusy(true)
    setErrMsg('')
    try {
      await chatApi.updateMetadata(String(follower.id), { [metaKey.trim()]: metaVal.trim() })
      setMetaKey('')
      setMetaVal('')
      await onUpdated()
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '属性の保存に失敗しました')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="bg-white rounded-xl border border-gray-200 shadow-xl w-full max-w-lg max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <h2 className="text-base font-bold text-gray-900">フォロワー詳細</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg hover:bg-gray-100 transition-colors"
            aria-label="閉じる"
          >
            <svg className="w-5 h-5 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="px-6 py-5 space-y-5 overflow-y-auto calm-scroll">
          {errMsg && (
            <div role="alert" className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {errMsg}
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <FollowerAvatar igsid={follower.igsid} username={follower.username} displayName={follower.displayName} size="lg" />
              <div className="min-w-0">
                <p className="font-bold text-gray-900 truncate">{follower.displayName || follower.username || 'Unknown'}</p>
                {follower.username && <p className="text-xs text-gray-500 truncate">@{follower.username}</p>}
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                      follower.windowOpen
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-gray-100 text-gray-500 border-gray-200'
                    }`}
                  >
                    {follower.messagingOwner === 'standby'
                      ? '他アプリ担当'
                      : follower.windowOpen
                        ? '24h返信可能'
                        : '24h枠外'}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-gray-100 text-gray-600 tabular-nums">
                    スコア {follower.score}
                  </span>
                </div>
              </div>
            </div>
            <Link
              href={`/chats?friendId=${encodeURIComponent(String(follower.id))}`}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold text-white shrink-0 transition-opacity hover:opacity-90"
              style={{ backgroundColor: '#E1306C' }}
            >
              チャットで開く
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs bg-[#f9fafb] rounded-lg border border-gray-200 p-3">
            <div>
              <p className="text-gray-400 mb-0.5">IGSID</p>
              <p className="text-gray-800 font-mono break-all">{follower.igsid || '—'}</p>
            </div>
            <div>
              <p className="text-gray-400 mb-0.5">フォロー状態</p>
              <p className="text-gray-800 font-medium">{follower.isFollowing ? 'フォロー中' : '未フォロー'}</p>
            </div>
            <div>
              <p className="text-gray-400 mb-0.5">初回確認日</p>
              <p className="text-gray-800 tabular-nums">{new Date(follower.createdAt).toLocaleDateString('ja-JP')}</p>
            </div>
            <div>
              <p className="text-gray-400 mb-0.5">更新日</p>
              <p className="text-gray-800 tabular-nums">{new Date(follower.updatedAt).toLocaleDateString('ja-JP')}</p>
            </div>
          </div>

          {/* Tag management */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-gray-700">タグ管理</p>
            <div className="flex flex-wrap gap-1.5">
              {(follower.tags ?? []).length === 0 ? (
                <span className="text-xs text-gray-400">タグなし</span>
              ) : (
                follower.tags.map((tag) => (
                  <TagBadge key={tag.id} tag={tag} onRemove={() => handleRemoveTag(String(tag.id))} />
                ))
              )}
            </div>
            {availableTags.length > 0 && (
              <div className="flex gap-2 pt-1">
                <select
                  value={selectedTagId}
                  onChange={(e) => setSelectedTagId(e.target.value)}
                  className="flex-1 text-xs px-2.5 py-1.5 border border-gray-200 rounded-lg bg-white"
                >
                  <option value="">タグを選択して追加...</option>
                  {availableTags.map((t) => (
                    <option key={t.id} value={String(t.id)}>{t.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedTagId || busy}
                  onClick={handleAddTag}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-40"
                >
                  追加
                </button>
              </div>
            )}
          </div>

          {/* Metadata editor */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-gray-700">顧客属性・メタデータ</p>
            {metaEntries.length > 0 ? (
              <dl className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-[#f9fafb] px-3 py-1 text-xs">
                {metaEntries.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2 py-1.5">
                    <dt className="text-gray-500">{k}</dt>
                    <dd className="text-gray-900 font-medium text-right break-words">{String(v)}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-xs text-gray-400">属性データはまだありません</p>
            )}
            <div className="flex gap-2">
              <input
                value={metaKey}
                onChange={(e) => setMetaKey(e.target.value)}
                placeholder="項目名（例：希望メニュー）"
                className="w-36 px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg bg-white"
              />
              <input
                value={metaVal}
                onChange={(e) => setMetaVal(e.target.value)}
                placeholder="値"
                className="flex-1 px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg bg-white"
              />
              <button
                type="button"
                disabled={!metaKey.trim() || busy}
                onClick={handleSaveMeta}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-40"
              >
                保存
              </button>
            </div>
          </div>
        </div>

        <div className="px-6 py-3.5 border-t border-gray-200 bg-[#f9fafb] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-gray-700 bg-white border border-gray-200 hover:bg-gray-50 rounded-lg"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  )
}

export default function FollowersPage() {
  const [followers, setFollowers] = useState<FollowerApi[]>([])
  const [allTags, setAllTags] = useState<Tag[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [hasNextPage, setHasNextPage] = useState(false)
  const [selectedTagId, setSelectedTagId] = useState('')
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedFollowerId, setSelectedFollowerId] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const loadTags = useCallback(async () => {
    try {
      const res = await api.tags.list()
      if (res.success && res.data) setAllTags(res.data)
    } catch { /* non-blocking */ }
  }, [])

  const loadFollowers = useCallback(async () => {
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setLoading(true)
    setError('')
    try {
      const params: { offset: string; limit: string; tagId?: string; search?: string } = {
        offset: String((page - 1) * PAGE_SIZE),
        limit: String(PAGE_SIZE),
      }
      if (selectedTagId) params.tagId = selectedTagId
      if (search) params.search = search

      const res = await api.followers.list(params, ac.signal)
      if (res.success && res.data) {
        setFollowers(res.data.items)
        setTotal(res.data.total)
        setHasNextPage(res.data.hasNextPage)
      } else {
        setError(res.error || 'エラーが発生しました')
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError('フォロワーの読み込みに失敗しました')
    } finally {
      if (!ac.signal.aborted) setLoading(false)
    }
  }, [page, selectedTagId, search])

  useEffect(() => { loadTags() }, [loadTags])
  useEffect(() => { setPage(1) }, [selectedTagId, search])
  useEffect(() => { loadFollowers() }, [loadFollowers])

  const selectedFollower = followers.find((f) => String(f.id) === selectedFollowerId) ?? null

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    setSearch(searchInput)
  }

  return (
    <div>
      <Header
        title="フォロワー"
        description="コメント・DM等で接触した顧客の管理（タグ付与・属性編集・チャット遷移）"
      />

      {/* Filters */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3 mb-4">
        <form onSubmit={handleSearch} className="flex items-center gap-2">
          <input
            type="text"
            placeholder="ユーザー名・名前で検索"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="text-sm border border-gray-200 rounded-lg px-3 py-2 min-h-[40px] bg-white focus:outline-none focus:ring-2 focus:ring-[#E1306C]/25 w-56"
          />
          <button
            type="submit"
            className="px-3.5 py-2 min-h-[40px] text-sm font-medium text-white rounded-lg transition-opacity hover:opacity-90"
            style={{ backgroundColor: '#E1306C' }}
          >
            検索
          </button>
        </form>
        <div className="flex items-center gap-2">
          <label className="text-xs text-gray-500 font-medium whitespace-nowrap">タグ:</label>
          <select
            className="text-sm border border-gray-200 rounded-lg px-3 py-2 min-h-[40px] bg-white focus:outline-none focus:ring-2 focus:ring-[#E1306C]/25"
            value={selectedTagId}
            onChange={(e) => setSelectedTagId(e.target.value)}
          >
            <option value="">すべて</option>
            {allTags.map((tag) => (
              <option key={tag.id} value={String(tag.id)}>{tag.name}</option>
            ))}
          </select>
        </div>
        <span className="text-sm text-gray-500 tabular-nums">
          {loading ? '読み込み中...' : `${total.toLocaleString('ja-JP')} 件`}
        </span>
      </div>

      {error && (
        <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">{error}</div>
      )}

      {/* List */}
      {loading ? (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="px-4 py-4 border-b border-gray-100 flex items-center gap-4 animate-pulse">
              <div className="w-9 h-9 rounded-full bg-gray-200" />
              <div className="flex-1 space-y-2">
                <div className="h-3 bg-gray-200 rounded w-32" />
                <div className="h-2 bg-gray-100 rounded w-20" />
              </div>
              <div className="h-5 bg-gray-100 rounded-full w-16" />
            </div>
          ))}
        </div>
      ) : followers.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
          <p className="text-gray-500 text-sm">フォロワーが見つかりません</p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden divide-y divide-gray-100">
          {followers.map((follower) => (
            <div
              key={follower.id}
              onClick={() => setSelectedFollowerId(String(follower.id))}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setSelectedFollowerId(String(follower.id)) }}
              className="w-full flex items-center gap-3.5 px-4 py-3 text-left hover:bg-[#f9fafb] transition-colors cursor-pointer"
            >
              <FollowerAvatar igsid={follower.igsid} username={follower.username} displayName={follower.displayName} size="md" className="shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-gray-900 truncate">
                    {follower.displayName || follower.username || 'Unknown'}
                  </p>
                  {follower.windowOpen && (
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                      24h枠内
                    </span>
                  )}
                </div>
                {follower.username && (
                  <p className="text-xs text-gray-500 truncate">@{follower.username}</p>
                )}
              </div>
              <div className="hidden sm:flex flex-wrap gap-1 justify-end shrink-0 max-w-[200px]">
                {follower.tags?.slice(0, 3).map((tag) => (
                  <TagBadge key={tag.id} tag={tag} />
                ))}
              </div>
              <Link
                href={`/chats?friendId=${encodeURIComponent(String(follower.id))}`}
                onClick={(e) => e.stopPropagation()}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-gray-200 bg-white text-gray-700 hover:border-[#E1306C] hover:text-[#a61e4d] transition-colors shrink-0"
              >
                チャット
              </Link>
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {!loading && total > 0 && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mt-4">
          <p className="text-xs text-gray-500 tabular-nums">
            {((page - 1) * PAGE_SIZE) + 1}〜{Math.min(page * PAGE_SIZE, total)} 件 / 全{total.toLocaleString('ja-JP')}件
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
              className="px-3 py-1.5 text-xs border border-gray-200 rounded-lg bg-white hover:bg-gray-50 disabled:opacity-40"
            >
              前へ
            </button>
            <span className="text-xs text-gray-500 px-1 tabular-nums">{page} ページ</span>
            <button
              type="button"
              onClick={() => setPage((p) => p + 1)}
              disabled={!hasNextPage}
              className="px-3 py-1.5 text-xs border border-gray-200 rounded-lg bg-white hover:bg-gray-50 disabled:opacity-40"
            >
              次へ
            </button>
          </div>
        </div>
      )}

      {/* Detail modal */}
      {selectedFollower && (
        <FollowerDetailModal
          follower={selectedFollower}
          allTags={allTags}
          onUpdated={loadFollowers}
          onClose={() => setSelectedFollowerId(null)}
        />
      )}
    </div>
  )
}
