import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Copy,
  FileUp,
  Search,
  X,
} from 'lucide-react';
import { api, formatBytes } from '../api';

interface InquiryWizardProps {
  maxUploadMb: number;
  defaultProjectType?: string;
  onTrackCode: (code: string) => void;
}

const PROJECT_TYPES = [
  { id: '效率工具与自动化脚本', sub: 'Excel/CSV 核对、定时脚本、批处理' },
  { id: '轻量业务系统与数据看板', sub: '台账、订单、库存、后台管理' },
  { id: '品牌官网、表单与预约站', sub: '展示站、咨询收集、进度查询' },
  { id: '实用 AI 接入与工作流', sub: '文档问答、字段提取、消息归类' },
  { id: '暂不确定 / 帮我一起评估', sub: '先聊聊痛点，我给你拆解 MVP' },
];

const BUDGET_OPTIONS = [
  '¥1,500 – ¥5,000（轻量工具）',
  '¥5,000 – ¥12,000（标准站点/台账）',
  '¥12,000 – ¥25,000（完整业务系统）',
  '¥25,000+（深度定制/长期迭代）',
  '暂未确定，先看评估建议',
];

const TIMELINE_OPTIONS = [
  '1 周内（希望尽快验证）',
  '2–3 周（常规节奏）',
  '1 个月以上（不急，打磨稳妥）',
  '时间灵活，按复杂度沟通',
];

