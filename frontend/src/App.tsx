import { useCallback, useEffect, useState } from 'react';
import { Copy, Menu, Moon, Sun, X } from 'lucide-react';
import { api, apiUrl, getCurrentRoute, toAppPath } from './api';
import { HomePage } from './pages/HomePage';
import { TrackPage } from './pages/TrackPage';
import { AdminPage } from './pages/AdminPage';
import type { PublicSiteData } from './types';

function parseRoute(pathname: string): { page: 'home' | 'track' | 'admin'; code?: string } {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/admin') return { page: 'admin' };
  if (clean === '/track') return { page: 'track' };
  if (clean.startsWith('/track/')) {
    return { page: 'track', code: decodeURIComponent(clean.slice('/track/'.length)) };
  }
  return { page: 'home' };
}

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('nowcraft-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [route, setRoute] = useState(() => parseRoute(getCurrentRoute()));
  const [site, setSite] = useState<PublicSiteData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [contactOpen, setContactOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState('');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('nowcraft-theme', theme);
  }, [theme]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 2400);
  }, []);

  const loadSite = useCallback(async () => {
    try {
      const data = await api.getPublicSite();
      setSite(data);
      setLoadError('');
      document.title = `${data.profile.brand_name} — ${data.profile.brand_subtitle}`;
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '无法加载站点数据');
    }
  }, []);

  useEffect(() => {
    loadSite();
  }, [loadSite]);

  useEffect(() => {
    const onPopState = () => setRoute(parseRoute(getCurrentRoute()));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((path: string) => {
    window.history.pushState({}, '', toAppPath(path));
    setRoute(parseRoute(path));
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const goToSection = (sectionId: string) => {
    setMobileMenuOpen(false);
    if (route.page !== 'home') {
      navigate('/');
      setTimeout(() => {
        document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
      }, 80);
    } else {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`已复制${label}`);
    } catch {
      showToast('复制失败，请手动选中');
    }
  };

  const brandName = site?.profile.brand_name || 'NowCraft';

  return (
    <div>
      {/* Sticky Navbar */}
      <header className="navbar">
        <div className="container navbar-inner">
          <div className="brand" onClick={() => navigate('/')}>
            <span className="brand-mark">{brandName.slice(0, 1).toUpperCase()}</span>
            <span>{brandName}</span>
          </div>

          <nav className="nav-links" aria-label="主导航">
            <button type="button" className="nav-link-btn" onClick={() => goToSection('services')}>服务范围</button>
            <button type="button" className="nav-link-btn" onClick={() => goToSection('workflow')}>协作流程</button>
            <button type="button" className="nav-link-btn" onClick={() => goToSection('pricing')}>参考报价</button>
            <button type="button" className="nav-link-btn" onClick={() => goToSection('cases')}>案例</button>
            <button
              type="button"
              className={`nav-link-btn ${route.page === 'track' ? 'active' : ''}`}
              onClick={() => navigate('/track')}
            >
              进度查询
            </button>
          </nav>

          <div className="nav-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              title={theme === 'light' ? '切换深色主题' : '切换浅色主题'}
              aria-label="切换主题"
            >
              {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => goToSection('inquiry')}
            >
              提交需求
            </button>
            <button
              type="button"
              className="icon-btn mobile-menu-btn"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="菜单"
            >
              {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="mobile-nav-panel">
            <button type="button" className="nav-link-btn" style={{ textAlign: 'left' }} onClick={() => goToSection('services')}>服务范围</button>
            <button type="button" className="nav-link-btn" style={{ textAlign: 'left' }} onClick={() => goToSection('workflow')}>协作流程</button>
            <button type="button" className="nav-link-btn" style={{ textAlign: 'left' }} onClick={() => goToSection('pricing')}>参考报价</button>
            <button type="button" className="nav-link-btn" style={{ textAlign: 'left' }} onClick={() => goToSection('cases')}>案例</button>
            <button type="button" className="nav-link-btn" style={{ textAlign: 'left' }} onClick={() => navigate('/track')}>进度查询</button>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main>
        {route.page === 'admin' ? (
          <AdminPage
            onSiteUpdated={loadSite}
            onGoHome={() => navigate('/')}
            showToast={showToast}
          />
        ) : route.page === 'track' ? (
          <TrackPage
            initialCode={route.code}
            onGoHome={() => navigate('/')}
            onCodeChange={(code) => {
              const target = `/track/${encodeURIComponent(code)}`;
              if (getCurrentRoute() !== target) {
                window.history.replaceState({}, '', toAppPath(target));
              }
            }}
          />
        ) : loadError ? (
          <div className="container page-shell">
            <div className="alert alert-error">{loadError}</div>
            <button type="button" className="btn btn-secondary" onClick={loadSite}>重试</button>
          </div>
        ) : !site ? (
          <div className="container page-shell empty-state">正在加载...</div>
        ) : (
          <HomePage
            site={site}
            onOpenContact={() => setContactOpen(true)}
            onTrackCode={(code) => navigate(`/track/${encodeURIComponent(code)}`)}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="footer">
        <div className="container footer-inner">
          <div>{site?.profile.footer_note || 'NowCraft · 聚焦当下，做有用的软件。'}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <button type="button" className="nav-link-btn" style={{ fontSize: 13 }} onClick={() => navigate('/track')}>
              进度查询
            </button>
            <button type="button" className="nav-link-btn" style={{ fontSize: 13 }} onClick={() => setContactOpen(true)}>
              联系方式
            </button>
            <button type="button" className="nav-link-btn" style={{ fontSize: 13 }} onClick={() => navigate('/admin')}>
              管理入口
            </button>
          </div>
        </div>
      </footer>

      {/* Direct Contact Modal */}
      {contactOpen && site && (
        <div className="backdrop" onClick={() => setContactOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">直接联系我</h2>
              <button type="button" className="icon-btn" onClick={() => setContactOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <p className="card-text" style={{ marginBottom: 18 }}>
              {site.profile.working_hours || '通常 24 小时内回复。'}
              {site.profile.location ? ` · ${site.profile.location}` : ''}
            </p>

            {site.profile.has_wechat_qr && (
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 18 }}>
                <img className="qr-preview" src={apiUrl('/api/public/qr')} alt="微信二维码" />
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {site.profile.wechat_id && (
                <div className="upload-box" style={{ borderStyle: 'solid' }}>
                  <span>微信：<strong className="mono">{site.profile.wechat_id}</strong></span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => copyText(site.profile.wechat_id, '微信号')}
                  >
                    <Copy size={13} /> 复制
                  </button>
                </div>
              )}
              {site.profile.email && (
                <div className="upload-box" style={{ borderStyle: 'solid' }}>
                  <span>邮箱：<strong className="mono">{site.profile.email}</strong></span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => copyText(site.profile.email, '邮箱')}
                  >
                    <Copy size={13} /> 复制
                  </button>
                </div>
              )}
              {site.profile.telegram && (
                <div className="upload-box" style={{ borderStyle: 'solid' }}>
                  <span>Telegram：<strong className="mono">{site.profile.telegram}</strong></span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => copyText(site.profile.telegram, 'Telegram')}
                  >
                    <Copy size={13} /> 复制
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
export default App;
