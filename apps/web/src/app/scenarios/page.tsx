'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import type { Tag } from '@ig-harness/shared'
import {
  api,
  type ScenarioApi,
  type ScenarioEnrollmentApi,
  type ScenarioStepApi,
} from '@/lib/api'
import Header from '@/components/layout/header'
import { formatDateTime } from '@/lib/meta-errors'

const ACCENT = '#E1306C'

const TRIGGER_LABELS: Record<string, string> = {
  manual: '手動登録',
  dm_keyword: 'DMキーワード／リンクref',
  comment: 'コメント起点（返信後）',
  follower_add: 'フォロワー追加時',
  friend_add: 'フォロワー追加時',
  tag_added: 'タグ付与時',
}

const TRIGGER_OPTIONS = [
  { value: 'manual', label: '手動登録' },
  { value: 'dm_keyword', label: 'DMキーワード（または ig.me ?ref=）' },
  { value: 'comment', label: 'コメント起点' },
  { value: 'follower_add', label: 'フォロワー追加時' },
]

const CONDITION_OPTIONS = [
  { value: '', label: '条件なし（常に送信）' },
  { value: 'tag_exists', label: '指定タグを持っている場合のみ' },
  { value: 'tag_not_exists', label: '指定タグを持っていない場合のみ' },
  { value: 'user_following', label: 'フォロー中の場合のみ' },
  { value: 'user_not_following', label: '未フォローの場合のみ' },
  { value: 'metadata_equals', label: 'メタデータが一致（key=value）' },
  { value: 'metadata_not_equals', label: 'メタデータが不一致（key=value）' },
]

function parseStepText(step: ScenarioStepApi): string {
  try {
    const parsed = JSON.parse(step.messageContent) as Record<string, unknown>
    if (typeof parsed.text === 'string') return parsed.text
    if (typeof parsed.url === 'string') return `[画像] ${parsed.url}`
  } catch { /* ignore */ }
  return step.messageContent
}