export function InquiryWizard({ maxUploadMb, defaultProjectType, onTrackCode }: InquiryWizardProps) {
  const [step, setStep] = useState(1);
  const [projectType, setProjectType] = useState(defaultProjectType || PROJECT_TYPES[0].id);
  const [budgetRange, setBudgetRange] = useState(BUDGET_OPTIONS[1]);
  const [timeline, setTimeline] = useState(TIMELINE_OPTIONS[1]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [targetUsers, setTargetUsers] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactMethod, setContactMethod] = useState('wechat');
  const [contactValue, setContactValue] = useState('');
  const [website, setWebsite] = useState(''); // honeypot
  const [file, setFile] = useState<File | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<{
    tracking_code: string;
    title: string;
    project_type: string;
    budget_range: string;
    timeline: string;
    has_attachment: boolean;
    attachment_name: string;
  } | null>(null);

  const nextFromStep1 = () => {
    setError('');
    setStep(2);
  };

  const nextFromStep2 = () => {
    setError('');
    if (title.trim().length < 2) {
      setError('请填一个简洁的需求标题（至少 2 个字），方便后续沟通。');
      return;
    }
    if (description.trim().length < 10) {
      setError('请简单描述你现在卡在哪里、希望做成什么样（至少 10 个字）。');
      return;
    }
    setStep(3);
  };

  const handleFileChange = (picked: File | null) => {
    setError('');
    if (!picked) {
      setFile(null);
      return;
    }
    if (picked.size > maxUploadMb * 1024 * 1024) {
      setError(`附件不能超过 ${maxUploadMb} MB，建议压缩后再上传。`);
      return;
    }
    setFile(picked);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!contactName.trim() || !contactValue.trim()) {
      setError('请留下你的称呼和联系方式，方便我及时回复评估。');
      return;
    }
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('project_type', projectType);
      fd.append('title', title.trim());
      fd.append('description', description.trim());
      fd.append('target_users', targetUsers.trim());
      fd.append('budget_range', budgetRange);
      fd.append('timeline', timeline);
      fd.append('contact_name', contactName.trim());
      fd.append('contact_method', contactMethod);
      fd.append('contact_value', contactValue.trim());
      fd.append('website', website);
      if (file) fd.append('attachment', file);

      const res = await api.submitInquiry(fd);
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const resetWizard = () => {
    setResult(null);
    setStep(1);
    setTitle('');
    setDescription('');
    setTargetUsers('');
    setFile(null);
    setError('');
  };

  if (result) {
    return (
      <div className="wizard-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--success)', marginBottom: 14 }}>
          <CheckCircle2 size={24} />
          <h3 style={{ margin: 0, fontSize: 20 }}>需求已收到，已为你生成专属查询码</h3>
        </div>
        <p className="card-text" style={{ marginBottom: 18 }}>
          请保存下方查询码，你可以随时在「进度查询」页面查看评估状态、沟通回复，或补充新的参考资料。
          我通常会在 24 小时内通过你留下的联系方式联系你。
        </p>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, marginBottom: 24 }}>
          <div className="code-display">{result.tracking_code}</div>
          <button type="button" className="btn btn-secondary" onClick={() => handleCopy(result.tracking_code)}>
            <Copy size={15} />
            {copied ? '已复制' : '复制查询码'}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onTrackCode(result.tracking_code)}>
            <Search size={15} />
            查看需求进度
          </button>
        </div>

        <div className="card" style={{ padding: 18, background: 'var(--bg)', boxShadow: 'none' }}>
          <div className="case-block" style={{ margin: '0 0 6px' }}>
            <strong>需求标题：</strong>{result.title}
          </div>
          <div className="case-block" style={{ margin: '0 0 6px' }}>
            <strong>项目类型：</strong>{result.project_type}
          </div>
          <div className="case-block" style={{ margin: '0 0 6px' }}>
            <strong>预算与周期：</strong>{result.budget_range} · {result.timeline}
          </div>
          {result.has_attachment && (
            <div className="case-block" style={{ margin: 0 }}>
              <strong>附件：</strong>{result.attachment_name}
            </div>
          )}
        </div>

        <div style={{ marginTop: 20 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={resetWizard}>
            继续提交另一条需求
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="wizard-card" onSubmit={handleSubmit}>
      <div className="wizard-steps">
        {[
          { n: 1, label: '选择类型与预算' },
          { n: 2, label: '描述真实问题' },
          { n: 3, label: '留下联系方式' },
        ].map((item) => (
          <button
            key={item.n}
            type="button"
            className={`wizard-step-tab ${step === item.n ? 'active' : ''} ${step > item.n ? 'done' : ''}`}
            onClick={() => {
              if (item.n < step) setStep(item.n);
            }}
          >
            <span className="mono">0{item.n}</span>
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {/* Honeypot */}
      <input
        className="hp-field"
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
      />

      {step === 1 && (
        <div>
          <div className="form-group">
            <label className="form-label">你希望做哪类东西？</label>
            <div className="choice-grid">
              {PROJECT_TYPES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`choice-card ${projectType === t.id ? 'selected' : ''}`}
                  onClick={() => setProjectType(t.id)}
                >
                  <div className="choice-card-title">{t.id}</div>
                  <div className="choice-card-sub">{t.sub}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="form-row-2">
            <div className="form-group">
              <label className="form-label" htmlFor="budget_range">预期预算区间</label>
              <select
                id="budget_range"
                className="select"
                value={budgetRange}
                onChange={(e) => setBudgetRange(e.target.value)}
              >
                {BUDGET_OPTIONS.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="timeline">期望上线节奏</label>
              <select
                id="timeline"
                className="select"
                value={timeline}
                onChange={(e) => setTimeline(e.target.value)}
              >
                {TIMELINE_OPTIONS.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="wizard-footer" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-primary" onClick={nextFromStep1}>
              下一步：描述问题
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div>
          <div className="form-group">
            <label className="form-label" htmlFor="inq_title">一句话标题 *</label>
            <input
              id="inq_title"
              className="input"
              placeholder="例如：帮门店做一套预约登记和员工排班小后台"
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="inq_desc">现在遇到什么麻烦？希望怎么解决？ *</label>
            <textarea
              id="inq_desc"
              className="textarea"
              rows={5}
              placeholder="不需要写专业术语，像聊天一样说明：&#10;1. 目前是怎么处理的？（如微信群 + Excel）&#10;2. 最让你头疼的一步是什么？&#10;3. 如果做出来，希望达成什么效果？"
              maxLength={5000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="inq_users">给谁用 / 大概多少人用？（选填）</label>
            <input
              id="inq_users"
              className="input"
              placeholder="例如：自己用、公司 5 个同事、或者对外给客户访问"
              maxLength={200}
              value={targetUsers}
              onChange={(e) => setTargetUsers(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label className="form-label">附带说明文档、Excel 样例或截图（选填，最大 {maxUploadMb} MB）</label>
            <div className="upload-box">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <FileUp size={16} />
                <span>{file ? `${file.name} (${formatBytes(file.size)})` : '支持 PDF / Word / Excel / 图片 / ZIP'}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {file && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setFile(null)}
                    aria-label="移除附件"
                  >
                    <X size={14} />
                  </button>
                )}
                <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                  选择文件
                  <input
                    type="file"
                    hidden
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.md,.ppt,.pptx,.png,.jpg,.jpeg,.webp,.gif,.zip"
                    onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="wizard-footer">
            <button type="button" className="btn btn-secondary" onClick={() => setStep(1)}>
              <ArrowLeft size={16} />
              上一步
            </button>
            <button type="button" className="btn btn-primary" onClick={nextFromStep2}>
              下一步：联系方式
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div>
          <div className="card" style={{ padding: 16, background: 'var(--bg)', boxShadow: 'none', marginBottom: 20 }}>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>即将提交的需求摘要</div>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>{title || '未填写标题'}</div>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              {projectType} · {budgetRange} · {timeline}
            </div>
          </div>

          <div className="form-row-2">
            <div className="form-group">
              <label className="form-label" htmlFor="contact_name">怎么称呼你？ *</label>
              <input
                id="contact_name"
                className="input"
                placeholder="例如：林先生 / 张姐 / Alex"
                maxLength={60}
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="contact_method">偏好联系方式 *</label>
              <select
                id="contact_method"
                className="select"
                value={contactMethod}
                onChange={(e) => setContactMethod(e.target.value)}
              >
                <option value="wechat">微信</option>
                <option value="email">邮箱</option>
                <option value="phone">电话</option>
                <option value="telegram">Telegram</option>
                <option value="other">其他方式</option>
              </select>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="contact_value">联系方式账号 / 号码 *</label>
            <input
              id="contact_value"
              className="input"
              placeholder={
                contactMethod === 'email'
                  ? 'name@company.com'
                  : contactMethod === 'phone'
                    ? '138xxxxxxxx'
                    : contactMethod === 'telegram'
                      ? '@username'
                      : '微信号（仅管理员可见，进度页自动脱敏）'
              }
              maxLength={120}
              value={contactValue}
              onChange={(e) => setContactValue(e.target.value)}
            />
            <div className="form-hint">你的联系方式仅用于本次需求沟通，不会公开展示或泄露给第三方。</div>
          </div>

          <div className="wizard-footer">
            <button type="button" className="btn btn-secondary" onClick={() => setStep(2)}>
              <ArrowLeft size={16} />
              上一步
            </button>
            <button type="submit" className="btn btn-primary btn-lg" disabled={submitting}>
              {submitting ? '正在提交...' : '提交需求并获取查询码'}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
