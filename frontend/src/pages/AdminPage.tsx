import { useCallback, useEffect, useState } from 'react';
import {
  Download,
  LogOut,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, apiUrl, formatBytes, formatDateTime } from '../api';
import {
  CONTACT_METHOD_LABELS,
  STATUS_OPTIONS,
  type AdminInquiryItem,
  type CaseStudy,
  type FaqItem,
  type InquiryStatus,
  type PricingItem,
  type PublicSiteData,
  type SiteProfile,
} from '../types';

interface AdminPageProps {
  onSiteUpdated: () => Promise<void>;
  onGoHome: () => void;
  showToast: (msg: string) => void;
}

type AdminTab = 'inquiries' | 'profile' | 'cases' | 'pricing_faq' | 'security';

function statusPillClass(status: string): string {
  switch (status) {
    case 'new':
      return 'pill pill-warning';
    case 'delivered':
      return 'pill pill-success';
    case 'archived':
      return 'pill';
    default:
      return 'pill pill-accent';
  }
}

export function AdminPage({ onSiteUpdated, onGoHome, showToast }: AdminPageProps) {
  const [authChecking, setAuthChecking] = useState(true);
  const [adminUser, setAdminUser] = useState<string | null>(null);
  const [loginUser, setLoginUser] = useState('admin');
  const [loginPass, setLoginPass] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('inquiries');

  // CRM State
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [inquiries, setInquiries] = useState<AdminInquiryItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [crmLoading, setCrmLoading] = useState(false);
  const [selectedInquiry, setSelectedInquiry] = useState<AdminInquiryItem | null>(null);
  const [drawerStatus, setDrawerStatus] = useState<InquiryStatus>('new');
  const [drawerNotes, setDrawerNotes] = useState('');
  const [replyContent, setReplyContent] = useState('');
  const [replyPublic, setReplyPublic] = useState(true);
  const [savingDrawer, setSavingDrawer] = useState(false);

  // CMS State
  const [siteData, setSiteData] = useState<PublicSiteData | null>(null);
  const [profileForm, setProfileForm] = useState<SiteProfile | null>(null);
  const [cases, setCases] = useState<CaseStudy[]>([]);
  const [editingCase, setEditingCase] = useState<Partial<CaseStudy> | null>(null);
  const [caseTagsInput, setCaseTagsInput] = useState('');
  const [pricingForm, setPricingForm] = useState<PricingItem[]>([]);
  const [faqsForm, setFaqsForm] = useState<FaqItem[]>([]);
  const [qrVersion, setQrVersion] = useState(1);

  // Security State
  const [secCurrentPass, setSecCurrentPass] = useState('');
  const [secNewUser, setSecNewUser] = useState('');
  const [secNewPass, setSecNewPass] = useState('');
  const [secError, setSecError] = useState('');

  const checkAuth = useCallback(async () => {
    setAuthChecking(true);
    try {
      const me = await api.adminMe();
      setAdminUser(me.username);
      setSecNewUser(me.username);
    } catch {
      setAdminUser(null);
    } finally {
      setAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  const loadInquiries = useCallback(async () => {
    setCrmLoading(true);
    try {
      const data = await api.adminListInquiries(statusFilter, searchQuery);
      setInquiries(data.items);
      setCounts(data.counts);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载需求单失败');
    } finally {
      setCrmLoading(false);
    }
  }, [statusFilter, searchQuery, showToast]);

  const loadCmsData = useCallback(async () => {
    try {
      const [site, allCases] = await Promise.all([api.getPublicSite(), api.adminListCases()]);
      setSiteData(site);
      setProfileForm(site.profile);
      setPricingForm(site.pricing);
      setFaqsForm(site.faqs);
      setCases(allCases);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载站点配置失败');
    }
  }, [showToast]);

  useEffect(() => {
    if (!adminUser) return;
    if (activeTab === 'inquiries') {
      loadInquiries();
    } else if (activeTab === 'profile' || activeTab === 'cases' || activeTab === 'pricing_faq') {
      loadCmsData();
    }
  }, [adminUser, activeTab, loadInquiries, loadCmsData]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setLoginLoading(true);
    try {
      const res = await api.adminLogin(loginUser, loginPass);
      setAdminUser(res.username);
      setSecNewUser(res.username);
      setLoginPass('');
      showToast('已登录管理后台');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = async () => {
    await api.adminLogout();
    setAdminUser(null);
    setSelectedInquiry(null);
    showToast('已退出登录');
  };

  const openInquiryDrawer = async (id: number) => {
    try {
      const detail = await api.adminGetInquiry(id);
      setSelectedInquiry(detail);
      setDrawerStatus(detail.status);
      setDrawerNotes(detail.internal_notes || '');
      setReplyContent('');
      setReplyPublic(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '读取需求详情失败');
    }
  };

  const handleSaveDrawer = async () => {
    if (!selectedInquiry) return;
    setSavingDrawer(true);
    try {
      const updated = await api.adminUpdateInquiry(selectedInquiry.id, {
        status: drawerStatus,
        internal_notes: drawerNotes,
      });
      setSelectedInquiry(updated);
      await loadInquiries();
      showToast('已保存状态与内部备注');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingDrawer(false);
    }
  };

  const handlePostAdminReply = async () => {
    if (!selectedInquiry || !replyContent.trim()) return;
    setSavingDrawer(true);
    try {
      await api.adminPostMessage(selectedInquiry.id, replyContent.trim(), replyPublic);
      const refreshed = await api.adminGetInquiry(selectedInquiry.id);
      setSelectedInquiry(refreshed);
      setReplyContent('');
      await loadInquiries();
      showToast(replyPublic ? '已发送客户可见回复' : '已添加内部记录');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '发送失败');
    } finally {
      setSavingDrawer(false);
    }
  };

  const handleDeleteInquiry = async (id: number) => {
    if (!window.confirm('确认永久删除该需求单及其附件吗？此操作不可撤销。')) return;
    try {
      await api.adminDeleteInquiry(id);
      setSelectedInquiry(null);
      await loadInquiries();
      showToast('已删除需求单');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileForm) return;
    try {
      await api.adminUpdateSiteSection('profile', profileForm);
      await onSiteUpdated();
      await loadCmsData();
      showToast('站点信息与联系方式已保存');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败');
    }
  };

  const handleQrUpload = async (file: File | null) => {
    if (!file) return;
    try {
      await api.adminUploadQr(file);
      setQrVersion((v) => v + 1);
      await onSiteUpdated();
      await loadCmsData();
      showToast('微信二维码已更新');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '上传二维码失败');
    }
  };

  const handleQrDelete = async () => {
    try {
      await api.adminDeleteQr();
      await onSiteUpdated();
      await loadCmsData();
      showToast('已移除微信二维码');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '移除失败');
    }
  };

  const startNewCase = () => {
    setEditingCase({
      title: '',
      category: '效率工具',
      client_type: '',
      delivery_days: '7 天',
      problem: '',
      solution: '',
      outcome: '',
      tags: [],
      sort_order: cases.length + 1,
      is_published: true,
    });
    setCaseTagsInput('');
  };

  const startEditCase = (c: CaseStudy) => {
    setEditingCase({ ...c });
    setCaseTagsInput((c.tags || []).join(', '));
  };

  const handleSaveCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCase) return;
    const payload = {
      title: editingCase.title || '',
      category: editingCase.category || '效率工具',
      client_type: editingCase.client_type || '',
      delivery_days: editingCase.delivery_days || '7 天',
      problem: editingCase.problem || '',
      solution: editingCase.solution || '',
      outcome: editingCase.outcome || '',
      tags: caseTagsInput.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
      sort_order: Number(editingCase.sort_order ?? 0),
      is_published: Boolean(editingCase.is_published),
    };
    try {
      if (editingCase.id) {
        await api.adminUpdateCase(editingCase.id, payload);
      } else {
        await api.adminCreateCase(payload);
      }
      setEditingCase(null);
      await loadCmsData();
      await onSiteUpdated();
      showToast('案例已保存');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存案例失败');
    }
  };

  const handleDeleteCase = async (id: number) => {
    if (!window.confirm('确认删除这个案例吗？')) return;
    try {
      await api.adminDeleteCase(id);
      await loadCmsData();
      await onSiteUpdated();
      showToast('案例已删除');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败');
    }
  };

  const handleSavePricing = async () => {
    try {
      await api.adminUpdateSiteSection('pricing', pricingForm);
      await onSiteUpdated();
      showToast('价格方案已保存');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存价格方案失败');
    }
  };

  const handleSaveFaqs = async () => {
    try {
      await api.adminUpdateSiteSection('faqs', faqsForm);
      await onSiteUpdated();
      showToast('FAQ 已保存');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存 FAQ 失败');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecError('');
    try {
      const res = await api.adminChangePassword({
        current_password: secCurrentPass,
        new_username: secNewUser.trim() || undefined,
        new_password: secNewPass,
      });
      setAdminUser(res.username);
      setSecCurrentPass('');
      setSecNewPass('');
      showToast('管理员账号密码已更新，其他设备会话已失效');
    } catch (err) {
      setSecError(err instanceof Error ? err.message : '修改失败');
    }
  };

  if (authChecking) {
    return (
      <div className="page-shell">
        <div className="container empty-state">正在检查登录状态...</div>
      </div>
    );
  }

  if (!adminUser) {
    return (
      <div className="page-shell">
        <div className="container" style={{ maxWidth: 420 }}>
          <div className="card">
            <h1 className="card-title" style={{ fontSize: 22, marginBottom: 6 }}>管理后台登录</h1>
            <p className="card-subtitle" style={{ marginBottom: 20 }}>
              管理客户定制需求单、回复进度与站点展示内容。
            </p>
            {loginError && <div className="alert alert-error">{loginError}</div>}
            <form onSubmit={handleLogin}>
              <div className="form-group">
                <label className="form-label" htmlFor="adm_user">用户名</label>
                <input
                  id="adm_user"
                  className="input"
                  value={loginUser}
                  onChange={(e) => setLoginUser(e.target.value)}
                  autoComplete="username"
                />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="adm_pass">密码</label>
                <input
                  id="adm_pass"
                  type="password"
                  className="input"
                  value={loginPass}
                  onChange={(e) => setLoginPass(e.target.value)}
                  autoComplete="current-password"
                />
              </div>
              <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={loginLoading}>
                {loginLoading ? '登录中...' : '登录后台'}
              </button>
            </form>
            <div style={{ marginTop: 14, textAlign: 'center' }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onGoHome}>
                返回前台首页
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-shell">
      <div className="container">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 22 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 24 }}>管理后台</h1>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>当前登录：{adminUser}</div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onGoHome}>
              预览前台
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleLogout}>
              <LogOut size={15} />
              退出
            </button>
          </div>
        </div>

        <div className="admin-tabs">
          {[
            { id: 'inquiries', label: `需求单 CRM (${counts.all ?? 0})` },
            { id: 'profile', label: '站点与联系方式' },
            { id: 'cases', label: '精选案例' },
            { id: 'pricing_faq', label: '价格与 FAQ' },
            { id: 'security', label: '账号安全' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`filter-pill ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id as AdminTab)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab 1: Inquiries CRM */}
        {activeTab === 'inquiries' && (
          <div>
            <div className="filter-bar" style={{ marginBottom: 14 }}>
              <button
                type="button"
                className={`filter-pill ${statusFilter === 'all' ? 'active' : ''}`}
                onClick={() => setStatusFilter('all')}
              >
                全部 ({counts.all ?? 0})
              </button>
              {STATUS_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`filter-pill ${statusFilter === opt.value ? 'active' : ''}`}
                  onClick={() => setStatusFilter(opt.value)}
                >
                  {opt.label} ({counts[opt.value] ?? 0})
                </button>
              ))}
            </div>

            <div className="admin-toolbar">
              <div style={{ display: 'flex', gap: 8, flex: 1, minWidth: 220, maxWidth: 420 }}>
                <input
                  className="input"
                  placeholder="搜索查询码、标题、联系人..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') loadInquiries();
                  }}
                />
                <button type="button" className="btn btn-secondary" onClick={loadInquiries}>
                  <Search size={15} />
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={loadInquiries}>
                  <RefreshCw size={14} />
                  刷新
                </button>
                <a
                  className="btn btn-secondary btn-sm"
                  href={apiUrl(`/api/admin/inquiries/export.csv?status=${encodeURIComponent(statusFilter)}`)}
                >
                  <Download size={14} />
                  导出 CSV
                </a>
              </div>
            </div>

            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>查询码</th>
                    <th>需求标题 / 类型</th>
                    <th>预算</th>
                    <th>联系人</th>
                    <th>状态</th>
                    <th>提交时间</th>
                  </tr>
                </thead>
                <tbody>
                  {crmLoading ? (
                    <tr>
                      <td colSpan={6} className="empty-state">加载中...</td>
                    </tr>
                  ) : inquiries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="empty-state">暂时没有符合条件的需求单</td>
                    </tr>
                  ) : (
                    inquiries.map((item) => (
                      <tr key={item.id} onClick={() => openInquiryDrawer(item.id)}>
                        <td className="mono">{item.tracking_code}</td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{item.title}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {item.project_type}
                            {item.has_attachment ? ' · 含附件' : ''}
                          </div>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{item.budget_range.split('（')[0]}</td>
                        <td>
                          <div>{item.contact_name}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {CONTACT_METHOD_LABELS[item.contact_method] || item.contact_method}: {item.contact_value}
                          </div>
                        </td>
                        <td>
                          <span className={statusPillClass(item.status)}>{item.status_label}</span>
                        </td>
                        <td style={{ whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>
                          {formatDateTime(item.created_at)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 2: Profile & Contact CMS */}
        {activeTab === 'profile' && profileForm && (
          <form className="card" onSubmit={handleSaveProfile} style={{ maxWidth: 800 }}>
            <h2 className="card-title" style={{ marginBottom: 18 }}>站点品牌与联系方式</h2>
            <div className="form-row-2">
              <div className="form-group">
                <label className="form-label">品牌名称</label>
                <input
                  className="input"
                  value={profileForm.brand_name}
                  onChange={(e) => setProfileForm({ ...profileForm, brand_name: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">副标题 / 理念</label>
                <input
                  className="input"
                  value={profileForm.brand_subtitle}
                  onChange={(e) => setProfileForm({ ...profileForm, brand_subtitle: e.target.value })}
                />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">顶部状态徽章文字</label>
              <input
                className="input"
                value={profileForm.hero_badge}
                onChange={(e) => setProfileForm({ ...profileForm, hero_badge: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label className="form-label">首屏主标题（支持换行）</label>
              <textarea
                className="textarea"
                rows={2}
                value={profileForm.hero_title}
                onChange={(e) => setProfileForm({ ...profileForm, hero_title: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label className="form-label">首屏简介</label>
              <textarea
                className="textarea"
                rows={3}
                value={profileForm.hero_desc}
                onChange={(e) => setProfileForm({ ...profileForm, hero_desc: e.target.value })}
              />
            </div>

            <hr className="divider" />

            <div className="form-row-2">
              <div className="form-group">
                <label className="form-label">微信号</label>
                <input
                  className="input"
                  value={profileForm.wechat_id}
                  onChange={(e) => setProfileForm({ ...profileForm, wechat_id: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">联系邮箱</label>
                <input
                  className="input"
                  value={profileForm.email}
                  onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                />
              </div>
            </div>

            <div className="form-row-2">
              <div className="form-group">
                <label className="form-label">Telegram</label>
                <input
                  className="input"
                  value={profileForm.telegram}
                  onChange={(e) => setProfileForm({ ...profileForm, telegram: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">接单状态标签</label>
                <input
                  className="input"
                  value={profileForm.availability_status}
                  onChange={(e) => setProfileForm({ ...profileForm, availability_status: e.target.value })}
                />
              </div>
            </div>

            <div className="form-row-2">
              <div className="form-group">
                <label className="form-label">响应时间说明</label>
                <input
                  className="input"
                  value={profileForm.working_hours}
                  onChange={(e) => setProfileForm({ ...profileForm, working_hours: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">页脚说明</label>
                <input
                  className="input"
                  value={profileForm.footer_note}
                  onChange={(e) => setProfileForm({ ...profileForm, footer_note: e.target.value })}
                />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">微信二维码图片（可选）</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
                {siteData?.profile?.has_wechat_qr && (
                  <img
                    className="qr-preview"
                    src={apiUrl(`/api/public/qr?v=${qrVersion}`)}
                    alt="微信二维码"
                  />
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                    <Upload size={14} />
                    上传 / 替换二维码
                    <input
                      type="file"
                      hidden
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={(e) => handleQrUpload(e.target.files?.[0] || null)}
                    />
                  </label>
                  {siteData?.profile?.has_wechat_qr && (
                    <button type="button" className="btn btn-danger btn-sm" onClick={handleQrDelete}>
                      <Trash2 size={14} />
                      移除二维码
                    </button>
                  )}
                </div>
              </div>
            </div>

            <button type="submit" className="btn btn-primary">
              <Save size={15} />
              保存站点配置
            </button>
          </form>
        )}

        {/* Tab 3: Cases */}
        {activeTab === 'cases' && (
          <div>
            <div className="admin-toolbar">
              <div style={{ fontSize: 14, color: 'var(--text-secondary)' }}>
                展示在前台「精选案例」板块，共 {cases.length} 条。
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={startNewCase}>
                <Plus size={15} />
                新增案例
              </button>
            </div>

            <div className="grid-2">
              {cases.map((c) => (
                <div key={c.id} className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <span className="pill pill-accent">{c.category}</span>
                      <span className={c.is_published ? 'pill pill-success' : 'pill'}>
                        {c.is_published ? '已展示' : '已隐藏'}
                      </span>
                    </div>
                    <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>排序 {c.sort_order}</span>
                  </div>
                  <h3 className="card-title">{c.title}</h3>
                  <p className="card-subtitle">{c.client_type} · {c.delivery_days}</p>
                  <p className="card-text">{c.outcome}</p>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => startEditCase(c)}>
                      编辑
                    </button>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDeleteCase(c.id)}>
                      删除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 4: Pricing & FAQ */}
        {activeTab === 'pricing_faq' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            <div className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
                <h2 className="card-title" style={{ margin: 0 }}>参考价格区间</h2>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleSavePricing}>
                  <Save size={14} />
                  保存价格
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {pricingForm.map((tier, idx) => (
                  <div key={tier.id} className="card" style={{ padding: 18, background: 'var(--bg)', boxShadow: 'none' }}>
                    <div className="form-row-2">
                      <div className="form-group">
                        <label className="form-label">方案名称</label>
                        <input
                          className="input"
                          value={tier.name}
                          onChange={(e) => {
                            const next = [...pricingForm];
                            next[idx] = { ...tier, name: e.target.value };
                            setPricingForm(next);
                          }}
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label">价格区间</label>
                        <input
                          className="input"
                          value={tier.price}
                          onChange={(e) => {
                            const next = [...pricingForm];
                            next[idx] = { ...tier, price: e.target.value };
                            setPricingForm(next);
                          }}
                        />
                      </div>
                    </div>
                    <div className="form-row-2">
                      <div className="form-group">
                        <label className="form-label">交付周期说明</label>
                        <input
                          className="input"
                          value={tier.duration}
                          onChange={(e) => {
                            const next = [...pricingForm];
                            next[idx] = { ...tier, duration: e.target.value };
                            setPricingForm(next);
                          }}
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label">一句话定位</label>
                        <input
                          className="input"
                          value={tier.summary}
                          onChange={(e) => {
                            const next = [...pricingForm];
                            next[idx] = { ...tier, summary: e.target.value };
                            setPricingForm(next);
                          }}
                        />
                      </div>
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">包含要点（每行一条）</label>
                      <textarea
                        className="textarea"
                        rows={3}
                        value={tier.features.join('\n')}
                        onChange={(e) => {
                          const next = [...pricingForm];
                          next[idx] = {
                            ...tier,
                            features: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean),
                          };
                          setPricingForm(next);
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="card">
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 18 }}>
                <h2 className="card-title" style={{ margin: 0 }}>常见问题 FAQ</h2>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setFaqsForm([...faqsForm, { q: '新问题', a: '填写回答内容' }])}
                  >
                    <Plus size={14} />
                    添加一条
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveFaqs}>
                    <Save size={14} />
                    保存 FAQ
                  </button>
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {faqsForm.map((faq, idx) => (
                  <div key={idx} className="card" style={{ padding: 16, background: 'var(--bg)', boxShadow: 'none' }}>
                    <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                      <input
                        className="input"
                        value={faq.q}
                        onChange={(e) => {
                          const next = [...faqsForm];
                          next[idx] = { ...faq, q: e.target.value };
                          setFaqsForm(next);
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setFaqsForm(faqsForm.filter((_, i) => i !== idx))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <textarea
                      className="textarea"
                      rows={2}
                      value={faq.a}
                      onChange={(e) => {
                        const next = [...faqsForm];
                        next[idx] = { ...faq, a: e.target.value };
                        setFaqsForm(next);
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Tab 5: Security */}
        {activeTab === 'security' && (
          <form className="card" onSubmit={handleChangePassword} style={{ maxWidth: 480 }}>
            <h2 className="card-title" style={{ marginBottom: 8 }}>修改管理员账号与密码</h2>
            <p className="card-subtitle" style={{ marginBottom: 18 }}>
              修改成功后，所有旧的登录会话将立即失效。如忘记密码，也可在服务器运行 <span className="mono">./deploy.sh reset-admin</span>。
            </p>
            {secError && <div className="alert alert-error">{secError}</div>}
            <div className="form-group">
              <label className="form-label">当前密码 *</label>
              <input
                type="password"
                className="input"
                value={secCurrentPass}
                onChange={(e) => setSecCurrentPass(e.target.value)}
                required
              />
            </div>
            <div className="form-group">
              <label className="form-label">用户名</label>
              <input
                className="input"
                value={secNewUser}
                onChange={(e) => setSecNewUser(e.target.value)}
                required
              />
            </div>
            <div className="form-group">
              <label className="form-label">新密码（至少 6 位） *</label>
              <input
                type="password"
                className="input"
                minLength={6}
                value={secNewPass}
                onChange={(e) => setSecNewPass(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary">
              <Save size={15} />
              更新账号密码
            </button>
          </form>
        )}
      </div>

      {/* Inquiry Detail Drawer */}
      {selectedInquiry && (
        <div className="drawer-backdrop" onClick={() => setSelectedInquiry(null)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <div className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {selectedInquiry.tracking_code}
                </div>
                <h2 className="modal-title">{selectedInquiry.title}</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => setSelectedInquiry(null)}>
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
              <span className={statusPillClass(selectedInquiry.status)}>{selectedInquiry.status_label}</span>
              <span className="pill">{selectedInquiry.project_type}</span>
              <span className="pill">{selectedInquiry.budget_range}</span>
              <span className="pill">{selectedInquiry.timeline}</span>
            </div>

            <div className="card" style={{ padding: 16, background: 'var(--bg)', boxShadow: 'none', marginBottom: 16 }}>
              <div className="case-block" style={{ marginTop: 0 }}>
                <strong>联系人：</strong>
                {selectedInquiry.contact_name}（{CONTACT_METHOD_LABELS[selectedInquiry.contact_method] || selectedInquiry.contact_method}：
                <span className="mono">{selectedInquiry.contact_value}</span>）
              </div>
              {selectedInquiry.target_users && (
                <div className="case-block"><strong>使用对象：</strong>{selectedInquiry.target_users}</div>
              )}
              <div className="case-block">
                <strong>需求详述：</strong>
                <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{selectedInquiry.description}</div>
              </div>
              {selectedInquiry.has_attachment && (
                <div style={{ marginTop: 10 }}>
                  <a
                    className="btn btn-secondary btn-sm"
                    href={apiUrl(`/api/admin/inquiries/${selectedInquiry.id}/attachment`)}
                  >
                    <Download size={14} />
                    下载附件：{selectedInquiry.attachment_name} ({formatBytes(selectedInquiry.attachment_size)})
                  </a>
                </div>
              )}
            </div>

            <div className="form-group">
              <label className="form-label">更新状态</label>
              <select
                className="select"
                value={drawerStatus}
                onChange={(e) => setDrawerStatus(e.target.value as InquiryStatus)}
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">内部跟进备注（仅管理员可见）</label>
              <textarea
                className="textarea"
                rows={3}
                placeholder="记录沟通要点、技术方案草稿、报价拆分..."
                value={drawerNotes}
                onChange={(e) => setDrawerNotes(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 20 }}>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => handleDeleteInquiry(selectedInquiry.id)}
              >
                <Trash2 size={14} />
                删除需求单
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveDrawer} disabled={savingDrawer}>
                <Save size={14} />
                保存状态与备注
              </button>
            </div>

            <hr className="divider" />

            <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>沟通时间线</h3>
            <div className="msg-list">
              {(selectedInquiry.messages || []).map((m) => (
                <div key={m.id} className={`msg-item ${m.is_public ? m.sender_role : 'internal'}`}>
                  <div className="msg-meta">
                    <strong>
                      {!m.is_public
                        ? '内部记录（客户不可见）'
                        : m.sender_role === 'studio'
                          ? '我的回复（客户可见）'
                          : '客户留言'}
                    </strong>
                    <span>{formatDateTime(m.created_at)}</span>
                  </div>
                  <div className="msg-body">{m.content}</div>
                </div>
              ))}
            </div>

            <div style={{ marginTop: 16 }}>
              <label className="form-label">追加回复或记录</label>
              <textarea
                className="textarea"
                rows={3}
                placeholder="输入给客户的回复，或仅自己可见的内部跟进记录..."
                value={replyContent}
                onChange={(e) => setReplyContent(e.target.value)}
              />
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 10 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={replyPublic}
                    onChange={(e) => setReplyPublic(e.target.checked)}
                  />
                  <span>客户在进度查询页可见</span>
                </label>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={savingDrawer || !replyContent.trim()}
                  onClick={handlePostAdminReply}
                >
                  <Send size={14} />
                  发送
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Case Editor Modal */}
      {editingCase && (
        <div className="backdrop" onClick={() => setEditingCase(null)}>
          <form className="modal" style={{ maxWidth: 580, maxHeight: '90vh', overflowY: 'auto' }} onSubmit={handleSaveCase} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">{editingCase.id ? '编辑案例' : '新增案例'}</h2>
              <button type="button" className="icon-btn" onClick={() => setEditingCase(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="form-group">
              <label className="form-label">案例标题 *</label>
              <input
                className="input"
                required
                value={editingCase.title || ''}
                onChange={(e) => setEditingCase({ ...editingCase, title: e.target.value })}
              />
            </div>
            <div className="form-row-2">
              <div className="form-group">
                <label className="form-label">分类 *</label>
                <input
                  className="input"
                  required
                  value={editingCase.category || ''}
                  onChange={(e) => setEditingCase({ ...editingCase, category: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">交付周期 *</label>
                <input
                  className="input"
                  required
                  value={editingCase.delivery_days || ''}
                  onChange={(e) => setEditingCase({ ...editingCase, delivery_days: e.target.value })}
                />
              </div>
            </div>
            <div className="form-row-2">
              <div className="form-group">
                <label className="form-label">客户类型 *</label>
                <input
                  className="input"
                  required
                  value={editingCase.client_type || ''}
                  onChange={(e) => setEditingCase({ ...editingCase, client_type: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">排序值</label>
                <input
                  type="number"
                  className="input"
                  value={editingCase.sort_order ?? 0}
                  onChange={(e) => setEditingCase({ ...editingCase, sort_order: Number(e.target.value) })}
                />
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">背景痛点 *</label>
              <textarea
                className="textarea"
                rows={2}
                required
                value={editingCase.problem || ''}
                onChange={(e) => setEditingCase({ ...editingCase, problem: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">解决方案 *</label>
              <textarea
                className="textarea"
                rows={2}
                required
                value={editingCase.solution || ''}
                onChange={(e) => setEditingCase({ ...editingCase, solution: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">实际效果 *</label>
              <textarea
                className="textarea"
                rows={2}
                required
                value={editingCase.outcome || ''}
                onChange={(e) => setEditingCase({ ...editingCase, outcome: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">技术标签（逗号分隔）</label>
              <input
                className="input"
                placeholder="FastAPI, React, Docker"
                value={caseTagsInput}
                onChange={(e) => setCaseTagsInput(e.target.value)}
              />
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, marginBottom: 18, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(editingCase.is_published)}
                onChange={(e) => setEditingCase({ ...editingCase, is_published: e.target.checked })}
              />
              <span>在前台公开展示</span>
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setEditingCase(null)}>取消</button>
              <button type="submit" className="btn btn-primary">保存案例</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