export default function ScenariosPage() {
  const [scenarios, setScenarios] = useState<ScenarioApi[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Create form
  const [showCreate, setShowCreate] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [newTriggerType, setNewTriggerType] = useState('dm_keyword')
  const [newTriggerKeyword, setNewTriggerKeyword] = useState('')
  const [newTriggerTagId, setNewTriggerTagId] = useState('')
  const [newIsActive, setNewIsActive] = useState(false)
  const [saving, setSaving] = useState(false)

  // Selected scenario detail
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ScenarioApi | null>(null)
  const [enrollments, setEnrollments] = useState<ScenarioEnrollmentApi[]>([])
  const [detailTab, setDetailTab] = useState<'steps' | 'settings' | 'enrollments'>('steps')
  const [detailLoading, setDetailLoading] = useState(false)

  // Edit scenario settings draft
  const [editName, setEditName] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [editTriggerType, setEditTriggerType] = useState('manual')
  const [editTriggerKeyword, setEditTriggerKeyword] = useState('')
  const [editTriggerTagId, setEditTriggerTagId] = useState('')

  // Add step form
  const [stepDelay, setStepDelay] = useState('0')
  const [stepType, setStepType] = useState<'text' | 'image' | 'quick_reply'>('text')
  const [stepText, setStepText] = useState('')
  const [stepImageUrl, setStepImageUrl] = useState('')
  const [stepQuickOptions, setStepQuickOptions] = useState('')
  const [stepConditionType, setStepConditionType] = useState('')
  const [stepConditionValue, setStepConditionValue] = useState('')
  const [stepNextOnFalse, setStepNextOnFalse] = useState('')
  const [stepBusy, setStepBusy] = useState(false)

  const loadList = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [sRes, tRes] = await Promise.all([
        api.scenarios.list(),
        api.tags.list().catch(() => ({ success: false, data: [] as Tag[] })),
      ])
      if (sRes.success && sRes.data) setScenarios(sRes.data)
      if (tRes.data) setTags(tRes.data)
    } catch {
      setError('シナリオの読み込みに失敗しました')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true)
    setError('')
    try {
      const [dRes, eRes] = await Promise.all([
        api.scenarios.get(id),
        api.scenarios.enrollments(id).catch(() => ({ success: false, data: [] as ScenarioEnrollmentApi[] })),
      ])
      if (dRes.success && dRes.data) {
        setDetail(dRes.data)
        setEditName(dRes.data.name)
        setEditDesc(dRes.data.description ?? '')
        setEditTriggerType(dRes.data.triggerType)
        setEditTriggerKeyword(dRes.data.triggerKeyword ?? '')
        setEditTriggerTagId(dRes.data.triggerTagId ?? '')
      }
      if (eRes.data) setEnrollments(eRes.data)
    } catch {
      setError('シナリオ詳細の取得に失敗しました')
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => { loadList() }, [loadList])
  useEffect(() => {
    if (selectedId) loadDetail(selectedId)
    else { setDetail(null); setEnrollments([]) }
  }, [selectedId, loadDetail])

  const handleCreate = async () => {
    if (!newName.trim()) { setError('シナリオ名を入力してください'); return }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const res = await api.scenarios.create({
        name: newName.trim(),
        description: newDesc.trim() || null,
        triggerType: newTriggerType,
        triggerKeyword: newTriggerType === 'dm_keyword' ? newTriggerKeyword.trim() || null : null,
        triggerTagId: newTriggerTagId || null,
        isActive: newIsActive,
      })
      if (res.success && res.data) {
        setShowCreate(false)
        setNewName('')
        setNewDesc('')
        setNewTriggerKeyword('')
        setNewTriggerTagId('')
        setNotice('シナリオを作成しました。右のパネルからステップを追加してください。')
        await loadList()
        setSelectedId(String(res.data.id))
      } else {
        setError(res.error || '作成に失敗しました')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '作成に失敗しました')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveSettings = async () => {
    if (!detail || !editName.trim()) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await api.scenarios.update(String(detail.id), {
        name: editName.trim(),
        description: editDesc.trim() || null,
        triggerType: editTriggerType,
        triggerKeyword: editTriggerType === 'dm_keyword' ? editTriggerKeyword.trim() || null : null,
        triggerTagId: editTriggerTagId || null,
      })
      setNotice('シナリオ設定を保存しました')
      await Promise.all([loadList(), loadDetail(String(detail.id))])
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新に失敗しました')
    } finally {
      setSaving(false)
    }
  }

  const handleAddStep = async () => {
    if (!detail) return
    let messageContent = ''
    if (stepType === 'text') {
      if (!stepText.trim()) { setError('本文を入力してください'); return }
      messageContent = JSON.stringify({ text: stepText.trim() })
    } else if (stepType === 'image') {
      if (!stepImageUrl.trim()) { setError('画像URLを入力してください'); return }
      messageContent = JSON.stringify({ url: stepImageUrl.trim() })
    } else {
      const opts = stepQuickOptions.split(/[,、]/).map((s) => s.trim()).filter(Boolean)
      if (!stepText.trim() || opts.length === 0) { setError('本文と選択肢を入力してください'); return }
      messageContent = JSON.stringify({
        text: stepText.trim(),
        quick_replies: opts.map((title) => ({ content_type: 'text', title, payload: title })),
      })
    }

    const nextOrder = (detail.steps?.reduce((max, s) => Math.max(max, s.stepOrder), 0) ?? 0) + 1
    setStepBusy(true)
    setError('')
    setNotice('')
    try {
      await api.scenarios.addStep(String(detail.id), {
        stepOrder: nextOrder,
        delayMinutes: Math.max(0, Number(stepDelay) || 0),
        messageType: stepType,
        messageContent,
        conditionType: stepConditionType || null,
        conditionValue: stepConditionType ? stepConditionValue.trim() || null : null,
        nextStepOnFalse: stepConditionType && stepNextOnFalse.trim() ? Number(stepNextOnFalse) : null,
      })
      setStepText('')
      setStepImageUrl('')
      setStepQuickOptions('')
      setStepDelay('0')
      setStepConditionType('')
      setStepConditionValue('')
      setStepNextOnFalse('')
      setNotice(`ステップ ${nextOrder} を追加しました`)
      await Promise.all([loadList(), loadDetail(String(detail.id))])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ステップの追加に失敗しました')
    } finally {
      setStepBusy(false)
    }
  }

  const handleDeleteStep = async (stepId: string) => {
    if (!detail || !confirm('このステップを削除しますか？')) return
    setStepBusy(true)
    setError('')
    try {
      await api.scenarios.deleteStep(String(detail.id), stepId)
      await Promise.all([loadList(), loadDetail(String(detail.id))])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ステップの削除に失敗しました')
    } finally {
      setStepBusy(false)
    }
  }

  return (
    <div>
      <Header
        title="シナリオ"
        description="DMステップ配信・遅延・条件分岐・キーワード起動・登録者状況を管理します"
        action={
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="px-4 py-2 text-xs font-semibold text-white rounded-lg hover:opacity-90"
            style={{ backgroundColor: ACCENT }}
          >
            + 新規シナリオ
          </button>
        }
      />

      {error && <div role="alert" className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
      {notice && <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{notice}</div>}

      {/* Create form */}
      {showCreate && (
        <section className="mb-5 bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <h2 className="text-sm font-bold text-gray-900">新規シナリオを作成</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-medium text-gray-600 mb-1">シナリオ名 *</label>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="例：初回来店後フォロー配信"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
              />
            </div>
            <div>
              <label className="block font-medium text-gray-600 mb-1">開始トリガー</label>
              <select
                value={newTriggerType}
                onChange={(e) => setNewTriggerType(e.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white"
              >
                {TRIGGER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            {newTriggerType === 'dm_keyword' && (
              <div>
                <label className="block font-medium text-gray-600 mb-1">起動DMキーワード</label>
                <input
                  value={newTriggerKeyword}
                  onChange={(e) => setNewTriggerKeyword(e.target.value)}
                  placeholder="例：料金, 資料請求"
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
                />
              </div>
            )}
            <div>
              <label className="block font-medium text-gray-600 mb-1">説明（任意）</label>
              <input
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="シナリオの目的メモ"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
            <input type="checkbox" checked={newIsActive} onChange={(e) => setNewIsActive(e.target.checked)} />
            作成直後から有効化する（通常はOFFのままステップを作ってから有効化を推奨）
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleCreate}
              className="px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50"
              style={{ backgroundColor: ACCENT }}
            >
              {saving ? '作成中...' : '作成してステップを編集'}
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-4 py-2 text-xs font-medium text-gray-600 border border-gray-200 rounded-lg bg-white"
            >
              キャンセル
            </button>
          </div>
        </section>
      )}

      {/* Split Layout: Scenario List + Step/Enrollment Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-5 items-start">
        {/* Left List */}
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden divide-y divide-gray-100">
          <div className="px-4 py-3 bg-[#f9fafb] border-b border-gray-200 flex items-center justify-between">
            <span className="text-xs font-bold text-gray-700">シナリオ一覧（{scenarios.length}）</span>
          </div>
          {loading ? (
            <div className="p-4 space-y-2">
              {Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-14 rounded-lg bg-gray-100 animate-pulse" />)}
            </div>
          ) : scenarios.length === 0 ? (
            <div className="p-6 text-center text-xs text-gray-400">シナリオがありません</div>
          ) : (
            scenarios.map((sc) => {
              const active = String(sc.id) === selectedId
              return (
                <div
                  key={sc.id}
                  onClick={() => setSelectedId(String(sc.id))}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setSelectedId(String(sc.id)) }}
                  className={`p-3.5 cursor-pointer transition-colors ${active ? 'bg-[#fdf2f6]/80' : 'hover:bg-[#f9fafb]'}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className={`text-sm font-semibold truncate ${active ? 'text-[#a61e4d]' : 'text-gray-900'}`}>
                        {sc.name}
                      </p>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        {TRIGGER_LABELS[sc.triggerType] || sc.triggerType}
                        {sc.triggerKeyword ? ` 「${sc.triggerKeyword}」` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation()
                        await api.scenarios.update(String(sc.id), { isActive: !sc.isActive })
                        await loadList()
                        if (selectedId === String(sc.id)) await loadDetail(String(sc.id))
                      }}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
                        sc.isActive
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-gray-100 text-gray-500 border-gray-200'
                      }`}
                    >
                      {sc.isActive ? '稼働中' : '停止中'}
                    </button>
                  </div>
                  <div className="flex items-center justify-between mt-2 text-[11px] text-gray-400 tabular-nums">
                    <span>{sc.stepCount ?? 0} ステップ</span>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation()
                        if (!confirm(`「${sc.name}」を削除しますか？`)) return
                        await api.scenarios.delete(String(sc.id))
                        if (selectedId === String(sc.id)) setSelectedId(null)
                        await loadList()
                      }}
                      className="text-red-500 hover:underline"
                    >
                      削除
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>

        {/* Right Detail Panel */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 min-w-0">
          {!selectedId ? (
            <div className="py-16 text-center text-xs text-gray-400">
              左の一覧からシナリオを選ぶと、ステップ編集・条件分岐・登録者状況を確認できます
            </div>
          ) : detailLoading || !detail ? (
            <div className="h-40 rounded-lg bg-gray-100 animate-pulse" />
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-gray-200">
                <div>
                  <h2 className="text-base font-bold text-gray-900">{detail.name}</h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {TRIGGER_LABELS[detail.triggerType] || detail.triggerType}
                    {detail.triggerKeyword ? ` ／ キーワード: 「${detail.triggerKeyword}」` : ''}
                  </p>
                </div>
                <div className="flex gap-1">
                  {(['steps', 'settings', 'enrollments'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setDetailTab(t)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                        detailTab === t ? 'bg-[#fdf2f6] text-[#a61e4d]' : 'text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      {t === 'steps'
                        ? `ステップ (${detail.steps?.length ?? 0})`
                        : t === 'settings'
                          ? 'トリガー設定'
                          : `登録者 (${enrollments.length})`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Steps Tab */}
              {detailTab === 'steps' && (
                <div className="space-y-4">
                  {(detail.steps ?? []).length === 0 ? (
                    <p className="text-xs text-gray-400 py-4 text-center border border-dashed border-gray-200 rounded-lg">
                      まだステップがありません。下のフォームから1通目を追加してください。
                    </p>
                  ) : (
                    <ol className="space-y-2.5">
                      {(detail.steps ?? []).map((st) => (
                        <li key={st.id} className="p-3.5 rounded-xl border border-gray-200 bg-[#f9fafb] space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="px-2 py-0.5 rounded bg-[#fdf2f6] text-[#a61e4d] text-[11px] font-bold tabular-nums">
                                Step {st.stepOrder}
                              </span>
                              <span className="text-[11px] text-gray-500 tabular-nums">
                                {st.delayMinutes === 0 ? '即時送信' : `${st.delayMinutes}分後`}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-white border border-gray-200 text-[10px] text-gray-600">
                                {st.messageType}
                              </span>
                              {st.conditionType && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] text-amber-800">
                                  条件: {st.conditionType}{st.conditionValue ? ` (${st.conditionValue})` : ''}
                                  {st.nextStepOnFalse != null ? ` → 不一致時 Step ${st.nextStepOnFalse}` : ''}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={stepBusy}
                              onClick={() => handleDeleteStep(String(st.id))}
                              className="text-xs text-red-600 hover:underline"
                            >
                              削除
                            </button>
                          </div>
                          <p className="text-xs text-gray-800 whitespace-pre-wrap break-words">{parseStepText(st)}</p>
                        </li>
                      ))}
                    </ol>
                  )}

                  {/* Add step form */}
                  <div className="pt-4 border-t border-gray-200 space-y-3 text-xs">
                    <h3 className="font-bold text-gray-800">ステップを追加</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-gray-600 mb-1">遅延時間（分・0で即時）</label>
                        <input
                          type="number"
                          min={0}
                          value={stepDelay}
                          onChange={(e) => setStepDelay(e.target.value)}
                          className="w-full px-3 py-1.5 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-gray-600 mb-1">メッセージ種別</label>
                        <select
                          value={stepType}
                          onChange={(e) => setStepType(e.target.value as 'text' | 'image' | 'quick_reply')}
                          className="w-full px-3 py-1.5 border border-gray-200 rounded-lg bg-white"
                        >
                          <option value="text">テキスト（{`{{name}}`} 変数可）</option>
                          <option value="quick_reply">クイックリプライ（選択肢ボタン）</option>
                          <option value="image">画像 URL</option>
                        </select>
                      </div>
                    </div>

                    {stepType === 'image' ? (
                      <div>
                        <label className="block text-gray-600 mb-1">画像URL</label>
                        <input
                          type="url"
                          value={stepImageUrl}
                          onChange={(e) => setStepImageUrl(e.target.value)}
                          placeholder="https://..."
                          className="w-full px-3 py-1.5 font-mono border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="block text-gray-600 mb-1">送信本文</label>
                        <textarea
                          rows={3}
                          value={stepText}
                          onChange={(e) => setStepText(e.target.value)}
                          placeholder="例：{{name}}様、ご登録ありがとうございます！"
                          className="w-full px-3 py-1.5 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
                        />
                      </div>
                    )}

                    {stepType === 'quick_reply' && (
                      <div>
                        <label className="block text-gray-600 mb-1">選択肢ボタン（カンマ区切り）</label>
                        <input
                          value={stepQuickOptions}
                          onChange={(e) => setStepQuickOptions(e.target.value)}
                          placeholder="例：詳しく見る, 予約を相談する, また今度"
                          className="w-full px-3 py-1.5 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
                        />
                      </div>
                    )}

                    {/* Optional branching condition */}
                    <div className="p-3 rounded-lg bg-[#f9fafb] border border-gray-200 space-y-2">
                      <p className="font-semibold text-gray-700">送信条件・分岐（任意）</p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <select
                          value={stepConditionType}
                          onChange={(e) => setStepConditionType(e.target.value)}
                          className="px-2.5 py-1.5 border border-gray-200 rounded-lg bg-white"
                        >
                          {CONDITION_OPTIONS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                        </select>
                        {stepConditionType && !['user_following', 'user_not_following'].includes(stepConditionType) && (
                          <input
                            value={stepConditionValue}
                            onChange={(e) => setStepConditionValue(e.target.value)}
                            placeholder={stepConditionType.startsWith('tag') ? 'タグID' : 'key=value'}
                            className="px-2.5 py-1.5 border border-gray-200 rounded-lg bg-white"
                          />
                        )}
                        {stepConditionType && (
                          <input
                            type="number"
                            min={1}
                            value={stepNextOnFalse}
                            onChange={(e) => setStepNextOnFalse(e.target.value)}
                            placeholder="不一致時のジャンプ先Step番号"
                            className="px-2.5 py-1.5 border border-gray-200 rounded-lg bg-white"
                          />
                        )}
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={stepBusy}
                        onClick={handleAddStep}
                        className="px-4 py-2 rounded-lg text-xs font-semibold text-white disabled:opacity-50"
                        style={{ backgroundColor: ACCENT }}
                      >
                        {stepBusy ? '追加中...' : '+ このステップを追加'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Settings Tab */}
              {detailTab === 'settings' && (
                <div className="space-y-3 text-xs max-w-lg">
                  <div>
                    <label className="block font-medium text-gray-600 mb-1">シナリオ名</label>
                    <input value={editName} onChange={(e) => setEditName(e.target.value)} className="w-full px-3 py-2 border border-gray-200 rounded-lg" />
                  </div>
                  <div>
                    <label className="block font-medium text-gray-600 mb-1">説明</label>
                    <input value={editDesc} onChange={(e) => setEditDesc(e.target.value)} className="w-full px-3 py-2 border border-gray-200 rounded-lg" />
                  </div>
                  <div>
                    <label className="block font-medium text-gray-600 mb-1">開始トリガー</label>
                    <select value={editTriggerType} onChange={(e) => setEditTriggerType(e.target.value)} className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white">
                      {TRIGGER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                  {editTriggerType === 'dm_keyword' && (
                    <div>
                      <label className="block font-medium text-gray-600 mb-1">DMキーワード</label>
                      <input value={editTriggerKeyword} onChange={(e) => setEditTriggerKeyword(e.target.value)} className="w-full px-3 py-2 border border-gray-200 rounded-lg" />
                    </div>
                  )}
                  <div>
                    <label className="block font-medium text-gray-600 mb-1">関連タグ（任意）</label>
                    <select value={editTriggerTagId} onChange={(e) => setEditTriggerTagId(e.target.value)} className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white">
                      <option value="">なし</option>
                      {tags.map((t) => <option key={t.id} value={String(t.id)}>{t.name}</option>)}
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveSettings}
                    className="px-4 py-2 rounded-lg font-semibold text-white disabled:opacity-50"
                    style={{ backgroundColor: ACCENT }}
                  >
                    {saving ? '保存中...' : '設定を保存'}
                  </button>
                </div>
              )}

              {/* Enrollments Tab */}
              {detailTab === 'enrollments' && (
                <div>
                  {enrollments.length === 0 ? (
                    <p className="text-xs text-gray-400 py-8 text-center">まだ登録されたフォロワーはいません</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="text-left text-[11px] text-gray-500 border-b border-gray-200">
                            <th className="py-2 pr-3 font-medium">フォロワー</th>
                            <th className="py-2 pr-3 font-medium">進捗</th>
                            <th className="py-2 pr-3 font-medium">状態</th>
                            <th className="py-2 pr-3 font-medium">次回予定</th>
                            <th className="py-2 font-medium text-right">操作</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {enrollments.map((en) => (
                            <tr key={en.id}>
                              <td className="py-2.5 pr-3 font-medium text-gray-900">
                                {en.displayName || (en.username ? `@${en.username}` : `#${en.friendId}`)}
                              </td>
                              <td className="py-2.5 pr-3 tabular-nums">Step {en.currentStepOrder}</td>
                              <td className="py-2.5 pr-3">
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-gray-100 text-gray-700">
                                  {en.status}{en.endReason ? ` (${en.endReason})` : ''}
                                </span>
                              </td>
                              <td className="py-2.5 pr-3 text-gray-500 tabular-nums">
                                {en.nextDeliveryAt ? formatDateTime(en.nextDeliveryAt) : '—'}
                              </td>
                              <td className="py-2.5 text-right">
                                <Link
                                  href={`/chats?friendId=${encodeURIComponent(String(en.friendId))}`}
                                  className="text-[#E1306C] hover:underline font-medium"
                                >
                                  チャット
                                </Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
