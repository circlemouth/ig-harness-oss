'use client'

import { useCallback, useEffect, useState } from 'react'
import { lineConnectionsApi, type LineConnection } from '@/lib/api'

const ACCENT = '#E1306C'

export default function LineConnectionsSection() {
  const [isOwner, setIsOwner] = useState(false)
  const [connections, setConnections] = useState<LineConnection[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // New connection form
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [accountId, setAccountId] = useState('')
  const [saving, setSaving] = useState(false)

  // Inline edit state
  const [editId, setEditId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState({ name: '', worker_url: '', api_key: '', account_id: '' })
  const [editSaving, setEditSaving] = useState(false)

  const [testResults, setTestResults] = useState<Record<string, string>>({})

  useEffect(() => {
    setIsOwner(sessionStorage.getItem('igh_staff_role') === 'owner')
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setConnections(await lineConnectionsApi.list())
    } catch (err) {
      setError(err instanceof Error ? err.message : '接続先の読み込みに失敗しました')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const handleAdd = async () => {
    if (!name.trim() || !url.trim() || !apiKey.trim()) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await lineConnectionsApi.create({
        name: name.trim(),
        worker_url: url.trim(),
        api_key: apiKey.trim(),
        account_id: accountId.trim() || null,
      })
      setName('')
      setUrl('')
      setApiKey('')
      setAccountId('')
      setNotice('LINE Harness 接続先を追加しました')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '追加に失敗しました')
    } finally {
      setSaving(false)
    }
  }

  const startEdit = (conn: LineConnection) => {
    setEditId(conn.id)
    setEditDraft({
      name: conn.name,
      worker_url: conn.worker_url,
      api_key: '',
      account_id: conn.account_id ?? '',
    })
  }

  const handleSaveEdit = async (id: string) => {
    setEditSaving(true)
    setError('')
    setNotice('')
    try {
      const patch: Parameters<typeof lineConnectionsApi.update>[1] = {
        name: editDraft.name.trim(),
        worker_url: editDraft.worker_url.trim(),
        account_id: editDraft.account_id.trim() || null,
      }
      if (editDraft.api_key.trim()) patch.api_key = editDraft.api_key.trim()
      await lineConnectionsApi.update(id, patch)
      setEditId(null)
      setNotice('接続先を更新しました')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新に失敗しました')
    } finally {
      setEditSaving(false)
    }
  }

  const handleDelete = async (conn: LineConnection) => {
    if (!confirm(`「${conn.name}」を削除しますか？`)) return
    setError('')
    try {
      await lineConnectionsApi.remove(conn.id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '削除に失敗しました')
    }
  }

  const handleSetDefault = async (conn: LineConnection) => {
    setError('')
    try {
      await lineConnectionsApi.setDefault(conn.id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '変更に失敗しました')
    }
  }

  const handleTest = async (conn: LineConnection) => {
    setTestResults((prev) => ({ ...prev, [conn.id]: '確認中...' }))
    const res = await lineConnectionsApi.test(conn.id)
    setTestResults((prev) => ({
      ...prev,
      [conn.id]: res.success ? '接続OK' : `エラー: ${res.error ?? 'failed'}`,
    }))
  }

  return (
    <div className="space-y-5">
      {!isOwner && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
          LINE Harness 連携設定の閲覧・変更はオーナー権限が必要です。
        </div>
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

      <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
        <div>
          <h2 className="text-base font-bold text-gray-900">LINE Harness 接続先</h2>
          <p className="text-xs text-gray-500 mt-1">
            特典DMのリンク計測および IG↔LINE クロスリンクに使用する接続先を管理します（接続IDを保ったままURLやAPIキーを更新できます）。
          </p>
        </div>

        {loading ? (
          <div className="h-20 rounded-lg bg-gray-100 animate-pulse" />
        ) : connections.length === 0 ? (
          <p className="text-xs text-gray-400 text-center py-6 border border-dashed border-gray-200 rounded-lg">
            接続先が未登録です。下のフォームから追加してください。
          </p>
        ) : (
          <div className="space-y-2.5">
            {connections.map((conn) => (
              <div key={conn.id} className="p-3.5 rounded-xl bg-[#f9fafb] border border-gray-200 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-gray-900">{conn.name}</span>
                      {conn.is_default && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          デフォルト
                        </span>
                      )}
                      {conn.account_id && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-gray-100 text-gray-600">
                          account: {conn.account_id}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 font-mono truncate mt-0.5">{conn.worker_url}</p>
                    <p className="text-[11px] text-gray-400 font-mono mt-0.5">Key: {conn.api_key_masked}</p>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                    {testResults[conn.id] && (
                      <span
                        className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                          testResults[conn.id] === '接続OK'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-red-50 text-red-700'
                        }`}
                      >
                        {testResults[conn.id]}
                      </span>
                    )}
                    {isOwner && !conn.is_default && (
                      <button
                        type="button"
                        onClick={() => handleSetDefault(conn)}
                        className="px-2.5 py-1 text-xs rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                      >
                        デフォルト
                      </button>
                    )}
                    {isOwner && (
                      <>
                        <button
                          type="button"
                          onClick={() => (editId === conn.id ? setEditId(null) : startEdit(conn))}
                          className="px-2.5 py-1 text-xs rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                        >
                          {editId === conn.id ? '閉じる' : '編集'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTest(conn)}
                          className="px-2.5 py-1 text-xs rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                        >
                          疎通テスト
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(conn)}
                          className="px-2.5 py-1 text-xs rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50"
                        >
                          削除
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {editId === conn.id && (
                  <div className="pt-2.5 border-t border-gray-200 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-gray-500 mb-1">名前</label>
                      <input
                        value={editDraft.name}
                        onChange={(e) => setEditDraft((d) => ({ ...d, name: e.target.value }))}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-gray-500 mb-1">LINE Account ID（任意）</label>
                      <input
                        value={editDraft.account_id}
                        onChange={(e) => setEditDraft((d) => ({ ...d, account_id: e.target.value }))}
                        placeholder="マルチアカウント時の X-LINE-ACCOUNT-ID"
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-gray-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-gray-500 mb-1">Worker URL</label>
                      <input
                        type="url"
                        value={editDraft.worker_url}
                        onChange={(e) => setEditDraft((d) => ({ ...d, worker_url: e.target.value }))}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-gray-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-gray-500 mb-1">新しい API Key（変更時のみ入力）</label>
                      <input
                        type="password"
                        value={editDraft.api_key}
                        onChange={(e) => setEditDraft((d) => ({ ...d, api_key: e.target.value }))}
                        placeholder="空欄なら既存キーを維持"
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-gray-200 rounded-lg"
                      />
                    </div>
                    <div className="sm:col-span-2 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditId(null)}
                        className="px-3 py-1.5 text-xs rounded-lg border border-gray-200 bg-white text-gray-600"
                      >
                        キャンセル
                      </button>
                      <button
                        type="button"
                        disabled={editSaving || !editDraft.name.trim() || !editDraft.worker_url.trim()}
                        onClick={() => handleSaveEdit(conn.id)}
                        className="px-3.5 py-1.5 text-xs font-semibold rounded-lg text-white disabled:opacity-50"
                        style={{ backgroundColor: ACCENT }}
                      >
                        {editSaving ? '更新中...' : '変更を保存'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {isOwner && (
        <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-gray-900">新しい接続先を追加</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">名前</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="本番 / テスト / LINE メイン など"
                className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E1306C]/20"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">LINE Account ID（任意）</label>
              <input
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                placeholder="省略可"
                className="w-full px-3 py-2 text-xs font-mono border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E1306C]/20"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Worker URL</label>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://line-harness-worker.<account>.workers.dev"
                className="w-full px-3 py-2 text-xs font-mono border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E1306C]/20"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">API Key</label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="lh_xxxxxxxxxxxxx"
                className="w-full px-3 py-2 text-xs font-mono border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E1306C]/20"
              />
            </div>
          </div>
          <div className="pt-1">
            <button
              type="button"
              onClick={handleAdd}
              disabled={saving || !name.trim() || !url.trim() || !apiKey.trim()}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-white disabled:opacity-50"
              style={{ backgroundColor: ACCENT }}
            >
              {saving ? '追加中...' : '接続先を追加'}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
