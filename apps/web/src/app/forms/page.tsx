'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import type { Tag } from '@ig-harness/shared'
import Header from '@/components/layout/header'
import BookingIntakeSimulator from '@/components/booking-intake-simulator'
import {
  api,
  bookingIntakeApi,
  formsApi,
  type BookingIntakeFlowApi,
  type BookingIntakeSessionApi,
  type FormApi,
  type FormField,
  type FormSubmissionApi,
  type IntakeSessionState,
  type IntakeStep,
  type IntakeStepType,
  type ScenarioApi,
} from '@/lib/api'
import { useAccount } from '@/contexts/account-context'
import { formatDateTime } from '@/lib/meta-errors'

const ACCENT = '#E1306C'

const STEP_TYPE_LABELS: Record<IntakeStepType, string> = {
  choice: '選択式（クイックリプライ）',
  datetime: '希望日時テキスト',
  text: '自由入力テキスト',
  tel: '電話番号',
  email: 'メールアドレス',
}

const SESSION_STATE_META: Record<IntakeSessionState, { label: string; cls: string }> = {
  in_progress: { label: '聴取中', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  confirming: { label: '顧客確認中', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  submitted: { label: '受付済・確認待ち', cls: 'bg-[#fdf2f6] text-[#a61e4d] border-[#f9d0e0]' },
  confirmed: { label: '予約確定', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rescheduling: { label: '日程調整中', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  cancelled: { label: 'キャンセル', cls: 'bg-gray-100 text-gray-500 border-gray-200' },
  expired: { label: '期限切れ', cls: 'bg-gray-100 text-gray-500 border-gray-200' },
}

const BOOKING_PRESET_STEPS: IntakeStep[] = [
  {
    key: 'menu',
    label: 'ご希望のメニュー',
    prompt: 'ご希望のメニュー・ご相談内容をお選びください。',
    type: 'choice',
    required: true,
    options: ['初診・初回相談', '再診・継続ケア', 'メンテナンス・検診', 'その他'],
  },
  {
    key: 'preferred_date_1',
    label: '第1希望日時',
    prompt: '第1希望の日時をご入力ください（例：12月15日 14:00頃）。',
    type: 'datetime',
    required: true,
    placeholder: '例：12/15 14:00',
  },
  {
    key: 'preferred_date_2',
    label: '第2希望日時',
    prompt: '第2希望の日時があればご入力ください（なければ「スキップ」を押してください）。',
    type: 'datetime',
    required: false,
    placeholder: '例：12/16 午前中',
  },
  {
    key: 'full_name',
    label: 'お名前',
    prompt: 'ご予約者様のお名前（フルネーム）を教えてください。',
    type: 'text',
    required: true,
    placeholder: '例：山田 花子',
  },
  {
    key: 'phone',
    label: 'お電話番号',
    prompt: '当日のご連絡先お電話番号を教えてください。',
    type: 'tel',
    required: true,
    placeholder: '例：090-1234-5678',
  },
  {
    key: 'note',
    label: 'ご要望・気になる点',
    prompt: '事前に伝えておきたいご要望や気になる点があればご記入ください（任意）。',
    type: 'text',
    required: false,
    placeholder: '特になければスキップ',
  },
]

const FORM_FIELD_TYPES: Array<{ value: FormField['type']; label: string }> = [
  { value: 'text', label: '1行テキスト' },
  { value: 'textarea', label: '複数行テキスト' },
  { value: 'select', label: '選択式（ドロップダウン）' },
  { value: 'radio', label: '単一選択（ラジオ）' },
  { value: 'checkbox', label: '複数選択（チェック）' },
  { value: 'date', label: '日付' },
  { value: 'email', label: 'メールアドレス' },
  { value: 'tel', label: '電話番号' },
]

// ── Web Forms Sub-Component (Upgraded) ──

function WebFormSubmissions({ form }: { form: FormApi }) {
  const [rows, setRows] = useState<FormSubmissionApi[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    formsApi
      .submissions(form.id)
      .then((r) => { if (active) setRows(r) })
      .catch(() => { if (active) setError('回答を取得できませんでした') })
    return () => { active = false }
  }, [form.id])

  const labelOf = (key: string) => form.fields.find((f) => f.name === key)?.label ?? key
  if (error) return <p className="text-xs text-red-600">{error}</p>
  if (!rows) return <p className="text-xs text-gray-400">読み込み中...</p>
  if (rows.length === 0) return <p className="text-xs text-gray-400">まだ回答はありません</p>
  return (
    <ul className="space-y-2">
      {rows.map((s) => (
        <li key={s.id} className="rounded-lg border border-gray-200 bg-[#f9fafb] px-3 py-2">
          <div className="text-[11px] text-gray-500 mb-1 tabular-nums">
            {formatDateTime(s.createdAt)}
            {s.friendName ? ` ／ ${s.friendName}` : ''}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
            {Object.entries(s.data).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-gray-500">{labelOf(k)}</dt>
                <dd className="text-gray-900 break-words">{Array.isArray(v) ? v.join(', ') : String(v ?? '')}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  )
}

function WebFormsTab({ tags, scenarios, isAdmin }: { tags: Tag[]; scenarios: ScenarioApi[]; isAdmin: boolean }) {
  const [forms, setForms] = useState<FormApi[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [fields, setFields] = useState<Array<{ label: string; type: FormField['type']; required: boolean; optionsText: string }>>([
    { label: 'お名前', type: 'text', required: true, optionsText: '' },
  ])
  const [onSubmitTagId, setOnSubmitTagId] = useState('')
  const [onSubmitScenarioId, setOnSubmitScenarioId] = useState('')
  const [onSubmitMessageContent, setOnSubmitMessageContent] = useState('')
  const [saveToMetadata, setSaveToMetadata] = useState(true)
  const [saving, setSaving] = useState(false)

  const [openId, setOpenId] = useState<string | null>(null)
  const [tokenFollowerId, setTokenFollowerId] = useState<Record<string, string>>({})
  const [issuedTokens, setIssuedTokens] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setForms(await formsApi.list())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'フォームの読み込みに失敗しました')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const resetForm = () => {
    setEditingId(null)
    setName('')
    setDescription('')
    setFields([{ label: 'お名前', type: 'text', required: true, optionsText: '' }])
    setOnSubmitTagId('')
    setOnSubmitScenarioId('')
    setOnSubmitMessageContent('')
    setSaveToMetadata(true)
  }

  const startEdit = (f: FormApi) => {
    setEditingId(f.id)
    setName(f.name)
    setDescription(f.description ?? '')
    setFields(
      f.fields.length > 0
        ? f.fields.map((x) => ({
            label: x.label,
            type: x.type,
            required: Boolean(x.required),
            optionsText: (x.options ?? []).join(', '),
          }))
        : [{ label: 'お名前', type: 'text', required: true, optionsText: '' }],
    )
    setOnSubmitTagId(f.onSubmitTagId ?? '')
    setOnSubmitScenarioId(f.onSubmitScenarioId ?? '')
    setOnSubmitMessageContent(f.onSubmitMessageContent ?? '')
    setSaveToMetadata(f.saveToMetadata)
  }

  const handleSave = async () => {
    const filled = fields.filter((f) => f.label.trim())
    if (!name.trim()) { setError('フォーム名を入力してください'); return }
    if (filled.length === 0) { setError('項目を1つ以上入力してください'); return }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const payload = {
        name: name.trim(),
        description: description.trim() || null,
        fields: filled.map((f, i) => {
          const opts = f.optionsText.split(/[,、]/).map((s) => s.trim()).filter(Boolean)
          return {
            name: `field_${i + 1}`,
            label: f.label.trim(),
            type: f.type,
            required: f.required,
            ...(opts.length > 0 ? { options: opts } : {}),
          }
        }),
        onSubmitTagId: onSubmitTagId || null,
        onSubmitScenarioId: onSubmitScenarioId || null,
        onSubmitMessageType: onSubmitMessageContent.trim() ? ('text' as const) : null,
        onSubmitMessageContent: onSubmitMessageContent.trim() || null,
        saveToMetadata,
      }
      if (editingId) {
        await formsApi.update(editingId, payload)
        setNotice('フォームを更新しました')
      } else {
        await formsApi.create(payload)
        setNotice('フォームを作成しました')
      }
      resetForm()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存に失敗しました')
    } finally {
      setSaving(false)
    }
  }

  const handleIssueToken = async (formId: string) => {
    const fid = (tokenFollowerId[formId] ?? '').trim()
    if (!fid) return
    setError('')
    try {
      const token = await formsApi.issueToken(formId, fid)
      setIssuedTokens((prev) => ({ ...prev, [formId]: token }))
    } catch (err) {
      setError(err instanceof Error ? err.message : '署名トークンの発行に失敗しました')
    }
  }

  return (
    <div className="space-y-5">
      {error && <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
      {notice && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{notice}</div>}

      {isAdmin && (
        <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-gray-900">
                {editingId ? 'Webフォームを編集' : '新しいWebフォームを作成（API連携）'}
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                外部Webページから <code className="font-mono">POST /api/forms/:id/submit</code> へ送信した際の項目定義・タグ付与・シナリオ起動・確認DMを設定します。
              </p>
            </div>
            {editingId && (
              <button type="button" onClick={resetForm} className="text-xs text-gray-500 underline">
                新規作成に戻る
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-medium text-gray-600 mb-1">フォーム名 *</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例：事前問診フォーム"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
              />
            </div>
            <div>
              <label className="block font-medium text-gray-600 mb-1">説明（任意）</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="フォームの用途メモ"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
              />
            </div>
          </div>

          {/* Fields */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-gray-700">入力項目</label>
            {fields.map((f, i) => {
              const needsOptions = f.type === 'select' || f.type === 'radio' || f.type === 'checkbox'
              return (
                <div key={i} className="p-2.5 rounded-lg bg-[#f9fafb] border border-gray-200 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={f.label}
                      onChange={(e) => setFields((prev) => prev.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x)))}
                      placeholder="項目名"
                      className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg"
                    />
                    <select
                      value={f.type}
                      onChange={(e) => setFields((prev) => prev.map((x, idx) => (idx === i ? { ...x, type: e.target.value as FormField['type'] } : x)))}
                      className="px-2 py-1.5 text-xs bg-white border border-gray-200 rounded-lg"
                    >
                      {FORM_FIELD_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                    <label className="flex items-center gap-1 text-xs text-gray-700">
                      <input
                        type="checkbox"
                        checked={f.required}
                        onChange={(e) => setFields((prev) => prev.map((x, idx) => (idx === i ? { ...x, required: e.target.checked } : x)))}
                      />
                      必須
                    </label>
                    {fields.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setFields((prev) => prev.filter((_, idx) => idx !== i))}
                        className="px-2 py-1 text-xs text-red-600 hover:bg-red-50 rounded"
                      >
                        削除
                      </button>
                    )}
                  </div>
                  {needsOptions && (
                    <input
                      value={f.optionsText}
                      onChange={(e) => setFields((prev) => prev.map((x, idx) => (idx === i ? { ...x, optionsText: e.target.value } : x)))}
                      placeholder="選択肢（カンマ区切り：例 午前, 午後, 夕方）"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg"
                    />
                  )}
                </div>
              )
            })}
            <button
              type="button"
              onClick={() => setFields((prev) => [...prev, { label: '', type: 'text', required: false, optionsText: '' }])}
              className="text-xs font-medium text-[#E1306C] hover:underline"
            >
              + 項目を追加
            </button>
          </div>

          {/* Submit side effects */}
          <div className="pt-3 border-t border-gray-200 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-medium text-gray-600 mb-1">回答時に自動付与するタグ</label>
              <select
                value={onSubmitTagId}
                onChange={(e) => setOnSubmitTagId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg bg-white"
              >
                <option value="">なし</option>
                {tags.map((t) => <option key={t.id} value={String(t.id)}>{t.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium text-gray-600 mb-1">回答時に起動するシナリオ</label>
              <select
                value={onSubmitScenarioId}
                onChange={(e) => setOnSubmitScenarioId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg bg-white"
              >
                <option value="">なし</option>
                {scenarios.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium text-gray-600 mb-1">回答後の自動お礼DM（任意・{`{{name}}`} 使用可）</label>
              <textarea
                rows={2}
                value={onSubmitMessageContent}
                onChange={(e) => setOnSubmitMessageContent(e.target.value)}
                placeholder="例：{{name}}様、ご回答ありがとうございます！"
                className="w-full px-3 py-1.5 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
              />
            </div>
            <label className="sm:col-span-2 flex items-center gap-2 text-gray-700 cursor-pointer">
              <input type="checkbox" checked={saveToMetadata} onChange={(e) => setSaveToMetadata(e.target.checked)} />
              回答内容を顧客メタデータへ自動保存する
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-white disabled:opacity-50"
              style={{ backgroundColor: ACCENT }}
            >
              {saving ? '保存中...' : editingId ? '変更を保存' : 'フォームを作成'}
            </button>
          </div>
        </section>
      )}

      {/* Forms list */}
      <section className="bg-white rounded-xl border border-gray-200 p-5">
        <h2 className="text-sm font-bold text-gray-900 mb-3">登録済みWebフォーム</h2>
        {loading ? (
          <p className="text-xs text-gray-400">読み込み中...</p>
        ) : forms.length === 0 ? (
          <p className="text-xs text-gray-400">フォームがありません</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {forms.map((f) => (
              <li key={f.id} className="py-3.5 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-gray-900">{f.name}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          f.isActive
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-gray-100 text-gray-500 border-gray-200'
                        }`}
                      >
                        {f.isActive ? '受付中' : '停止中'}
                      </span>
                      <span className="text-[11px] text-gray-400 font-mono">ID: {f.id}</span>
                    </div>
                    {f.description && <p className="text-xs text-gray-500 mt-0.5">{f.description}</p>}
                    <p className="text-[11px] text-gray-500 mt-1 tabular-nums">
                      項目: {f.fields.map((x) => x.label).join('、') || '—'} ／ 回答 {f.submitCount}件
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setOpenId(openId === f.id ? null : f.id)}
                      className="px-2.5 py-1 text-xs border border-gray-200 rounded-lg bg-white hover:bg-gray-50"
                    >
                      {openId === f.id ? '回答を閉じる' : `回答 (${f.submitCount})`}
                    </button>
                    {isAdmin && (
                      <>
                        <button
                          type="button"
                          onClick={() => startEdit(f)}
                          className="px-2.5 py-1 text-xs border border-gray-200 rounded-lg bg-white hover:bg-gray-50"
                        >
                          編集
                        </button>
                        <button
                          type="button"
                          onClick={async () => { await formsApi.update(f.id, { isActive: !f.isActive }); await load() }}
                          className="px-2.5 py-1 text-xs border border-gray-200 rounded-lg bg-white hover:bg-gray-50"
                        >
                          {f.isActive ? '停止' : '再開'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!confirm(`「${f.name}」を削除しますか？`)) return
                            await formsApi.remove(f.id)
                            await load()
                          }}
                          className="px-2.5 py-1 text-xs text-red-600 border border-red-200 rounded-lg bg-white hover:bg-red-50"
                        >
                          削除
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Signed token issuer for per-follower form submission */}
                {isAdmin && (
                  <div className="flex flex-wrap items-center gap-2 text-xs bg-[#f9fafb] border border-gray-200 rounded-lg px-3 py-2">
                    <span className="text-gray-500">回答者識別トークン発行:</span>
                    <input
                      type="number"
                      value={tokenFollowerId[f.id] ?? ''}
                      onChange={(e) => setTokenFollowerId((prev) => ({ ...prev, [f.id]: e.target.value }))}
                      placeholder="フォロワーID"
                      className="w-28 px-2 py-1 text-xs bg-white border border-gray-200 rounded"
                    />
                    <button
                      type="button"
                      onClick={() => handleIssueToken(f.id)}
                      className="px-2.5 py-1 text-xs rounded border border-gray-200 bg-white hover:bg-gray-100"
                    >
                      トークン発行
                    </button>
                    {issuedTokens[f.id] && (
                      <code className="text-[10px] font-mono bg-white border border-gray-200 px-2 py-0.5 rounded truncate max-w-xs">
                        {issuedTokens[f.id]}
                      </code>
                    )}
                  </div>
                )}

                {openId === f.id && <WebFormSubmissions form={f} />}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

// ── Main Page: Conversational Booking Intake + Web Forms ──

export default function FormsAndIntakePage() {
  const { selectedAccount } = useAccount()
  const [role, setRole] = useState<'owner' | 'admin' | 'staff'>('owner')
  const [mainTab, setMainTab] = useState<'intake-sessions' | 'intake-builder' | 'web-forms'>('intake-sessions')

  const [masterEnabled, setMasterEnabled] = useState(false)
  const [flows, setFlows] = useState<BookingIntakeFlowApi[]>([])
  const [sessions, setSessions] = useState<BookingIntakeSessionApi[]>([])
  const [sessionsTotal, setSessionsTotal] = useState(0)
  const [sessionsHasMore, setSessionsHasMore] = useState(false)
  const [sessionsNextCursor, setSessionsNextCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [sessionFilter, setSessionFilter] = useState<string>('')
  const [tags, setTags] = useState<Tag[]>([])
  const [scenarios, setScenarios] = useState<ScenarioApi[]>([])

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  // Flow builder state
  const [editFlowId, setEditFlowId] = useState<string | null>(null)
  const [flowName, setFlowName] = useState('')
  const [flowDesc, setFlowDesc] = useState('')
  const [triggerKeyword, setTriggerKeyword] = useState('予約, 予約したい')
  const [triggerPayload, setTriggerPayload] = useState('BOOKING_START')
  const [introMessage, setIntroMessage] = useState('ご予約のお問い合わせありがとうございます。いくつか順番にお伺いします。')
  const [confirmMessage, setConfirmMessage] = useState('以下の内容でご予約希望を承ります。')
  const [completeMessage, setCompleteMessage] = useState('ご予約希望を受け付けました。スタッフが内容を確認のうえ、こちらのDMより確定のご案内をお送りします。')
  const [cancelMessage, setCancelMessage] = useState('予約の聴取をキャンセルしました。またいつでもお声がけください。')
  const [steps, setSteps] = useState<IntakeStep[]>(BOOKING_PRESET_STEPS)
  const [onCompleteTagId, setOnCompleteTagId] = useState('')
  const [onCompleteScenarioId, setOnCompleteScenarioId] = useState('')
  const [saveToMetadata, setSaveToMetadata] = useState(true)
  const [flowIsActive, setFlowIsActive] = useState(false)

  // Session note drafts
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({})

  useEffect(() => {
    const raw = sessionStorage.getItem('igh_staff_role')
    if (raw === 'owner' || raw === 'admin' || raw === 'staff') setRole(raw)
  }, [])

  const isAdmin = role === 'owner' || role === 'admin'

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [setRes, flowsRes, sessPage, tagsRes, scenRes] = await Promise.all([
        bookingIntakeApi.getSettings(),
        bookingIntakeApi.listFlows(),
        bookingIntakeApi.listSessionsPage({ state: sessionFilter || undefined, limit: 50, offset: 0 }),
        api.tags.list().catch(() => ({ success: false, data: [] as Tag[] })),
        api.scenarios.list().catch(() => ({ success: false, data: [] as ScenarioApi[] })),
      ])
      setMasterEnabled(setRes.enabled)
      setFlows(flowsRes)
      setSessions(sessPage.items)
      setSessionsTotal(sessPage.total)
      setSessionsHasMore(sessPage.hasMore)
      setSessionsNextCursor(sessPage.nextCursor)
      if (tagsRes.data) setTags(tagsRes.data)
      if (scenRes.data) setScenarios(scenRes.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'データの読み込みに失敗しました')
    } finally {
      setLoading(false)
    }
  }, [sessionFilter])

  const loadMoreSessions = async () => {
    if (loadingMore || !sessionsHasMore || !sessionsNextCursor) return
    setLoadingMore(true)
    setError('')
    try {
      const page = await bookingIntakeApi.listSessionsPage({
        state: sessionFilter || undefined,
        limit: 50,
        before: sessionsNextCursor,
      })
      setSessions((prev) => {
        const seen = new Set(prev.map((item) => item.id))
        const next = page.items.filter((item) => !seen.has(item.id))
        return [...prev, ...next]
      })
      setSessionsTotal(page.total)
      setSessionsHasMore(page.hasMore)
      setSessionsNextCursor(page.nextCursor)
    } catch (err) {
      setError(err instanceof Error ? err.message : '追加の予約受付の読み込みに失敗しました')
    } finally {
      setLoadingMore(false)
    }
  }

  useEffect(() => { loadAll() }, [loadAll])

  const loadFlowIntoBuilder = (f: BookingIntakeFlowApi) => {
    setEditFlowId(f.id)
    setFlowName(f.name)
    setFlowDesc(f.description ?? '')
    setTriggerKeyword(f.triggerKeyword ?? '')
    setTriggerPayload(f.triggerPayload ?? '')
    setIntroMessage(f.introMessage)
    setConfirmMessage(f.confirmMessage)
    setCompleteMessage(f.completeMessage)
    setCancelMessage(f.cancelMessage)
    setSteps(f.steps.length > 0 ? f.steps.map((s) => ({ ...s, options: s.options ? [...s.options] : undefined })) : BOOKING_PRESET_STEPS)
    setOnCompleteTagId(f.onCompleteTagId ?? '')
    setOnCompleteScenarioId(f.onCompleteScenarioId ?? '')
    setSaveToMetadata(f.saveToMetadata)
    setFlowIsActive(f.isActive)
    setMainTab('intake-builder')
  }

  const resetBuilderToPreset = () => {
    setEditFlowId(null)
    setFlowName('初回・来店予約の聴取フロー')
    setFlowDesc('希望メニュー・第1/第2希望日時・お名前・お電話番号をDMで一問一答聴取します')
    setTriggerKeyword('予約, 予約したい')
    setTriggerPayload('BOOKING_START')
    setIntroMessage('ご予約のお問い合わせありがとうございます。いくつか順番にお伺いします。')
    setConfirmMessage('以下の内容でご予約希望を承ります。')
    setCompleteMessage('ご予約希望を受け付けました。スタッフが内容を確認のうえ、こちらのDMより確定のご案内をお送りします。')
    setCancelMessage('予約の聴取をキャンセルしました。またいつでもお声がけください。')
    setSteps(BOOKING_PRESET_STEPS.map((s) => ({ ...s, options: s.options ? [...s.options] : undefined })))
    setOnCompleteTagId('')
    setOnCompleteScenarioId('')
    setSaveToMetadata(true)
    setFlowIsActive(false)
    setMainTab('intake-builder')
  }

  const updateStep = (idx: number, patch: Partial<IntakeStep>) => {
    setSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)))
  }

  const moveStep = (idx: number, dir: -1 | 1) => {
    const next = idx + dir
    if (next < 0 || next >= steps.length) return
    setSteps((prev) => {
      const copy = [...prev]
      const [item] = copy.splice(idx, 1)
      copy.splice(next, 0, item)
      return copy
    })
  }

  const handleSaveFlow = async () => {
    if (!flowName.trim()) { setError('フロー名を入力してください'); return }
    const cleanedSteps: IntakeStep[] = steps
      .map((s, idx) => ({
        key: (s.key || `q_${idx + 1}`).trim().replace(/[^a-zA-Z0-9_]/g, '_') || `q_${idx + 1}`,
        label: s.label.trim() || `質問 ${idx + 1}`,
        prompt: s.prompt.trim() || s.label.trim(),
        type: s.type,
        required: s.required,
        ...(s.type === 'choice' ? { options: (s.options ?? []).map((o) => o.trim()).filter(Boolean) } : {}),
        ...(s.placeholder?.trim() ? { placeholder: s.placeholder.trim() } : {}),
      }))
      .filter((s) => s.prompt)
    if (cleanedSteps.length === 0) { setError('質問ステップを1つ以上設定してください'); return }

    setBusy(true)
    setError('')
    setNotice('')
    try {
      const payload = {
        name: flowName.trim(),
        description: flowDesc.trim() || null,
        triggerKeyword: triggerKeyword.trim() || null,
        triggerPayload: triggerPayload.trim() || null,
        introMessage,
        confirmMessage,
        completeMessage,
        cancelMessage,
        steps: cleanedSteps,
        onCompleteTagId: onCompleteTagId || null,
        onCompleteScenarioId: onCompleteScenarioId || null,
        saveToMetadata,
        isActive: flowIsActive,
      }
      if (editFlowId) {
        await bookingIntakeApi.updateFlow(editFlowId, payload)
        setNotice('予約聴取フローを更新しました')
      } else {
        const created = await bookingIntakeApi.createFlow(payload)
        setEditFlowId(created.id)
        setNotice('予約聴取フローを作成しました（下書き保存）')
      }
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'フローの保存に失敗しました')
    } finally {
      setBusy(false)
    }
  }

  const handleSessionUpdate = async (
    s: BookingIntakeSessionApi,
    nextState: 'submitted' | 'confirmed' | 'rescheduling' | 'cancelled',
  ) => {
    setBusy(true)
    setError('')
    try {
      await bookingIntakeApi.updateSession(s.id, {
        state: nextState,
        staffNote: noteDrafts[s.id] ?? s.staffNote,
      })
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : '受付状態の更新に失敗しました')
    } finally {
      setBusy(false)
    }
  }

  const accountName = selectedAccount?.displayName || selectedAccount?.name || 'Instagram アカウント'
  const accountHandle = selectedAccount?.name?.replace(/^@/, '') || ''

  return (
    <div>
      <Header
        title="予約聴取・フォーム"
        description="Instagram DM でのチャット形式予約聴取フロー設計・受付確認、およびAPI連携フォームを管理します"
        badge={
          <span
            className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
              masterEnabled
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            予約聴取マスター: {masterEnabled ? '本番稼働中 (ON)' : 'テスト待機中 (OFF)'}
          </span>
        }
        action={
          isAdmin ? (
            <button
              type="button"
              onClick={resetBuilderToPreset}
              className="px-3.5 py-2 text-xs font-semibold text-white rounded-lg hover:opacity-90"
              style={{ backgroundColor: ACCENT }}
            >
              + 予約プリセットで新規作成
            </button>
          ) : undefined
        }
      />

      {/* Master OFF safety banner */}
      {!masterEnabled && (
        <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
          <div>
            <strong>本番安全モード（予約聴取 OFF）：</strong>
            現在は既存の自動返答体制（コメントルール・キャンペーン・既存シナリオ）がそのまま維持されています。フローの作成やスマホ模擬テストは今すぐ行えます。
          </div>
          {isAdmin && (
            <Link
              href="/settings?tab=delivery-safety"
              className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-900 font-semibold hover:bg-amber-100 shrink-0"
            >
              有効化設定を開く
            </Link>
          )}
        </div>
      )}

      {error && <div role="alert" className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
      {notice && <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{notice}</div>}

      {/* Top Tabs */}
      <div className="flex items-center gap-1.5 mb-5 border-b border-gray-200 pb-2 overflow-x-auto">
        <button
          type="button"
          onClick={() => setMainTab('intake-sessions')}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
            mainTab === 'intake-sessions'
              ? 'bg-[#fdf2f6] text-[#a61e4d]'
              : 'text-gray-600 hover:bg-white hover:text-gray-900'
          }`}
        >
          予約受付一覧（{sessionsTotal}）
        </button>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setMainTab('intake-builder')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
              mainTab === 'intake-builder'
                ? 'bg-[#fdf2f6] text-[#a61e4d]'
                : 'text-gray-600 hover:bg-white hover:text-gray-900'
            }`}
          >
            チャット予約聴取ビルダー（{flows.length}）
          </button>
        )}
        <button
          type="button"
          onClick={() => setMainTab('web-forms')}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
            mainTab === 'web-forms'
              ? 'bg-[#fdf2f6] text-[#a61e4d]'
              : 'text-gray-600 hover:bg-white hover:text-gray-900'
          }`}
        >
          Webフォーム（API連携）
        </button>
      </div>

      {/* Tab 1: Staff Booking Intake Sessions Review */}
      {mainTab === 'intake-sessions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {[
                { v: '', l: 'すべて' },
                { v: 'submitted', l: '受付済・確認待ち' },
                { v: 'in_progress', l: '聴取中' },
                { v: 'confirmed', l: '予約確定' },
                { v: 'rescheduling', l: '日程調整中' },
                { v: 'cancelled', l: 'キャンセル' },
              ].map((opt) => (
                <button
                  key={opt.v}
                  type="button"
                  onClick={() => setSessionFilter(opt.v)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                    sessionFilter === opt.v
                      ? 'bg-white border-[#E1306C] text-[#a61e4d]'
                      : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {opt.l}
                </button>
              ))}
            </div>
            <button type="button" onClick={loadAll} className="text-xs text-gray-500 underline">
              更新
            </button>
          </div>

          {loading ? (
            <div className="h-32 bg-white rounded-xl border border-gray-200 animate-pulse" />
          ) : sessions.length === 0 ? (
            <div className="bg-white rounded-xl border border-gray-200 p-10 text-center space-y-2">
              <p className="text-sm font-semibold text-gray-800">該当する予約聴取の受付はまだありません</p>
              <p className="text-xs text-gray-500">
                「チャット予約聴取ビルダー」で質問フローを作成し、シミュレーターで確認後に有効化すると、顧客からの予約受付がここに届きます。
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {sessions.map((s) => {
                const st = SESSION_STATE_META[s.state] ?? { label: s.state, cls: 'bg-gray-100 text-gray-600 border-gray-200' }
                const customerName = s.followerName || s.displayName || (s.followerUsername ? `@${s.followerUsername}` : `フォロワー #${s.followerId}`)
                const noteVal = noteDrafts[s.id] ?? s.staffNote ?? ''
                return (
                  <div key={s.id} className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-bold text-gray-900 truncate">{customerName}</p>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${st.cls}`}>
                            {st.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-gray-500 mt-0.5 tabular-nums">
                          {s.flowName || '予約聴取'} ／ {formatDateTime(s.submittedAt || s.updatedAt)}
                        </p>
                      </div>
                      <Link
                        href={`/chats?friendId=${encodeURIComponent(String(s.followerId))}`}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-white shrink-0"
                        style={{ backgroundColor: ACCENT }}
                      >
                        チャットで返信
                      </Link>
                    </div>

                    <dl className="bg-[#f9fafb] border border-gray-200 rounded-lg p-3 space-y-1.5 text-xs">
                      {s.answerSummary && s.answerSummary.length > 0 ? (
                        s.answerSummary.map((row) => (
                          <div key={row.key} className="grid grid-cols-[110px_1fr] gap-2">
                            <dt className="text-gray-500 truncate">{row.label}</dt>
                            <dd className="text-gray-900 font-medium break-words">{row.value || '—'}</dd>
                          </div>
                        ))
                      ) : (
                        Object.entries(s.answers || {}).map(([k, v]) => (
                          <div key={k} className="grid grid-cols-[110px_1fr] gap-2">
                            <dt className="text-gray-500 truncate">{k}</dt>
                            <dd className="text-gray-900 font-medium break-words">{v || '—'}</dd>
                          </div>
                        ))
                      )}
                    </dl>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={noteVal}
                        onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [s.id]: e.target.value }))}
                        placeholder="スタッフ確認メモ..."
                        className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSessionUpdate(s, 'confirmed')}
                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        予約確定
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSessionUpdate(s, 'rescheduling')}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                      >
                        日程調整
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSessionUpdate(s, 'cancelled')}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50 disabled:opacity-50"
                      >
                        キャンセル
                      </button>
                    </div>
                  </div>
                )
              })}
              </div>
              {sessionsHasMore && (
                <div className="flex items-center justify-center pt-1">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={loadMoreSessions}
                    className="px-4 py-2 rounded-lg border border-gray-300 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    {loadingMore
                      ? '読み込み中...'
                      : `さらに読み込む（表示中 ${sessions.length} / 全 ${sessionsTotal} 件）`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Conversational Booking Intake Builder + Live Customer Simulator */}
      {mainTab === 'intake-builder' && isAdmin && (
        <div className="space-y-5">
          {/* Existing flows strip */}
          {flows.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold text-gray-700 uppercase tracking-wider">保存済み予約聴取フロー</h2>
                <button type="button" onClick={resetBuilderToPreset} className="text-xs font-medium text-[#E1306C] hover:underline">
                  + 新規フロー作成
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {flows.map((f) => {
                  const selected = editFlowId === f.id
                  return (
                    <div
                      key={f.id}
                      className={`p-3 rounded-xl border transition-colors ${
                        selected ? 'border-[#E1306C] bg-[#fdf2f6]/50' : 'border-gray-200 bg-[#f9fafb]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-gray-900 truncate">{f.name}</p>
                          <p className="text-[11px] text-gray-500 mt-0.5 tabular-nums">
                            {f.steps.length} 問 ／ 受付済 {f.sessionCounts?.submitted ?? 0}件
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
                            f.isActive
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-gray-100 text-gray-600 border-gray-200'
                          }`}
                        >
                          {f.isActive ? '公開設定' : '下書き'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-2.5">
                        <button
                          type="button"
                          onClick={() => loadFlowIntoBuilder(f)}
                          className="px-2.5 py-1 text-[11px] font-medium rounded border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                        >
                          編集・テスト
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!confirm(`「${f.name}」を削除しますか？`)) return
                            await bookingIntakeApi.deleteFlow(f.id)
                            if (editFlowId === f.id) setEditFlowId(null)
                            await loadAll()
                          }}
                          className="px-2 py-1 text-[11px] text-red-600 hover:underline"
                        >
                          削除
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Builder + Interactive Phone Simulator */}
          <div className="grid grid-cols-1 xl:grid-cols-[1fr_360px] gap-5 items-start">
            <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-gray-900">
                    {editFlowId ? '予約聴取フローを編集' : '新しい予約聴取フローを設計'}
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    右側のスマホシミュレーターで顧客視点のタップ数・文言をリアルタイム確認できます。
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={flowIsActive}
                    onChange={(e) => setFlowIsActive(e.target.checked)}
                  />
                  このフローを有効にする（マスターON時に稼働）
                </label>
              </div>

              {/* Basic settings */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-gray-600 mb-1">フロー名 *</label>
                  <input
                    value={flowName}
                    onChange={(e) => setFlowName(e.target.value)}
                    placeholder="例：初診・来店予約の聴取フロー"
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-600 mb-1">説明（スタッフ用メモ）</label>
                  <input
                    value={flowDesc}
                    onChange={(e) => setFlowDesc(e.target.value)}
                    placeholder="どの窓口で使うフローか"
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-600 mb-1">開始DMキーワード（カンマ区切り）</label>
                  <input
                    value={triggerKeyword}
                    onChange={(e) => setTriggerKeyword(e.target.value)}
                    placeholder="例：予約, 予約したい, 相談"
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-600 mb-1">開始Payload（アイスブレーカー連動）</label>
                  <input
                    value={triggerPayload}
                    onChange={(e) => setTriggerPayload(e.target.value)}
                    placeholder="例：BOOKING_START"
                    className="w-full px-3 py-2 font-mono border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
                  />
                </div>
              </div>

              {/* Question Steps */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-gray-800">一問一答ステップ（{steps.length} 問）</h3>
                  <button
                    type="button"
                    onClick={() =>
                      setSteps((prev) => [
                        ...prev,
                        { key: `q_${prev.length + 1}`, label: '', prompt: '', type: 'text', required: true },
                      ])
                    }
                    className="text-xs font-semibold text-[#E1306C] hover:underline"
                  >
                    + 質問を追加
                  </button>
                </div>

                {steps.map((step, idx) => (
                  <div key={idx} className="p-3 rounded-xl border border-gray-200 bg-[#f9fafb] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-[#a61e4d] bg-[#fdf2f6] px-2 py-0.5 rounded tabular-nums">
                        Q{idx + 1}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" disabled={idx === 0} onClick={() => moveStep(idx, -1)} className="px-1.5 py-0.5 text-xs border border-gray-200 bg-white rounded disabled:opacity-30">↑</button>
                        <button type="button" disabled={idx === steps.length - 1} onClick={() => moveStep(idx, 1)} className="px-1.5 py-0.5 text-xs border border-gray-200 bg-white rounded disabled:opacity-30">↓</button>
                        {steps.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setSteps((prev) => prev.filter((_, i) => i !== idx))}
                            className="px-2 py-0.5 text-xs text-red-600 hover:bg-red-50 rounded"
                          >
                            削除
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                      <input
                        value={step.label}
                        onChange={(e) => updateStep(idx, { label: e.target.value })}
                        placeholder="項目名（例：ご希望メニュー）"
                        className="px-2.5 py-1.5 bg-white border border-gray-200 rounded-lg"
                      />
                      <select
                        value={step.type}
                        onChange={(e) => updateStep(idx, { type: e.target.value as IntakeStepType })}
                        className="px-2 py-1.5 bg-white border border-gray-200 rounded-lg"
                      >
                        {(Object.keys(STEP_TYPE_LABELS) as IntakeStepType[]).map((t) => (
                          <option key={t} value={t}>{STEP_TYPE_LABELS[t]}</option>
                        ))}
                      </select>
                      <div className="flex items-center justify-between gap-2 px-2">
                        <input
                          value={step.key}
                          onChange={(e) => updateStep(idx, { key: e.target.value })}
                          placeholder="保存キー"
                          className="w-24 px-2 py-1 font-mono text-[11px] bg-white border border-gray-200 rounded"
                        />
                        <label className="flex items-center gap-1 text-gray-700 whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={step.required}
                            onChange={(e) => updateStep(idx, { required: e.target.checked })}
                          />
                          必須
                        </label>
                      </div>
                    </div>

                    <textarea
                      rows={2}
                      value={step.prompt}
                      onChange={(e) => updateStep(idx, { prompt: e.target.value })}
                      placeholder="顧客へ送る質問メッセージ"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg"
                    />

                    {step.type === 'choice' && (
                      <input
                        value={(step.options ?? []).join(', ')}
                        onChange={(e) =>
                          updateStep(idx, { options: e.target.value.split(/[,、]/).map((s) => s.trim()) })
                        }
                        placeholder="選択肢をカンマ区切りで入力（例：初診, 再診, クリーニング）"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg"
                      />
                    )}
                  </div>
                ))}
              </div>

              {/* System messages & completion side effects */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-t border-gray-200 pt-4">
                <div>
                  <label className="block font-medium text-gray-600 mb-1">導入メッセージ</label>
                  <textarea rows={2} value={introMessage} onChange={(e) => setIntroMessage(e.target.value)} className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white" />
                </div>
                <div>
                  <label className="block font-medium text-gray-600 mb-1">最終確認メッセージ</label>
                  <textarea rows={2} value={confirmMessage} onChange={(e) => setConfirmMessage(e.target.value)} className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white" />
                </div>
                <div>
                  <label className="block font-medium text-gray-600 mb-1">受付完了メッセージ</label>
                  <textarea rows={2} value={completeMessage} onChange={(e) => setCompleteMessage(e.target.value)} className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white" />
                </div>
                <div>
                  <label className="block font-medium text-gray-600 mb-1">キャンセル時メッセージ</label>
                  <textarea rows={2} value={cancelMessage} onChange={(e) => setCancelMessage(e.target.value)} className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white" />
                </div>
                <div>
                  <label className="block font-medium text-gray-600 mb-1">完了時に付与するタグ</label>
                  <select value={onCompleteTagId} onChange={(e) => setOnCompleteTagId(e.target.value)} className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg bg-white">
                    <option value="">なし</option>
                    {tags.map((t) => <option key={t.id} value={String(t.id)}>{t.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-gray-600 mb-1">完了時に起動するシナリオ</label>
                  <select value={onCompleteScenarioId} onChange={(e) => setOnCompleteScenarioId(e.target.value)} className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg bg-white">
                    <option value="">なし</option>
                    {scenarios.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
                  </select>
                </div>
                <label className="sm:col-span-2 flex items-center gap-2 text-gray-700 cursor-pointer">
                  <input type="checkbox" checked={saveToMetadata} onChange={(e) => setSaveToMetadata(e.target.checked)} />
                  聴取した回答を顧客メタデータにも保存する
                </label>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveFlow}
                  className="px-5 py-2.5 rounded-lg text-xs font-semibold text-white disabled:opacity-50"
                  style={{ backgroundColor: ACCENT }}
                >
                  {busy ? '保存中...' : editFlowId ? 'フローを更新する' : 'フローを保存する'}
                </button>
              </div>
            </div>

            {/* Right Column: Live Interactive Customer DM Simulator */}
            <div className="xl:sticky xl:top-6">
              <BookingIntakeSimulator
                accountName={accountName}
                accountHandle={accountHandle}
                flowName={flowName || '予約聴取'}
                introMessage={introMessage}
                confirmMessage={confirmMessage}
                completeMessage={completeMessage}
                cancelMessage={cancelMessage}
                steps={steps}
              />
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Web Forms */}
      {mainTab === 'web-forms' && <WebFormsTab tags={tags} scenarios={scenarios} isAdmin={isAdmin} />}
    </div>
  )
}
