import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Search, Send } from 'lucide-react';
import { api, formatDateTime } from '../api';
import { CONTACT_METHOD_LABELS, type PublicInquiryDetail } from '../types';

interface TrackPageProps {
  initialCode?: string;
  onGoHome: () => void;
  onCodeChange: (code: string) => void;
}

const PROGRESS_STEPS = [
  { key: 'new', label: '待沟通' },
  { key: 'reviewing', label: '需求评估' },
  { key: 'quoted', label: '已报价' },
  { key: 'in_progress', label: '开发中' },
  { key: 'delivered', label: '已交付' },
];

export function TrackPage({ initialCode = '', onGoHome, onCodeChange }: TrackPageProps) {
  const [inputCode, setInputCode] = useState(initialCode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<PublicInquiryDetail | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendMsg, setSendMsg] = useState('');

  const fetchByCode = useCallback(async (code: string) => {
    const trimmed = code.trim().toUpperCase();
    if (!trimmed) {
      setError('请输入查询码，例如 NC-20261223-AB12CD');
      return;
    }
    setLoading(true);
    setError('');
    setSendMsg('');
    try {
      const data = await api.getPublicInquiry(trimmed);
      setDetail(data);
      onCodeChange(data.tracking_code);
    } catch (err) {
      setDetail(null);
      setError(err instanceof Error ? err.message : '查询失败，请核对查询码');
    } finally {
      setLoading(false);
    }
  }, [onCodeChange]);

  useEffect(() => {
    if (initialCode) {
      setInputCode(initialCode);
      fetchByCode(initialCode);
    }
  }, [initialCode, fetchByCode]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    fetchByCode(inputCode);
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !replyText.trim()) return;
    setSending(true);
    setSendMsg('');
    setError('');
    try {
      await api.postClientMessage(detail.tracking_code, replyText.trim());
      setReplyText('');
      setSendMsg('补充说明已发送。');
      await fetchByCode(detail.tracking_code);
    } catch (err) {
      setError(err instanceof Error ? err.message : '发送失败');
    } finally {
      setSending(false);
    }
  };

  const currentIdx = detail ? PROGRESS_STEPS.findIndex((s) => s.key === detail.status) : -1;

  return (
    <div className="page-shell">
      <div className="container" style={{ maxWidth: 860 }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onGoHome} style={{ marginBottom: 18 }}>
          <ArrowLeft size={15} />
          返回首页
        </button>

        <div className="card" style={{ marginBottom: 24 }}>
          <h1 className="card-title" style={{ fontSize: 24, marginBottom: 8 }}>查询需求评估进度</h1>
          <p className="card-text">
            输入提交需求时获得的专属查询码（如 <span className="mono">NC-20261223-XXXXXX</span>），即可查看当前处理状态与回复。
          </p>
          <form onSubmit={handleSearch} style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <input
              className="input mono"
              style={{ flex: 1, minWidth: 220 }}
              placeholder="输入查询码..."
              value={inputCode}
              onChange={(e) => setInputCode(e.target.value.toUpperCase())}
            />
            <button type="submit" className="btn btn-primary" disabled={loading}>
              <Search size={16} />
              {loading ? '查询中...' : '立即查询'}
            </button>
          </form>
        </div>

        {error && <div className="alert alert-error">{error}</div>}
        {sendMsg && <div className="alert alert-success">{sendMsg}</div>}

        {detail && (
          <div className="card">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
              <span className="mono pill">{detail.tracking_code}</span>
              <span className={`pill ${detail.status === 'delivered' ? 'pill-success' : detail.status === 'archived' ? '' : 'pill-accent'}`}>
                {detail.status_label}
              </span>
            </div>

            <h2 style={{ margin: '0 0 8px', fontSize: 22 }}>{detail.title}</h2>
            <p className="card-subtitle" style={{ marginBottom: 18 }}>
              {detail.project_type} · {detail.budget_range} · {detail.timeline} · 提交于 {formatDateTime(detail.created_at)}
            </p>

            {detail.status === 'archived' ? (
              <div className="alert" style={{ background: 'var(--bg-muted)', color: 'var(--text-secondary)' }}>
                此需求单已归档。如需重新启动评估，可在首页提交新的需求单。
              </div>
            ) : (
              <div className="stepper">
                {PROGRESS_STEPS.map((s, idx) => {
                  const cls = idx < currentIdx ? 'done' : idx === currentIdx ? 'current' : '';
                  return (
                    <div key={s.key} className={`stepper-item ${cls}`}>
                      {s.label}
                    </div>
                  );
                })}
              </div>
            )}

            <hr className="divider" />

            <div className="case-block">
              <strong>需求描述：</strong>
              <div style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{detail.description}</div>
            </div>
            {detail.target_users && (
              <div className="case-block">
                <strong>使用对象：</strong>{detail.target_users}
              </div>
            )}
            <div className="case-block">
              <strong>联系人（已脱敏）：</strong>
              {detail.contact_name}（{CONTACT_METHOD_LABELS[detail.contact_method] || detail.contact_method}：{detail.contact_masked}）
            </div>
            {detail.has_attachment && (
              <div className="case-block">
                <strong>已上传附件：</strong>{detail.attachment_name}
              </div>
            )}

            <hr className="divider" />

            <h3 style={{ margin: '0 0 10px', fontSize: 16 }}>沟通记录</h3>
            <div className="msg-list">
              {detail.messages.length === 0 ? (
                <div className="empty-state" style={{ padding: 20 }}>暂无记录</div>
              ) : (
                detail.messages.map((m) => (
                  <div key={m.id} className={`msg-item ${m.sender_role}`}>
                    <div className="msg-meta">
                      <strong>{m.sender_role === 'studio' ? '开发者回复' : '我的补充'}</strong>
                      <span>{formatDateTime(m.created_at)}</span>
                    </div>
                    <div className="msg-body">{m.content}</div>
                  </div>
                ))
              )}
            </div>

            {detail.status !== 'archived' && (
              <form onSubmit={handleSendMessage} style={{ marginTop: 20 }}>
                <label className="form-label" htmlFor="client_reply">补充说明或问题</label>
                <textarea
                  id="client_reply"
                  className="textarea"
                  rows={3}
                  maxLength={2000}
                  placeholder="如果有新的想法、参考链接或时间调整，可以在这里继续补充..."
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                />
                <div style={{ marginTop: 10, display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="submit" className="btn btn-primary" disabled={sending || !replyText.trim()}>
                    <Send size={15} />
                    {sending ? '发送中...' : '发送补充'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
