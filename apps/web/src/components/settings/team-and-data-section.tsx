'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  accountsApi,
  dataDeletionApi,
  staffAdminApi,
  type DataDeletionRequestApi,
  type IgAccountSummary,
  type StaffMemberApi,
} from '@/lib/api'
import { formatDateTime } from '@/lib/meta-errors'

const ACCENT = '#E1306C'

const ROLE_LABELS: Record<'owner' | 'admin' | 'staff', { label: string; desc: string; cls: string }> = {
  owner: {
    label: 'オーナー',
    desc: '全操作（アカウント認証・公開設定・スタッフ管理・データ削除）',
    cls: 'bg-[#fdf2f6] text-[#a61e4d] border-[#f9d0e0]',
  },
  admin: {
    label: '管理者',
    desc: '自動応答・予約聴取・配信・シナリオ・ガードレール・応対',
    cls: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  staff: {
    label: 'スタッフ',
    desc: 'チャット応対・タグ/メモ・予約確認（設定変更や一斉配信は不可）',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
}

export default function TeamAndDataSection() {
  const [isOwner, setIsOwner] = useState(false)
  const [staff, setStaff] = useState<StaffMemberApi[]>([])
  const [deletions, setDeletions] = useState<DataDeletionRequestApi[]>([])
  const [accounts, setAccounts] = useState<IgAccountSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Create staff form
  const [newName, setNewName] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [newRole, setNewRole] = useState<'owner' | 'admin' | 'staff'>('staff')
  const [creating, setCreating] = useState(false)

  // One-time revealed API key banner
  const [issuedKey, setIssuedKey] = useState<{ label: string; key: string } | null>(null)
  const [copied, setCopied] = useState(false)

  // Data deletion resolve modal state
  const [resolveTarget, setResolveTarget] = useState<DataDeletionRequestApi | null>(null)
  const [resolveAccountId, setResolveAccountId] = useState('')
  const [resolveFollowerId, setResolveFollowerId] = useState('')
  const [resolveVerified, setResolveVerified] = useState(false)
  const [resolving, setResolving] = useState(false)

  useEffect(() => {
    setIsOwner(sessionStorage.getItem('igh_staff_role') === 'owner')
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const owner = sessionStorage.getItem('igh_staff_role') === 'owner'
      if (!owner) {
        setLoading(false)
        return
      }
      const [sList, dList, aList] = await Promise.all([
        staffAdminApi.list(),
        dataDeletionApi.list(),
        accountsApi.list(),
      ])
      setStaff(sList)
      setDeletions(dList)
      setAccounts(aList)
      if (aList[0]) setResolveAccountId(aList[0].id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'チーム・データ情報の取得に失敗しました')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const copyKey = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch { /* fallback */ }
  }

  const handleCreate = async () => {
    if (!newName.trim()) return
    setCreating(true)
    setError('')
    setNotice('')
    try {
      const created = await staffAdminApi.create({
        name: newName.trim(),
        email: newEmail.trim() || undefined,
        role: newRole,
      })
      setIssuedKey({ label: `${created.name}（${ROLE_LABELS[created.role].label}）`, key: created.apiKey })
      setNewName('')
      setNewEmail('')
      setNewRole('staff')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'スタッフの作成に失敗しました')
    } finally {
      setCreating(false)
    }
  }

  const handleRoleChange = async (member: StaffMemberApi, role: 'owner' | 'admin' | 'staff') => {
    setError('')
    try {
      await staffAdminApi.update(member.id, { role })
      setNotice(`「${member.name}」の権限を ${ROLE_LABELS[role].label} に変更しました`)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '権限の変更に失敗しました')
    }
  }

  const handleToggleActive = async (member: StaffMemberApi) => {
    setError('')
    try {
      await staffAdminApi.update(member.id, { isActive: !member.isActive })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '状態の変更に失敗しました')
    }
  }

  const handleRegenerate = async (member: StaffMemberApi) => {
    if (!confirm(`「${member.name}」のAPIキーを再発行しますか？\n現在のキーは即座に無効になります。`)) return
    setError('')
    try {
      const newKey = await staffAdminApi.regenerateKey(member.id)
      setIssuedKey({ label: `${member.name}（再発行）`, key: newKey })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '再発行に失敗しました')
    }
  }

  const handleDelete = async (member: StaffMemberApi) => {
    if (!confirm(`「${member.name}」を削除しますか？この操作は取り消せません。`)) return
    setError('')
    try {
      await staffAdminApi.remove(member.id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '削除に失敗しました')
    }
  }

  const handleResolveDeletion = async () => {
    if (!resolveTarget || !resolveAccountId || !resolveVerified) return
    setResolving(true)
    setError('')
    try {
      await dataDeletionApi.resolve(resolveTarget.code, {
        accountId: resolveAccountId,
        followerId: resolveFollowerId.trim() ? Number(resolveFollowerId.trim()) : undefined,
        identityVerified: true,
      })
      setResolveTarget(null)
      setResolveFollowerId('')
      setResolveVerified(false)
      setNotice('データ削除リクエストを完了しました')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '削除リクエストの処理に失敗しました')
    } finally {
      setResolving(false)
    }
  }

  if (!isOwner) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-6 text-sm text-gray-600">
        スタッフ管理・APIキー発行・データ削除リクエストの処理は <strong>オーナー権限</strong> でログインした場合のみ利用できます。
      </div>
    )
  }

  return (
    <div className="space-y-6">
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

      {/* One-time API key reveal banner */}
      {issuedKey && (
        <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-emerald-900">
                新しいログイン用 API キーが発行されました — {issuedKey.label}
              </p>
              <p className="text-[11px] text-emerald-800 mt-0.5">
                セキュリティのため、このキーは今この画面でしか確認できません。安全な経路で対象スタッフへ共有してください。
              </p>
            </div>
            <button type="button" onClick={() => setIssuedKey(null)} className="text-xs text-emerald-700">
              閉じる
            </button>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 px-3 py-2 rounded-lg bg-white border border-emerald-200 text-xs font-mono text-gray-900 break-all">
              {issuedKey.key}
            </code>
            <button
              type="button"
              onClick={() => copyKey(issuedKey.key)}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800 shrink-0"
            >
              {copied ? 'コピー済' : 'コピー'}
            </button>
          </div>
        </div>
      )}

      {/* Staff Management */}
      <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
        <div>
          <h2 className="text-base font-bold text-gray-900">スタッフ・権限管理</h2>
          <p className="text-xs text-gray-500 mt-1">
            管理画面のログイン用 API キーをスタッフ単位で発行します。スタッフ権限はチャット応対・タグ/メモ・予約確認に限定され、誤操作を防げます。
          </p>
        </div>

        {/* Role legend */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {(['owner', 'admin', 'staff'] as const).map((r) => (
            <div key={r} className="p-3 rounded-lg border border-gray-200 bg-[#f9fafb]">
              <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold border ${ROLE_LABELS[r].cls}`}>
                {ROLE_LABELS[r].label}
              </span>
              <p className="text-[11px] text-gray-600 mt-1.5 leading-relaxed">{ROLE_LABELS[r].desc}</p>
            </div>
          ))}
        </div>

        {/* Staff list */}
        {loading ? (
          <div className="h-24 bg-gray-100 rounded-lg animate-pulse" />
        ) : staff.length === 0 ? (
          <p className="text-xs text-gray-400 text-center py-6 border border-dashed border-gray-200 rounded-lg">
            登録済みスタッフはいません（現在は環境変数のオーナーキーのみ有効です）
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] text-gray-500 border-b border-gray-200">
                  <th className="py-2 pr-3 font-medium">名前 / メール</th>
                  <th className="py-2 pr-3 font-medium">ロール</th>
                  <th className="py-2 pr-3 font-medium">APIキー</th>
                  <th className="py-2 pr-3 font-medium">状態</th>
                  <th className="py-2 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {staff.map((m) => (
                  <tr key={m.id} className="align-middle">
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-gray-900">{m.name}</p>
                      {m.email && <p className="text-[11px] text-gray-500">{m.email}</p>}
                    </td>
                    <td className="py-2.5 pr-3">
                      <select
                        value={m.role}
                        onChange={(e) => handleRoleChange(m, e.target.value as 'owner' | 'admin' | 'staff')}
                        className="px-2 py-1 text-xs border border-gray-200 rounded-lg bg-white"
                      >
                        <option value="owner">オーナー</option>
                        <option value="admin">管理者</option>
                        <option value="staff">スタッフ</option>
                      </select>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-gray-500">{m.apiKey}</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          m.isActive
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-gray-100 text-gray-500 border-gray-200'
                        }`}
                      >
                        {m.isActive ? '有効' : '停止中'}
                      </span>
                    </td>
                    <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleRegenerate(m)}
                        className="px-2 py-1 text-[11px] rounded border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                      >
                        キー再発行
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleActive(m)}
                        className="px-2 py-1 text-[11px] rounded border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                      >
                        {m.isActive ? '停止' : '有効化'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(m)}
                        className="px-2 py-1 text-[11px] rounded border border-red-200 bg-white text-red-600 hover:bg-red-50"
                      >
                        削除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Add staff form */}
        <div className="pt-4 border-t border-gray-200 space-y-3">
          <h3 className="text-xs font-semibold text-gray-800">新しいスタッフを追加（ログイン用APIキーを自動発行）</h3>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_140px_auto] gap-2.5 items-end">
            <div>
              <label className="block text-[11px] text-gray-500 mb-1">名前 *</label>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="例：受付 佐藤"
                className="w-full px-3 py-1.5 text-xs border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-gray-500 mb-1">メールアドレス（任意）</label>
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="staff@example.com"
                className="w-full px-3 py-1.5 text-xs border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-gray-500 mb-1">ロール</label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as 'owner' | 'admin' | 'staff')}
                className="w-full px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg bg-white"
              >
                <option value="staff">スタッフ</option>
                <option value="admin">管理者</option>
                <option value="owner">オーナー</option>
              </select>
            </div>
            <button
              type="button"
              disabled={creating || !newName.trim()}
              onClick={handleCreate}
              className="px-4 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-50 h-[32px]"
              style={{ backgroundColor: ACCENT }}
            >
              {creating ? '発行中...' : '追加・キー発行'}
            </button>
          </div>
        </div>
      </section>

      {/* Meta Data Deletion Queue */}
      <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
        <div>
          <h2 className="text-base font-bold text-gray-900">データ削除リクエスト（Meta Data Deletion）</h2>
          <p className="text-xs text-gray-500 mt-1">
            Meta 側から届いたアプリ削除コールバックの本人確認待ちキューです。対象フォロワーを確認のうえ削除を完了してください。
          </p>
        </div>

        {deletions.length === 0 ? (
          <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-3">
            現在、未処理のデータ削除リクエストはありません。
          </p>
        ) : (
          <div className="divide-y divide-gray-100">
            {deletions.map((req) => (
              <div key={req.code} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 text-xs">
                  <p className="font-mono font-semibold text-gray-900">Code: {req.code}</p>
                  <p className="text-gray-500">
                    Meta App-scoped User ID: <span className="font-mono">{req.meta_user_id || '—'}</span> ／ 受付: {formatDateTime(req.requested_at)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { setResolveTarget(req); setResolveVerified(false); setResolveFollowerId('') }}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 text-red-600 bg-white hover:bg-red-50"
                >
                  対象を確認して処理
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Resolve Data Deletion Modal */}
      {resolveTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setResolveTarget(null)}>
          <div className="bg-white rounded-xl border border-gray-200 max-w-md w-full p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-bold text-gray-900">データ削除リクエストを完了する</h3>
            <p className="text-xs text-gray-600 leading-relaxed">
              確認コード <code className="font-mono">{resolveTarget.code}</code> の対象データを完全削除します。フォロワーIDを空欄にすると対象アカウント全体のデータが削除されるためご注意ください。
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-gray-600 mb-1">対象アカウント</label>
                <select
                  value={resolveAccountId}
                  onChange={(e) => setResolveAccountId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg bg-white"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.username ? `@${a.username}` : a.igUserId}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-gray-600 mb-1">対象フォロワーID（単一フォロワーのみ削除する場合）</label>
                <input
                  type="number"
                  value={resolveFollowerId}
                  onChange={(e) => setResolveFollowerId(e.target.value)}
                  placeholder="フォロワーの数値ID（推奨）"
                  className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg"
                />
              </div>
              <label className="flex items-start gap-2 text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resolveVerified}
                  onChange={(e) => setResolveVerified(e.target.checked)}
                  className="mt-0.5"
                />
                <span>本人確認が完了しており、対象データの完全削除を実行することに同意します。</span>
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResolveTarget(null)}
                className="px-3 py-1.5 text-xs rounded-lg border border-gray-200 text-gray-600"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={resolving || !resolveVerified || !resolveAccountId}
                onClick={handleResolveDeletion}
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-40"
              >
                {resolving ? '処理中...' : '削除を実行する'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
